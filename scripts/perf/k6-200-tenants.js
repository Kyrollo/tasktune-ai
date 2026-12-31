// Phase 9 — Local 200-Tenant Enterprise k6 Load, Stress, Burst, Noisy-Neighbor, Fault-Recovery & 60m Soak Suite
// STRICT SAFETY: Targets ONLY local workerd (http://host.docker.internal:8787 / http://127.0.0.1:8787).
// NEVER run this script against live Cloudflare Free Staging or Production!
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const TARGET = (__ENV.BASE_URL || "http://host.docker.internal:8787").replace(/\/+$/, "");
if (!/^http:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:\d+)?$/i.test(TARGET)) {
  throw new Error(`Refusing to run high-load k6 test against non-local target: ${TARGET}`);
}

const PROFILE = (__ENV.PROFILE || "ramp-1000").toLowerCase();
const TOKENS_FILE = __ENV.TOKENS_FILE || "/data/k6-200-tokens.json";
const tenants = JSON.parse(open(TOKENS_FILE)).tenants;
if (!Array.isArray(tenants) || tenants.length < 200) {
  throw new Error(`Expected >= 200 seeded tenants in ${TOKENS_FILE}, got ${tenants?.length || 0}`);
}

const crossTenantLeaks = new Counter("cross_tenant_leaks");
const unexpected5xx = new Rate("unexpected_5xx");
const readLatency = new Trend("api_read_ms", true);
const writeLatency = new Trend("api_write_ms", true);
const canaryRe = /CANARY_CO_(\d+)/g;

function scenarioConfig() {
  switch (PROFILE) {
    case "ramp-1000":
      return {
        stages: [
          { duration: "15s", target: 200 },
          { duration: "30s", target: 1000 },
          { duration: "45s", target: 1000 },
          { duration: "15s", target: 0 },
        ],
      };
    case "stress-2000":
      return {
        stages: [
          { duration: "15s", target: 500 },
          { duration: "25s", target: 2000 },
          { duration: "30s", target: 2000 },
          { duration: "15s", target: 0 },
        ],
      };
    case "burst":
      return {
        stages: [
          { duration: "5s", target: 100 },
          { duration: "10s", target: 1200 },
          { duration: "20s", target: 1200 },
          { duration: "10s", target: 50 },
        ],
      };
    case "noisy-neighbor":
      return {
        stages: [
          { duration: "10s", target: 300 },
          { duration: "40s", target: 300 },
          { duration: "10s", target: 0 },
        ],
      };
    case "fault-recovery":
      return {
        stages: [
          { duration: "10s", target: 150 },
          { duration: "25s", target: 250 },
          { duration: "15s", target: 100 },
        ],
      };
    case "soak-60m":
      return {
        stages: [
          { duration: "2m", target: 200 },
          { duration: "56m", target: 200 },
          { duration: "2m", target: 0 },
        ],
      };
    default:
      throw new Error(`Unknown PROFILE=${PROFILE}`);
  }
}

export const options = {
  ...scenarioConfig(),
  thresholds: {
    cross_tenant_leaks: ["count==0"],
  },
  discardResponseBodies: false,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function checkCanaries(body, ownCompanyId) {
  if (!body) return;
  canaryRe.lastIndex = 0;
  let m;
  while ((m = canaryRe.exec(body)) !== null) {
    if (Number(m[1]) !== Number(ownCompanyId)) {
      crossTenantLeaks.add(1);
      return;
    }
  }
}

export default function () {
  const idx = PROFILE === "noisy-neighbor" && __VU % 5 === 0 ? 0 : (__VU + __ITER) % tenants.length;
  const t = tenants[idx];
  const userIdx = (__VU + __ITER) % t.tokens.length;
  const authHeaders = { authorization: `Bearer ${t.tokens[userIdx]}`, "content-type": "application/json" };
  const editorHeaders = { authorization: `Bearer ${t.tokens[__ITER % 2 === 0 ? 0 : 2]}`, "content-type": "application/json" };
  const hrHeaders = { authorization: `Bearer ${t.tokens[1]}`, "content-type": "application/json" };

  // 1. Read projects (tenant-scoped + canary check)
  const pr = http.get(`${TARGET}/api/projects?pageSize=10`, { headers: authHeaders, tags: { op: "read_projects" } });
  readLatency.add(pr.timings.duration);
  unexpected5xx.add(pr.status >= 500);
  checkCanaries(pr.body, t.companyId);
  check(pr, { "projects read ok/rl": (r) => r.status === 200 || r.status === 429 });

  // 2. Read tasks (index-backed paginated query)
  const tr = http.get(`${TARGET}/api/tasks?pageSize=10`, { headers: authHeaders, tags: { op: "read_tasks" } });
  readLatency.add(tr.timings.duration);
  unexpected5xx.add(tr.status >= 500);
  checkCanaries(tr.body, t.companyId);
  check(tr, { "tasks read ok/rl": (r) => r.status === 200 || r.status === 429 });

  // 3. HR payroll period read (sensitive tenant-scoped read)
  if (__ITER % 3 === 0) {
    const pay = http.get(`${TARGET}/api/payroll/periods`, { headers: hrHeaders, tags: { op: "read_payroll" } });
    readLatency.add(pay.timings.duration);
    unexpected5xx.add(pay.status >= 500);
    checkCanaries(pay.body, t.companyId);
    check(pay, { "payroll read ok/rl": (r) => r.status === 200 || r.status === 429 });
  }

  // 4. Cross-tenant forged-ID probe every 10th iter
  if (__ITER % 10 === 0) {
    const otherId = ((idx + 1) % tenants.length) + 1;
    const forge = http.get(`${TARGET}/api/projects?companyId=${otherId}&pageSize=5`, {
      headers: { ...authHeaders, "x-company-id": String(otherId), "x-tenant-id": String(otherId) },
      tags: { op: "forged_tenant_probe" },
    });
    checkCanaries(forge.body, t.companyId);
    unexpected5xx.add(forge.status >= 500);
  }

  // 5. Write operation (Admin/Supervisor role -> POST /api/tasks)
  const doWrite = PROFILE === "noisy-neighbor" ? (idx === 0 || __ITER % 5 === 0) : __ITER % 5 === 0;
  if (doWrite && t.projectId) {
    const taskName = `CANARY_CO_${t.companyId}_t_${__VU}_${__ITER}`;
    const wr = http.post(
      `${TARGET}/api/tasks`,
      JSON.stringify({
        projectId: t.projectId,
        name: taskName,
        title: taskName,
        description: "Local k6 synthetic load task",
        priority: 1,
        status: 0,
      }),
      { headers: editorHeaders, tags: { op: "write_task" } },
    );
    writeLatency.add(wr.timings.duration);
    unexpected5xx.add(wr.status >= 500);
    checkCanaries(wr.body, t.companyId);
    check(wr, { "task write ok/rl/val": (r) => r.status === 201 || r.status === 200 || r.status === 429 || r.status === 400 });
  }

  // 6. Controlled fault-recovery probe: 404 + /api/health/ready
  if (PROFILE === "fault-recovery" && __ITER % 4 === 0) {
    const bad = http.get(`${TARGET}/api/projects/999999999`, { headers: authHeaders, tags: { op: "fault_404" } });
    check(bad, { "missing resource 404/429": (r) => r.status === 404 || r.status === 429 });
    const ready = http.get(`${TARGET}/api/health/ready`, { tags: { op: "health_ready" } });
    unexpected5xx.add(ready.status >= 500);
    check(ready, { "health ready 200": (r) => r.status === 200 });
  }

  sleep(PROFILE === "soak-60m" ? 0.5 : 0.1);
}
