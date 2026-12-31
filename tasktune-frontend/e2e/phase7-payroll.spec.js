// Phase 7 — Real Local workerd E2E: Payroll (Configurable Components, Dual-Control Lock,
// Mark Paid, CSV Export Formula Neutralization, CEO Self-Only RBAC, Beta Isolation, AR RTL Mobile)
// Zero mocks, zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase7/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase7");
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
  try { json = text ? JSON.parse(text) : null; } catch { /* CSV/text */ }
  return { status: res.status, json, text };
}

async function loginApi(email) {
  const r = await api("/api/auth/login", { method: "POST", body: { email, password: srv.password } });
  expect(r.status).toBe(200);
  return r.json.accessToken;
}

async function enrollMfa(email) {
  const login = await api("/api/auth/login", { method: "POST", body: { email, password: srv.password } });
  expect(login.status).toBe(200);
  const setupRes = await api("/api/auth/mfa/setup", { method: "POST", token: login.json.accessToken });
  expect(setupRes.status).toBe(200);
  const step = Math.floor(Date.now() / 30000);
  const enable = await api("/api/auth/mfa/enable", {
    method: "POST",
    body: { code: await generateTotpCode(setupRes.json.secret, step - 1) },
    token: login.json.accessToken,
  });
  expect(enable.status).toBe(200);
  return await generateTotpCode(setupRes.json.secret, step);
}

async function loginUi(page, email, { totpCode = null } = {}) {
  await page.context().clearCookies();
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/email|البريد الإلكتروني/i).fill(email);
  await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
  await page.getByRole("button", { name: /^sign in$|^تسجيل الدخول$/i }).click();
  if (totpCode) {
    const mfaInput = page.getByLabel(/two-factor|رمز التحقق/i);
    await expect(mfaInput).toBeVisible({ timeout: 10_000 });
    await mfaInput.fill(totpCode);
    await page.getByRole("button", { name: /verify & sign in|تحقق وسجّل الدخول/i }).click();
  }
  await page.waitForURL(/\/(dashboard|supervisor|executive|hr|admin)/, { timeout: 15_000 });
}

