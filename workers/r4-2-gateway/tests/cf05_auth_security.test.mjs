import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { computeBcryptHash } from "../../es2-feasibility/src/bcrypt_pure.mjs";
import { generateTotpCode } from "../src/core/totp_mfa.mjs";

const JWT_SECRET = "cf05-auth-test-jwt-secret-32-bytes-minimum!!";
const MFA_ENC_KEY = "cf05-mfa-encryption-test-key-32bytes!!";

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
  const gateway = createR42Gateway();
  const env = {
    DB,
    JWT_SECRET,
    MFA_ENC_KEY,
    ENABLE_PERSISTENT_AUTH: "true",
    RETURN_TEST_RESET_TOKEN: "true",
    ENFORCE_DAILY_QUOTA: "false",
  };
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
  return { db, send };
}

test("CF-05 Auth: register, login, generic errors, refresh rotation, concurrent race, reuse family revocation, logout", async (t) => {
  const { db, send } = await setup(t);

  // Weak password rejected
  assert.equal((await send("POST", "/api/auth/register", { companyName: "Acme", email: "a@acme.test", password: "short", firstName: "Ada", lastName: "Admin" })).status, 400);

  // Register -> 201
  const reg = await send("POST", "/api/auth/register", {
    companyName: "Acme",
    email: "ada@acme.test",
    password: "StrongPassword#2026!",
    firstName: "Ada",
    lastName: "Admin",
  });
  assert.equal(reg.status, 201);
  const regJson = await reg.json();
  assert.ok(regJson.accessToken);
  assert.ok(regJson.refreshToken);

  // Duplicate email -> 409
  assert.equal((await send("POST", "/api/auth/register", {
    companyName: "Acme2", email: "ada@acme.test", password: "StrongPassword#2026!", firstName: "Ada", lastName: "Dup",
  })).status, 409);

  // Wrong password & unknown user return identical 401 INVALID_CREDENTIALS
  const badPw = await send("POST", "/api/auth/login", { email: "ada@acme.test", password: "WrongPassword#2026!" });
  const badUsr = await send("POST", "/api/auth/login", { email: "nobody@acme.test", password: "WrongPassword#2026!" });
  assert.equal(badPw.status, 401);
  assert.equal(badUsr.status, 401);
  assert.equal((await badPw.json()).error, (await badUsr.json()).error);

  // Valid login -> 200
  const loginRes = await send("POST", "/api/auth/login", { email: "ada@acme.test", password: "StrongPassword#2026!" });
  assert.equal(loginRes.status, 200);
  const login = await loginRes.json();

  // Concurrent refresh race: exactly ONE succeeds (200), the other fails (401)
  const [r1, r2] = await Promise.all([
    send("POST", "/api/auth/refresh-token", { refreshToken: login.refreshToken }),
    send("POST", "/api/auth/refresh-token", { refreshToken: login.refreshToken }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 401]);
  const rotated = r1.status === 200 ? await r1.json() : await r2.json();

  // Refresh REUSE DETECTION: reusing the already-rotated old token revokes the entire family (including the new token!)
  const reuse = await send("POST", "/api/auth/refresh-token", { refreshToken: login.refreshToken });
  assert.equal(reuse.status, 401);
  assert.equal((await reuse.json()).error, "REFRESH_TOKEN_REUSE_DETECTED");
  // Even the newly rotated token in the same family is now revoked!
  assert.equal((await send("POST", "/api/auth/refresh-token", { refreshToken: rotated.refreshToken })).status, 401);

  // Sessions list & logout
  const sessList = await (await send("GET", "/api/auth/sessions", undefined, regJson.accessToken)).json();
  assert.ok(sessList.items.length >= 1);
  assert.equal((await send("POST", "/api/auth/logout", {}, regJson.accessToken)).status, 200);
  assert.equal((await send("GET", "/api/auth/sessions", undefined, regJson.accessToken)).status, 401);

  // Brute-force lockout after 5 failed attempts -> 429
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await send("POST", "/api/auth/login", { email: "ada@acme.test", password: "BadPassword#999!" })).status, 401);
  }
  assert.equal((await send("POST", "/api/auth/login", { email: "ada@acme.test", password: "StrongPassword#2026!" })).status, 429);
  db.prepare("DELETE FROM auth_lockout_state").run();
});

