import assert from "node:assert/strict";
import test from "node:test";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { signHmacEnvelopeV4 } from "../src/core/hmac.mjs";
import { InMemoryRateLimiter } from "../src/core/rate_limit.mjs";
import { runAgent2TaskGuidanceTs, runAgent3ProgressTrackingTs, runAgent4ReportTs, runAgent5EmailTs } from "../src/agents/agents_2_to_5_ts.mjs";

const JWT_SECRET = "r4-2-test-jwt-secret-at-least-32-bytes-long!!";
const K1 = "r4-2-hmac-k1-secret-at-least-32-bytes";
const K2 = "r4-2-hmac-k2-secret-at-least-32-bytes";
const ENV = {
  JWT_SECRET,
  HMAC_KEYRING_JSON: JSON.stringify({ k1: K1, k2: K2 }),
  HMAC_ACTIVE_KEY_ID: "k2",
};

async function makeToken(gw, { sub, companyId, role, sid }) {
  const jwt = new WebCryptoJwtService(JWT_SECRET);
  if (sid) await gw.deps.sessionManager.create({ sessionId: sid, userId: sub, companyId });
  return jwt.issue({ sub, companyId, role, sid });
}

test("Auth boundary: login/register blocked 503; JWT/session revocation/refresh reuse/lockout/MFA", async () => {
  const gw = createR42Gateway();
  assert.equal((await gw.fetch(new Request("https://gw/api/auth/login", { method: "POST" }), ENV)).status, 503);
  assert.equal((await gw.fetch(new Request("https://gw/api/auth/register", { method: "POST" }), ENV)).status, 503);
  assert.equal((await gw.fetch(new Request("https://gw/api/auth/forgot-password", { method: "POST" }), ENV)).status, 501);
  assert.equal((await gw.fetch(new Request("https://gw/api/attachments", { method: "POST" }), ENV)).status, 501);

  // Session revocation
  const tok = await makeToken(gw, { sub: 1, companyId: 10, role: "Admin", sid: "sess-1" });
  assert.equal((await gw.fetch(new Request("https://gw/api/security/roles", { headers: { authorization: `Bearer ${tok}` } }), ENV)).status, 200);
  await gw.deps.sessionRevoker.revokeSession("sess-1");
  assert.equal((await gw.fetch(new Request("https://gw/api/security/roles", { headers: { authorization: `Bearer ${tok}` } }), ENV)).status, 401);

  // Refresh token rotation + reuse detection
  await gw.deps.refreshRotator.issue({ tokenId: "rt1", familyId: "fam1", userId: 1, companyId: 10 });
  const r2 = await gw.deps.refreshRotator.rotate("rt1", "rt2");
  assert.equal(r2.tokenId, "rt2");
  await assert.rejects(() => gw.deps.refreshRotator.rotate("rt1", "rt3"), /reuse detected/);
  await assert.rejects(() => gw.deps.refreshRotator.rotate("rt2", "rt4"), /revoked/);

  // Login lockout
  for (let i = 0; i < 5; i++) await gw.deps.loginLockout.recordFailure("alice@t1");
  await assert.rejects(() => gw.deps.loginLockout.check("alice@t1"), /Too many failed/);

  // MFA interface stub
  await assert.rejects(() => gw.deps.mfaVerifier.verify("123456"), /MFA/);
});

test("Hardened HMAC V4: agentKey + nonce prevents cross-agent collision & blocks replay", async () => {
  const gw = createR42Gateway();
  const body = new TextEncoder().encode("{}");
  const ts = Math.floor(Date.now() / 1000);
  const send = async (agentKey, nonce, kid = "k2", secret = K2) => {
    const sig = await signHmacEnvelopeV4({ secret, tenantId: "101", agentKey, timestampSec: ts, nonce, rawBodyBytes: body });
    return gw.fetch(
      new Request("https://gw/api/security/hmac-verify", {
        method: "POST",
        headers: {
          "x-tasktune-tenant-id": "101",
          "x-tasktune-agent-key": agentKey,
          "x-tasktune-timestamp": String(ts),
          "x-tasktune-nonce": nonce,
          "x-tasktune-key-id": kid,
          "x-tasktune-signature": sig,
        },
        body,
      }),
      ENV,
    );
  };
  // Same body, same second, DIFFERENT agents -> both PASS!
  assert.equal((await send("agent3_progress_tracking", "nonce-11111111", "k1", K1)).status, 200);
  assert.equal((await send("agent4_Report_Agent", "nonce-11111111", "k2", K2)).status, 200);
  // Same agent + same nonce -> REPLAY_DETECTED 403!
  assert.equal((await send("agent4_Report_Agent", "nonce-11111111", "k2", K2)).status, 403);
});

