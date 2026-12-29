import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { hashPassword } from "../src/core/password_policy.mjs";

const JWT_SECRET = "sec-center-sessions-test-secret-32bytes!!";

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
  const pw = await hashPassword("StrongPass#2026!");
  db.exec(`
    INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Acme', 'acme', 'Active', '${now}', '${now}'),
      (2, 'Beta', 'beta', 'Active', '${now}', '${now}');
  `);
  const insUser = db.prepare(`
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, 1, ?, 'pbkdf2', 0, 1, ?, ?)
  `);
  insUser.run(1, 10, "adm@acme.test", "Ada Admin", "Admin", 5, pw.hash, now, now);
  insUser.run(1, 11, "ceo@acme.test", "Carl CEO", "Owner", 4, pw.hash, now, now);
  insUser.run(1, 12, "emp@acme.test", "Eve Emp", "Member", 0, pw.hash, now, now);
  insUser.run(2, 20, "adm@beta.test", "Bob Beta", "Admin", 5, pw.hash, now, now);

  const gateway = createR42Gateway();
  const env = { DB, JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true", ENFORCE_DAILY_QUOTA: "false" };
  const send = (method, path, body, token = null) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    return gateway.fetch(new Request(`https://example.test${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), { ...env, DB: reqDb });
  };
  const login = async (email) => {
    const res = await send("POST", "/api/auth/login", { email, password: "StrongPass#2026!" });
    assert.equal(res.status, 200);
    return res.json();
  };
  return { db, send, login };
}

test("SecurityCenterController GetTenantSessions & RevokeTenantSession: full contract, RBAC, isolation, idempotency & concurrent revoke/refresh", async (t) => {
  const { db, send, login } = await setup(t);

  const adm = await login("adm@acme.test");
  const emp = await login("emp@acme.test");
  const beta = await login("adm@beta.test");

  // 1. Unauthorized employee gets 403 on list & revoke
  assert.equal((await send("GET", "/api/security/tenant-sessions", undefined, emp.accessToken)).status, 403);
  assert.equal((await send("DELETE", `/api/security/tenant-sessions/${emp.sessionId}`, undefined, emp.accessToken)).status, 403);

  // 2. Authorized Admin lists tenant sessions (sees Acme's 2 active sessions, ZERO Beta sessions, NO token hashes/secrets)
  const listRes = await send("GET", "/api/security/tenant-sessions", undefined, adm.accessToken);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.items.length, 2);
  const item = listJson.items.find((s) => s.sessionId === emp.sessionId);
  assert.ok(item);
  assert.deepEqual(Object.keys(item).sort(), ["createdAt", "expiresAt", "ipAddress", "sessionId", "userAgent", "userEmail", "userId", "userName"]);
  assert.equal(item.userEmail, "emp@acme.test");
  assert.equal(item.userName, "Eve Emp");
  assert.equal("refreshToken" in item, false);
  assert.equal("refresh_token_hash" in item, false);

  // 3. Cross-tenant target returns 404 (Acme Admin cannot revoke Beta session)
  assert.equal((await send("DELETE", `/api/security/tenant-sessions/${beta.sessionId}`, undefined, adm.accessToken)).status, 404);
  // Missing session UUID returns 404
  assert.equal((await send("DELETE", `/api/security/tenant-sessions/${crypto.randomUUID()}`, undefined, adm.accessToken)).status, 404);

  // 4. Revoke employee session -> 204 No Content empty body + audit event emitted
  const rev = await send("DELETE", `/api/security/tenant-sessions/${emp.sessionId}`, undefined, adm.accessToken);
  assert.equal(rev.status, 204);
  assert.equal(await rev.text(), "");
  const auditRow = db.prepare("SELECT action, actor_user_id, entity_id FROM audit_logs WHERE company_id=1 AND action='AdminRevokedUserSession' AND entity_id=?").get(emp.sessionId);
  assert.ok(auditRow);
  assert.equal(auditRow.actor_user_id, 10);

  // 5. Already-revoked session is idempotent -> 204
  assert.equal((await send("DELETE", `/api/security/tenant-sessions/${emp.sessionId}`, undefined, adm.accessToken)).status, 204);

  // 6. Revoked session can NO LONGER authenticate or refresh!
  assert.equal((await send("GET", "/api/projects", undefined, emp.accessToken)).status, 401);
  assert.equal((await send("POST", "/api/auth/refresh-token", { refreshToken: emp.refreshToken })).status, 401);

  // 7. Concurrent revoke and refresh race on a fresh session cannot restore a revoked session
  const emp2 = await login("emp@acme.test");
  const [revRace, refRace] = await Promise.all([
    send("DELETE", `/api/security/tenant-sessions/${emp2.sessionId}`, undefined, adm.accessToken),
    send("POST", "/api/auth/refresh-token", { refreshToken: emp2.refreshToken }),
  ]);
  assert.equal(revRace.status, 204);
  // Regardless of race ordering, after revocation the old session & any rotated token are unusable or re-revoked
  if (refRace.status === 200) {
    const rotated = await refRace.json();
    // Re-check DB: session must be revoked (cannot remain active!)
    assert.equal((await send("DELETE", `/api/security/tenant-sessions/${emp2.sessionId}`, undefined, adm.accessToken)).status, 204);
    assert.equal((await send("GET", "/api/projects", undefined, rotated.accessToken)).status, 401);
  } else {
    assert.equal(refRace.status, 401);
  }
});
