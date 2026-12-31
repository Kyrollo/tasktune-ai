// Phase 2 — Real-App Browser E2E on local Cloudflare workerd + real local HTTP fake Resend inbox + fake DoH DNS server.
// Zero injected in-app doubles. Zero hard-coded drive paths. RETURN_TEST_*_TOKEN forced to "false" so links come ONLY from inbox.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase2");
mkdirSync(SHOT_DIR, { recursive: true });

const LOCAL_RESEND_KEY = "re_e2e_local_only";

function startFakeResendServer() {
  const messages = [];
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/emails") {
      if (req.headers.authorization !== `Bearer ${LOCAL_RESEND_KEY}`) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "Unauthorized fake Resend key" }));
        return;
      }
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        try {
          const payload = JSON.parse(body || "{}");
          const id = `re_local_${messages.length + 1}`;
          messages.push({
            id,
            idempotencyKey: req.headers["idempotency-key"] || "",
            ...payload,
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ id }));
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "Invalid JSON" }));
        }
      });
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "Not found" }));
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        messages,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function startFakeDohServer() {
  const txtRecords = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && u.pathname === "/dns-query") {
      const name = (u.searchParams.get("name") || "").toLowerCase();
      const vals = txtRecords.get(name) || [];
      const Answer = vals.map((v) => ({ name, type: 16, TTL: 60, data: `"${v}"` }));
      res.writeHead(200, { "content-type": "application/dns-json" });
      res.end(JSON.stringify({ Status: 0, Answer }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "Not found" }));
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        setTxt: (host, value) => {
          txtRecords.set(String(host).toLowerCase(), [String(value)]);
        },
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function extractUrl(text, regex) {
  const m = String(text || "").match(regex);
  return m ? m[0] : null;
}

let srv;
let fakeResend;
let fakeDoh;
let platformToken = "";
let empNewPassword = "EmpResetStrongPassword#2027!";

