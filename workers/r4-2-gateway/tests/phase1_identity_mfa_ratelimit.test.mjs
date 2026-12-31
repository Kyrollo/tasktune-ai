// Phase 1 — Email verification, membership-based multi-company login, cross-instance sessions,
// shared Durable Object rate limiting, platform-admin separate login + mandatory MFA + step-up,
// and security probes (IDOR, SQLi, XSS, cross-company isolation, fail-closed DO outage).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { AbuseLimiterDO } from "../src/core/abuse_limiter_do.mjs";
import { hashPassword, sha256Hex } from "../src/core/password_policy.mjs";
import { encryptByokSecret } from "../src/core/byok_crypto.mjs";
import { generateTotpCode, generateTotpSecret, generateRecoveryCodes } from "../src/core/totp_mfa.mjs";

const JWT_SECRET = "phase1-test-jwt-secret-minimum-32-bytes!!";
const MFA_ENC_KEY = "phase1-test-mfa-encryption-key-32-bytes!!";

function makeDoNamespace() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec: (q, ...p) => {
      if (!p.length && !/^\s*select/i.test(q)) {
        db.exec(q);
        return [];
      }
      return db.prepare(q).all(...p);
    },
  };
  const obj = new AbuseLimiterDO({ storage: { sql }, blockConcurrencyWhile: (f) => f() }, {});
  return {
    rawDb: db,
    ns: {
      idFromName: (n) => n,
      get: () => ({ fetch: (u, i) => obj.fetch(new Request(u, i)) }),
    },
  };
}