test.describe("Phase 7 Real Workerd E2E (Payroll)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. HR creates component/period/payslips; Admin approves & marks paid + exports CSV; CEO & Employee see own slips only; Beta isolated", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    const hrTok = await loginApi("hr@alpha.test");
    const ceoTok = await loginApi("ceo@alpha.test");
    const betaTok = await loginApi("admin@beta.test");

    // Enroll MFA for HR & Admin before interactive logins
    const hrTotp = await enrollMfa("hr@alpha.test");
    const adminTotp = await enrollMfa("admin@alpha.test");

    // HR creates configurable component, period, and payslips for Employee (1) and CEO (5) via UI
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginUi(page, "hr@alpha.test", { totpCode: hrTotp });
    await page.getByRole("link", { name: "Payroll" }).click();
    await page.waitForURL(/\/payroll/, { timeout: 10_000 });
    await expect(page.getByTestId("payroll-components-panel")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("component-code-input").fill("transport_allow");
    await page.getByTestId("component-name-input").fill("Transport Allowance");
    await page.getByTestId("component-value-input").fill("1000");
    await page.getByTestId("create-component-btn").click();
    await expect(page.getByText(/Transport Allowance/)).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("period-start-input").fill("2026-12-01");
    await page.getByTestId("period-end-input").fill("2026-12-31");
    await page.getByTestId("create-period-btn").click();
    await expect(page.getByTestId("period-list")).toContainText("2026-12-01", { timeout: 10_000 });

    await page.getByTestId("payslip-userId-input").fill("1");
    await page.getByTestId("payslip-baseSalary-input").fill("12000");
    await page.getByTestId("add-payslip-btn").click();
    await expect(page.getByText(/Alpha Employee/)).toBeVisible({ timeout: 10_000 });

    // Dual-control check: HR (creator) sees conflict error if attempting to approve own period
    const approveWait = page.waitForResponse((r) => r.url().endsWith("/approve") && r.request().method() === "POST");
    await page.getByTestId("approve-period-btn").click();
    expect((await approveWait).status()).toBe(409);
    await expect(page.getByRole("alert")).toContainText(/dual control/i);
    await page.screenshot({ path: path.join(SHOT_DIR, "phase7-hr-en-desktop.png"), fullPage: true });

    // Add CEO payslip via real API (with formula-like note)
    const periodsRes = await api("/api/payroll/periods", { token: hrTok });
    const periodId = periodsRes.json.items[0].payrollPeriodId;
    expect((await api(`/api/payroll/periods/${periodId}/payslips`, {
      method: "POST",
      token: hrTok,
      body: { userId: 5, baseSalary: 30000, currencyCode: "EGP", notes: "=cmd|' /C calc'!A0" },
    })).status).toBe(201);

    // Admin (different user!) logs in, approves period, marks Employee slip paid & exports CSV
    await loginUi(page, "admin@alpha.test", { totpCode: adminTotp });
    await page.getByRole("link", { name: "Payroll" }).click();
    await page.waitForURL(/\/payroll/, { timeout: 10_000 });
    await expect(page.getByTestId("approve-period-btn")).toBeVisible({ timeout: 10_000 });
    const adminApp = page.waitForResponse((r) => r.url().endsWith("/approve") && r.request().method() === "POST");
    await page.getByTestId("approve-period-btn").click();
    expect((await adminApp).status()).toBe(200);
    await expect(page.getByText("approved").first()).toBeVisible({ timeout: 10_000 });

    const markPaidBtn = page.getByRole("button", { name: /mark paid/i }).first();
    await expect(markPaidBtn).toBeVisible({ timeout: 10_000 });
    await markPaidBtn.click();
    await expect(page.getByText("paid").first()).toBeVisible({ timeout: 10_000 });

    // Verify CSV export formula neutralization via real download
    const downloadWait = page.waitForEvent("download");
    await page.getByTestId("export-payroll-csv-btn").click();
    const download = await downloadWait;
    expect(download.suggestedFilename()).toContain("payroll-2026-12-01");
    const csvCheck = await api(`/api/payroll/periods/${periodId}/export`, { token: hrTok });
    expect(csvCheck.status).toBe(200);
    expect(csvCheck.text).toContain(`"'=cmd|' /C calc'!A0"`);

    // CEO sees ONLY own payslips in UI and gets 403 on admin endpoints
    const ceoTotp = await enrollMfa("ceo@alpha.test");
    await loginUi(page, "ceo@alpha.test", { totpCode: ceoTotp });
    await page.getByRole("link", { name: "Payroll" }).click();
    await page.waitForURL(/\/payroll/, { timeout: 10_000 });
    await expect(page.getByTestId("my-payslips-panel")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("payroll-components-panel")).toHaveCount(0);
    await expect(page.getByTestId("create-period-form")).toHaveCount(0);
    await expect(page.getByTestId("my-payslips-panel")).toContainText("30,000.00 EGP");
    await expect(page.getByTestId("my-payslips-panel")).not.toContainText("12,000.00");
    expect((await api("/api/payroll/periods", { token: ceoTok })).status).toBe(403);

    // Employee sees own payslip in AR RTL mobile (390x844) with zero horizontal overflow
    await loginUi(page, "emp@alpha.test");
    await page.getByRole("link", { name: "Payroll" }).click();
    await page.waitForURL(/\/payroll/, { timeout: 10_000 });
    await expect(page.getByTestId("my-payslips-panel")).toContainText("12,000.00 EGP", { timeout: 10_000 });
    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "phase7-emp-ar-mobile.png"), fullPage: true });

    // Cross-tenant Beta Admin sees zero Alpha payroll periods
    expect((await api("/api/payroll/periods", { token: betaTok })).json.items.length).toBe(0);

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });
});