async function api(urlPath, { method = "GET", body, token, headers = {} } = {}) {
  const res = await fetch(`${srv.url}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return { status: res.status, json, text };
}

async function uiLogin(page, email, password, { totpCode = null } = {}) {
  await page.context().clearCookies();
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/email|البريد الإلكتروني/i).fill(email);
  await page.getByLabel(/^(password|كلمة المرور)$/i).fill(password);
  await page.getByRole("button", { name: /^sign in$|^تسجيل الدخول$/i }).click();
  if (totpCode) {
    const mfaInput = page.getByLabel(/two-factor|رمز التحقق/i);
    await expect(mfaInput).toBeVisible({ timeout: 10_000 });
    await mfaInput.fill(totpCode);
    await page.getByRole("button", { name: /verify & sign in|تحقق وسجّل الدخول/i }).click();
  }
}

function attachGuards(page) {
  const pageErrors = [];
  const server5xx = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("response", (res) => {
    if (res.status() >= 500) server5xx.push(`${res.status()} ${res.url()}`);
  });
  return { pageErrors, server5xx };
}

test.describe("Phase 2 Real Workerd E2E (Resend Inbox, DoH DNS, Contact, Invites, Password Reset, Verify Email)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    fakeResend = await startFakeResendServer();
    fakeDoh = await startFakeDohServer();
    srv = await startRealWorkerdServer({
      extraVars: {
        EMAIL_PROVIDER: "resend",
        RESEND_API_KEY: LOCAL_RESEND_KEY,
        RESEND_API_BASE_URL: fakeResend.url,
        DNS_DOH_URL: `${fakeDoh.url}/dns-query`,
        RETURN_TEST_VERIFICATION_TOKEN: "false",
        RETURN_TEST_RESET_TOKEN: "false",
      },
    });
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
    if (fakeResend) await fakeResend.close();
    if (fakeDoh) await fakeDoh.close();
  });

  test("1. Platform Admin configures TaskTune sender & quotas (zero API key input, desktop & mobile)", async ({ page }) => {
    const guards = attachGuards(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/platform/login`, { waitUntil: "domcontentloaded" });

    const step = Math.floor(Date.now() / 30000);
    const liveTotp = await generateTotpCode(srv.platformTotpSecret, step);
    await page.getByLabel(/email|البريد/i).fill("ops@tasktune.test");
    await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
    await page.getByLabel(/two-factor|رمز التحقق/i).fill(liveTotp);
    const platLoginWait = page.waitForResponse((res) => res.url().includes("/api/platform/auth/login") && res.request().method() === "POST");
    await page.getByRole("button", { name: /sign in to platform|الدخول إلى لوحة المنصة/i }).click();
    const platLoginHttp = await platLoginWait;
    expect(platLoginHttp.status()).toBe(200);
    platformToken = (await platLoginHttp.json()).accessToken;
    await page.waitForURL(/\/platform$/, { timeout: 15_000 });

    const panel = page.getByTestId("platform-email-panel");
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByText(/RESEND_API_KEY: Configured/i)).toBeVisible();
    await expect(panel.locator('input[type="password"]')).toHaveCount(0);
    await expect(panel.getByLabel(/api key/i)).toHaveCount(0);

    await panel.getByLabel(/Sender Email/i).fill("no-reply@tasktune.test");
    await panel.getByLabel(/Sender Display Name/i).fill("TaskTune AI");
    await panel.getByLabel(/Sender Domain/i).fill("tasktune.test");
    await panel.getByLabel(/Support \/ Alert Email/i).fill("support@tasktune.test");
    await panel.getByLabel(/Audit Reason/i).fill("Phase 2 local E2E sender setup");
    await page.getByTestId("platform-email-save-btn").click();
    await expect(page.getByText(/Platform email sender settings updated/i)).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText(/Live Email Enabled/i)).toBeVisible({ timeout: 10_000 });

    await page.screenshot({ path: path.join(SHOT_DIR, "platform-email-panel-desktop.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "platform-email-panel-mobile.png"), fullPage: true });

    expect(guards.pageErrors).toEqual([]);
    expect(guards.server5xx).toEqual([]);
  });

  test("2. Company email domain & DNS TXT verification, Employee RBAC denial, and Beta isolation", async ({ page }) => {
    const guards = attachGuards(page);

    // Employee must NOT see company email card & API returns 403
    const empLogin = await api("/api/auth/login", { method: "POST", body: { email: "emp@alpha.test", password: srv.password } });
    expect(empLogin.status).toBe(200);
    expect((await api("/api/tenant/email-settings", { token: empLogin.json.accessToken })).status).toBe(403);

    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "emp@alpha.test", srv.password);
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto(`${srv.url}/settings`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("tenant-email-settings")).toHaveCount(0);

    // Alpha Admin logs in, configures alpha.example + team@alpha.example, verifies DNS failure then success
    await uiLogin(page, "admin@alpha.test", srv.password);
    await page.waitForURL(/\/settings/, { timeout: 15_000 }); // MFA not yet enrolled -> lands directly on /settings
    const card = page.getByTestId("tenant-email-settings");
    await expect(card).toBeVisible({ timeout: 15_000 });

    await page.getByLabel(/company email domain/i).fill("alpha.example");
    await page.getByLabel(/reply-to address/i).fill("team@alpha.example");
    await page.getByTestId("tenant-email-save-btn").click();
    await expect(page.getByTestId("tenant-email-status")).toHaveText(/pending/i, { timeout: 10_000 });

    const dnsBox = page.getByTestId("tenant-email-dns-instructions");
    await expect(dnsBox).toContainText("_tasktune-verify.alpha.example");
    const dnsText = await dnsBox.innerText();
    const tokenMatch = dnsText.match(/tasktune-verify=[a-f0-9]+/i);
    expect(tokenMatch).toBeTruthy();

    // Verify before DNS TXT exists -> failed
    await page.getByTestId("tenant-email-verify-dns-btn").click();
    await expect(page.getByTestId("tenant-email-status")).toHaveText(/failed/i, { timeout: 10_000 });

    // Add TXT record to local fake DoH server and verify again -> verified
    fakeDoh.setTxt("_tasktune-verify.alpha.example", tokenMatch[0]);
    await page.getByTestId("tenant-email-verify-dns-btn").click();
    await expect(page.getByTestId("tenant-email-status")).toHaveText(/verified/i, { timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "settings-tenant-email-en-desktop.png"), fullPage: true });

    // Switch to Arabic RTL on mobile and verify zero horizontal overflow
    await page.locator("#settings-language").selectOption("ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "settings-tenant-email-ar-mobile.png"), fullPage: true });
    await page.locator("#settings-language").selectOption("en");

    // Cross-company isolation: Beta Admin sees unconfigured and zero Alpha records
    const betaLogin = await api("/api/auth/login", { method: "POST", body: { email: "admin@beta.test", password: srv.password } });
    expect(betaLogin.status).toBe(200);
    const betaCfg = await api("/api/tenant/email-settings", { token: betaLogin.json.accessToken });
    expect(betaCfg.status).toBe(200);
    expect(betaCfg.json.verificationStatus).toBe("unconfigured");
    expect(betaCfg.json.emailDomain).toBe("");
    const betaOutbox = await api("/api/tenant/email-outbox", { token: betaLogin.json.accessToken });
    expect(betaOutbox.status).toBe(200);
    expect(betaOutbox.json.total).toBe(0);

    expect(guards.pageErrors).toEqual([]);
    expect(guards.server5xx).toEqual([]);
  });

  test("3. Public Contact Form (EN desktop & AR RTL mobile) delivers to fake Resend inbox and appears in Platform Console", async ({ page }) => {
    const guards = attachGuards(page);
    const beforeCount = fakeResend.messages.length;

    // English desktop submission
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/#contact`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("public-contact-form")).toBeVisible({ timeout: 10_000 });
    await page.locator("#contact-name").fill("Layla Prospect");
    await page.locator("#contact-email").fill("layla@prospect.test");
    await page.locator("#contact-company").fill("Delta Tech");
    await page.locator("#contact-subject").fill("Team rollout inquiry");
    await page.locator("#contact-message").fill("We want to evaluate TaskTune AI for 10 users.");
    await page.getByTestId("contact-submit-btn").click();
    await expect(page.getByTestId("contact-status")).toHaveAttribute("data-delivery-status", "Sent", { timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "landing-contact-en-desktop.png"), fullPage: false });

    // Arabic RTL mobile submission
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("landing-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.locator("#contact-name").fill("عمر الزائر");
    await page.locator("#contact-email").fill("omar@arabic.test");
    await page.locator("#contact-subject").fill("استفسار عربي");
    await page.locator("#contact-message").fill("نرغب في تجربة تاسك تيون لفريقنا.");
    await page.getByTestId("contact-submit-btn").click();
    await expect(page.getByTestId("contact-status")).toHaveAttribute("data-delivery-status", "Sent", { timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "landing-contact-ar-mobile.png"), fullPage: false });
    await page.getByTestId("landing-lang-toggle").click();

    const newMsgs = fakeResend.messages.slice(beforeCount);
    expect(newMsgs.length).toBe(2);
    expect(newMsgs[0].to).toEqual(["support@tasktune.test"]);
    expect(newMsgs[0].reply_to).toBe("layla@prospect.test");
    expect(newMsgs[0].subject).toContain("[TaskTune Contact]");
    expect(newMsgs[1].reply_to).toBe("omar@arabic.test");
    expect(newMsgs[1].html).toContain('dir="rtl"');

    // Verify both inquiries appear in Platform Console (reuse Test 1 session token to respect strict TOTP anti-replay)
    expect(platformToken).toBeTruthy();
    const inqRes = await api("/api/platform/contact-inquiries", { token: platformToken });
    expect(inqRes.status).toBe(200);
    expect(inqRes.text).toContain("layla@prospect.test");
    expect(inqRes.text).toContain("omar@arabic.test");

    expect(guards.pageErrors).toEqual([]);
    expect(guards.server5xx).toEqual([]);
  });

  test("4. Invitation email link from fake Resend inbox completes /accept-invitation and blocks replay", async ({ page }) => {
    const guards = attachGuards(page);

    // Enable MFA on admin@alpha.test so Admin can access /admin/users directly
    const adminApi = await api("/api/auth/login", { method: "POST", body: { email: "admin@alpha.test", password: srv.password } });
    expect(adminApi.status).toBe(200);
    const setupRes = await api("/api/auth/mfa/setup", { method: "POST", token: adminApi.json.accessToken });
    expect(setupRes.status).toBe(200);
    const adminSecret = setupRes.json.secret;
    const step = Math.floor(Date.now() / 30000);
    const enRes = await api("/api/auth/mfa/enable", {
      method: "POST",
      body: { code: await generateTotpCode(adminSecret, step - 1) },
      token: adminApi.json.accessToken,
    });
    expect(enRes.status).toBe(200);

    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "admin@alpha.test", srv.password, { totpCode: await generateTotpCode(adminSecret, step) });
    await page.waitForURL(/\/admin\/users/, { timeout: 15_000 });

    const beforeInv = fakeResend.messages.length;
    await page.getByRole("button", { name: /Invite User/i }).click();
    await page.locator('input[type="email"]').fill("invitee@alpha.test");
    await page.getByRole("button", { name: /Send Invitation|Create Invitation|Invite/i }).last().click();
    await expect(page.getByText(/Invitation sent/i)).toBeVisible({ timeout: 10_000 });

    const invMail = fakeResend.messages.slice(beforeInv).find((m) => m.to?.includes("invitee@alpha.test"));
    expect(invMail).toBeTruthy();
    expect(invMail.from).toBe("Alpha Synthetic Co via TaskTune AI <no-reply@tasktune.test>");
    expect(invMail.reply_to).toBe("team@alpha.example");

    const invUrl = extractUrl(invMail.text, /http:\/\/127\.0\.0\.1:\d+\/accept-invitation\?token=[^\s]+/);
    expect(invUrl).toBeTruthy();

    // Open real link in browser and complete onboarding
    await page.context().clearCookies();
    await page.goto(invUrl, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/First Name/i).fill("New");
    await page.getByLabel(/Last Name/i).fill("Member");
    await page.getByLabel(/^Password \(12\+ characters\)/i).fill("InvitedStrong#2026!");
    await page.getByLabel(/Confirm Password/i).fill("InvitedStrong#2026!");
    await page.getByRole("button", { name: /Accept & Join Workspace/i }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "invite-accepted-dashboard.png"), fullPage: false });

    // Replaying the same invitation link must fail (409 or 410)
    const tokenVal = new URL(invUrl).searchParams.get("token");
    const replay = await api("/api/users/invitations/accept", {
      method: "POST",
      body: { token: tokenVal, firstName: "Dup", lastName: "User", password: "InvitedStrong#2026!" },
    });
    expect([404, 409, 410]).toContain(replay.status);

    expect(guards.pageErrors).toEqual([]);
    expect(guards.server5xx).toEqual([]);
  });

  test("5. Forgot/Reset password email link from fake Resend inbox rotates password and revokes old session", async ({ page }) => {
    const guards = attachGuards(page);

    const oldEmp = await api("/api/auth/login", { method: "POST", body: { email: "emp@alpha.test", password: srv.password } });
    expect(oldEmp.status).toBe(200);
    const oldToken = oldEmp.json.accessToken;

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.context().clearCookies();
    await page.goto(`${srv.url}/forgot-password`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("turnstile-widget-password_reset")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("disabled-email-notice")).toHaveCount(0);

    // Quick AR RTL check
    await page.getByTestId("forgot-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByTestId("forgot-lang-toggle").click();

    const beforeReset = fakeResend.messages.length;
    await page.locator("#forgot-email").fill("emp@alpha.test");
    await page.getByRole("button", { name: /Send Reset Link/i }).click();
    await expect(page.getByText(/Check Your Email/i)).toBeVisible({ timeout: 10_000 });

    const resetMail = fakeResend.messages.slice(beforeReset).find((m) => m.to?.includes("emp@alpha.test"));
    expect(resetMail).toBeTruthy();
    const resetUrl = extractUrl(resetMail.text, /http:\/\/127\.0\.0\.1:\d+\/reset-password\?token=[^\s]+/);
    expect(resetUrl).toBeTruthy();

    await page.goto(resetUrl, { waitUntil: "domcontentloaded" });
    await page.locator("#reset-password").fill(empNewPassword);
    await page.locator("#reset-confirm-password").fill(empNewPassword);
    await page.getByRole("button", { name: /Update Password/i }).click();
    await expect(page.getByText(/Password Updated/i)).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "reset-password-success.png"), fullPage: true });

    // Old session revoked
    expect((await api("/api/projects", { token: oldToken })).status).toBe(401);

    // New password logs in cleanly
    await uiLogin(page, "emp@alpha.test", empNewPassword);
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    expect(guards.pageErrors).toEqual([]);
    expect(guards.server5xx).toEqual([]);
  });

  test("6. Arabic verification email link completes /verify-email & suspended workspace blocks email endpoints", async ({ page }) => {
    const guards = attachGuards(page);
    const beforeVer = fakeResend.messages.length;

    const resendRes = await api("/api/auth/resend-verification", {
      method: "POST",
      body: { email: "unverified@alpha.test", locale: "ar" },
    });
    expect(resendRes.status).toBe(202);
    expect(resendRes.json.verificationToken).toBeUndefined();

    const verMail = fakeResend.messages.slice(beforeVer).find((m) => m.to?.includes("unverified@alpha.test"));
    expect(verMail).toBeTruthy();
    expect(verMail.html).toContain('dir="rtl"');
    const verUrl = extractUrl(verMail.text, /http:\/\/127\.0\.0\.1:\d+\/verify-email\?token=[^\s]+/);
    expect(verUrl).toBeTruthy();

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(verUrl, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Email Verified|تم تأكيد البريد/i)).toBeVisible({ timeout: 10_000 });

    // Suspended company cannot manage email domain, verify DNS, view outbox, or invite users
    const suspLogin = await api("/api/auth/login", { method: "POST", body: { email: "admin@frozen-sub.test", password: srv.password } });
    expect(suspLogin.status).toBe(200);
    const suspTok = suspLogin.json.accessToken;
    for (const [m, p] of [
      ["GET", "/api/tenant/email-settings"],
      ["POST", "/api/tenant/email-settings/verify-dns"],
      ["GET", "/api/tenant/email-outbox"],
      ["POST", "/api/users/invitations"],
    ]) {
      const r = await api(p, { method: m, token: suspTok, body: m === "POST" ? { email: "x@frozen.test", role: 0 } : undefined });
      expect(r.status).toBe(403);
      expect(r.json.error).toBe("TENANT_SUSPENDED");
    }

    expect(guards.pageErrors).toEqual([]);
    expect(guards.server5xx).toEqual([]);
  });
});