function setup(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  const doHolder = makeDoNamespace();
  t.after(() => {
    db.close();
    doHolder.rawDb.close();
  });

  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const n of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(n, base), "utf8"));
    }
  }

  const envBase = {
    ENVIRONMENT: "local",
    DB,
    ABUSE_LIMITER_DO: doHolder.ns,
    JWT_SECRET,
    MFA_ENC_KEY,
    ENABLE_PERSISTENT_AUTH: "true",
    TURNSTILE_MODE: "disabled",
    RETURN_TEST_VERIFICATION_TOKEN: "true",
    RETURN_TEST_RESET_TOKEN: "true",
    ENFORCE_DAILY_QUOTA: "false",
    ...extraEnv,
  };

  const makeSend = (gw = createR42Gateway()) => async (method, path, body, token = null, headers = {}, envOverride = {}) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    const res = await gw.fetch(
      new Request(`https://phase1.test${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ...envBase, DB: reqDb, ...envOverride },
    );
    let json = null;
    const text = await res.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text, headers: res.headers };
  };

  return { db, envBase, sendA: makeSend(), sendB: makeSend(), doHolder };
}

test("Phase 1: email verification lifecycle (register, onboarding, verify, expired, duplicate, concurrent, resend, require gate)", async (t) => {
  const { db, sendA, sendB } = setup(t, { REQUIRE_EMAIL_VERIFICATION: "true" });

  // Register via /api/auth/register -> unverified identity + token issued
  const reg = await sendA("POST", "/api/auth/register", {
    companyName: "Verify Co",
    email: "newuser@verify.test",
    password: "StrongPassword#2026!",
    firstName: "Nadia",
    lastName: "Verify",
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.json.emailVerified, false);
  assert.ok(reg.json._testVerificationToken);

  // Blocked from login while REQUIRE_EMAIL_VERIFICATION=true
  const blockedLogin = await sendB("POST", "/api/auth/login", {
    email: "newuser@verify.test",
    password: "StrongPassword#2026!",
  });
  assert.equal(blockedLogin.status, 403);
  assert.equal(blockedLogin.json.error, "EMAIL_NOT_VERIFIED");

  // Invalid token rejected
  assert.equal((await sendA("POST", "/api/auth/verify-email", { token: "non-existent-token" })).status, 400);

  // Empty token rejected
  assert.equal((await sendA("POST", "/api/auth/verify-email", { token: "" })).status, 400);

  // Concurrent double-verify: exactly one 200 and one 400
  const [v1, v2] = await Promise.all([
    sendA("POST", "/api/auth/verify-email", { token: reg.json._testVerificationToken }),
    sendB("POST", "/api/auth/verify-email", { token: reg.json._testVerificationToken }),
  ]);
  assert.deepEqual([v1.status, v2.status].sort(), [200, 400]);

  // Reusing already-consumed token -> 400
  assert.equal((await sendA("POST", "/api/auth/verify-email", { token: reg.json._testVerificationToken })).status, 400);

  // Login now succeeds and verification-status reports true
  const loginOk = await sendB("POST", "/api/auth/login", {
    email: "newuser@verify.test",
    password: "StrongPassword#2026!",
  });
  assert.equal(loginOk.status, 200);
  assert.equal(loginOk.json.user.emailVerified, true);
  const statusRes = await sendA("GET", "/api/auth/verification-status", undefined, loginOk.json.accessToken);
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.json.emailVerified, true);

  // Onboarding creates unverified identity; expired token fails; resend issues working token
  const onb = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Onb Verify Co",
    email: "onb@verify.test",
    password: "StrongPassword#2026!",
    firstName: "Omar",
    lastName: "Onb",
  });
  assert.equal(onb.status, 201);
  assert.equal(onb.json.emailVerified, false);

  // Expire token manually
  db.prepare("UPDATE account_security_tokens SET expires_at = '2025-01-01T00:00:00.000Z' WHERE email = 'onb@verify.test'").run();
  assert.equal((await sendA("POST", "/api/auth/verify-email", { token: onb.json._testVerificationToken })).status, 400);

  // Resend is user-enumeration resistant (same 202 message for missing and existing email)
  const resendMissing = await sendA("POST", "/api/auth/resend-verification", { email: "nobody@verify.test" });
  const resendExisting = await sendB("POST", "/api/auth/resend-verification", { email: "onb@verify.test" });
  assert.equal(resendMissing.status, 202);
  assert.equal(resendExisting.status, 202);
  assert.equal(resendMissing.json.message, resendExisting.json.message);
  assert.equal(resendMissing.json._testVerificationToken, undefined);
  assert.ok(resendExisting.json._testVerificationToken);

  // Resent token verifies cleanly
  assert.equal((await sendA("POST", "/api/auth/verify-email", { token: resendExisting.json._testVerificationToken })).status, 200);
});

test("Phase 1: multi-company login, takeover refusal, suspended membership & cross-instance sessions", async (t) => {
  const { db, sendA, sendB } = setup(t);

  const compA = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Company A",
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    firstName: "Maya",
    lastName: "Multi",
  });
  assert.equal(compA.status, 201);

  // Takeover attempt via /api/onboarding/workspaces -> 409
  assert.equal((await sendB("POST", "/api/onboarding/workspaces", {
    companyName: "Evil Co",
    email: "maya@multi.test",
    password: "WrongPassword#2026!",
    firstName: "Eve",
    lastName: "Evil",
  })).status, 409);

  // Takeover attempt via /api/auth/register -> 409
  assert.equal((await sendB("POST", "/api/auth/register", {
    companyName: "Evil Co 2",
    email: "maya@multi.test",
    password: "WrongPassword#2026!",
    firstName: "Eve",
    lastName: "Evil",
  })).status, 409);

  // Real owner creates second company
  const compB = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Company B",
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    firstName: "Maya",
    lastName: "Multi",
  });
  assert.equal(compB.status, 201);

  // Third unrelated company
  const compC = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Company C",
    email: "charlie@other.test",
    password: "CharliePassword#2026!",
    firstName: "Charlie",
    lastName: "Other",
  });
  assert.equal(compC.status, 201);

  // Takeover via invitation accept with wrong password -> 409
  const rawInv = "invite-takeover-token-2026";
  const invHash = await sha256Hex(rawInv);
  db.prepare(
    `INSERT INTO user_invitations (company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at)
     VALUES (?, 99, 'maya@multi.test', 2, ?, 1, '2028-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
  ).run(compC.json.companyId, invHash);
  assert.equal((await sendB("POST", "/api/users/invitations/accept", {
    token: rawInv,
    firstName: "Eve",
    lastName: "Evil",
    password: "WrongPassword#2026!",
  })).status, 409);

  // Invalid companyId input -> 400
  assert.equal((await sendA("POST", "/api/auth/login", {
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    companyId: -5,
  })).status, 400);

  // Login reaches A and B; wrong company C -> 401
  const loginA = await sendA("POST", "/api/auth/login", {
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    companyId: compA.json.companyId,
  });
  const loginB = await sendB("POST", "/api/auth/login", {
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    companyId: compB.json.companyId,
  });
  assert.equal(loginA.status, 200);
  assert.equal(loginA.json.user.companyId, compA.json.companyId);
  assert.equal(loginA.json.user.workspacesCount, 2);
  assert.equal(loginB.status, 200);
  assert.equal(loginB.json.user.companyId, compB.json.companyId);
  assert.equal((await sendA("POST", "/api/auth/login", {
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    companyId: compC.json.companyId,
  })).status, 401);

  // Cross-instance session: logged in on A -> works on B (/api/projects, /api/auth/sessions, /api/auth/mfa/status)
  assert.equal((await sendB("GET", "/api/projects", undefined, loginA.json.accessToken)).status, 200);
  assert.equal((await sendB("GET", "/api/auth/sessions", undefined, loginA.json.accessToken)).status, 200);
  assert.equal((await sendB("GET", "/api/auth/mfa/status", undefined, loginA.json.accessToken)).status, 200);

  // Logout on instance B -> immediately revokes on instance A (both data & auth endpoints)
  assert.equal((await sendB("POST", "/api/auth/logout", undefined, loginA.json.accessToken)).status, 200);
  assert.equal((await sendA("GET", "/api/projects", undefined, loginA.json.accessToken)).status, 401);
  assert.equal((await sendA("GET", "/api/auth/sessions", undefined, loginA.json.accessToken)).status, 401);

  // Suspend membership in A -> login to A denied, login to B still allowed
  db.prepare("UPDATE tenant_memberships SET status = 'Suspended' WHERE company_id = ? AND user_id = 1").run(compA.json.companyId);
  assert.equal((await sendA("POST", "/api/auth/login", {
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    companyId: compA.json.companyId,
  })).status, 401);
  assert.equal((await sendB("POST", "/api/auth/login", {
    email: "maya@multi.test",
    password: "MayaPassword#2026!",
    companyId: compB.json.companyId,
  })).status, 200);

  // IDOR session revocation across companies -> 404
  const charlieLogin = await sendA("POST", "/api/auth/login", {
    email: "charlie@other.test",
    password: "CharliePassword#2026!",
  });
  assert.equal((await sendB("DELETE", `/api/auth/sessions/${loginB.json.sessionId}`, undefined, charlieLogin.json.accessToken)).status, 404);
});

