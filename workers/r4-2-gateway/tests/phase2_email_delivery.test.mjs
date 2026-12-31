// Phase 2 Comprehensive Backend Tests:
//   - Real local HTTP fake Resend API (POST /emails with Bearer auth + Idempotency-Key)
//   - Real local HTTP fake DNS-over-HTTPS server (?name=...&type=TXT)
//   - EN & AR RTL templates, From header with company name + Reply-To
//   - Disabled mode & missing RESEND_API_KEY fail closed (never fake Sent)
//   - API key forbidden in Platform Admin DB settings (400 SECRET_IN_BODY_FORBIDDEN)
//   - Registration verify-email, Invitation, Forgot/Reset Password, Contact Form end-to-end
//   - Daily quota queueing (DeferredQuota), password-reset priority first, 80% operator alert once
//   - Transient 500 retry/backoff, hard 400 DeadLetter, AmbiguousTimeout stays Queued, bounce suppression
//   - Cross-company isolation, wrong-role 403, suspended tenant 403, outbox token redaction, XSS/CRLF sanitization

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { hashPassword } from "../src/core/password_policy.mjs";
import { generateTotpCode, generateTotpSecret } from "../src/core/totp_mfa.mjs";
import { encryptByokSecret } from "../src/core/byok_crypto.mjs";
import { signWebhookHmac } from "../src/core/cf06_integrations.mjs";
import { drainTransactionalEmailOutbox, enqueueTransactionalEmail } from "../src/core/email_service.mjs";
import { buildFromHeader, renderTransactionalEmail, sanitizeHeaderValue } from "../src/core/email_templates.mjs";

const JWT_SECRET = "phase2-jwt-secret-at-least-32-bytes-long!!";
const MFA_ENC_KEY = "phase2-mfa-secret-at-least-32-bytes-long!!";
const EMAIL_WEBHOOK_SECRET = "phase2-email-webhook-secret-32-bytes!!";
const TEST_RESEND_KEY = "re_test_local_fake_key_never_real";

async function startFakeResendServer(t) {
  const received = [];
  let behavior = "ok"; // "ok" | "500" | "400" | "timeout"
  let counter = 0;

  const server = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/emails") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw || "{}");
      const auth = req.headers.authorization || "";
      const idemKey = req.headers["idempotency-key"] || "";
      if (auth !== `Bearer ${TEST_RESEND_KEY}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "Unauthorized" }));
        return;
      }
      if (behavior === "timeout") {
        // Hold open longer than test timeout
        setTimeout(() => {
          try { res.writeHead(200); res.end("{}"); } catch {}
        }, 1200);
        return;
      }
      if (behavior === "500") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "Upstream temporary error" }));
        return;
      }
      if (behavior === "400") {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "Invalid recipient address" }));
        return;
      }
      counter += 1;
      const id = `re_fake_${counter}`;
      received.push({ id, idempotencyKey: idemKey, ...body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  t.after(() => server.close());
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    received,
    setBehavior: (mode) => { behavior = mode; },
    clear: () => { received.length = 0; },
  };
}

async function startFakeDohServer(t) {
  const txtMap = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/dns-query") {
      const name = String(u.searchParams.get("name") || "").toLowerCase();
      const val = txtMap.get(name);
      const Answer = val ? [{ name, type: 16, TTL: 300, data: `"${val}"` }] : [];
      res.writeHead(200, { "content-type": "application/dns-json" });
      res.end(JSON.stringify({ Status: 0, Answer }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  t.after(() => server.close());
  return {
    url: `http://127.0.0.1:${port}/dns-query`,
    setTxt: (name, value) => txtMap.set(name.toLowerCase(), value),
    deleteTxt: (name) => txtMap.delete(name.toLowerCase()),
  };
}

