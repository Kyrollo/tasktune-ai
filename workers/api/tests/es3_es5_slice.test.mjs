// Real Node 24 node:sqlite test suite for ES-3 Core API + ES-5 D1 initial schema vertical slice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { verifyBcrypt, computeBcryptHash } from "../../es2-feasibility/src/bcrypt_pure.mjs";
import { createLegacyBcryptOnlyAdapter } from "../src/ports/password_hasher.mjs";
import { TenantScopedD1Repository } from "../src/repositories/tenant_scoped_repo.mjs";
import { createCoreApiApp } from "../src/app.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = [
  "../migrations/0001_initial_d1_schema.sql",
  "../migrations/0002_schema_migrations_and_tracking.sql",
  "../migrations/0003_subtasks_and_conversations.sql",
  "../migrations/0004_knowledge_rag_and_quotas.sql",
]
  .map((f) => fs.readFileSync(path.join(__dirname, f), "utf8"))
  .join("\n");

function seedDb() {
  const db = new LocalD1ContractAdapter();
  db.rawDb.exec(SCHEMA_SQL);
  const now = "2026-12-21T10:00:00.000Z";
  db.rawDb.exec(`
    INSERT INTO companies (id, name, slug, created_at, updated_at) VALUES
      (1, 'Alpha Co', 'alpha', '${now}', '${now}'),
      (2, 'Beta Co', 'beta', '${now}', '${now}');
    INSERT INTO users (company_id, id, email, display_name, role, password_hash, created_at, updated_at) VALUES
      (1, 10, 'a@alpha.test', 'Alice', 'Admin', 'placeholder', '${now}', '${now}'),
      (2, 20, 'b@beta.test', 'Bob', 'Admin', 'placeholder', '${now}', '${now}');
    INSERT INTO projects (company_id, id, name, budget_minor_units, created_at, updated_at) VALUES
      (1, 100, 'Alpha Launch', 500000, '${now}', '${now}'),
      (2, 200, 'Beta Launch', 900000, '${now}', '${now}');
    INSERT INTO sequences (company_id, sequence_name, next_value) VALUES
      (1, 'invoice_number', 1000),
      (2, 'invoice_number', 5000);
  `);
  return db;
}

test("ES-5 D1 schema applies cleanly, FK check passes, and composite keys block cross-tenant refs", () => {
  const db = seedDb();
  const fkErrors = db.rawDb.prepare("PRAGMA foreign_key_check;").all();
  assert.equal(fkErrors.length, 0);

  // Attempting to attach Alpha task (company 1) to Beta project (company 2, id 200) MUST fail FK!
  assert.throws(() => {
    db.rawDb
      .prepare(
        "INSERT INTO tasks (company_id, id, project_id, title, created_at, updated_at) VALUES (1, 999, 200, 'CrossTenantFK', '2026-12-21T10:00:00Z', '2026-12-21T10:00:00Z')"
      )
      .run();
  });
});