test("Phase 1: shared Durable Object rate limits across two instances + fail-closed DO outage", async (t) => {
  const { sendA, sendB } = setup(t, { RATE_LIMIT_ONBOARDING_MAX: "3", RATE_LIMIT_LOGIN_MAX: "4" });

  // Onboarding rate limit holds across alternating instances even with Turnstile disabled
  const onbStatuses = [];
  for (let i = 0; i < 5; i += 1) {
    const sender = i % 2 === 0 ? sendA : sendB;
    const r = await sender("POST", "/api/onboarding/workspaces", { companyName: "" }, null, { "cf-connecting-ip": "203.0.113.10" });
    onbStatuses.push(r.status);
  }
  assert.deepEqual(onbStatuses, [400, 400, 400, 429, 429]);

  // Login IP rate limit holds across alternating instances
  const loginStatuses = [];
  for (let i = 0; i < 6; i += 1) {
    const sender = i % 2 === 0 ? sendA : sendB;
    const r = await sender("POST", "/api/auth/login", { email: "nobody@test.local", password: "wrong" }, null, { "cf-connecting-ip": "203.0.113.11" });
    loginStatuses.push(r.status);
  }
  assert.deepEqual(loginStatuses, [401, 401, 401, 401, 429, 429]);

  // Contact form rate limit holds across alternating instances
  const contactStatuses = [];
  for (let i = 0; i < 8; i += 1) {
    const sender = i % 2 === 0 ? sendA : sendB;
    const r = await sender("POST", "/api/public/contact", { email: "u@example.test", message: "hello" }, null, { "cf-connecting-ip": "203.0.113.12" });
    contactStatuses.push(r.status);
  }
  assert.deepEqual(contactStatuses, [202, 202, 202, 202, 202, 202, 429, 429]);

  // Fail closed when DO throws or returns 500
  const brokenNs = {
    idFromName: (n) => n,
    get: () => ({ fetch: async () => { throw new Error("DO boom"); } }),
  };
  const outageRes = await sendA("POST", "/api/public/contact", { email: "u@example.test", message: "hi" }, null, {}, { ABUSE_LIMITER_DO: brokenNs });
  assert.equal(outageRes.status, 503);
  assert.equal(outageRes.json.error, "ABUSE_LIMITER_UNAVAILABLE");

  const status500Ns = {
    idFromName: (n) => n,
    get: () => ({ fetch: async () => new Response("fail", { status: 500 }) }),
  };
  const outage500 = await sendB("POST", "/api/auth/login", { email: "a@b.test", password: "pw" }, null, {}, { ABUSE_LIMITER_DO: status500Ns });
  assert.equal(outage500.status, 503);
  assert.equal(outage500.json.error, "ABUSE_LIMITER_UNAVAILABLE");

  // Staging forces Turnstile enforce even if TURNSTILE_MODE=disabled
  const stagingNoTs = await sendA("POST", "/api/onboarding/workspaces", { companyName: "NoTS", email: "x@y.test", password: "StrongPassword#2026!", firstName: "A", lastName: "B" }, null, { "cf-connecting-ip": "203.0.113.99" }, { ENVIRONMENT: "staging", TURNSTILE_MODE: "disabled" });
  assert.equal(stagingNoTs.status, 403);
});