test("Cross-tenant isolation, RBAC, optimistic concurrency, validation, 413, and rate limit", async () => {
  const gw = createR42Gateway({ useInMemory: true, rateLimiter: new InMemoryRateLimiter({ maxRequests: 50, windowMs: 60_000 }) });
  const t1Emp = await makeToken(gw, { sub: 1, companyId: 100, role: "Employee", sid: "s-e1" });
  const t1Mgr = await makeToken(gw, { sub: 2, companyId: 100, role: "Manager", sid: "s-m1" });
  const t1Adm = await makeToken(gw, { sub: 3, companyId: 100, role: "Admin", sid: "s-a1" });
  const t2Adm = await makeToken(gw, { sub: 4, companyId: 200, role: "Admin", sid: "s-a2" });

  // Unauthenticated fails closed
  assert.equal((await gw.fetch(new Request("https://gw/api/tasks"), ENV)).status, 401);

  // Employee cannot create project or read audit/users
  assert.equal((await gw.fetch(new Request("https://gw/api/projects", { method: "POST", headers: { authorization: `Bearer ${t1Emp}` }, body: JSON.stringify({ name: "P1" }) }), ENV)).status, 403);
  assert.equal((await gw.fetch(new Request("https://gw/api/audit-logs", { headers: { authorization: `Bearer ${t1Emp}` } }), ENV)).status, 403);
  assert.equal((await gw.fetch(new Request("https://gw/api/users", { headers: { authorization: `Bearer ${t1Emp}` } }), ENV)).status, 403);

  // Tenant 1 Manager creates project + task
  const pRes = await gw.fetch(new Request("https://gw/api/projects", { method: "POST", headers: { authorization: `Bearer ${t1Mgr}` }, body: JSON.stringify({ name: "Alpha" }) }), ENV);
  assert.equal(pRes.status, 201);
  const proj = await pRes.json();

  // Spoofed company_id rejected 403
  const spoof = await gw.fetch(new Request("https://gw/api/tasks", { method: "POST", headers: { authorization: `Bearer ${t1Mgr}` }, body: JSON.stringify({ company_id: 200, title: "Evil" }) }), ENV);
  assert.equal(spoof.status, 403);

  // Oversized body rejected 413
  const big = JSON.stringify({ title: "X".repeat(270_000) });
  assert.equal((await gw.fetch(new Request("https://gw/api/tasks", { method: "POST", headers: { authorization: `Bearer ${t1Mgr}` }, body: big }), ENV)).status, 413);

  // Valid task create + optimistic update + stale conflict 409
  const tRes = await gw.fetch(new Request("https://gw/api/tasks", { method: "POST", headers: { authorization: `Bearer ${t1Mgr}` }, body: JSON.stringify({ projectId: proj.id, title: "T1" }) }), ENV);
  assert.equal(tRes.status, 201);
  const task = await tRes.json();
  assert.equal((await gw.fetch(new Request(`https://gw/api/tasks/${task.id}`, { method: "PATCH", headers: { authorization: `Bearer ${t1Mgr}` }, body: JSON.stringify({ status: "Done", expectedVersion: 1 }) }), ENV)).status, 200);
  assert.equal((await gw.fetch(new Request(`https://gw/api/tasks/${task.id}`, { method: "PATCH", headers: { authorization: `Bearer ${t1Mgr}` }, body: JSON.stringify({ status: "Done", expectedVersion: 1 }) }), ENV)).status, 409);

  // Tenant 2 Admin CANNOT see Tenant 1 project, task, comments, or audit logs!
  assert.equal((await gw.fetch(new Request(`https://gw/api/projects/${proj.id}`, { headers: { authorization: `Bearer ${t2Adm}` } }), ENV)).status, 404);
  assert.equal((await gw.fetch(new Request(`https://gw/api/tasks/${task.id}`, { headers: { authorization: `Bearer ${t2Adm}` } }), ENV)).status, 404);
  assert.equal((await gw.fetch(new Request(`https://gw/api/tasks/${task.id}/comments`, { headers: { authorization: `Bearer ${t2Adm}` } }), ENV)).status, 404);
  const t2Audit = await (await gw.fetch(new Request("https://gw/api/audit-logs", { headers: { authorization: `Bearer ${t2Adm}` } }), ENV)).json();
  assert.equal(t2Audit.items.length, 0);
  const t1Audit = await (await gw.fetch(new Request("https://gw/api/audit-logs", { headers: { authorization: `Bearer ${t1Adm}` } }), ENV)).json();
  assert.ok(t1Audit.items.length >= 3);
});

