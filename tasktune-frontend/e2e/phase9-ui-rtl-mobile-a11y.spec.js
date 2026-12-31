// Phase 9 — Real Local workerd E2E: Design System, EN/AR RTL, Mobile 390x844 Drawer & Overflow, WCAG AA Structural Scan
// Zero mocks, zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase9/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase9");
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
  try { json = text ? JSON.parse(text) : null; } catch { /* text */ }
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
  await page.waitForURL(/\/(dashboard|supervisor|executive|hr|admin|platform)/, { timeout: 15_000 });
}

async function assertLayoutAndA11y(page, { mobile = false, expectedDir = "ltr" } = {}) {
  await expect(page.locator("main#main-content")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('a[href="#main-content"]')).toBeAttached({ timeout: 10_000 });
  const result = await page.evaluate(({ isMobile }) => {
    const doc = document.documentElement;
    const aside = document.querySelector("aside");
    const main = document.querySelector("main#main-content");
    const skip = document.querySelector('a[href="#main-content"]');
    const brokenImgs = Array.from(document.querySelectorAll("img"))
      .filter((img) => !img.complete || img.naturalWidth === 0).length;
    const asideHiddenOnMobile = !isMobile || !aside || getComputedStyle(aside).display === "none";
    const overflow = doc.scrollWidth > window.innerWidth + 1;
    const unlabeledButtons = Array.from(document.querySelectorAll("button"))
      .filter((b) => {
        const s = getComputedStyle(b);
        if (s.display === "none" || s.visibility === "hidden" || b.offsetParent === null) return false;
        const txt = (b.innerText || b.textContent || "").trim();
        const aria = (b.getAttribute("aria-label") || b.getAttribute("title") || "").trim();
        return !txt && !aria;
      }).length;
    return {
      dir: doc.getAttribute("dir"),
      lang: doc.getAttribute("lang"),
      hasMain: Boolean(main),
      hasSkip: Boolean(skip),
      brokenImgs,
      asideHiddenOnMobile,
      overflow,
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      unlabeledButtons,
    };
  }, { isMobile: mobile });

  expect(result.dir).toBe(expectedDir);
  expect(result.hasMain).toBe(true);
  expect(result.hasSkip).toBe(true);
  expect(result.brokenImgs).toBe(0);
  expect(result.asideHiddenOnMobile, "Closed mobile sidebar must be display:none on 390x844").toBe(true);
  expect(result.overflow, `Overflow: scrollWidth=${result.scrollWidth} innerWidth=${result.innerWidth}`).toBe(false);
  return result;
}

test.describe("Phase 9 Real Workerd E2E (Design System, EN/AR RTL, Mobile 390x844 & A11y)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. EN desktop & AR RTL mobile (390x844) across Dashboard, Leave, Payroll, AI Control & Platform Console with closed drawer & WCAG checks", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    const adminTotp = await enrollMfa("admin@alpha.test");

    // 1. Employee EN desktop dashboard
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginUi(page, "emp@alpha.test");
    await assertLayoutAndA11y(page, { mobile: false, expectedDir: "ltr" });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase9-dashboard-en-desktop.png"), fullPage: true });

    // 2. Switch to AR RTL + 390x844 mobile on Leave & Payroll (verify full-width, hidden drawer, Arabic headings!)
    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto(`${srv.url}/leave`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/leave/, { timeout: 10_000 });
    await assertLayoutAndA11y(page, { mobile: true, expectedDir: "rtl" });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase9-leave-ar-mobile.png"), fullPage: true });

    await page.goto(`${srv.url}/payroll`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/payroll/, { timeout: 10_000 });
    await expect(page.getByText("كشوف رواتبي").first()).toBeVisible({ timeout: 10_000 });
    await assertLayoutAndA11y(page, { mobile: true, expectedDir: "rtl" });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase9-payroll-ar-mobile.png"), fullPage: true });

    // Test mobile drawer opens via menu button and closes cleanly on Escape
    const menuBtn = page.locator('button[aria-label*="menu" i], button[aria-label*="navigation" i]').first();
    if (await menuBtn.isVisible().catch(() => false)) {
      await menuBtn.click();
      await expect(page.locator("aside")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("aside")).toBeHidden();
    }

    // 3. Admin AR RTL mobile /admin/ai
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginUi(page, "admin@alpha.test", { totpCode: adminTotp });
    await page.getByRole("link", { name: /AI Control|لوحة تحكم الذكاء/i }).click();
    await page.waitForURL(/\/admin\/ai/, { timeout: 10_000 });
    await expect(page.getByTestId("agent-governance-panel")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    await assertLayoutAndA11y(page, { mobile: true, expectedDir: "rtl" });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase9-ai-ar-mobile.png"), fullPage: true });

    // 4. Platform Console EN desktop: verify dynamic feature badges (no stale 'ai.chat: Off'!)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.context().clearCookies();
    await page.goto(`${srv.url}/platform/login`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.goto(`${srv.url}/platform/login`, { waitUntil: "domcontentloaded" });
    const platTotp = await generateTotpCode(srv.platformTotpSecret, Math.floor(Date.now() / 30000));
    await page.getByLabel(/email|البريد الإلكتروني/i).fill("ops@tasktune.test");
    await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
    await page.getByLabel(/authenticator|two-factor|رمز التحقق/i).fill(platTotp);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/platform/, { timeout: 15_000 });
    await expect(page.getByText(/hr\.modules:/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/ai\.chat:/i)).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOT_DIR, "phase9-platform-en-desktop.png"), fullPage: true });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });
});