test("ES-3 Core API vertical slice: CRUD, outbox batch, optimistic concurrency, isolation, 501 deferred, PasswordHasherPort", async () => {
  const db = seedDb();
  const hasher = createLegacyBcryptOnlyAdapter(verifyBcrypt);
  const app = createCoreApiApp({
    passwordHasher: hasher,
    async resolveTenantContext(req) {
      const h = req.headers.get("x-test-tenant");
      if (h === "1") return { companyId: 1, userId: 10 };
      if (h === "2") return { companyId: 2, userId: 20 };
      throw new Error("Missing tenant");
    },
  });

  // Health
  const live = await app.fetch(new Request("https://api.test/api/health/live"), { DB: db });
  assert.equal(live.status, 200);
  assert.ok(live.headers.get("x-correlation-id"));

  // Deferred 501 routes (never fake 200)
  const upload = await app.fetch(new Request("https://api.test/api/attachments", { method: "POST" }), { DB: db });
  assert.equal(upload.status, 501);
  const forgot = await app.fetch(new Request("https://api.test/api/auth/forgot-password", { method: "POST" }), { DB: db });
  assert.equal(forgot.status, 501);

  // Unauthorized without tenant
  const unauth = await app.fetch(new Request("https://api.test/api/tasks"), { DB: db });
  assert.equal(unauth.status, 401);

  // Tenant 1 creates task atomically with outbox + audit
  const createResp = await app.fetch(
    new Request("https://api.test/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-tenant": "1" },
      body: JSON.stringify({ id: 501, projectId: 100, title: "Launch task / مهمة الإطلاق" }),
    }),
    { DB: db }
  );
  assert.equal(createResp.status, 201);

  // Cross-tenant GET by Tenant 2 MUST return 404 (not Tenant 1's task!)
  const crossGet = await app.fetch(
    new Request("https://api.test/api/tasks/501", { headers: { "x-test-tenant": "2" } }),
    { DB: db }
  );
  assert.equal(crossGet.status, 404);

  // Optimistic concurrency update (v1 -> v2 succeeds; stale v1 fails 409)
  const updOk = await app.fetch(
    new Request("https://api.test/api/tasks/501", {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-test-tenant": "1" },
      body: JSON.stringify({ expectedVersion: 1, status: "InProgress" }),
    }),
    { DB: db }
  );
  assert.equal(updOk.status, 200);
  const updConflict = await app.fetch(
    new Request("https://api.test/api/tasks/501", {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-test-tenant": "1" },
      body: JSON.stringify({ expectedVersion: 1, status: "Done" }),
    }),
    { DB: db }
  );
  assert.equal(updConflict.status, 409);

  // Outbox + Audit + Per-tenant sequence isolation
  const outboxCount = db.rawDb.prepare("SELECT COUNT(*) AS c FROM outbox_events WHERE company_id = 1").get().c;
  assert.equal(outboxCount, 1);
  const repoA = new TenantScopedD1Repository(db, { companyId: 1, userId: 10 });
  const repoB = new TenantScopedD1Repository(db, { companyId: 2, userId: 20 });
  assert.equal(await repoA.nextSequence("invoice_number"), 1001);
  assert.equal(await repoB.nextSequence("invoice_number"), 5001);

  // PasswordHasherPort: verifies legacy BCrypt, refuses new hash until owner decides!
  const legacyHash = computeBcryptHash("TaskTune!Pass", "$2a$10$N9qo8uLOickgx2ZMRZoMye");
  const v = await hasher.verify("TaskTune!Pass", legacyHash);
  assert.equal(v.valid, true);
  assert.equal(v.upgradeCandidate, false);
  await assert.rejects(() => hasher.hash("TaskTune!Pass"), /NEW_HASH_BLOCKED_PENDING_OWNER_DECISION/);
});

