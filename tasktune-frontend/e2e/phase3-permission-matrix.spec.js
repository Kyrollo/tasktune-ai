// Phase 3 — Real Local workerd E2E: Unified Permission Matrix UI + Live Allow/Deny + A/B Isolation
// Zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase3/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase3");
mkdirSync(SHOT_DIR, { recursive: true });

let srv;
let adminSessionToken = "";

async function api(urlPath, { method = "GET", body, token } = {}) {
  const res = await fetch(`${srv.url}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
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

test.describe("Phase 3 Real Workerd E2E (Unified Permission Matrix & Role Boundaries)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. Admin views live server-enforced permission matrix on /admin/roles (EN desktop & AR RTL mobile)", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    // Enable MFA on admin@alpha.test to access /admin/roles
    const adminApi = await api("/api/auth/login", { method: "POST", body: { email: "admin@alpha.test", password: srv.password } });
    expect(adminApi.status).toBe(200);
    const setupRes = await api("/api/auth/mfa/setup", { method: "POST", token: adminApi.json.accessToken });
    const adminSecret = setupRes.json.secret;
    const step = Math.floor(Date.now() / 30000);
    expect((await api("/api/auth/mfa/enable", {
      method: "POST",
      body: { code: await generateTotpCode(adminSecret, step - 1) },
      token: adminApi.json.accessToken,
    })).status).toBe(200);

    await page.setViewportSize({ width: 1280, height: 800 });
    const loginWait = page.waitForResponse((res) => res.url().includes("/api/auth/login") && res.request().method() === "POST" && res.status() === 200);
    await uiLogin(page, "admin@alpha.test", srv.password, { totpCode: await generateTotpCode(adminSecret, step) });
    const loginHttp = await loginWait;
    adminSessionToken = (await loginHttp.json()).accessToken;
    await page.waitForURL(/\/admin\/users/, { timeout: 15_000 });
    await page.getByRole("link", { name: /Role Matrix/i }).click();
    await page.waitForURL(/\/admin\/roles/, { timeout: 15_000 });

    const matrixCard = page.getByTestId("server-permission-matrix");
    await expect(matrixCard).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("payroll-salary-policy")).toBeVisible();
    await expect(matrixCard).toContainText("/api/billing/summary");

    // Role filter excludes Admin-only routes when filtered to Employee
    await page.getByTestId("permission-matrix-role-filter").selectOption("Employee");
    await expect(matrixCard).toContainText("/api/tasks");
    await expect(matrixCard).not.toContainText("/api/billing/summary");
    await page.getByTestId("permission-matrix-role-filter").selectOption("ALL");

    await page.getByTestId("permission-matrix-search").fill("permission-matrix");
    await expect(matrixCard).toContainText("/api/security/permission-matrix");
    await page.getByTestId("permission-matrix-search").fill("");
    await page.screenshot({ path: path.join(SHOT_DIR, "role-matrix-en-desktop.png"), fullPage: true });

    // Switch to Arabic RTL via UI toggle on 390x844 mobile and verify zero horizontal overflow
    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("server-permission-matrix")).toBeVisible({ timeout: 15_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "role-matrix-ar-mobile.png"), fullPage: true });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test("2. Server matrix denies wrong roles across all 6 tenant roles, platform token, and cross-tenant A vs B", async () => {
    const users = [
      { email: "emp@alpha.test", role: "Employee", matrix: 403, billing: 403, users: 403, projCreate: 403 },
      { email: "sup@alpha.test", role: "Supervisor", matrix: 403, billing: 403, users: 403, projCreate: 400 },
      { email: "mgr@alpha.test", role: "Manager", matrix: 403, billing: 403, users: 403, projCreate: 400 },
      { email: "hr@alpha.test", role: "HR", matrix: 403, billing: 403, users: 200, projCreate: 403 },
      { email: "ceo@alpha.test", role: "CEO", matrix: 200, billing: 200, users: 200, projCreate: 400 },
      { email: "admin@alpha.test", role: "Admin", matrix: 200, billing: 200, users: 200, projCreate: 400 },
    ];
    for (const u of users) {
      let tok = "";
      if (u.role === "Admin") {
        tok = adminSessionToken;
        expect(tok).toBeTruthy();
      } else {
        const login = await api("/api/auth/login", { method: "POST", body: { email: u.email, password: srv.password } });
        expect(login.status).toBe(200);
        tok = login.json.accessToken;
      }
      expect((await api("/api/security/permission-matrix", { token: tok })).status).toBe(u.matrix);
      expect((await api("/api/billing/summary", { token: tok })).status).toBe(u.billing);
      expect((await api("/api/users", { token: tok })).status).toBe(u.users);
      expect((await api("/api/projects", { method: "POST", body: {}, token: tok })).status).toBe(u.projCreate);
      expect((await api("/api/platform/tenants", { token: tok })).status).toBe(403);
    }

    // Cross-tenant isolation: Beta Admin sees only Beta's own project #1 (never Alpha's) and 404 on unknown ID
    const beta = await api("/api/auth/login", { method: "POST", body: { email: "admin@beta.test", password: srv.password } });
    expect(beta.status).toBe(200);
    const betaProj = await api("/api/projects/1", { token: beta.json.accessToken });
    expect(betaProj.status).toBe(200);
    expect(betaProj.text).toContain("BETA_CANARY_PROJECT");
    expect(betaProj.text).not.toContain("ALPHA_CANARY_PROJECT");
    expect((await api("/api/projects/999999", { token: beta.json.accessToken })).status).toBe(404);
  });
});