test("Phase 1: platform admin separate login, mandatory MFA, replay block, recovery race, step-up & boundary isolation", async (t) => {
  const { db, sendA, sendB } = setup(t);

  const now = new Date().toISOString();
  const pw = await hashPassword("OperatorStrong#2026!");
  const secret = generateTotpSecret();
  const encrypted = await encryptByokSecret(secret, {
    companyId: 0,
    agentKey: "platform_mfa:1",
    provider: "totp",
    keyring: { mfa1: MFA_ENC_KEY },
    keyId: "mfa1",
  });
  const { plain: recoveryPlain, hashed: recoveryHashed } = await generateRecoveryCodes(4);

  const roSecret = generateTotpSecret();
  const roEnc = await encryptByokSecret(roSecret, {
    companyId: 0,
    agentKey: "platform_mfa:2",
    provider: "totp",
    keyring: { mfa1: MFA_ENC_KEY },
    keyId: "mfa1",
  });

  db.prepare(
    `INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, password_hash, password_algo, totp_secret_encrypted, recovery_codes_json, created_at, updated_at)
     VALUES (1, 'ops@tasktune.test', 'Ops Admin', 'PlatformSuperAdmin', 1, 1, ?, ?, ?, ?, ?, ?),
            (2, 'ro@tasktune.test', 'Read Only Ops', 'PlatformSupportReadOnly', 1, 1, ?, ?, ?, '[]', ?, ?)`,
  ).run(pw.hash, pw.algo, encrypted, JSON.stringify(recoveryHashed), now, now, pw.hash, pw.algo, roEnc, now, now);

  // Create a normal tenant user too
  const tenantWs = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Tenant Co",
    email: "admin@tenant.test",
    password: "TenantPassword#2026!",
    firstName: "Tina",
    lastName: "Admin",
  });
  assert.equal(tenantWs.status, 201);

  // Tenant token cannot access /api/platform/tenants
  assert.equal((await sendA("GET", "/api/platform/tenants", undefined, tenantWs.json.accessToken)).status, 403);

  // SQLi attempt in platform login email -> 401
  assert.equal((await sendA("POST", "/api/platform/auth/login", {
    email: "' OR 1=1 --",
    password: "OperatorStrong#2026!",
  })).status, 401);

  // Missing MFA -> 202 with NO accessToken
  const step1 = await sendA("POST", "/api/platform/auth/login", {
    email: "ops@tasktune.test",
    password: "OperatorStrong#2026!",
  });
  assert.equal(step1.status, 202);
  assert.equal(step1.json.mfaRequired, true);
  assert.equal(step1.json.accessToken, undefined);

  // Wrong TOTP -> 401
  assert.equal((await sendA("POST", "/api/platform/auth/login", {
    email: "ops@tasktune.test",
    password: "OperatorStrong#2026!",
    totpCode: "000000",
  })).status, 401);

  // Valid TOTP (step -1 so we still have current step for step-up) -> 200
  const currentStep = Math.floor(Date.now() / 30000);
  const codePrev = await generateTotpCode(secret, currentStep - 1);
  const loginOk = await sendA("POST", "/api/platform/auth/login", {
    email: "ops@tasktune.test",
    password: "OperatorStrong#2026!",
    totpCode: codePrev,
  });
  assert.equal(loginOk.status, 200);
  assert.ok(loginOk.json.accessToken);
  assert.equal(loginOk.json.user.isPlatformAdmin, true);

  // Replaying same TOTP step -> 401
  assert.equal((await sendB("POST", "/api/platform/auth/login", {
    email: "ops@tasktune.test",
    password: "OperatorStrong#2026!",
    totpCode: codePrev,
  })).status, 401);

  // Platform token works across instances on /api/platform/tenants & /api/platform/auth/me
  assert.equal((await sendB("GET", "/api/platform/tenants", undefined, loginOk.json.accessToken)).status, 200);
  assert.equal((await sendB("GET", "/api/platform/auth/me", undefined, loginOk.json.accessToken)).status, 200);

  // Platform token CANNOT access tenant data-plane routes
  assert.equal((await sendB("GET", "/api/projects", undefined, loginOk.json.accessToken)).status, 401);

  // Fresh step-up with current step works
  const codeNow = await generateTotpCode(secret, currentStep);
  const stepUp = await sendB("POST", "/api/platform/auth/step-up", { totpCode: codeNow }, loginOk.json.accessToken);
  assert.equal(stepUp.status, 200);
  assert.ok(stepUp.json.accessToken);

  // Recovery code concurrent race: exactly one 200, one 401
  const [rc1, rc2] = await Promise.all([
    sendA("POST", "/api/platform/auth/login", { email: "ops@tasktune.test", password: "OperatorStrong#2026!", recoveryCode: recoveryPlain[0] }),
    sendB("POST", "/api/platform/auth/login", { email: "ops@tasktune.test", password: "OperatorStrong#2026!", recoveryCode: recoveryPlain[0] }),
  ]);
  assert.deepEqual([rc1.status, rc2.status].sort(), [200, 401]);

  // Read-only platform admin can GET, cannot POST mutation
  const roCode = await generateTotpCode(roSecret, currentStep);
  const roLogin = await sendA("POST", "/api/platform/auth/login", {
    email: "ro@tasktune.test",
    password: "OperatorStrong#2026!",
    totpCode: roCode,
  });
  assert.equal(roLogin.status, 200);
  assert.equal((await sendA("GET", "/api/platform/tenants", undefined, roLogin.json.accessToken)).status, 200);
  assert.equal((await sendA("POST", "/api/platform/tenants", { companyName: "X", ownerEmail: "x@x.test", ownerPassword: "StrongPassword#2026!", reason: "RO mutation attempt" }, roLogin.json.accessToken)).status, 403);

  // Logout revokes platform session immediately across instances
  assert.equal((await sendB("POST", "/api/platform/auth/logout", undefined, loginOk.json.accessToken)).status, 200);
  assert.equal((await sendA("GET", "/api/platform/tenants", undefined, loginOk.json.accessToken)).status, 401);

  // Security headers present
  assert.equal(loginOk.headers.get("x-content-type-options"), "nosniff");
});

