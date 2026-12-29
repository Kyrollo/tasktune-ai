// Phase G — Family #14 Local SQLite Backup/Restore RPO-RTO Drill & Fault Injection (Charter §8.8)
// Evidence level: Local SQLite drill + Local integration (NOT Cloudflare D1 Time Travel / live failover proof).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { signStripeWebhookPayload } from "../src/core/billing_service.mjs";
import { AiCircuitBreaker, runChatbotAiMessage } from "../src/core/cf06_quota_and_ai.mjs";
import { hybridRagSearchWithD1Acl } from "../src/core/cf06_hybrid_rag.mjs";
import { D1TenantScopedRepository } from "../src/core/d1_sql_repo.mjs";

const JWT_SECRET = "phase-g-fault-jwt-secret-min-32-bytes!!!";
const STRIPE_SECRET = "whsec_phase_g_fault_stripe_32_bytes!!!!!";
const BYOK_KEY = Buffer.alloc(32, 5).toString("base64");

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function applyAllMigrations(db) {
  for (const rel of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(rel, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
}

function makeScopedDb(rawDb) {
  const adapter = new LocalD1ContractAdapter();
  adapter.rawDb.close();
  adapter.rawDb = rawDb;
  return adapter;
}

test("Family 14 — Local SQLite backup/restore RPO-RTO drill preserves SHA-256 & 3-tenant isolation", (t) => {
  const workDir = mkdtempSync(path.join(tmpdir(), "tt-phaseg-drill-"));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));

  const livePath = path.join(workDir, "live.sqlite");
  const backupPath = path.join(workDir, "backup.sqlite");
  const restoredPath = path.join(workDir, "restored.sqlite");

  const live = new DatabaseSync(livePath);
  applyAllMigrations(live);
  const ts = "2026-12-30T00:00:00.000Z";
  live.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'T1', 't1', 'Active', '${ts}', '${ts}'),
      (2, 'T2', 't2', 'Active', '${ts}', '${ts}'),
      (3, 'T3', 't3', 'Active', '${ts}', '${ts}');
    INSERT INTO projects (company_id, id, name, status, created_at, updated_at) VALUES
      (1, 1, 'DRILL_CANARY_T1', 'Active', '${ts}', '${ts}'),
      (2, 1, 'DRILL_CANARY_T2', 'Active', '${ts}', '${ts}'),
      (3, 1, 'DRILL_CANARY_T3', 'Active', '${ts}', '${ts}');
  `);
  live.exec("VACUUM INTO '" + backupPath.replace(/\\/g, "/").replace(/'/g, "''") + "'");
  const backupBytes = readFileSync(backupPath);
  const backupHash = sha256(backupBytes);

  // Simulate catastrophic mutation/drop on live DB
  live.exec("DELETE FROM projects WHERE company_id IN (1, 2); UPDATE projects SET name = 'CORRUPTED' WHERE company_id = 3;");
  assert.equal(live.prepare("SELECT COUNT(*) AS c FROM projects WHERE name LIKE 'DRILL_CANARY_%'").get().c, 0);
  live.close();

  // Restore from backup and measure local restore RTO
  const t0 = performance.now();
  writeFileSync(restoredPath, readFileSync(backupPath));
  const restoredBytes = readFileSync(restoredPath);
  const restoredHash = sha256(restoredBytes);
  const restoreMs = Math.round((performance.now() - t0) * 100) / 100;
  assert.equal(restoredHash, backupHash);

  const restored = new DatabaseSync(restoredPath);
  try {
    assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);
    for (const cid of [1, 2, 3]) {
      const rows = restored.prepare("SELECT name FROM projects WHERE company_id = ?").all(cid).map((r) => r.name);
      assert.deepEqual(rows, [`DRILL_CANARY_T${cid}`]);
    }
  } finally {
    restored.close();
  }
  assert.ok(restoreMs < 5000, `local restore took ${restoreMs}ms`);
});

test("Fault injection — D1 outage 503, AI 504 circuit breaker, R2 error abort, Vectorize failure, webhook idempotency", async (t) => {
  const rootAdapter = new LocalD1ContractAdapter();
  const db = rootAdapter.rawDb;
  t.after(() => db.close());
  applyAllMigrations(db);
  const ts = "2026-12-30T00:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (1, 'FaultCo', 'fault-co', 'Active', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES (1, 'active', 1, 1, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES (1, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES (1, 1, 'a@fault.test', 'Admin', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}');
    INSERT INTO projects (company_id, id, name, status, created_at, updated_at) VALUES (1, 1, 'FaultProj', 'Active', '${ts}', '${ts}');
    INSERT INTO tasks (company_id, id, project_id, title, assignee_user_id, status, priority, version, created_at, updated_at) VALUES (1, 1, 1, 'FaultTask', 1, 'Open', 'High', 1, '${ts}', '${ts}');
    INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES (1, 's1', 1, 'f1', 'h1', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1);
  `);

  const gw = createR42Gateway();
  await gw.deps.sessionManager.create({ sessionId: "s1", userId: 1, companyId: 1 });
  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const tok = await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "s1" });

  // 1. D1 outage -> fail-closed 503 with zero secret/stack leak
  const d1Err = await gw.fetch(new Request("http://localhost/api/health"), {
    DB: { prepare: () => ({ first: async () => { throw new Error("SQLITE_SECRET_PATH_LEAK"); } }) },
  });
  assert.equal(d1Err.status, 503);
  assert.doesNotMatch(await d1Err.text(), /SQLITE_SECRET_PATH_LEAK/);

  // 2. R2 write failure -> upload fails cleanly with zero Clean attachment row persisted
  const r2FailResp = await gw.fetch(
    new Request("http://localhost/api/tasks/1/attachments", {
      method: "POST",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
      body: JSON.stringify({ fileName: "a.pdf", contentType: "application/pdf", contentBase64: Buffer.from("%PDF-1.7 test").toString("base64") }),
    }),
    {
      DB: makeScopedDb(db),
      JWT_SECRET,
      ENABLE_PERSISTENT_AUTH: "true",
      ENABLE_ATTACHMENTS: "true",
      ENFORCE_DAILY_QUOTA: "false",
      R2_BUCKET: { async put() { throw new Error("R2_PUT_TIMEOUT"); }, async get() { return null; }, async delete() {} },
    },
  );
  assert.ok(r2FailResp.status >= 500);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM task_attachments WHERE company_id = 1 AND scan_status = 'Clean'").get().c, 0);

  // 3. AI upstream 504 -> trips AiCircuitBreaker after 3 failures (503 AI_CIRCUIT_OPEN)
  const breaker = new AiCircuitBreaker({ failureThreshold: 3, cooldownMs: 60_000 });
  const aiSave = await gw.fetch(
    new Request("http://localhost/api/ai/config", {
      method: "PUT",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
      body: JSON.stringify({ agentKey: "agent1_chatbot", provider: "openai", model: "gpt-4o-mini", apiKey: "sk-fault-test-key-12345" }),
    }),
    { DB: makeScopedDb(db), JWT_SECRET, BYOK_MASTER_KEY: BYOK_KEY, ENABLE_PERSISTENT_AUTH: "true", ENFORCE_DAILY_QUOTA: "false" },
  );
  assert.equal(aiSave.status, 200);
  const threadRes = await gw.fetch(
    new Request("http://localhost/api/chatbot/threads", {
      method: "POST",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
      body: JSON.stringify({ title: "FaultChat" }),
    }),
    { DB: makeScopedDb(db), JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true", ENFORCE_DAILY_QUOTA: "false" },
  );
  const { threadId } = await threadRes.json();
  const timeoutFetch = async () => new Response("timeout", { status: 504 });
  for (let i = 0; i < 3; i += 1) {
    const repo = new D1TenantScopedRepository(makeScopedDb(db), { companyId: 1, userId: 1, role: "Admin" });
    await assert.rejects(
      () => runChatbotAiMessage(repo, { BYOK_MASTER_KEY: BYOK_KEY, AI_PROVIDER_FETCH: timeoutFetch, AI_CIRCUIT_BREAKER: breaker }, { threadId, body: { message: "hi" } }),
    );
  }
  const repoOpen = new D1TenantScopedRepository(makeScopedDb(db), { companyId: 1, userId: 1, role: "Admin" });
  await assert.rejects(
    () => runChatbotAiMessage(repoOpen, { BYOK_MASTER_KEY: BYOK_KEY, AI_PROVIDER_FETCH: timeoutFetch, AI_CIRCUIT_BREAKER: breaker }, { threadId, body: { message: "hi" } }),
    (err) => err.status === 503 && err.code === "AI_CIRCUIT_OPEN",
  );

  // 4. Vectorize failure -> fails cleanly without cross-tenant leak
  await assert.rejects(
    () => hybridRagSearchWithD1Acl({
      db: makeScopedDb(db),
      tenant: { companyId: 1, userId: 1, role: "Admin" },
      query: "hello",
      embedFn: async () => [1, 0],
      vectorIndex: { async query() { throw new Error("VECTORIZE_UNAVAILABLE"); } },
    }),
  );

  // 5. Provision billing customer/subscription then send duplicate concurrent Stripe webhooks -> idempotent (1 row)
  await gw.fetch(
    new Request("http://localhost/api/billing/customer", {
      method: "PUT",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
      body: JSON.stringify({ billingEmail: "fin@fault.test" }),
    }),
    { DB: makeScopedDb(db), JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true", BILLING_PROVIDER: "stripe_test" },
  );
  const chkRes = await gw.fetch(
    new Request("http://localhost/api/billing/checkout-session", {
      method: "POST",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
      body: JSON.stringify({ planCode: "default" }),
    }),
    { DB: makeScopedDb(db), JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true", BILLING_PROVIDER: "stripe_test" },
  );
  const chk = await chkRes.json();
  const nowSec = Math.floor(Date.now() / 1000);
  const initRaw = JSON.stringify({
    id: "evt_init_fault_1",
    type: "checkout.session.completed",
    created: nowSec,
    data: { object: { id: chk.externalSessionId, subscription: "sub_fault_1", invoice: "in_fault_0", metadata: { sessionToken: chk.sessionToken } } },
  });
  const initSig = await signStripeWebhookPayload(initRaw, STRIPE_SECRET, nowSec);
  const initResp = await gw.fetch(new Request("http://localhost/api/billing/webhooks", { method: "POST", headers: { "stripe-signature": initSig, "content-type": "application/json" }, body: initRaw }), { DB: makeScopedDb(db), STRIPE_WEBHOOK_SECRET: STRIPE_SECRET, BILLING_PROVIDER: "stripe_test" });
  assert.equal(initResp.status, 200);

  const whRaw = JSON.stringify({ id: "evt_dup_concurrent_1", type: "invoice.paid", created: nowSec + 5, data: { object: { subscription: "sub_fault_1", id: "in_dup_1" } } });
  const whSig = await signStripeWebhookPayload(whRaw, STRIPE_SECRET, nowSec + 5);
  const [w1, w2] = await Promise.all([
    gw.fetch(new Request("http://localhost/api/billing/webhooks", { method: "POST", headers: { "stripe-signature": whSig, "content-type": "application/json" }, body: whRaw }), { DB: makeScopedDb(db), STRIPE_WEBHOOK_SECRET: STRIPE_SECRET, BILLING_PROVIDER: "stripe_test" }),
    gw.fetch(new Request("http://localhost/api/billing/webhooks", { method: "POST", headers: { "stripe-signature": whSig, "content-type": "application/json" }, body: whRaw }), { DB: makeScopedDb(db), STRIPE_WEBHOOK_SECRET: STRIPE_SECRET, BILLING_PROVIDER: "stripe_test" }),
  ]);
  assert.equal(w1.status, 200);
  assert.equal(w2.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM billing_webhook_events WHERE provider_event_id = 'evt_dup_concurrent_1'").get().c, 1);
});
