// Phase G — Open-Model k6 Load, Ramp, Spike, Soak & Noisy-Neighbour Script
// IMPORTANT: STAGING EXECUTION REQUIRED (Phase H).
// Do NOT cite this script or local smoke runs as production capacity proof.
//
// Usage (after Phase H owner approval on canonical staging endpoint):
//   k6 run -e BASE_URL=https://<staging-host> -e TOKEN_A=<jwt> -e TOKEN_B=<jwt> -e PROFILE=50 scripts/perf/k6-saas-load.js
// Supported PROFILE values: 50 | 100 | 250 | 500 | 1000 | spike | soak | noisy
//
import http from "k6/http";
import { check, group } from "k6";
import { Rate, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:8787";
const TOKEN_A = __ENV.TOKEN_A || "";
const TOKEN_B = __ENV.TOKEN_B || "";
const PROFILE = __ENV.PROFILE || "50";

const errRate = new Rate("tasktune_http_errors");
const isolationLeakRate = new Rate("tasktune_cross_tenant_leaks");
const readLatency = new Trend("tasktune_read_ms", true);

const TENANT_A_CANARY = __ENV.CANARY_A || "CANARY_T1_MIN_PROJECT";
const TENANT_B_CANARY = __ENV.CANARY_B || "CANARY_T2_DEF_PROJECT";

function buildScenarios(profile) {
  if (profile === "spike") {
    return {
      spike_open: {
        executor: "ramping-arrival-rate",
        startRate: 10,
        timeUnit: "1s",
        preAllocatedVUs: 100,
        maxVUs: 600,
        stages: [
          { target: 25, duration: "30s" },
          { target: 300, duration: "15s" },
          { target: 300, duration: "45s" },
          { target: 25, duration: "30s" },
        ],
      },
    };
  }
  if (profile === "soak") {
    return {
      soak_open: {
        executor: "constant-arrival-rate",
        rate: 50,
        timeUnit: "1s",
        duration: "30m",
        preAllocatedVUs: 80,
        maxVUs: 250,
      },
    };
  }
  if (profile === "noisy") {
    return {
      hot_tenant_a: {
        executor: "constant-arrival-rate",
        rate: 150,
        timeUnit: "1s",
        duration: "2m",
        preAllocatedVUs: 100,
        maxVUs: 300,
        exec: "noisyTenantA",
      },
      normal_tenant_b: {
        executor: "constant-arrival-rate",
        rate: 15,
        timeUnit: "1s",
        duration: "2m",
        preAllocatedVUs: 30,
        maxVUs: 100,
        exec: "healthyTenantB",
      },
    };
  }
  const targetRate = Math.max(10, Number(profile) || 50);
  return {
    ramp_open: {
      executor: "ramping-arrival-rate",
      startRate: Math.max(5, Math.floor(targetRate / 5)),
      timeUnit: "1s",
      preAllocatedVUs: Math.min(targetRate * 2, 1000),
      maxVUs: Math.min(targetRate * 4, 2000),
      stages: [
        { target: targetRate, duration: "1m" },
        { target: targetRate, duration: "2m" },
        { target: 0, duration: "30s" },
      ],
    },
  };
}

export const options = {
  scenarios: buildScenarios(PROFILE),
  thresholds: {
    http_req_duration: ["p(95)<500", "p(99)<1200"],
    tasktune_http_errors: ["rate<0.01"],
    tasktune_cross_tenant_leaks: ["rate==0"],
  },
};

function tenantHeaders(token) {
  return {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  };
}

export default function mixedWorkload() {
  group("health-and-read", () => {
    const h = http.get(`${BASE_URL}/api/health/live`);
    const okH = check(h, { "health 200": (r) => r.status === 200 });
    errRate.add(!okH);
    if (TOKEN_A) {
      const pA = http.get(`${BASE_URL}/api/projects`, tenantHeaders(TOKEN_A));
      readLatency.add(pA.timings.duration);
      const okA = check(pA, { "tenant A projects 200": (r) => r.status === 200 });
      errRate.add(!okA);
      isolationLeakRate.add(pA.body && pA.body.includes(TENANT_B_CANARY));
    }
    if (TOKEN_B) {
      const pB = http.get(`${BASE_URL}/api/projects`, tenantHeaders(TOKEN_B));
      readLatency.add(pB.timings.duration);
      const okB = check(pB, { "tenant B projects 200": (r) => r.status === 200 });
      errRate.add(!okB);
      isolationLeakRate.add(pB.body && pB.body.includes(TENANT_A_CANARY));
    }
  });
}

export function noisyTenantA() {
  if (!TOKEN_A) return;
  const res = http.get(`${BASE_URL}/api/projects`, tenantHeaders(TOKEN_A));
  // 429 rate-limit shedding on hot tenant is expected and healthy
  check(res, { "hot tenant 200 or 429": (r) => r.status === 200 || r.status === 429 });
  isolationLeakRate.add(res.body && res.body.includes(TENANT_B_CANARY));
}

export function healthyTenantB() {
  if (!TOKEN_B) return;
  const res = http.get(`${BASE_URL}/api/projects`, tenantHeaders(TOKEN_B));
  readLatency.add(res.timings.duration);
  const ok = check(res, { "quiet tenant B stays 200": (r) => r.status === 200 });
  errRate.add(!ok);
  isolationLeakRate.add(res.body && res.body.includes(TENANT_A_CANARY));
}