test("CF-05 Auth: legacy BCrypt verification + progressive rehash, TOTP MFA + replay block + single-use recovery codes, password reset", async (t) => {
  const { db, send } = await setup(t);

  // Seed a legacy BCrypt user (cost 4 in unit test for speed; verifies BCrypt path & progressive rehash to PBKDF2!)
  const now = "2026-12-29T18:00:00.000Z";
  const legacyHash = computeBcryptHash("LegacyPass#2026!", "$2b$04$abcdefghijklmnopqrstuu");
  db.exec(`INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES(1, 'LegacyCo', 'legacy', 'Active', '${now}', '${now}')`);
  db.prepare(`INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
              VALUES(1, 1, 'leg@legacy.test', 'Leo Legacy', 'Admin', 5, 1, ?, 'bcrypt', 0, 1, ?, ?)`).run(legacyHash, now, now);

  // Login with legacy BCrypt -> succeeds & progressively rehashes to pbkdf2_sha256$100000$
  const legLogin = await (await send("POST", "/api/auth/login", { email: "leg@legacy.test", password: "LegacyPass#2026!" })).json();
  assert.equal(legLogin.rehashed, true);
  const upgradedRow = db.prepare("SELECT password_hash, password_algo FROM users WHERE company_id=1 AND id=1").get();
  assert.ok(upgradedRow.password_hash.startsWith("pbkdf2_sha256$100000$"));
  assert.equal(upgradedRow.password_algo, "pbkdf2");

  // MFA setup -> secret encrypted at rest, never exposed in /status
  const setupRes = await (await send("POST", "/api/auth/mfa/setup", {}, legLogin.accessToken)).json();
  assert.ok(setupRes.secret && setupRes.recoveryCodes.length === 8);
  const mfaRow = db.prepare("SELECT secret_encrypted FROM user_mfa_settings WHERE company_id=1 AND user_id=1").get();
  assert.ok(mfaRow.secret_encrypted.startsWith("enc:v1:"));
  assert.equal(mfaRow.secret_encrypted.includes(setupRes.secret), false);

  // Enable MFA with valid TOTP code
  const currentStep = Math.floor(Date.now() / 30000);
  const code = await generateTotpCode(setupRes.secret, currentStep);
  assert.equal((await send("POST", "/api/auth/mfa/enable", { code }, legLogin.accessToken)).status, 200);
  const st = await (await send("GET", "/api/auth/mfa/status", undefined, legLogin.accessToken)).json();
  assert.equal(st.enabled, true);
  assert.equal("secret" in st, false);

  // Login without MFA code -> 202 mfaRequired
  const needMfa = await send("POST", "/api/auth/login", { email: "leg@legacy.test", password: "LegacyPass#2026!" });
  assert.equal(needMfa.status, 202);
  assert.equal((await needMfa.json()).mfaRequired, true);

  // Replaying the SAME TOTP step used during enable -> rejected 401!
  assert.equal((await send("POST", "/api/auth/login", { email: "leg@legacy.test", password: "LegacyPass#2026!", mfaCode: code })).status, 401);

  // Recovery code works EXACTLY ONCE (concurrent race yields [200, 401])
  const recCode = setupRes.recoveryCodes[0];
  const [rc1, rc2] = await Promise.all([
    send("POST", "/api/auth/login", { email: "leg@legacy.test", password: "LegacyPass#2026!", recoveryCode: recCode }),
    send("POST", "/api/auth/login", { email: "leg@legacy.test", password: "LegacyPass#2026!", recoveryCode: recCode }),
  ]);
  assert.deepEqual([rc1.status, rc2.status].sort((a, b) => a - b), [200, 401]);

  // Forgot password: unknown email returns identical 202; known email queues reset token
  const fpUnknown = await send("POST", "/api/auth/forgot-password", { email: "missing@legacy.test" });
  const fpKnown = await send("POST", "/api/auth/forgot-password", { email: "leg@legacy.test" });
  assert.equal(fpUnknown.status, 202);
  assert.equal(fpKnown.status, 202);
  const fpKnownJson = await fpKnown.json();
  assert.ok(fpKnownJson._testResetToken);

  // Reset password -> succeeds once, revokes all active sessions, second use fails 400
  const rst = await send("POST", "/api/auth/reset-password", { token: fpKnownJson._testResetToken, newPassword: "BrandNewPassword#2026!" });
  assert.equal(rst.status, 200);
  assert.equal((await send("POST", "/api/auth/reset-password", { token: fpKnownJson._testResetToken, newPassword: "AnotherPassword#2026!" })).status, 400);
  assert.equal((await send("GET", "/api/auth/sessions", undefined, legLogin.accessToken)).status, 401);

  // Login with new password + second recovery code succeeds!
  const postReset = await send("POST", "/api/auth/login", {
    email: "leg@legacy.test",
    password: "BrandNewPassword#2026!",
    recoveryCode: setupRes.recoveryCodes[1],
  });
  assert.equal(postReset.status, 200);
});