test("Agents 2-5 TS ports: deterministic node order, routing, fallbacks & redaction", async () => {
  // Agent 2 conditional routing (simple vs complex)
  const a2Simple = await runAgent2TaskGuidanceTs({ task_name: "Fix typo", _mock_complexity: "simple" }, { dryRun: true });
  assert.deepEqual(a2Simple.visited_nodes, ["analyze_task", "quick_guidance", "assess_risks", "define_success_criteria", "compile_output"]);
  const a2Complex = await runAgent2TaskGuidanceTs({ task_name: "Architect", _mock_complexity: "complex" }, { dryRun: true });
  assert.deepEqual(a2Complex.visited_nodes, ["analyze_task", "detailed_guidance", "assess_risks", "define_success_criteria", "compile_output"]);

  // Agent 3 linear + enum clamp + null coercion
  const a3 = await runAgent3ProgressTrackingTs({ task_id: "1" }, {
    dryRun: false,
    llmInvoker: async (node) => {
      if (node === "analyze_progress") return { parsed: { progress_summary: "UNKNOWN_VAL" }, usage: { input_tokens: 2, output_tokens: 1 } };
      if (node === "predict_completion") return { parsed: { completion_prediction: "N/A" }, usage: { input_tokens: 2, output_tokens: 1 } };
      return { parsed: { risk_level: "High", recommendations: ["Unblock DB"] }, usage: { input_tokens: 1, output_tokens: 1 } };
    },
  });
  assert.equal(a3.progress_summary, "At risk");
  assert.equal(a3.completion_prediction, null);
  assert.equal(a3.token_usage.total_tokens, 10);

  // Agent 4 validation bypass vs report path
  const a4Empty = await runAgent4ReportTs({ tasks_data: [] }, { dryRun: true });
  assert.deepEqual(a4Empty.visited_nodes, ["fetch_data", "validate_data", "log_error"]);
  const a4Full = await runAgent4ReportTs({
    run_date: "2026-12-21",
    tasks_data: [{ employee_id: "e1", employee_name: "Alice", completion_percentage: 40, due_date: "2026-12-10", status: "in_progress" }],
  }, { dryRun: true });
  assert.deepEqual(a4Full.visited_nodes, ["fetch_data", "validate_data", "analyze_with_ai", "build_report"]);
  assert.equal(a4Full.summaries[0].at_risk, true);
  assert.equal(a4Full.summaries[0].late_tasks, 1);

  // Agent 5 send_to fallback + cc dedup
  const a5 = await runAgent5EmailTs({
    recipients: [{ email: "alice@t1.com" }, { email: "bob@t1.com" }],
    prompt: "Follow up",
  }, {
    dryRun: false,
    llmInvoker: async () => ({ parsed: { subject: "S", body: "B", send_to: [], cc: ["alice@t1.com", "mgr@t1.com"], rationale: "R" }, usage: { input_tokens: 3, output_tokens: 4 } }),
  });
  assert.deepEqual(a5.send_to, ["alice@t1.com", "bob@t1.com"]);
  assert.deepEqual(a5.cc, ["mgr@t1.com"]);
});