test("ES-3 RBAC, JWT resolver, Projects slice, DTO validation, and tenant-scoped Audit/Outbox", async () => {
  const { signJwtHs256 } = await import("../../es2-feasibility/src/jwt_and_tenancy.mjs");
  const { createJwtTenantResolver } = await import("../src/middleware/auth.mjs");

  const db = seedDb();
  const secret = "es3-test-jwt-secret-key-at-least-32-bytes-long";
  const app = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
  });

  const adminA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });
  const viewerA = await signJwtHs256({ sub: 10, companyId: 1, role: "Viewer" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });
  const adminB = await signJwtHs256({ sub: 20, companyId: 2, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  // Viewer blocked from creating projects (403) and reading audit logs (403)
  const deniedProj = await app.fetch(
    new Request("https://api.test/api/projects", {
      method: "POST",
      headers: { authorization: `Bearer ${viewerA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 101, name: "Denied", budgetMinorUnits: 100 }),
    }),
    { DB: db }
  );
  assert.equal(deniedProj.status, 403);
  const deniedAudit = await app.fetch(
    new Request("https://api.test/api/audit-logs", { headers: { authorization: `Bearer ${viewerA}` } }),
    { DB: db }
  );
  assert.equal(deniedAudit.status, 403);

  // DTO validation rejects bad project budget (400)
  const badProj = await app.fetch(
    new Request("https://api.test/api/projects", {
      method: "POST",
      headers: { authorization: `Bearer ${adminA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 101, name: "X", budgetMinorUnits: -5 }),
    }),
    { DB: db }
  );
  assert.equal(badProj.status, 400);

  // Admin A creates project + task atomically
  const okProj = await app.fetch(
    new Request("https://api.test/api/projects", {
      method: "POST",
      headers: { authorization: `Bearer ${adminA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 101, name: "Cloudflare Pilot", budgetMinorUnits: 0 }),
    }),
    { DB: db }
  );
  assert.equal(okProj.status, 201);

  const okTask = await app.fetch(
    new Request("https://api.test/api/tasks", {
      method: "POST",
      headers: { authorization: `Bearer ${adminA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 701, projectId: 101, title: "Verify 1101", priority: "High" }),
    }),
    { DB: db }
  );
  assert.equal(okTask.status, 201);

  // Admin B MUST see zero projects/audit/outbox from Tenant A!
  const crossProj = await app.fetch(
    new Request("https://api.test/api/projects/101", { headers: { authorization: `Bearer ${adminB}` } }),
    { DB: db }
  );
  assert.equal(crossProj.status, 404);
  const auditB = await (
    await app.fetch(new Request("https://api.test/api/audit-logs", { headers: { authorization: `Bearer ${adminB}` } }), { DB: db })
  ).json();
  assert.equal(auditB.items.length, 0);
  const outboxA = await (
    await app.fetch(new Request("https://api.test/api/outbox/pending", { headers: { authorization: `Bearer ${adminA}` } }), { DB: db })
  ).json();
  assert.equal(outboxA.items.length, 1);
});

