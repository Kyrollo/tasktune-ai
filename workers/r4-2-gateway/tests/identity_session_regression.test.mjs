// Runs the gateway as deployed (no injected doubles).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { hashPassword, sha256Hex } from "../src/core/password_policy.mjs";

function setup(t) {
  const DB = new LocalD1ContractAdapter();
  t.after(() => DB.rawDb.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const n of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) DB.rawDb.exec(readFileSync(new URL(n, base), "utf8"));
  }
  const env = { DB, JWT_SECRET: "regression-secret-at-least-32-bytes-long!!", ENABLE_PERSISTENT_AUTH: "true", TURNSTILE_MODE: "disabled" };
  const send = async (method, path, body, token, gw = createR42Gateway()) => {
    DB.resetInvocationCounter();
    const res = await gw.fetch(new Request(`https://x.test${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env);
    return { status: res.status, json: await res.json() };
  };
  const register = (companyName, email, password) => send("POST", "/api/onboarding/workspaces", { companyName, email, password, firstName: "A", lastName: "B" });
  return { DB, send, register };
}

test("knowing an email does not give access to that person's company", async (t) => {
  const { send, register } = setup(t);
  const victim = await register("Victim", "ceo@v.test", "VictimPassword#2026!");
  assert.equal(victim.status, 201);
  assert.equal((await register("Evil", "ceo@v.test", "AttackerPassword#2026!")).status, 409);
  // the real owner can still open a second company and switch
  const second = await register("Second", "ceo@v.test", "VictimPassword#2026!");
  assert.equal(second.status, 201);
  const sw = await send("POST", "/api/auth/switch-workspace", { companyId: victim.json.companyId }, second.json.accessToken);
  assert.equal(sw.status, 200);
});

test("a session works on a fresh instance and stops when revoked", async (t) => {
  const { DB, send, register } = setup(t);
  const { json } = await register("Acme", "o@a.test", "OwnerPassword#2026!");
  assert.equal((await send("GET", "/api/projects", null, json.accessToken)).status, 200);
  DB.rawDb.exec("UPDATE user_sessions SET revoked_at = '2026-01-01T00:00:00Z'");
  assert.equal((await send("GET", "/api/projects", null, json.accessToken)).status, 401);
});

test("login reaches each of a person's companies and no other", async (t) => {
  const { send, register } = setup(t);
  const a = await register("One", "p@x.test", "PersonPassword#2026!");
  const b = await register("Two", "p@x.test", "PersonPassword#2026!");
  const other = await register("Other", "q@x.test", "OtherPassword#2026!");
  const login = (companyId, password = "PersonPassword#2026!") => send("POST", "/api/auth/login", { email: "p@x.test", password, companyId });
  for (const id of [a.json.companyId, b.json.companyId]) assert.equal((await login(id)).json.user.companyId, id);
  assert.equal((await login(other.json.companyId)).status, 401);
  assert.equal((await login(undefined, "WrongPassword#2026!")).status, 401);
});

test("unlinked legacy user email cannot be claimed without proving password ownership", async (t) => {
  const { DB, send, register } = setup(t);
  const legacyEmail = "legacy.owner@v.test";
  const legacyPw = "LegacyOwnerPass#2026!";
  const { hash, algo } = await hashPassword(legacyPw);
  const ts = "2026-12-30T00:00:00.000Z";

  // Seed legacy company + active user WITHOUT any identities or tenant_memberships rows
  DB.rawDb.exec(
    `INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (501, 'LegacyCo', 'legacy-co', 'Active', '${ts}', '${ts}');
     INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
     VALUES (501, 1, '${legacyEmail}', 'Legacy Owner', 'Admin', 5, 1, '${hash}', '${algo}', 0, 1, '${ts}', '${ts}');`,
  );

  // Seed an active company + pending invitation targeting the legacy unlinked email
  const invToken = "legacy-inv-token-123456";
  const invHash = await sha256Hex(invToken);
  const exp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  DB.rawDb.exec(
    `INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (502, 'InviterCo', 'inviter-co', 'Active', '${ts}', '${ts}');
     INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, updated_at) VALUES (502, 'active', 'Ready', 1, 1, '${ts}');
     INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
     VALUES (502, 1, 'inviter@inviter.test', 'Inviter Admin', 'Admin', 5, 1, '${hash}', '${algo}', 0, 1, '${ts}', '${ts}');
     INSERT INTO user_invitations (company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at)
     VALUES (502, 1, '${legacyEmail}', 0, '${invHash}', 1, '${exp}', '${ts}');`,
  );

  // 1. Onboarding with wrong password fails 409 IDENTITY_PROOF_REQUIRED and creates NO identity row
  const badOnb = await register("HijackCo", legacyEmail, "AttackerPass#2026!");
  assert.equal(badOnb.status, 409);
  assert.equal(badOnb.json.error, "IDENTITY_PROOF_REQUIRED");
  assert.equal(DB.rawDb.prepare("SELECT COUNT(*) AS n FROM identities WHERE lower(email) = ?").get(legacyEmail).n, 0);

  // 2. Register endpoint rejects existing legacy users row with 409 EMAIL_EXISTS
  const badReg = await send("POST", "/api/auth/register", {
    companyName: "HijackReg",
    email: legacyEmail,
    firstName: "A",
    lastName: "B",
    password: "AttackerPass#2026!",
  });
  assert.equal(badReg.status, 409);
  assert.equal(badReg.json.error, "EMAIL_EXISTS");

  // 3. Invitation accept with wrong password fails 409 and does NOT consume the invitation
  const badInv = await send("POST", "/api/users/invitations/accept", {
    token: invToken,
    firstName: "Eve",
    lastName: "Attacker",
    password: "AttackerPass#2026!",
  });
  assert.equal(badInv.status, 409);
  assert.equal(badInv.json.error, "IDENTITY_PROOF_REQUIRED");
  const invAfter = DB.rawDb.prepare("SELECT consumed_at FROM user_invitations WHERE company_id = 502 AND id = 1").get();
  assert.equal(invAfter.consumed_at, null);

  // 4. Legitimate legacy owner proving real password succeeds via onboarding
  const goodOnb = await register("LegacyCoTwo", legacyEmail, legacyPw);
  assert.equal(goodOnb.status, 201);
  assert.equal(DB.rawDb.prepare("SELECT COUNT(*) AS n FROM identities WHERE lower(email) = ?").get(legacyEmail).n, 1);
});

test("inactive legacy user cannot be claimed even with matching password", async (t) => {
  const { DB, register } = setup(t);
  const inactiveEmail = "inactive.legacy@v.test";
  const pw = "InactiveLegacyPass#2026!";
  const { hash, algo } = await hashPassword(pw);
  const ts = "2026-12-30T00:00:00.000Z";

  DB.rawDb.exec(
    `INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (601, 'LegacyInactiveCo', 'legacy-inactive', 'Active', '${ts}', '${ts}');
     INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
     VALUES (601, 1, '${inactiveEmail}', 'Inactive Legacy', 'Member', 0, 0, '${hash}', '${algo}', 0, 1, '${ts}', '${ts}');`,
  );

  const res = await register("ClaimInactive", inactiveEmail, pw);
  assert.equal(res.status, 409);
  assert.equal(res.json.error, "IDENTITY_PROOF_REQUIRED");
  assert.equal(DB.rawDb.prepare("SELECT COUNT(*) AS n FROM identities WHERE lower(email) = ?").get(inactiveEmail).n, 0);
});

test("suspended linked identity is rejected with 403 while active multi-company identity continues working", async (t) => {
  const { DB, send, register } = setup(t);
  const active = await register("ActiveOne", "multi@v.test", "MultiPass#2026!");
  assert.equal(active.status, 201);
  assert.equal((await register("ActiveBadPw", "multi@v.test", "WrongMultiPass#2026!")).status, 409);
  const second = await register("ActiveTwo", "multi@v.test", "MultiPass#2026!");
  assert.equal(second.status, 201);
  const sw = await send("POST", "/api/auth/switch-workspace", { companyId: active.json.companyId }, second.json.accessToken);
  assert.equal(sw.status, 200);

  // Suspend the linked identity
  DB.rawDb.prepare("UPDATE identities SET status = 'Suspended' WHERE lower(email) = ?").run("multi@v.test");
  const blocked = await register("ActiveThree", "multi@v.test", "MultiPass#2026!");
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error, "IDENTITY_INACTIVE");
});