test("Phase 1: HttpOnly tt_refresh cookie, CSRF guard on cookie refresh, rotation, and logout clearing", async (t) => {
  const { sendA, sendB } = setup(t);

  const reg = await sendA("POST", "/api/auth/register", {
    companyName: "Cookie Co",
    email: "cookie@co.test",
    password: "CookieStrong#2026!",
    firstName: "Cora",
    lastName: "Cookie",
  });
  assert.equal(reg.status, 201);
  const regCookie = reg.headers.get("set-cookie") || "";
  assert.match(regCookie, /tt_refresh=/);
  assert.match(regCookie, /HttpOnly/i);
  assert.match(regCookie, /SameSite=Strict/i);
  assert.match(regCookie, /Path=\/api\/auth/i);
  assert.match(regCookie, /Secure/i);

  const login = await sendB("POST", "/api/auth/login", {
    email: "cookie@co.test",
    password: "CookieStrong#2026!",
  });
  assert.equal(login.status, 200);
  const loginCookie = login.headers.get("set-cookie") || "";
  const cookiePair = loginCookie.split(";")[0];
  assert.match(cookiePair, /^tt_refresh=.+/);

  // Cookie refresh WITHOUT X-TaskTune-CSRF: 1 -> 403 CSRF_REQUIRED
  const csrfBlocked = await sendA("POST", "/api/auth/refresh-token", {}, null, { cookie: cookiePair });
  assert.equal(csrfBlocked.status, 403);
  assert.equal(csrfBlocked.json.error, "CSRF_REQUIRED");

  // Cookie refresh WITH X-TaskTune-CSRF: 1 -> 200 + rotated cookie + user object
  const refreshed = await sendA("POST", "/api/auth/refresh-token", {}, null, {
    cookie: cookiePair,
    "x-tasktune-csrf": "1",
  });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.json.accessToken);
  assert.equal(refreshed.json.user.email, "cookie@co.test");
  const rotatedCookie = refreshed.headers.get("set-cookie") || "";
  assert.match(rotatedCookie, /^tt_refresh=.+/);
  assert.notEqual(rotatedCookie.split(";")[0], cookiePair);

  // Logout clears tt_refresh cookie (Max-Age=0)
  const logout = await sendB("POST", "/api/auth/logout", undefined, refreshed.json.accessToken);
  assert.equal(logout.status, 200);
  const clearCookie = logout.headers.get("set-cookie") || "";
  assert.match(clearCookie, /tt_refresh=;/);
  assert.match(clearCookie, /Max-Age=0/i);
});