test("ES-3 Comments isolation, Users password_hash masking, and AI Configs BYOK AES-GCM encryption", async () => {
  const { signJwtHs256 } = await import("../../es2-feasibility/src/jwt_and_tenancy.mjs");
  const { createJwtTenantResolver } = await import("../src/middleware/auth.mjs");

  const db = seedDb();
  const secret = "es3-test-jwt-secret-key-at-least-32-bytes-long";
  const env = {
    DB: db,
    AI_SECRETS_ACTIVE_KEY_ID: "k2026",
    AI_SECRETS_KEYRING_JSON: JSON.stringify({ k2026: btoa("0123456789abcdef0123456789abcdef") }),
  };
  const app = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
  });

  const adminA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });
  const adminB = await signJwtHs256({ sub: 20, companyId: 2, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  // Seed a task for Tenant A
  await app.fetch(
    new Request("https://api.test/api/tasks", {
      method: "POST",
      headers: { authorization: `Bearer ${adminA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 801, projectId: 100, title: "Comment target" }),
    }),
    env
  );

  // Add comment in Tenant A (Arabic UTF-8)
  const cOk = await app.fetch(
    new Request("https://api.test/api/tasks/801/comments", {
      method: "POST",
      headers: { authorization: `Bearer ${adminA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 1, body: "تعليق تجريبي" }),
    }),
    env
  );
  assert.equal(cOk.status, 201);

  // Tenant B cannot read Tenant A's comments OR post onto Tenant A's task (composite FK!)
  const cCrossRead = await (
    await app.fetch(new Request("https://api.test/api/tasks/801/comments", { headers: { authorization: `Bearer ${adminB}` } }), env)
  ).json();
  assert.equal(cCrossRead.items.length, 0);
  const cCrossWrite = await app.fetch(
    new Request("https://api.test/api/tasks/801/comments", {
      method: "POST",
      headers: { authorization: `Bearer ${adminB}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 2, body: "Intrusion attempt" }),
    }),
    env
  );
  assert.equal(cCrossWrite.status, 409);

  // Users endpoint NEVER leaks password_hash
  const usersResp = await (
    await app.fetch(new Request("https://api.test/api/users", { headers: { authorization: `Bearer ${adminA}` } }), env)
  ).json();
  assert.equal(usersResp.items.length, 1);
  assert.equal("password_hash" in usersResp.items[0], false);

  // AI Configs: store BYOK key encrypted with enc:v2:k2026:, mask on GET
  const aiSave = await app.fetch(
    new Request("https://api.test/api/ai-configs/agent1_chatbot", {
      method: "PUT",
      headers: { authorization: `Bearer ${adminA}`, "content-type": "application/json" },
      body: JSON.stringify({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "gsk_supersecret123456" }),
    }),
    env
  );
  assert.equal(aiSave.status, 200);
  const rawStored = db.rawDb.prepare("SELECT encrypted_api_key FROM ai_configurations WHERE company_id = 1").get().encrypted_api_key;
  assert.ok(rawStored.startsWith("enc:v2:k2026:"));
  assert.ok(!rawStored.includes("gsk_supersecret123456"));

  const aiList = await (
    await app.fetch(new Request("https://api.test/api/ai-configs", { headers: { authorization: `Bearer ${adminA}` } }), env)
  ).json();
  assert.equal(aiList.items.length, 1);
  assert.equal(aiList.items[0].has_api_key, 1);
  assert.equal("encrypted_api_key" in aiList.items[0], false);

  // Tenant B sees 0 AI configs from Tenant A
  const aiListB = await (
    await app.fetch(new Request("https://api.test/api/ai-configs", { headers: { authorization: `Bearer ${adminB}` } }), env)
  ).json();
  assert.equal(aiListB.items.length, 0);
});

test("ES-3 Subtasks optimistic toggle and AI Conversations/Messages tenant+user isolation", async () => {
  const { signJwtHs256 } = await import("../../es2-feasibility/src/jwt_and_tenancy.mjs");
  const { createJwtTenantResolver } = await import("../src/middleware/auth.mjs");

  const db = seedDb();
  const secret = "es3-test-jwt-secret-key-at-least-32-bytes-long";
  const env = { DB: db };
  const app = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
  });

  const userA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });
  const userB = await signJwtHs256({ sub: 20, companyId: 2, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  // Create task + subtask in Tenant A
  await app.fetch(
    new Request("https://api.test/api/tasks", {
      method: "POST",
      headers: { authorization: `Bearer ${userA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 901, projectId: 100, title: "Parent" }),
    }),
    env
  );
  const subC = await app.fetch(
    new Request("https://api.test/api/tasks/901/subtasks", {
      method: "POST",
      headers: { authorization: `Bearer ${userA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 1, title: "Subtask 1 / مهمة فرعية" }),
    }),
    env
  );
  assert.equal(subC.status, 201);

  const togOk = await app.fetch(
    new Request("https://api.test/api/subtasks/1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${userA}`, "content-type": "application/json" },
      body: JSON.stringify({ expectedVersion: 1, isCompleted: true }),
    }),
    env
  );
  assert.equal(togOk.status, 200);
  const togConflict = await app.fetch(
    new Request("https://api.test/api/subtasks/1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${userA}`, "content-type": "application/json" },
      body: JSON.stringify({ expectedVersion: 1, isCompleted: false }),
    }),
    env
  );
  assert.equal(togConflict.status, 409);

  // Tenant B cannot toggle or read Tenant A's subtask
  const crossSub = await app.fetch(
    new Request("https://api.test/api/subtasks/1", {
      method: "PATCH",
      headers: { authorization: `Bearer ${userB}`, "content-type": "application/json" },
      body: JSON.stringify({ expectedVersion: 2, isCompleted: false }),
    }),
    env
  );
  assert.equal(crossSub.status, 409);

  // AI Conversation + Arabic message + usage metadata
  const convOk = await app.fetch(
    new Request("https://api.test/api/conversations", {
      method: "POST",
      headers: { authorization: `Bearer ${userA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 50, agentKey: "agent1_chatbot", title: "Pilot chat" }),
    }),
    env
  );
  assert.equal(convOk.status, 201);
  const msgOk = await app.fetch(
    new Request("https://api.test/api/conversations/50/messages", {
      method: "POST",
      headers: { authorization: `Bearer ${userA}`, "content-type": "application/json" },
      body: JSON.stringify({
        id: 1,
        role: "assistant",
        content: "تم بنجاح",
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        inputTokens: 120,
        outputTokens: 40,
        estimatedCostMicrousd: 9,
      }),
    }),
    env
  );
  assert.equal(msgOk.status, 201);

  // Tenant B cannot append to or read Tenant A's conversation
  const crossMsgWrite = await app.fetch(
    new Request("https://api.test/api/conversations/50/messages", {
      method: "POST",
      headers: { authorization: `Bearer ${userB}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 2, role: "user", content: "Steal context" }),
    }),
    env
  );
  assert.equal(crossMsgWrite.status, 404);
  const crossMsgRead = await (
    await app.fetch(new Request("https://api.test/api/conversations/50/messages", { headers: { authorization: `Bearer ${userB}` } }), env)
  ).json();
  assert.equal(crossMsgRead.items.length, 0);
});

