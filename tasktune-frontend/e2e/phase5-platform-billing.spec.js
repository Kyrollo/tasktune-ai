// Phase 5 — Real Local workerd E2E: Platform Console (Budget, Editable Plans, Reconciliation) + Tenant Billing Isolation
// Zero mocks, zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase5/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase5");
mkdirSync(SHOT_DIR, { recursive: true });

let srv;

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

test.describe("Phase 5 Real Workerd E2E (Platform Console, Editable Plans & Paddle Billing)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. Platform Admin edits Starter plan, checks Free-plan budget & reconciliation sweep (EN desktop & AR RTL mobile)", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.url}/platform/login`, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/email|البريد الإلكتروني/i).fill("ops@tasktune.test");
    await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
    const platTotp = await generateTotpCode(srv.platformTotpSecret, Math.floor(Date.now() / 30000));
    const totpField = page.getByLabel(/authenticator|totp|two-factor|رمز التحقق/i);
    if (await totpField.count()) {
      await totpField.fill(platTotp);
      await page.locator('button[type="submit"]').click();
    } else {
      await page.locator('button[type="submit"]').click();
      const stepField = page.getByLabel(/authenticator|totp|two-factor|رمز التحقق/i);
      await expect(stepField).toBeVisible({ timeout: 10_000 });
      await stepField.fill(platTotp);
      await page.locator('button[type="submit"]').click();
    }
    await page.waitForURL(/\/platform$/, { timeout: 15_000 });

    await expect(page.getByTestId("platform-free-budget")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("platform-plans-editor")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("platform-billing-reconcile")).toBeVisible({ timeout: 10_000 });

    // Edit Starter plan price & seats via modal
    await page.getByTestId("edit-plan-starter").click();
    const priceInput = page.getByTestId("plan-form-monthly-cents");
    await priceInput.fill("1900");
    await page.getByTestId("plan-form-max-users").fill("12");
    await page.getByTestId("plan-form-reason").fill("Phase 5 E2E pricing update");
    const updWait = page.waitForResponse((r) => r.url().includes("/api/platform/plans/") && r.request().method() === "PUT");
    await page.getByTestId("plan-form-save-btn").click();
    expect((await updWait).status()).toBe(200);
    await expect(page.getByTestId("platform-plans-editor")).toContainText("19.00 USD");

    // Run manual lifecycle reconciliation sweep
    await page.getByPlaceholder(/Manual reconciliation reason/i).fill("Phase 5 E2E reconciliation sweep");
    const recWait = page.waitForResponse((r) => r.url().endsWith("/api/platform/billing/reconcile") && r.request().method() === "POST");
    await page.getByTestId("platform-reconcile-btn").click();
    expect((await recWait).status()).toBe(200);
    await expect(page.getByTestId("platform-billing-reconcile")).toContainText(/Run #1/);

    await page.screenshot({ path: path.join(SHOT_DIR, "phase5-platform-console-en-desktop.png"), fullPage: true });

    // Switch to Arabic RTL mobile (390x844) & assert zero horizontal overflow
    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "phase5-platform-console-ar-mobile.png"), fullPage: true });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test("2. Tenant Admin views Paddle Billing panel, wrong roles denied 403, and Company A vs B isolated", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    const admTotp = await enrollMfa("admin@alpha.test");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.context().clearCookies();
    await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/email|البريد الإلكتروني/i).fill("admin@alpha.test");
    await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
    await page.getByRole("button", { name: /^sign in$|^تسجيل الدخول$/i }).click();
    const mfaInput = page.getByLabel(/two-factor|رمز التحقق/i);
    await expect(mfaInput).toBeVisible({ timeout: 10_000 });
    await mfaInput.fill(admTotp);
    await page.getByRole("button", { name: /verify & sign in|تحقق وسجّل الدخول/i }).click();
    await page.waitForURL(/\/executive|\/dashboard|\/admin/, { timeout: 15_000 });

    await page.getByRole("link", { name: /Billing/i }).click();
    await page.waitForURL(/\/admin\/billing/, { timeout: 10_000 });
    await expect(page.getByTestId("paddle-billing-panel")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("paddle-billing-panel")).toContainText(/Disabled \(\$0 Mode\)/i);

    // Employee & Supervisor denied 403 on billing summary
    const empTok = (await api("/api/auth/login", { method: "POST", body: { email: "emp@alpha.test", password: srv.password } })).json.accessToken;
    const supTok = (await api("/api/auth/login", { method: "POST", body: { email: "sup@alpha.test", password: srv.password } })).json.accessToken;
    expect((await api("/api/billing/summary", { token: empTok })).status).toBe(403);
    expect((await api("/api/billing/summary", { token: supTok })).status).toBe(403);

    // Beta Admin sees ONLY Beta billing summary
    const betaTok = (await api("/api/auth/login", { method: "POST", body: { email: "admin@beta.test", password: srv.password } })).json.accessToken;
    const betaSum = await api("/api/billing/summary", { token: betaTok });
    expect(betaSum.status).toBe(200);
    expect(betaSum.json.company.companyId).toBe(2);
    expect(betaSum.text).not.toContain("Alpha Synthetic Co");

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });
});