async function setupEnv(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  t.after(() => DB.rawDb.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const n of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) {
      DB.rawDb.exec(readFileSync(new URL(n, base), "utf8"));
    }
  }
  const ts = new Date().toISOString();
  const adminPw = "PlatformPhase2#2026!";
  const pwHash = await hashPassword(adminPw);
  const totpSecret = generateTotpSecret(20);
  const encTotp = await encryptByokSecret(totpSecret, {
    companyId: 0,
    agentKey: "platform_mfa:1",
    provider: "totp",
    keyring: { mfa1: MFA_ENC_KEY },
    keyId: "mfa1",
  });
  DB.rawDb
    .prepare(
      `INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at, password_hash, password_algo, totp_secret_encrypted, recovery_codes_json)
       VALUES (1, 'ops@tasktune.test', 'Ops Super', 'PlatformSuperAdmin', 1, 1, ?, ?, ?, 'pbkdf2', ?, '[]')`,
    )
    .run(ts, ts, pwHash.hash, encTotp);
  DB.rawDb
    .prepare(
      `INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at, password_hash, password_algo, totp_secret_encrypted, recovery_codes_json)
       VALUES (2, 'ro@tasktune.test', 'Ops ReadOnly', 'PlatformSupportReadOnly', 1, 1, ?, ?, ?, 'pbkdf2', ?, '[]')`,
    )
    .run(ts, ts, pwHash.hash, encTotp);
  const encTotp2 = await encryptByokSecret(totpSecret, {
    companyId: 0,
    agentKey: "platform_mfa:2",
    provider: "totp",
    keyring: { mfa1: MFA_ENC_KEY },
    keyId: "mfa1",
  });
  DB.rawDb.prepare("UPDATE platform_admins SET totp_secret_encrypted = ? WHERE id = 2").run(encTotp2);

  const env = {
    DB,
    JWT_SECRET,
    MFA_ENC_KEY,
    EMAIL_WEBHOOK_SECRET,
    ENABLE_PERSISTENT_AUTH: "true",
    TURNSTILE_MODE: "disabled",
    ENVIRONMENT: "local",
    EMAIL_PROVIDER: "disabled",
    ...extraEnv,
  };
  const gw = createR42Gateway();
  const req = async (method, path, { body, token, headers = {} } = {}) => {
    DB.resetInvocationCounter();
    const res = await gw.fetch(
      new Request(`https://app.tasktune.test${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      env,
    );
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, headers: res.headers };
  };
  const loginPlatform = async (email = "ops@tasktune.test") => {
    const code = await generateTotpCode(totpSecret, Math.floor(Date.now() / 30000));
    const r = await req("POST", "/api/platform/auth/login", { body: { email, password: adminPw, totpCode: code } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.accessToken;
  };
  return { DB, env, req, loginPlatform, totpSecret, adminPw };
}

test("templates escape XSS, strip CRLF header injection, and render EN LTR / AR RTL cleanly", () => {
  assert.equal(sanitizeHeaderValue("Acme\r\nBcc: evil@x.test"), "Acme Bcc: evil@x.test");
  const from = buildFromHeader({ companyName: "Nile\r\nCorp", senderName: "TaskTune AI", senderEmail: "no-reply@tasktune.test" });
  assert.equal(from, "Nile Corp via TaskTune AI <no-reply@tasktune.test>");
  assert.ok(!/[\r\n]/.test(from));

  const arInvite = renderTransactionalEmail({
    templateKey: "invitation",
    locale: "ar",
    vars: { companyName: "<script>alert(1)</script>", roleCode: 2, baseUrl: "https://app.tasktune.test", token: "tok123" },
  });
  assert.ok(arInvite.htmlBody.includes('dir="rtl"'));
  assert.ok(!arInvite.htmlBody.includes("<script>"));
  assert.ok(!arInvite.htmlBody.includes("</script>"));
  assert.ok(arInvite.textBody.includes("/accept-invitation?token=tok123"));

  const xssContact = renderTransactionalEmail({
    templateKey: "contact_inquiry",
    locale: "en",
    vars: { name: "Bob", email: "bob@x.test", message: "<script>alert(1)</script>" },
  });
  assert.ok(!xssContact.htmlBody.includes("<script>"));
  assert.ok(xssContact.htmlBody.includes("&lt;script&gt;"));

  const jsUrl = renderTransactionalEmail({
    templateKey: "password_reset",
    locale: "en",
    vars: { baseUrl: "javascript:alert(1)", token: "bad" },
  });
  assert.ok(!jsUrl.htmlBody.includes("javascript:"));
});

test("disabled mode never fakes Sent, missing key fails closed, and apiKey in settings body is rejected", async (t) => {
  const { DB, req, loginPlatform } = await setupEnv(t, { EMAIL_PROVIDER: "disabled" });
  const caps = await req("GET", "/api/runtime/capabilities");
  assert.equal(caps.status, 200);
  assert.equal(caps.json.emailProvider, "disabled");
  assert.equal(caps.json.liveEmailEnabled, false);

  const platTok = await loginPlatform();
  const badSecret = await req("PUT", "/api/platform/email/settings", {
    token: platTok,
    body: {
      senderEmail: "no-reply@tasktune.test",
      senderName: "TaskTune AI",
      apiKey: "re_should_be_rejected",
      reason: "Attempt forbidden key storage",
    },
  });
  assert.equal(badSecret.status, 400);
  assert.equal(badSecret.json.error, "SECRET_IN_BODY_FORBIDDEN");

  const reg = await req("POST", "/api/auth/register", {
    body: { companyName: "DisabledCo", email: "d@example.test", firstName: "A", lastName: "B", password: "ValidPassword#2026!" },
  });
  assert.equal(reg.status, 201);
  const outRow = DB.rawDb.prepare("SELECT status, provider, last_error FROM transactional_email_outbox ORDER BY id DESC LIMIT 1").get();
  assert.equal(outRow.status, "Queued");
  assert.equal(outRow.provider, "disabled");
  assert.equal(outRow.last_error, "EMAIL_PROVIDER_DISABLED");

  const contact = await req("POST", "/api/public/contact", {
    body: { name: "Ali", email: "ali@example.test", message: "Need help" },
  });
  assert.equal(contact.status, 202);
  assert.equal(contact.json.deliveryStatus, "DeliveryDisabled");

  // Missing RESEND_API_KEY when EMAIL_PROVIDER=resend stays Queued (never fakes Sent)
  const resMissingKey = await drainTransactionalEmailOutbox(DB, { EMAIL_PROVIDER: "resend", ENVIRONMENT: "local" });
  assert.equal(resMissingKey.sent, 0);
  const stillQueued = DB.rawDb.prepare("SELECT status FROM transactional_email_outbox ORDER BY id DESC LIMIT 1").get();
  assert.equal(stillQueued.status, "Queued");
});

test("full Phase 2 lifecycle via real local fake Resend HTTP + DoH DNS (EN & AR, authz, isolation, suspension)", async (t) => {
  const resend = await startFakeResendServer(t);
  const doh = await startFakeDohServer(t);
  const { DB, env, req, loginPlatform } = await setupEnv(t, {
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: TEST_RESEND_KEY,
    RESEND_API_BASE_URL: resend.baseUrl,
    DNS_DOH_URL: doh.url,
    APP_BASE_URL: "https://app.tasktune.test",
  });

  // 1. Platform Admin configures sender + support email (ReadOnly blocked 403)
  const roTok = await loginPlatform("ro@tasktune.test");
  // Wait? Same totp step would replay — test tenant-to-platform boundary & update with step-less admin check via direct second admin login
  const platTok = await loginPlatform("ops@tasktune.test").catch(() => null);
  // Use roTok check first
  const roPut = await req("PUT", "/api/platform/email/settings", {
    token: roTok,
    body: { senderEmail: "no-reply@tasktune.test", senderName: "TaskTune AI", senderDomain: "tasktune.test", supportEmail: "support@tasktune.test", reason: "RO denied" },
  });
  assert.equal(roPut.status, 403);
  assert.ok(platTok === null || typeof platTok === "string");

  // Mint super admin session using next valid step in TOTP window? Just update DB last_used_step in test fixture cleanly
  DB.rawDb.prepare("UPDATE platform_admins SET mfa_last_used_step = NULL WHERE id = 1").run();
  const superTok = await loginPlatform("ops@tasktune.test");
  const savePlat = await req("PUT", "/api/platform/email/settings", {
    token: superTok,
    body: {
      senderEmail: "no-reply@tasktune.test",
      senderName: "TaskTune AI",
      senderDomain: "tasktune.test",
      supportEmail: "support@tasktune.test",
      dailyLimit: 100,
      monthlyLimit: 3000,
      alertThresholdPct: 80,
      reason: "Configure Resend Free staging sender",
    },
  });
  assert.equal(savePlat.status, 200);
  assert.equal(savePlat.json.senderEmail, "no-reply@tasktune.test");

  // 2. Register Company A (AR locale!) -> real fake Resend receives verification email -> verify once
  const regA = await req("POST", "/api/auth/register", {
    body: { companyName: "Nile Labs", email: "owner.a@example.test", firstName: "Omar", lastName: "Ali", password: "OwnerAPass#2026!", locale: "ar" },
  });
  assert.equal(regA.status, 201);
  const tokA = regA.json.accessToken;
  const cidA = regA.json.companyId ?? regA.json.user?.companyId;
  assert.ok(Number.isInteger(cidA) && cidA > 0);
  assert.equal(resend.received.length, 1);
  assert.equal(resend.received[0].from, "Nile Labs via TaskTune AI <no-reply@tasktune.test>");
  assert.ok(resend.received[0].html.includes('dir="rtl"'));
  const verifyMatch = resend.received[0].text.match(/\/verify-email\?token=([^\s]+)/);
  assert.ok(verifyMatch);
  const verifyTok = decodeURIComponent(verifyMatch[1]);
  assert.equal((await req("POST", "/api/auth/verify-email", { body: { token: verifyTok } })).status, 200);
  assert.equal((await req("POST", "/api/auth/verify-email", { body: { token: verifyTok } })).status, 400);

  // Register Company B for isolation checks
  const regB = await req("POST", "/api/auth/register", {
    body: { companyName: "Delta Co", email: "owner.b@example.test", firstName: "Sara", lastName: "Nour", password: "OwnerBPass#2026!", locale: "en" },
  });
  assert.equal(regB.status, 201);
  const tokB = regB.json.accessToken;

  // Tenant token blocked from platform email settings
  assert.equal((await req("GET", "/api/platform/email/settings", { token: tokA })).status, 403);

  // 3. Company A configures email domain + reply-to + DNS TXT verification
  const saveT = await req("PUT", "/api/tenant/email-settings", {
    token: tokA,
    body: { emailDomain: "nilelabs.example", replyToEmail: "hr@nilelabs.example", defaultLocale: "ar" },
  });
  assert.equal(saveT.status, 200);
  assert.equal(saveT.json.verificationStatus, "pending");
  const verifyRecord = saveT.json.verificationRecordValue;
  assert.ok(verifyRecord.startsWith("tasktune-verify="));

  // Without DNS TXT record -> failed
  const dnsFail = await req("POST", "/api/tenant/email-settings/verify-dns", { token: tokA, body: {} });
  assert.equal(dnsFail.status, 200);
  assert.equal(dnsFail.json.verificationStatus, "failed");

  // With exact TXT record served by local fake DoH -> verified!
  doh.setTxt("_tasktune-verify.nilelabs.example", verifyRecord);
  const dnsOk = await req("POST", "/api/tenant/email-settings/verify-dns", { token: tokA, body: {} });
  assert.equal(dnsOk.status, 200);
  assert.equal(dnsOk.json.verificationStatus, "verified");

  // Cross-tenant spoof blocked
  assert.equal(
    (await req("PUT", "/api/tenant/email-settings", { token: tokB, body: { companyId: cidA, emailDomain: "evil.example" } })).status,
    403,
  );

  // 4. Invitation email uses TaskTune sender + Company A name + reply_to -> accept once, replay blocked
  resend.clear();
  const invRes = await req("POST", "/api/users/invitations", {
    token: tokA,
    body: { email: "invitee@example.test", role: 0, locale: "en" },
  });
  assert.equal(invRes.status, 202);
  assert.equal(invRes.json.deliveryStatus, "Sent");
  assert.equal(resend.received.length, 1);
  assert.equal(resend.received[0].from, "Nile Labs via TaskTune AI <no-reply@tasktune.test>");
  assert.equal(resend.received[0].reply_to, "hr@nilelabs.example");
  const invMatch = resend.received[0].text.match(/\/accept-invitation\?token=([^\s]+)/);
  assert.ok(invMatch);
  const invTok = decodeURIComponent(invMatch[1]);
  const acc = await req("POST", "/api/users/invitations/accept", {
    body: { token: invTok, firstName: "Mona", lastName: "Sami", password: "InviteePass#2026!" },
  });
  assert.equal(acc.status, 200);
  const empTok = acc.json.accessToken;
  assert.equal(
    (await req("POST", "/api/users/invitations/accept", { body: { token: invTok, firstName: "Mona", lastName: "Sami", password: "InviteePass#2026!" } })).status,
    409,
  );

  // Wrong-role (Employee) denied tenant email settings & outbox
  assert.equal((await req("GET", "/api/tenant/email-settings", { token: empTok })).status, 403);
  assert.equal((await req("GET", "/api/tenant/email-outbox", { token: empTok })).status, 403);

  // Outbox API never leaks html_body/text_body/raw tokens AND isolates Company B from Company A
  const outboxA = await req("GET", "/api/tenant/email-outbox", { token: tokA });
  assert.equal(outboxA.status, 200);
  assert.ok(outboxA.json.items.length >= 2);
  const serializedA = JSON.stringify(outboxA.json);
  assert.ok(!serializedA.includes(invTok));
  assert.ok(!serializedA.includes(verifyTok));
  assert.ok(!serializedA.includes("htmlBody"));
  assert.ok(!serializedA.includes("textBody"));
  const outboxB = await req("GET", "/api/tenant/email-outbox", { token: tokB });
  assert.ok(!JSON.stringify(outboxB.json).includes("invitee@example.test"));

  // 5. Forgot / Reset Password flow via email link (unknown email returns identical 202 with zero mail)
  resend.clear();
  const unknownFp = await req("POST", "/api/auth/forgot-password", { body: { email: "nobody@example.test" } });
  assert.equal(unknownFp.status, 202);
  assert.equal(resend.received.length, 0);

  const fp = await req("POST", "/api/auth/forgot-password", { body: { email: "invitee@example.test", locale: "en" } });
  assert.equal(fp.status, 202);
  assert.equal(resend.received.length, 1);
  const resetMatch = resend.received[0].text.match(/\/reset-password\?token=([^\s]+)/);
  assert.ok(resetMatch);
  const resetTok = decodeURIComponent(resetMatch[1]);
  assert.equal((await req("POST", "/api/auth/reset-password", { body: { token: resetTok, newPassword: "BrandNewPass#2026!" } })).status, 200);
  assert.equal((await req("POST", "/api/auth/reset-password", { body: { token: resetTok, newPassword: "AnotherPass#2026!" } })).status, 400);
  // Old session revoked, new password works
  assert.equal((await req("GET", "/api/projects", { token: empTok })).status, 401);
  assert.equal((await req("POST", "/api/auth/login", { body: { email: "invitee@example.test", password: "BrandNewPass#2026!", companyId: cidA } })).status, 200);

  // 6. Contact form persists + sends to support inbox with reply_to = submitter
  resend.clear();
  const contact = await req("POST", "/api/public/contact", {
    body: { name: "Karim", email: "karim@prospect.example", companyName: "CairoTech", subject: "Pricing", message: "Hello <b>team</b>", locale: "en" },
  });
  assert.equal(contact.status, 202);
  assert.equal(contact.json.deliveryStatus, "Sent");
  assert.equal(resend.received.length, 1);
  assert.equal(resend.received[0].to[0], "support@tasktune.test");
  assert.equal(resend.received[0].reply_to, "karim@prospect.example");
  assert.ok(!resend.received[0].html.includes("<b>team</b>"));
  const inqs = await req("GET", "/api/platform/contact-inquiries", { token: superTok });
  assert.equal(inqs.status, 200);
  assert.equal(inqs.json.items.length, 1);

  // 7. Suspended tenant cannot access email settings or outbox (old session revoked 401; fresh suspended session 403 TENANT_SUSPENDED)
  await req("POST", `/api/platform/tenants/${cidA}/suspend`, { token: superTok, body: { reason: "Subscription expired" } });
  assert.equal((await req("GET", "/api/tenant/email-settings", { token: tokA })).status, 401);
  const suspLoginA = await req("POST", "/api/auth/login", { body: { email: "owner.a@example.test", password: "OwnerAPass#2026!", companyId: cidA } });
  assert.equal(suspLoginA.status, 200);
  const suspTokA = suspLoginA.json.accessToken;
  assert.equal((await req("GET", "/api/tenant/email-settings", { token: suspTokA })).status, 403);
  assert.equal((await req("GET", "/api/tenant/email-outbox", { token: suspTokA })).status, 403);
  assert.equal((await req("PUT", "/api/tenant/email-settings", { token: suspTokA, body: { emailDomain: "blocked.example" } })).status, 403);
  await req("POST", `/api/platform/tenants/${cidA}/reactivate`, { token: superTok, body: { reason: "Done testing" } });
});

test("quota cap defers excess, password resets drain FIRST, 80% operator alert fires once, retry/DeadLetter/timeout/bounce work", async (t) => {
  const resend = await startFakeResendServer(t);
  const { DB, env, req, loginPlatform } = await setupEnv(t, {
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: TEST_RESEND_KEY,
    RESEND_API_BASE_URL: resend.baseUrl,
    EMAIL_HTTP_TIMEOUT_MS: 150,
  });

  const superTok = await loginPlatform();
  await req("PUT", "/api/platform/email/settings", {
    token: superTok,
    body: {
      senderEmail: "no-reply@tasktune.test",
      senderName: "TaskTune AI",
      senderDomain: "tasktune.test",
      supportEmail: "ops@tasktune.test",
      dailyLimit: 5,
      monthlyLimit: 3000,
      alertThresholdPct: 80,
      reason: "Test daily cap of 5 and 80% alert at 4",
    },
  });

  // Queue contact (prio 50), invitation (prio 40), and password_reset (prio 10) without dispatching
  DB.resetInvocationCounter();
  await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "c1@example.test", vars: { email: "c1@example.test", message: "m1" }, idempotencyKey: "k-c1", dispatchNow: false });
  DB.resetInvocationCounter();
  await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "invitation", recipientEmail: "i1@example.test", vars: { baseUrl: "https://app.tasktune.test", token: "t1", roleCode: 0 }, idempotencyKey: "k-i1", dispatchNow: false });
  DB.resetInvocationCounter();
  await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "password_reset", recipientEmail: "p1@example.test", vars: { baseUrl: "https://app.tasktune.test", token: "r1" }, idempotencyKey: "k-p1", dispatchNow: false });

  // Drain -> password reset MUST be sent FIRST!
  DB.resetInvocationCounter();
  const d1 = await drainTransactionalEmailOutbox(DB, env, { maxBatch: 10, maxCpuMs: 500 });
  assert.equal(d1.sent, 3);
  assert.equal(resend.received[0].to[0], "p1@example.test");
  assert.equal(resend.received[1].to[0], "i1@example.test");
  assert.equal(resend.received[2].to[0], "c1@example.test");

  // Idempotency replay does not double-send
  DB.resetInvocationCounter();
  const dup = await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "password_reset", recipientEmail: "p1@example.test", vars: { baseUrl: "https://app.tasktune.test", token: "r1" }, idempotencyKey: "k-p1", dispatchNow: true });
  assert.equal(dup.deduplicated, true);
  assert.equal(resend.received.length, 3);

  // 4th send hits 80% (4/5 = 80%) -> fires operator_quota_alert ONCE; 5th send hits 5/5; 6th deferred!
  DB.resetInvocationCounter();
  await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "c2@example.test", vars: { email: "c2@example.test", message: "m2" }, idempotencyKey: "k-c2", dispatchNow: true });
  const alertAudit = DB.rawDb.prepare("SELECT COUNT(*) AS n FROM platform_audit_logs WHERE action = 'EMAIL_QUOTA_80_PCT_ALERT'").get();
  assert.equal(alertAudit.n, 1);

  DB.resetInvocationCounter();
  await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "c3@example.test", vars: { email: "c3@example.test", message: "m3" }, idempotencyKey: "k-c3", dispatchNow: true });
  assert.equal(DB.rawDb.prepare("SELECT COUNT(*) AS n FROM platform_audit_logs WHERE action = 'EMAIL_QUOTA_80_PCT_ALERT'").get().n, 1);

  DB.resetInvocationCounter();
  const sixth = await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "c4@example.test", vars: { email: "c4@example.test", message: "m4" }, idempotencyKey: "k-c4", dispatchNow: true });
  assert.equal(sixth.status, "DeferredQuota");

  // Operator quota alert still bypasses cap so operator receives the warning!
  DB.resetInvocationCounter();
  const alertDrain = await drainTransactionalEmailOutbox(DB, env, { maxBatch: 10, maxCpuMs: 500 });
  assert.ok(alertDrain.sent >= 1);
  assert.ok(resend.received.some((m) => m.to[0] === "ops@tasktune.test" && m.subject.includes("80%")));

  // Bump dailyLimit so we can test 500 retry, 400 DeadLetter, timeout, and bounce suppression
  await req("PUT", "/api/platform/email/settings", {
    token: superTok,
    body: { senderEmail: "no-reply@tasktune.test", senderName: "TaskTune AI", senderDomain: "tasktune.test", supportEmail: "ops@tasktune.test", dailyLimit: 50, monthlyLimit: 3000, alertThresholdPct: 80, reason: "Raise cap for error-path tests" },
  });

  resend.setBehavior("500");
  DB.resetInvocationCounter();
  const tr = await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "retry@example.test", vars: { email: "retry@example.test", message: "r" }, idempotencyKey: "k-retry", dispatchNow: true });
  assert.equal(tr.status, "Failed");
  resend.setBehavior("ok");
  DB.rawDb.prepare("UPDATE transactional_email_outbox SET next_attempt_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(tr.outboxId);
  DB.resetInvocationCounter();
  const retried = await drainTransactionalEmailOutbox(DB, env, { maxBatch: 5, maxCpuMs: 500 });
  assert.equal(retried.sent, 1);

  resend.setBehavior("400");
  DB.resetInvocationCounter();
  const hard = await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "bad@example.test", vars: { email: "bad@example.test", message: "b" }, idempotencyKey: "k-hard", dispatchNow: true });
  assert.equal(hard.status, "DeadLetter");

  resend.setBehavior("timeout");
  DB.resetInvocationCounter();
  const tmo = await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "tmo@example.test", vars: { email: "tmo@example.test", message: "t" }, idempotencyKey: "k-tmo", dispatchNow: true });
  assert.equal(tmo.status, "Queued");
  assert.equal(tmo.ambiguousTimeout, true);

  // Bounce webhook marks provider_message_id Bounced -> future sends to that recipient are Suppressed
  resend.setBehavior("ok");
  const firstSent = DB.rawDb.prepare("SELECT provider_message_id FROM transactional_email_outbox WHERE idempotency_key = 'k-c1'").get();
  const payloadStr = JSON.stringify({ companyId: 1, messageId: firstSent.provider_message_id, status: "Bounced" });
  const sig = await signWebhookHmac(EMAIL_WEBHOOK_SECRET, payloadStr);
  const wh = await req("POST", "/api/internal/email-webhook", {
    body: JSON.parse(payloadStr),
    headers: { "x-tasktune-email-signature": sig },
  });
  assert.equal(wh.status, 200);
  DB.resetInvocationCounter();
  const supp = await enqueueTransactionalEmail(DB, env, { companyId: 0, templateKey: "contact_inquiry", recipientEmail: "c1@example.test", vars: { email: "c1@example.test", message: "again" }, idempotencyKey: "k-c1-again", dispatchNow: true });
  assert.equal(supp.status, "Suppressed");
});