test("Phase 1: explicit companyId works beyond 10 memberships without altering plan max_users", async (t) => {
  const { db, sendA, sendB } = setup(t);
  const pw = await hashPassword("TwelveCoPass#2026!");
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO identities (id, email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at)
     VALUES (1, 'many@co.test', 'Many Co', ?, ?, ?, 'Active', ?, ?)`,
  ).run(pw.hash, pw.algo, now, now, now);

  for (let i = 1; i <= 12; i += 1) {
    db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'Active', ?, ?)").run(i, `Co ${i}`, `co-${i}`, now, now);
    db.prepare("INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES (?, 'active', 1, 1, ?)").run(i, now);
    db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES (?, 1, 'many@co.test', 'Many Co', 'Admin', 5, 1, ?, ?, 0, 1, ?, ?)").run(i, pw.hash, pw.algo, now, now);
    db.prepare("INSERT INTO tenant_memberships (company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at) VALUES (?, 1, 1, 'Admin', 5, 1, 'Active', ?, ?)").run(i, now, now);
  }
  // Unauthorized company 13
  db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (13, 'Co 13', 'co-13', 'Active', ?, ?)").run(now, now);
  db.prepare("INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES (13, 'active', 1, 1, ?)").run(now);
  db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES (13, 1, 'other@co13.test', 'Other', 'Admin', 5, 1, ?, ?, 0, 1, ?, ?)").run(pw.hash, pw.algo, now, now);

  // Explicit companyId=12 succeeds even though >10 memberships exist
  const login12 = await sendA("POST", "/api/auth/login", {
    email: "many@co.test",
    password: "TwelveCoPass#2026!",
    companyId: 12,
  });
  assert.equal(login12.status, 200);
  assert.equal(login12.json.user.companyId, 12);
  assert.equal(login12.json.user.workspacesCount, 12);

  // Unauthorized companyId=13 fails closed
  const login13 = await sendB("POST", "/api/auth/login", {
    email: "many@co.test",
    password: "TwelveCoPass#2026!",
    companyId: 13,
  });
  assert.equal(login13.status, 401);
});

test("Phase 1: suspended company frozen export-only policy (subscription vs security vs admin); deleted & inactive blocked", async (t) => {
  const { db, sendA, sendB } = setup(t);

  const wsA = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Suspend Test Co",
    email: "owner@suspend.test",
    password: "SuspendPassword#2026!",
    firstName: "Sam",
    lastName: "Suspend",
  });
  assert.equal(wsA.status, 201);
  const cidA = wsA.json.companyId;
  const tokA = wsA.json.accessToken;

  const wsB = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Active Canary Co",
    email: "owner@canaryb.test",
    password: "CanaryBPassword#2026!",
    firstName: "Bea",
    lastName: "Active",
  });
  assert.equal(wsB.status, 201);
  const cidB = wsB.json.companyId;
  const tokB = wsB.json.accessToken;

  // Seed Employee in Company A and canary projects in both A and B
  const empRes = await sendA("POST", "/api/users", {
    firstName: "Eve",
    lastName: "Emp",
    email: "emp@suspend.test",
    password: "SuspendEmpPassword#2026!",
    role: 0,
  }, tokA);
  assert.equal(empRes.status, 201);
  const now = new Date().toISOString();
  const invRaw = "suspended-invite-token-2026";
  const { sha256Hex } = await import("../src/core/password_policy.mjs");
  const invHash = await sha256Hex(invRaw);
  db.prepare(
    `INSERT INTO user_invitations (company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at)
     VALUES (?, 99, 'newinvite@suspend.test', 0, ?, ?, '2028-01-01T00:00:00.000Z', ?)`,
  ).run(cidA, invHash, wsA.json.ownerUserId, now);

  assert.equal((await sendA("POST", "/api/projects", { projectName: "ALPHA_EXPORT_ONLY_CANARY" }, tokA)).status, 201);
  assert.equal((await sendA("POST", "/api/projects", { projectName: "BETA_ACTIVE_CANARY" }, tokB)).status, 201);

  // Suspend Company A for subscription deletion
  db.prepare("UPDATE companies SET status = 'Suspended', updated_at = ? WHERE id = ?").run(now, cidA);
  db.prepare("UPDATE tenant_lifecycle SET state = 'suspended', state_reason = 'subscription_deleted', suspended_at = ?, updated_at = ? WHERE company_id = ?").run(now, now, cidA);

  // Admin can log in and receives accurate subscription suspension category
  const suspLogin = await sendB("POST", "/api/auth/login", {
    email: "owner@suspend.test",
    password: "SuspendPassword#2026!",
  });
  assert.equal(suspLogin.status, 200);
  assert.equal(suspLogin.json.user.lifecycleState, "suspended");
  assert.equal(suspLogin.json.user.suspensionCategory, "subscription");
  assert.equal(suspLogin.json.user.canExport, true);
  const suspAdminTok = suspLogin.json.accessToken;
  const setCookie = suspLogin.headers.get("set-cookie") || "";
  const cookiePair = setCookie.split(";")[0];
  assert.ok(cookiePair.startsWith("tt_refresh="));

  // Refresh cookie requires CSRF (403 without header, 200 with header preserving suspended state)
  assert.equal((await sendA("POST", "/api/auth/refresh-token", {}, null, { cookie: cookiePair })).status, 403);
  const refreshed = await sendB("POST", "/api/auth/refresh-token", {}, null, { cookie: cookiePair, "x-tasktune-csrf": "1" });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.json.user.lifecycleState, "suspended");
  assert.equal(refreshed.json.user.suspensionCategory, "subscription");

  // Minimal session-status endpoint works
  const sessStatus = await sendA("GET", "/api/auth/session-status", undefined, refreshed.json.accessToken);
  assert.equal(sessStatus.status, 200);
  assert.equal(sessStatus.json.lifecycleState, "suspended");
  assert.equal(sessStatus.json.suspensionCategory, "subscription");

  // Default-deny ALL non-export operations while suspended (reads, writes, billing, AI, agents, reports, jobs, invitations, settings, auth-sessions, MFA)
  const deniedChecks = [
    ["GET", "/api/projects"],
    ["POST", "/api/projects", { projectName: "Blocked Write" }],
    ["GET", "/api/tasks"],
    ["GET", "/api/users"],
    ["POST", "/api/users", { firstName: "X", lastName: "Y", email: "x@suspend.test", password: "StrongPassword#2026!", role: 0 }],
    ["GET", "/api/users/invitations"],
    ["GET", "/api/billing/summary"],
    ["POST", "/api/billing/checkout-session", { planCode: "default" }],
    ["GET", "/api/ai/models"],
    ["POST", "/api/agents/agent1_chatbot/invoke", { dryRun: true, input: { message: "hi" } }],
    ["GET", "/api/reports/overview"],
    ["GET", "/api/jobs"],
    ["GET", "/api/settings"],
    ["GET", "/api/tenant/entitlements"],
    ["GET", "/api/auth/sessions"],
    ["GET", "/api/auth/mfa/status"],
  ];
  for (const [m, p, b] of deniedChecks) {
    const r = await sendA(m, p, b, refreshed.json.accessToken);
    assert.equal(r.status, 403, `Expected 403 for suspended ${m} ${p}, got ${r.status}`);
    assert.equal(r.json.error, "TENANT_SUSPENDED", `Expected TENANT_SUSPENDED for ${m} ${p}`);
  }

  // Invitation acceptance targeting suspended tenant is refused without consuming token
  const invTry = await sendA("POST", "/api/users/invitations/accept", {
    token: invRaw,
    firstName: "New",
    lastName: "Invitee",
    password: "NewInvitePassword#2026!",
  });
  assert.equal(invTry.status, 403);
  assert.equal(invTry.json.error, "TENANT_SUSPENDED");
  assert.equal(db.prepare("SELECT consumed_at FROM user_invitations WHERE company_id = ? AND id = 99").get(cidA).consumed_at, null);

  // Authorized Admin export succeeds, is tenant-scoped, includes expiresAt, and leaks ZERO Tenant B data
  const expRes = await sendB("POST", "/api/tenant-export/download", {}, refreshed.json.accessToken);
  assert.equal(expRes.status, 200);
  assert.ok(expRes.json.expiresAt);
  assert.ok(expRes.json.payloadSha256);
  const expText = JSON.stringify(expRes.json.data);
  assert.ok(expText.includes("ALPHA_EXPORT_ONLY_CANARY"));
  assert.ok(!expText.includes("BETA_ACTIVE_CANARY"));
  assert.equal((await sendA("GET", "/api/tenant-export/history", undefined, refreshed.json.accessToken)).status, 200);

  // Cross-tenant export spoof rejected
  const spoofExp = await sendA("POST", "/api/tenant-export/download", { companyId: cidB }, refreshed.json.accessToken);
  assert.equal(spoofExp.status, 403);
  assert.equal(spoofExp.json.error, "TENANT_MISMATCH");

  // Suspended Employee can log in but CANNOT export (403 FORBIDDEN)
  const empLogin = await sendA("POST", "/api/auth/login", {
    email: "emp@suspend.test",
    password: "SuspendEmpPassword#2026!",
  });
  assert.equal(empLogin.status, 200);
  assert.equal(empLogin.json.user.canExport, false);
  assert.equal((await sendA("POST", "/api/tenant-export/download", {}, empLogin.json.accessToken)).status, 403);
  assert.equal((await sendA("GET", "/api/tenant-export/history", undefined, empLogin.json.accessToken)).status, 403);
  assert.equal((await sendA("GET", "/api/projects", undefined, empLogin.json.accessToken)).status, 403);

  // Suspension categories: security vs administrative must NOT be misclassified as subscription
  db.prepare("UPDATE tenant_lifecycle SET state_reason = 'Security abuse investigation' WHERE company_id = ?").run(cidA);
  const secStatus = await sendA("GET", "/api/auth/session-status", undefined, suspAdminTok);
  assert.equal(secStatus.status, 200);
  assert.equal(secStatus.json.suspensionCategory, "security");

  db.prepare("UPDATE tenant_lifecycle SET state_reason = 'Manual platform hold' WHERE company_id = ?").run(cidA);
  const admStatus = await sendA("GET", "/api/auth/session-status", undefined, suspAdminTok);
  assert.equal(admStatus.status, 200);
  assert.equal(admStatus.json.suspensionCategory, "administrative");

  // Active Tenant B remains completely unaffected
  assert.equal((await sendA("GET", "/api/projects", undefined, tokB)).status, 200);
  assert.equal((await sendA("POST", "/api/projects", { projectName: "BETA_STILL_ACTIVE" }, tokB)).status, 201);

  // Inactive user in suspended company stays blocked
  db.prepare("UPDATE users SET is_active = 0 WHERE company_id = ? AND email = 'emp@suspend.test'").run(cidA);
  assert.equal((await sendA("POST", "/api/auth/login", { email: "emp@suspend.test", password: "SuspendEmpPassword#2026!" })).status, 401);

  // Deleted lifecycle blocks login AND refresh completely
  db.prepare("UPDATE tenant_lifecycle SET state = 'deleted', updated_at = ? WHERE company_id = ?").run(now, cidA);
  assert.equal((await sendA("POST", "/api/auth/login", { email: "owner@suspend.test", password: "SuspendPassword#2026!" })).status, 401);
  assert.equal((await sendA("POST", "/api/auth/refresh-token", { refreshToken: refreshed.json.refreshToken })).status, 401);
});

test("Phase 1: password reset syncs linked identities.password_hash for identity proof", async (t) => {
  const { sendA, sendB } = setup(t);

  const ws1 = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Reset Proof Co 1",
    email: "reset@proof.test",
    password: "OldStrongPassword#2026!",
    firstName: "Rami",
    lastName: "Reset",
  });
  assert.equal(ws1.status, 201);

  const forgot = await sendA("POST", "/api/auth/forgot-password", { email: "reset@proof.test" });
  assert.equal(forgot.status, 202);
  assert.ok(forgot.json._testResetToken);

  const reset = await sendB("POST", "/api/auth/reset-password", {
    token: forgot.json._testResetToken,
    newPassword: "NewStrongPassword#2026!",
  });
  assert.equal(reset.status, 200);

  // Old password is rejected for linking a second company
  const badLink = await sendA("POST", "/api/onboarding/workspaces", {
    companyName: "Reset Proof Co 2 Fail",
    email: "reset@proof.test",
    password: "OldStrongPassword#2026!",
    firstName: "Rami",
    lastName: "Reset",
  });
  assert.equal(badLink.status, 409);
  assert.equal(badLink.json.error, "IDENTITY_PROOF_REQUIRED");

  // New password succeeds for linking a second company
  const okLink = await sendB("POST", "/api/onboarding/workspaces", {
    companyName: "Reset Proof Co 2 Ok",
    email: "reset@proof.test",
    password: "NewStrongPassword#2026!",
    firstName: "Rami",
    lastName: "Reset",
  });
  assert.equal(okLink.status, 201);
});
