// Phase 1 — Real-App Browser E2E on local Cloudflare workerd (built Vite dist + real D1 + real AbuseLimiterDO).
// Zero injected test doubles. Zero hard-coded drive paths.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase1");
mkdirSync(SHOT_DIR, { recursive: true });

let srv;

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
  return { status: res.status, json, text, headers: res.headers };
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

test.describe("Phase 1 Real Workerd E2E (All 7 Roles, EN/AR RTL, Desktop & Mobile)", () => {
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. Login validation, EN/LTR & AR/RTL toggle, no demo accounts (desktop & mobile)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Quick login as demo user/i)).toHaveCount(0);
    await expect(page.getByText(/Password123!/i)).toHaveCount(0);

    // Empty submit shows inline validation alert
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByRole("alert")).toBeVisible();

    // Wrong credentials -> 401 error alert
    await page.getByLabel(/^email$/i).fill("emp@alpha.test");
    await page.getByLabel(/^password$/i).fill("WrongPassword#123!");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "login-en-desktop.png"), fullPage: true });

    // Switch to Arabic RTL on desktop
    await page.getByTestId("login-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByText("مرحباً بعودتك")).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "login-ar-desktop.png"), fullPage: true });

    // Mobile AR RTL check (zero horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "login-ar-mobile.png"), fullPage: true });

    // Restore English for subsequent tests sharing browser context defaults
    await page.getByTestId("login-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });

  test("2. Email verification UI: expired token, resend, valid token, concurrent & duplicate reuse", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/verify-email?token=${encodeURIComponent(srv.expiredVerifyToken)}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("alert")).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "verify-expired-desktop.png"), fullPage: true });

    // Switch to AR RTL on mobile and verify zero horizontal overflow
    await page.getByTestId("verify-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "verify-ar-mobile.png"), fullPage: true });
    await page.getByTestId("verify-lang-toggle").click();

    // Concurrent verify-email API race on valid token: exactly one 200, one 400
    const [r1, r2] = await Promise.all([
      api("/api/auth/verify-email", { method: "POST", body: { token: srv.validVerifyToken } }),
      api("/api/auth/verify-email", { method: "POST", body: { token: srv.validVerifyToken } }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 400]);

    // Duplicate replay -> 400
    const replay = await api("/api/auth/verify-email", { method: "POST", body: { token: srv.validVerifyToken } });
    expect(replay.status).toBe(400);

    // Resend verification is enumeration-resistant
    const rm = await api("/api/auth/resend-verification", { method: "POST", body: { email: "missing@alpha.test" } });
    expect(rm.status).toBe(202);
  });

  test("3. All 6 tenant roles UI & API journeys, wrong-role denial, MFA lifecycle, session revocation & A/B isolation", async ({ page }) => {
    const roles = [
      { email: "emp@alpha.test", role: "Employee", canListUsers: false },
      { email: "sup@alpha.test", role: "Supervisor", canListUsers: false },
      { email: "mgr@alpha.test", role: "Manager", canListUsers: false },
      { email: "hr@alpha.test", role: "HR", canListUsers: true },
      { email: "ceo@alpha.test", role: "CEO", canListUsers: true },
      { email: "admin@alpha.test", role: "Admin", canListUsers: true },
    ];

    let alphaAdminToken = "";
    for (const r of roles) {
      const login = await api("/api/auth/login", { method: "POST", body: { email: r.email, password: srv.password } });
      expect(login.status).toBe(200);
      expect(login.json.user.role).toBe(r.role);
      const token = login.json.accessToken;
      if (r.role === "Admin") alphaAdminToken = token;

      // Wrong-role denial on /api/platform/tenants
      expect((await api("/api/platform/tenants", { token })).status).toBe(403);

      // Users list RBAC
      const usersRes = await api("/api/users", { token });
      expect(usersRes.status).toBe(r.canListUsers ? 200 : 403);
    }

    // Cross-company isolation A vs B
    const betaLogin = await api("/api/auth/login", { method: "POST", body: { email: "admin@beta.test", password: srv.password } });
    expect(betaLogin.status).toBe(200);
    const alphaProjects = await api("/api/projects", { token: alphaAdminToken });
    const betaProjects = await api("/api/projects", { token: betaLogin.json.accessToken });
    expect(alphaProjects.status).toBe(200);
    expect(betaProjects.status).toBe(200);
    expect(JSON.stringify(alphaProjects.json)).toContain("ALPHA_CANARY_PROJECT");
    expect(JSON.stringify(alphaProjects.json)).not.toContain("BETA_CANARY_PROJECT");
    expect(JSON.stringify(betaProjects.json)).toContain("BETA_CANARY_PROJECT");
    expect(JSON.stringify(betaProjects.json)).not.toContain("ALPHA_CANARY_PROJECT");

    // Duplicate takeover refusal on /api/onboarding/workspaces
    const takeover = await api("/api/onboarding/workspaces", {
      method: "POST",
      body: { companyName: "Evil", email: "admin@alpha.test", password: "EvilPassword#2026!", firstName: "E", lastName: "V" },
    });
    expect(takeover.status).toBe(409);

    // Multi-company login reaches both Company 1 and Company 2 & workspace switcher preserves isolation
    const m1 = await api("/api/auth/login", { method: "POST", body: { email: "multi@shared.test", password: srv.password, companyId: 1 } });
    const m2 = await api("/api/auth/login", { method: "POST", body: { email: "multi@shared.test", password: srv.password, companyId: 2 } });
    expect(m1.status).toBe(200);
    expect(m1.json.user.companyId).toBe(1);
    expect(m2.status).toBe(200);
    expect(m2.json.user.companyId).toBe(2);
    const sw = await api("/api/auth/switch-workspace", { method: "POST", body: { companyId: 2 }, token: m1.json.accessToken });
    expect(sw.status).toBe(200);
    expect(sw.json.companyId).toBe(2);
    const swProjects = await api("/api/projects", { token: sw.json.accessToken });
    expect(swProjects.status).toBe(200);
    // Maya is Employee (Member) in Company 2, so she sees zero foreign Company 1 projects and zero unassigned projects.
    expect(JSON.stringify(swProjects.json)).not.toContain("ALPHA_CANARY_PROJECT");
    expect(JSON.stringify(swProjects.json)).not.toContain("BETA_CANARY_PROJECT");

    // Employee UI journey + HttpOnly cookie reload + CSRF guard + wrong-role UI redirects + mobile check
    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "emp@alpha.test", srv.password);
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    const storageCheck = await page.evaluate(() => ({
      locAccess: localStorage.getItem("accessToken"),
      locRefresh: localStorage.getItem("refreshToken"),
      sessAccess: sessionStorage.getItem("accessToken"),
      sessRefresh: sessionStorage.getItem("refreshToken"),
      docCookie: document.cookie,
    }));
    expect(storageCheck.locAccess).toBeNull();
    expect(storageCheck.locRefresh).toBeNull();
    expect(storageCheck.sessAccess).toBeNull();
    expect(storageCheck.sessRefresh).toBeNull();
    expect(storageCheck.docCookie).not.toContain("tt_refresh");

    const cookies = await page.context().cookies();
    const refreshCookie = cookies.find((c) => c.name === "tt_refresh");
    expect(refreshCookie).toBeDefined();
    expect(refreshCookie.httpOnly).toBe(true);
    expect(refreshCookie.sameSite).toBe("Strict");

    // Cookie refresh without X-TaskTune-CSRF: 1 must be refused (403)
    const csrfBlocked = await api("/api/auth/refresh-token", {
      method: "POST",
      headers: { cookie: `tt_refresh=${refreshCookie.value}` },
      body: {},
    });
    expect(csrfBlocked.status).toBe(403);

    // Full page reload keeps Employee authenticated via silent HttpOnly refresh
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "employee-dashboard-desktop.png"), fullPage: true });
    await page.goto(`${srv.url}/admin/users`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto(`${srv.url}/platform`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.setViewportSize({ width: 390, height: 844 });
    const empOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(empOverflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "employee-dashboard-mobile.png"), fullPage: true });

    // Supervisor UI journey + wrong-role redirect
    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "sup@alpha.test", srv.password);
    await page.waitForURL(/\/supervisor/, { timeout: 15_000 });
    await page.goto(`${srv.url}/admin/users`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/supervisor/, { timeout: 15_000 });

    // Manager UI journey + wrong-role redirect
    await uiLogin(page, "mgr@alpha.test", srv.password);
    await page.waitForURL(/\/executive/, { timeout: 15_000 });
    await page.goto(`${srv.url}/admin/users`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/executive/, { timeout: 15_000 });

    // HR & CEO without MFA are redirected to /settings (requiresMfaSetup)
    await uiLogin(page, "hr@alpha.test", srv.password);
    await page.waitForURL(/\/settings/, { timeout: 15_000 });
    await uiLogin(page, "ceo@alpha.test", srv.password);
    await page.waitForURL(/\/settings/, { timeout: 15_000 });

    // Company Admin MFA setup -> enable -> UI login with live TOTP -> /admin/users -> /platform redirect -> session revoke -> MFA disable
    const setupRes = await api("/api/auth/mfa/setup", { method: "POST", token: alphaAdminToken });
    expect(setupRes.status).toBe(200);
    const adminSecret = setupRes.json.secret;
    const step = Math.floor(Date.now() / 30000);
    const enableCode = await generateTotpCode(adminSecret, step - 1);
    const enableRes = await api("/api/auth/mfa/enable", { method: "POST", body: { code: enableCode }, token: alphaAdminToken });
    expect(enableRes.status).toBe(200);

    const loginCode = await generateTotpCode(adminSecret, step);
    await uiLogin(page, "admin@alpha.test", srv.password, { totpCode: loginCode });
    await page.waitForURL(/\/admin\/users/, { timeout: 15_000 });
    await page.goto(`${srv.url}/platform`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/admin\/users/, { timeout: 15_000 });

    // Session list & revoke + MFA disable
    const sessionsRes = await api("/api/auth/sessions", { token: alphaAdminToken });
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.json.items.length).toBeGreaterThanOrEqual(2);
    const otherSession = sessionsRes.json.items.find((s) => !s.isCurrent);
    expect(otherSession).toBeTruthy();
    const revRes = await api(`/api/auth/sessions/${otherSession.sessionId}`, { method: "DELETE", token: alphaAdminToken });
    expect(revRes.status).toBe(204);

    // Disable MFA cleanly using an unused recovery code
    const disableRes = await api("/api/auth/mfa/disable", {
      method: "POST",
      body: { currentPassword: srv.password, recoveryCode: setupRes.json.recoveryCodes[0] },
      token: alphaAdminToken,
    });
    expect(disableRes.status).toBe(200);
    expect(disableRes.json.enabled).toBe(false);
  });

  test("4. Platform Admin separate /platform/login with live TOTP, console load, tenant block & logout revocation", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/platform`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/platform\/login/);
    await page.screenshot({ path: path.join(SHOT_DIR, "platform-login-en-desktop.png"), fullPage: true });

    // AR RTL + Mobile overflow check on /platform/login
    await page.getByTestId("platform-login-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const platLoginOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(platLoginOverflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "platform-login-ar-mobile.png"), fullPage: true });
    await page.getByTestId("platform-login-lang-toggle").click();
    await page.setViewportSize({ width: 1280, height: 800 });

    // Missing MFA -> 202 (no token)
    const noMfa = await api("/api/platform/auth/login", {
      method: "POST",
      body: { email: "ops@tasktune.test", password: srv.password },
    });
    expect(noMfa.status).toBe(202);
    expect(noMfa.json.accessToken).toBeUndefined();

    // Wrong TOTP in UI shows alert
    await page.getByLabel(/email|البريد/i).fill("ops@tasktune.test");
    await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
    await page.getByLabel(/two-factor|رمز التحقق/i).fill("000000");
    await page.getByRole("button", { name: /sign in to platform|الدخول إلى لوحة المنصة/i }).click();
    await expect(page.getByRole("alert")).toBeVisible();

    // Valid live TOTP logs in to /platform console
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    const currentStep = Math.floor(Date.now() / 30000);
    const liveTotp = await generateTotpCode(srv.platformTotpSecret, currentStep);
    await page.getByLabel(/two-factor|رمز التحقق/i).fill(liveTotp);
    await page.getByRole("button", { name: /sign in to platform|الدخول إلى لوحة المنصة/i }).click();
    await page.waitForURL(/\/platform$/);
    await expect(page.getByText(/Alpha Synthetic Co/i)).toBeVisible({ timeout: 15_000 });
    expect(pageErrors).toEqual([]);
    await page.screenshot({ path: path.join(SHOT_DIR, "platform-console-desktop.png"), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOT_DIR, "platform-console-mobile.png"), fullPage: true });

    // Verify recovery-code API login, tenant-route block (401), and logout revocation
    const platApi = await api("/api/platform/auth/login", {
      method: "POST",
      body: { email: "ops@tasktune.test", password: srv.password, recoveryCode: srv.platformRecoveryPlain[0] },
    });
    expect(platApi.status).toBe(200);
    expect((await api("/api/projects", { token: platApi.json.accessToken })).status).toBe(401);
    expect((await api("/api/platform/tenants", { token: platApi.json.accessToken })).status).toBe(200);
    expect((await api("/api/platform/auth/logout", { method: "POST", token: platApi.json.accessToken })).status).toBe(200);
    expect((await api("/api/platform/tenants", { token: platApi.json.accessToken })).status).toBe(401);
  });

  test("5. Shared AbuseLimiterDO contact form rate limit enforces 429 inside real workerd", async () => {
    const statuses = [];
    for (let i = 0; i < 8; i += 1) {
      const res = await api("/api/public/contact", {
        method: "POST",
        headers: { "cf-connecting-ip": "198.51.100.42" },
        body: { email: "visitor@example.test", message: `rate check ${i}` },
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 202, 429, 429]);
  });

  test("6. Frozen export-only suspended workspace UI & API (subscription vs security, Admin vs Employee, deleted blocked)", async ({ page }) => {
    // 1. Subscription-suspended Admin logs in and lands on /workspace-suspended
    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "admin@frozen-sub.test", srv.password);
    await page.waitForURL(/\/workspace-suspended/, { timeout: 15_000 });
    await expect(page.getByTestId("frozen-suspension-message")).toContainText(
      "Your workspace is currently suspended. Your subscription needs to be renewed.",
    );
    await expect(page.getByTestId("frozen-export-btn")).toBeVisible();
    await expect(page.getByRole("link", { name: /billing|dashboard|projects/i })).toHaveCount(0);

    // Direct navigation to normal operational routes & billing bounces right back to /workspace-suspended
    // Wait for silent HttpOnly refresh rotation to settle before starting the next full-page reload.
    for (const blockedRoute of ["/dashboard", "/projects", "/admin/users", "/admin/billing"]) {
      await page.goto(`${srv.url}${blockedRoute}`, { waitUntil: "networkidle" });
      await page.waitForURL(/\/workspace-suspended/, { timeout: 10_000 });
    }
    await page.screenshot({ path: path.join(SHOT_DIR, "frozen-subscription-en-desktop.png"), fullPage: true });

    // Trigger authorized export from UI and verify result + history update
    const exportWait = page.waitForResponse((res) => res.url().includes("/api/tenant-export/download") && res.request().method() === "POST");
    await page.getByTestId("frozen-export-btn").click();
    const expHttp = await exportWait;
    expect(expHttp.status()).toBe(200);
    const expJson = await expHttp.json();
    expect(JSON.stringify(expJson.data)).toContain("FROZEN_SUB_CANARY_PROJECT");
    expect(JSON.stringify(expJson.data)).not.toContain("ALPHA_CANARY_PROJECT");
    expect(JSON.stringify(expJson.data)).not.toContain("BETA_CANARY_PROJECT");
    await expect(page.getByTestId("frozen-export-result")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("frozen-export-history")).toBeVisible({ timeout: 10_000 });

    // AR RTL mobile overflow check
    await page.getByTestId("frozen-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("frozen-suspension-message")).toContainText("يلزم تجديد الاشتراك");
    await page.setViewportSize({ width: 390, height: 844 });
    const frozenOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(frozenOverflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "frozen-subscription-ar-mobile.png"), fullPage: true });

    // Logout cleanly
    await page.getByTestId("frozen-lang-toggle").click();
    await page.getByTestId("frozen-logout-btn").click();
    await page.waitForURL(/\/login/, { timeout: 10_000 });

    // 2. Subscription-suspended Employee sees frozen screen WITHOUT export button, and direct API export returns 403
    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "emp@frozen-sub.test", srv.password);
    await page.waitForURL(/\/workspace-suspended/, { timeout: 15_000 });
    await expect(page.getByTestId("frozen-export-btn")).toHaveCount(0);
    await expect(page.getByTestId("frozen-export-restricted")).toBeVisible();
    const empLoginApi = await api("/api/auth/login", { method: "POST", body: { email: "emp@frozen-sub.test", password: srv.password } });
    expect(empLoginApi.status).toBe(200);
    expect((await api("/api/tenant-export/download", { method: "POST", body: {}, token: empLoginApi.json.accessToken })).status).toBe(403);
    expect((await api("/api/projects", { token: empLoginApi.json.accessToken })).status).toBe(403);
    await page.getByTestId("frozen-logout-btn").click();
    await page.waitForURL(/\/login/, { timeout: 10_000 });

    // 3. Security-suspended Admin sees security review message (NOT subscription renewal text)
    await uiLogin(page, "admin@sec-hold.test", srv.password);
    await page.waitForURL(/\/workspace-suspended/, { timeout: 15_000 });
    await expect(page.getByTestId("frozen-suspension-message")).toContainText(/security or policy review/i);
    await expect(page.getByTestId("frozen-suspension-message")).not.toContainText(/subscription needs to be renewed/i);
    await page.screenshot({ path: path.join(SHOT_DIR, "frozen-security-en-desktop.png"), fullPage: true });
    await page.getByTestId("frozen-logout-btn").click();
    await page.waitForURL(/\/login/, { timeout: 10_000 });

    // 4. Deleted company login remains blocked (401)
    const delLogin = await api("/api/auth/login", { method: "POST", body: { email: "admin@deleted.test", password: srv.password } });
    expect(delLogin.status).toBe(401);
  });
});
