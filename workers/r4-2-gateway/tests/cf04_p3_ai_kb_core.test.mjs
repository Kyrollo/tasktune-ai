import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { encryptByokSecret, decryptByokSecret, rotateByokCiphertext } from "../src/core/byok_crypto.mjs";

const JWT_SECRET = crypto.randomUUID();
const BYOK_KEY_1 = "test-byok-master-key-v1-32bytes-minimum!!";
const BYOK_KEY_2 = "test-byok-master-key-v2-rotated-32bytes!!";
const jwt = new WebCryptoJwtService(JWT_SECRET);

async function setup(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = "2026-12-29T18:00:00.000Z";
  db.exec(`
    INSERT INTO companies(id, name, slug, created_at, updated_at) VALUES
      (1, 'Acme', 'acme', '${now}', '${now}'),
      (2, 'Other', 'other', '${now}', '${now}');
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 10, 'adm@acme.test', 'Ada Admin', 'Admin', 5, 1, 'fixture', '${now}', '${now}'),
      (1, 11, 'mgr@acme.test', 'Ben Mgr', 'Manager', 2, 1, 'fixture', '${now}', '${now}'),
      (1, 12, 'emp@acme.test', 'Eve Emp', 'Member', 0, 1, 'fixture', '${now}', '${now}'),
      (2, 20, 'adm@other.test', 'Other Adm', 'Admin', 5, 1, 'fixture', '${now}', '${now}');
    INSERT INTO projects(company_id, id, name, status, created_at, updated_at) VALUES
      (1, 1, 'Apollo Project', 'Active', '${now}', '${now}');
    INSERT INTO tasks(company_id, id, project_id, title, assignee_user_id, status, priority, version, created_at, updated_at) VALUES
      (1, 101, 1, 'Apollo Launch', 12, 'InProgress', 'High', 1, '${now}', '${now}');
  `);
  const gateway = createR42Gateway();
  for (const [sid, uid, cid] of [["adm", 10, 1], ["mgr", 11, 1], ["emp", 12, 1], ["oth", 20, 2]]) {
    await gateway.deps.sessionManager.create({ sessionId: sid, userId: uid, companyId: cid });
  }
  const tokens = {
    adm: await jwt.issue({ sub: 10, companyId: 1, role: "Admin", sid: "adm" }),
    mgr: await jwt.issue({ sub: 11, companyId: 1, role: "Manager", sid: "mgr" }),
    emp: await jwt.issue({ sub: 12, companyId: 1, role: "Employee", sid: "emp" }),
    oth: await jwt.issue({ sub: 20, companyId: 2, role: "Admin", sid: "oth" }),
  };
  const env = {
    DB,
    JWT_SECRET,
    ENFORCE_DAILY_QUOTA: "false",
    BYOK_KEYRING_JSON: JSON.stringify({ k1: BYOK_KEY_1, k2: BYOK_KEY_2 }),
    BYOK_ACTIVE_KEY_ID: "k1",
  };
  const send = (method, path, token, body) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    return gateway.fetch(new Request(`https://example.test${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), { ...env, DB: reqDb }).then((resp) => {
      assert.ok(reqDb.queriesUsed <= 50, `Query budget exceeded: ${reqDb.queriesUsed}`);
      return resp;
    });
  };
  return { db, send, tokens };
}

test("CF-04 P3 BYOK AES-256-GCM crypto: unique IV, AAD tenant/agent binding, tamper & wrong-key rejection, key rotation", async () => {
  const keyring = { k1: BYOK_KEY_1, k2: BYOK_KEY_2 };
  const secret = "sk-test-byok-secret-value-999999";
  const ct1 = await encryptByokSecret(secret, { companyId: 1, agentKey: "agent1", provider: "openai", keyring, keyId: "k1" });
  const ct2 = await encryptByokSecret(secret, { companyId: 1, agentKey: "agent1", provider: "openai", keyring, keyId: "k1" });
  assert.notEqual(ct1, ct2, "Repeated encryption must produce unique random IVs");
  assert.ok(ct1.startsWith("enc:v1:k1:"));
  assert.equal(ct1.includes(secret), false);

  // Round-trip
  assert.equal(await decryptByokSecret(ct1, { companyId: 1, agentKey: "agent1", provider: "openai", keyring }), secret);

  // Wrong tenant AAD rejected
  await assert.rejects(() => decryptByokSecret(ct1, { companyId: 2, agentKey: "agent1", provider: "openai", keyring }));
  // Wrong agent/provider AAD rejected
  await assert.rejects(() => decryptByokSecret(ct1, { companyId: 1, agentKey: "agent2", provider: "openai", keyring }));
  await assert.rejects(() => decryptByokSecret(ct1, { companyId: 1, agentKey: "agent1", provider: "groq", keyring }));
  // Wrong key rejected
  await assert.rejects(() => decryptByokSecret(ct1, { companyId: 1, agentKey: "agent1", provider: "openai", keyring: { k1: BYOK_KEY_2 } }));
  // Tampered ciphertext rejected
  const parts = ct1.split(":");
  const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}:AAAA${parts[4].slice(4)}`;
  await assert.rejects(() => decryptByokSecret(tampered, { companyId: 1, agentKey: "agent1", provider: "openai", keyring }));

  // Key rotation k1 -> k2
  const rotated = await rotateByokCiphertext(ct1, { companyId: 1, agentKey: "agent1", provider: "openai", keyring, targetKeyId: "k2" });
  assert.ok(rotated.startsWith("enc:v1:k2:"));
  assert.equal(await decryptByokSecret(rotated, { companyId: 1, agentKey: "agent1", provider: "openai", keyring }), secret);
});

test("CF-04 P3 AIConfigController & KnowledgeBaseController: BYOK never leaks plaintext, KB tenant isolation & lexical search", async (t) => {
  const { db, send, tokens } = await setup(t);

  // SSRF blocked on localhost custom baseUrl
  assert.equal((await send("POST", "/api/ai/models/discover", tokens.adm, { provider: "custom", baseUrl: "http://127.0.0.1:11434" })).status, 400);
  const disc = await (await send("POST", "/api/ai/models/discover", tokens.adm, { provider: "openai" })).json();
  assert.ok(disc.models.includes("gpt-4o-mini"));

  // Save AI config with plaintext apiKey -> stored encrypted in D1, masked on GET
  const rawSecret = "sk-live-never-persist-in-plaintext-12345";
  const putCfg = await send("PUT", "/api/ai/config", tokens.adm, {
    agentKey: "agent1_chatbot",
    provider: "openai",
    model: "gpt-4o-mini",
    apiKey: rawSecret,
  });
  assert.equal(putCfg.status, 200);
  const stored = db.prepare("SELECT encrypted_api_key FROM ai_configurations WHERE company_id=1 AND agent_key='agent1_chatbot'").get();
  assert.ok(stored.encrypted_api_key.startsWith("enc:v1:k1:"));
  assert.equal(stored.encrypted_api_key.includes(rawSecret), false);
  const getCfgText = await (await send("GET", "/api/ai/config", tokens.adm)).text();
  assert.equal(getCfgText.includes(rawSecret), false);
  assert.equal(getCfgText.includes(stored.encrypted_api_key), false);
  assert.equal((await send("GET", "/api/ai/logs", tokens.adm)).status, 200);

  // Knowledge Base CRUD + tenant isolation + lexical query (explicit Employee read grant — fail-closed default!)
  const colRes = await send("POST", "/api/knowledge/collections", tokens.adm, { name: "Security SOPs", description: "Policies", grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }] });
  assert.equal(colRes.status, 201);
  const col = await colRes.json();
  const docRes = await send("POST", `/api/knowledge/collections/${col.collectionId}/documents`, tokens.adm, {
    title: "Incident Escalation",
    content: "All Sev1 incidents must be escalated to the on-call SRE within 15 minutes.",
  });
  assert.equal(docRes.status, 201);
  const doc = await docRes.json();

  // Tenant 1 finds it; Tenant 2 gets 0 results & 404 on Tenant 1 collection
  const q1 = await (await send("POST", "/api/knowledge/query", tokens.emp, { query: "Sev1 escalated SRE" })).json();
  assert.equal(q1.results.length, 1);
  assert.equal(q1.results[0].chunkId, doc.documentId);
  const q2 = await (await send("POST", "/api/knowledge/query", tokens.oth, { query: "Sev1 escalated SRE" })).json();
  assert.equal(q2.results.length, 0);
  assert.equal((await send("GET", `/api/knowledge/collections/${col.collectionId}/documents`, tokens.oth)).status, 404);
  assert.equal((await send("DELETE", `/api/knowledge/documents/${doc.documentId}`, tokens.adm)).status, 204);
  assert.equal((await send("DELETE", `/api/knowledge/collections/${col.collectionId}`, tokens.adm)).status, 204);
});