test("ES-7 Agent Gateway proxy fails closed (503 unconfigured) and enforces verified TenantContext; ES-10 Quota Guard", async () => {
  const { signJwtHs256 } = await import("../../es2-feasibility/src/jwt_and_tenancy.mjs");
  const { createJwtTenantResolver } = await import("../src/middleware/auth.mjs");
  const { createAgentGatewayClient } = await import("../src/services/agent_gateway_client.mjs");
  const { evaluateQuotaDecision } = await import("../src/middleware/quota_guard.mjs");

  const secret = "es3-test-jwt-secret-key-at-least-32-bytes-long";
  const tokenA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  // Unconfigured gateway -> 503 (never fake 200)
  const appNoGw = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
  });
  const unconf = await appNoGw.fetch(
    new Request("https://api.test/api/agents/agent1_chatbot/invoke", {
      method: "POST",
      headers: { authorization: `Bearer ${tokenA}`, "content-type": "application/json" },
      body: JSON.stringify({ company_id: 999, input: { message: "spoof test" } }),
    }),
    { DB: seedDb() }
  );
  assert.equal(unconf.status, 503);

  // Configured gateway forwards verified companyId=1 (NEVER spoofed 999!) with HMAC headers
  let capturedBody = null;
  let capturedHeaders = null;
  const gw = createAgentGatewayClient({
    gatewayBaseUrl: "https://internal-gateway.local",
    hmacSecret: "hmac-secret-key-at-least-32-bytes-long",
    keyId: "k2",
    async fetchFn(_url, init) {
      capturedBody = JSON.parse(new TextDecoder().decode(init.body));
      capturedHeaders = init.headers;
      return new Response(JSON.stringify({ ok: true, agent: "agent1_chatbot" }), { status: 200 });
    },
  });
  const appWithGw = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
    agentGatewayClient: gw,
  });
  const okResp = await appWithGw.fetch(
    new Request("https://api.test/api/agents/agent1_chatbot/invoke", {
      method: "POST",
      headers: { authorization: `Bearer ${tokenA}`, "content-type": "application/json" },
      body: JSON.stringify({ company_id: 999, input: { message: "hello" } }),
    }),
    { DB: seedDb() }
  );
  assert.equal(okResp.status, 200);
  assert.equal(capturedBody.company_id, 1);
  assert.equal(capturedHeaders["x-tasktune-tenant-id"], "1");
  assert.equal(capturedHeaders["x-tasktune-key-id"], "k2");
  assert.match(capturedHeaders["x-tasktune-signature"], /^[0-9a-f]{64}$/);

  // ES-10 Quota Guard thresholds
  assert.equal(evaluateQuotaDecision({ used: 50, limit: 100 }).action, "allow");
  assert.equal(evaluateQuotaDecision({ used: 72, limit: 100 }).warningHeader, "quota-warn-70");
  assert.equal(evaluateQuotaDecision({ used: 86, limit: 100, isCritical: false }).action, "shed");
  assert.equal(evaluateQuotaDecision({ used: 86, limit: 100, isCritical: true }).action, "allow");
  const rej = evaluateQuotaDecision({ used: 96, limit: 100, isCritical: true });
  assert.equal(rej.action, "reject");
  assert.equal(rej.status, 503);
});