test("CF-04 P3 RolePermissions, ReportingLines, Dashboards, Search, SecurityCenter & Chatbot", async (t) => {
  const { send, tokens } = await setup(t);

  // RolePermissions
  assert.equal((await send("PUT", "/api/role-permissions", tokens.adm, {
    permissions: [{ roleId: 0, resource: "tasks", action: "read", canPerform: true }],
  })).status, 200);
  assert.equal((await (await send("GET", "/api/role-permissions/me", tokens.emp)).json()).items.length, 1);

  // ReportingLines
  const rl = await (await send("POST", "/api/reporting-lines", tokens.adm, { employeeUserId: 12, managerUserId: 11 })).json();
  assert.equal((await (await send("GET", "/api/reporting-lines/users/12", tokens.emp)).json()).items.length, 1);
  assert.equal((await send("POST", `/api/reporting-lines/${rl.reportingLineId}/close`, tokens.adm, { effectiveTo: "2026-12-31" })).status, 200);

  // Dashboards & Search
  assert.equal((await send("GET", "/api/dashboards/admin", tokens.emp)).status, 403);
  const dash = await (await send("GET", "/api/dashboards/admin", tokens.adm)).json();
  assert.equal(dash.totalProjects, 1);
  assert.equal(dash.totalTasks, 1);
  const srch = await (await send("GET", "/api/search?q=Apollo", tokens.emp)).json();
  assert.equal(srch.projects.length, 1);
  assert.equal(srch.tasks.length, 1);

  // SecurityCenter
  const blk = await (await send("POST", "/api/security/blocks", tokens.adm, { targetType: "ip", targetValue: "203.0.113.5", reason: "Abuse" })).json();
  assert.equal((await (await send("GET", "/api/security/overview", tokens.adm)).json()).activeBlocks, 1);
  assert.equal((await send("DELETE", `/api/security/blocks/${blk.blockId}`, tokens.adm)).status, 204);
  assert.equal((await (await send("POST", "/api/security/verify-chain", tokens.adm, {})).json()).verified, true);

  // Chatbot
  const th = await (await send("POST", "/api/chatbot/threads", tokens.emp, { title: "Help" })).json();
  assert.equal((await (await send("GET", `/api/chatbot/threads/${th.threadId}`, tokens.emp)).json()).title, "Help");
  assert.equal((await send("GET", `/api/chatbot/threads/${th.threadId}`, tokens.oth)).status, 404);
  assert.equal((await send("POST", `/api/chatbot/threads/${th.threadId}/messages`, tokens.emp, { content: "hi" })).status, 503);
});
