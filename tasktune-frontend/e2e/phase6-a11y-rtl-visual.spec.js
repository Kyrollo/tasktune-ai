// Phase 6 — Enterprise UI/UX, WCAG 2.2 AA, EN/AR RTL, CSP & Responsive Visual Regression E2E
// Runs against real local Cloudflare workerd serving built dist/ with tightened public/_headers CSP.
import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const AFTER_DIR = path.join(REPO_ROOT, "artifacts", "visual-regression-2026-12-31", "after");
mkdirSync(AFTER_DIR, { recursive: true });

let srv;
const mfaSecrets = {};
const auditResults = [];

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
  try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
  return { status: res.status, json, text };
}

async function ensureMfaSecret(email) {
  if (mfaSecrets[email]) return mfaSecrets[email];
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
  mfaSecrets[email] = setupRes.json.secret;
  return setupRes.json.secret;
}

test.beforeAll(async () => {
  srv = await startRealWorkerdServer();
  await ensureMfaSecret("admin@alpha.test");
  await ensureMfaSecret("hr@alpha.test");
  await ensureMfaSecret("ceo@alpha.test");
});

test.afterAll(async () => {
  writeFileSync(path.join(AFTER_DIR, "audit-summary.json"), JSON.stringify(auditResults, null, 2));
  if (srv) await srv.close();
});

async function setLangPrefs(page, lang) {
  await page.evaluate((l) => {
    localStorage.setItem(
      "tasktune-preferences",
      JSON.stringify({ theme: "midnight", density: "comfortable", fontScale: "md", reducedMotion: false, language: l }),
    );
    document.documentElement.setAttribute("lang", l);
    document.documentElement.setAttribute("dir", l === "ar" ? "rtl" : "ltr");
  }, lang);
}

async function loginTenant(page, email, lang = "en") {
  await page.context().clearCookies();
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate((l) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(
      "tasktune-preferences",
      JSON.stringify({ theme: "midnight", density: "comfortable", fontScale: "md", reducedMotion: false, language: l }),
    );
  }, lang);
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/email|البريد الإلكتروني/i).fill(email);
  await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
  await page.getByRole("button", { name: /^sign in$|^تسجيل الدخول$/i }).click();
  if (mfaSecrets[email]) {
    const mfaInput = page.getByLabel(/two-factor|رمز التحقق/i);
    await expect(mfaInput).toBeVisible({ timeout: 10_000 });
    const code = await generateTotpCode(mfaSecrets[email], Math.floor(Date.now() / 30000));
    await mfaInput.fill(code);
    await page.getByRole("button", { name: /verify & sign in|تحقق وسجّل الدخول/i }).click();
  }
  await page.waitForURL(/\/(dashboard|supervisor|executive|hr|admin|workspace-suspended)/, { timeout: 20_000 });
}

async function loginPlatform(page, lang = "en") {
  await page.context().clearCookies();
  await page.goto(`${srv.url}/platform/login`, { waitUntil: "domcontentloaded" });
  await page.evaluate((l) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(
      "tasktune-preferences",
      JSON.stringify({ theme: "midnight", density: "comfortable", fontScale: "md", reducedMotion: false, language: l }),
    );
  }, lang);
  await page.goto(`${srv.url}/platform/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/email|البريد الإلكتروني/i).fill("ops@tasktune.test");
  await page.getByLabel(/^(password|كلمة المرور)$/i).fill(srv.password);
  const code = await generateTotpCode(srv.platformTotpSecret, Math.floor(Date.now() / 30000));
  await page.getByLabel(/two-factor|رمز التحقق/i).fill(code);
  await page.getByRole("button", { name: /sign in to platform console|تسجيل الدخول إلى لوحة المنصة/i }).click();
  await page.waitForURL(/\/platform($|\/)/, { timeout: 20_000 });
}

async function auditView(
  page,
  name,
  expectedPath,
  { lang = "en", viewport = { width: 1440, height: 900 }, shot = null, cspEvents = [] } = {},
) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(450);
  const actualPath = new URL(page.url()).pathname;
  const expectedDir = lang === "ar" ? "rtl" : "ltr";
  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const mains = Array.from(document.querySelectorAll("main"));
    const mainCount = mains.length;
    const nestedMain = mains.some((m) => Boolean(m.parentElement?.closest("main")));
    const overflow = doc.scrollWidth > window.innerWidth + 2;
    const unlabeled = [];
    for (const b of document.querySelectorAll("button")) {
      const s = getComputedStyle(b);
      if (s.display === "none" || s.visibility === "hidden" || b.offsetParent === null) continue;
      const txt = (b.innerText || b.textContent || "").trim();
      const aria = (b.getAttribute("aria-label") || b.getAttribute("aria-labelledby") || b.getAttribute("title") || "").trim();
      if (!txt && !aria) {
        unlabeled.push((b.outerHTML || "").slice(0, 140));
      }
    }
    return {
      url: location.pathname,
      dir: doc.getAttribute("dir"),
      lang: doc.getAttribute("lang"),
      mainCount,
      nestedMain,
      overflow,
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      unlabeledButtons: unlabeled.length,
      unlabeledSamples: unlabeled.slice(0, 5),
    };
  });
  const entry = {
    name,
    expectedPath,
    lang,
    viewport: `${viewport.width}x${viewport.height}`,
    cspViolationCount: cspEvents.length,
    cspSample: cspEvents.slice(0, 3),
    ...metrics,
  };
  auditResults.push(entry);
  if (shot) {
    await page.screenshot({ path: path.join(AFTER_DIR, shot), fullPage: true });
  }
  expect.soft(actualPath, `${name} redirected away from ${expectedPath} to ${actualPath}`).toBe(expectedPath);
  expect.soft(metrics.dir, `${name} expected dir=${expectedDir}`).toBe(expectedDir);
  expect.soft(metrics.mainCount, `${name} (${lang} ${viewport.width}x${viewport.height}) mainCount`).toBe(1);
  expect.soft(metrics.nestedMain, `${name} nestedMain`).toBe(false);
  expect.soft(metrics.overflow, `${name} overflow (${metrics.scrollWidth} > ${metrics.innerWidth})`).toBe(false);
  expect.soft(metrics.unlabeledButtons, `${name} unlabeledButtons: ${JSON.stringify(metrics.unlabeledSamples)}`).toBe(0);
}

test("Phase 6: public/auth standalone views EN+AR landmarks, buttons, overflow & CSP", async ({ page }) => {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__cspViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI });
    });
  });

  const routes = [
    ["landing", "/", "landing-en-1440.png"],
    ["login", "/login", "login-en-1440.png"],
    ["platform-login", "/platform/login", "platform-login-en-1440.png"],
    ["forgot-password", "/forgot-password", null],
    ["verify-email", "/verify-email", null],
    ["accept-invitation", "/accept-invitation", null],
    ["onboarding", "/onboarding", "onboarding-en-1440.png"],
    ["terms", "/terms", null],
  ];

  for (const [name, route, shot] of routes) {
    await page.goto(`${srv.url}${route}`, { waitUntil: "domcontentloaded" });
    await setLangPrefs(page, "en");
    const cv = await page.evaluate(() => window.__cspViolations || []);
    await auditView(page, name, route, { lang: "en", viewport: { width: 1440, height: 900 }, shot, cspEvents: cv });
  }

  // Arabic RTL login + mobile
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await setLangPrefs(page, "ar");
  await page.reload({ waitUntil: "domcontentloaded" });
  const cvAr = await page.evaluate(() => window.__cspViolations || []);
  await auditView(page, "login-ar-mobile", "/login", { lang: "ar", viewport: { width: 390, height: 844 }, shot: "login-ar-390.png", cspEvents: cvAr });
  expect(cvAr.length).toBe(0);
});

test("Phase 6: authenticated role workflows (MFA enrolled) EN/AR + responsive + modal keyboard + CSP", async ({ page }) => {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__cspViolations.push({ directive: e.violatedDirective, blocked: e.blockedURI });
    });
  });

  // Admin: Users, RoleMatrix, AI Control, Settings (EN)
  await loginTenant(page, "admin@alpha.test", "en");
  for (const [name, route, shot, vp] of [
    ["admin-users", "/admin/users", "admin-users-en-1440.png", { width: 1440, height: 900 }],
    ["admin-roles", "/admin/roles", "admin-roles-en-1440.png", { width: 1440, height: 900 }],
    ["admin-ai", "/admin/ai", "admin-ai-en-1440.png", { width: 1440, height: 900 }],
    ["admin-settings", "/settings", null, { width: 1440, height: 900 }],
    ["admin-users-tablet", "/admin/users", "admin-users-en-768.png", { width: 768, height: 1024 }],
  ]) {
    await page.goto(`${srv.url}${route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(350);
    const cv = await page.evaluate(() => window.__cspViolations || []);
    await auditView(page, name, route, { lang: "en", viewport: vp, shot, cspEvents: cv });
  }

  // Test modal Escape & role="dialog"
  await page.goto(`${srv.url}/admin/users`, { waitUntil: "domcontentloaded" });
  const inviteBtn = page.getByRole("button", { name: /invite|add user/i }).first();
  if (await inviteBtn.isVisible().catch(() => false)) {
    await inviteBtn.click();
    const dlg = page.getByRole("dialog");
    if (await dlg.isVisible().catch(() => false)) {
      await expect(dlg).toHaveAttribute("aria-modal", "true");
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    }
  }

  // HR & Payroll (AR RTL desktop + mobile)
  await loginTenant(page, "hr@alpha.test", "ar");
  for (const [name, route, shot, vp] of [
    ["hr-dashboard-ar", "/hr", "hr-dashboard-ar-1440.png", { width: 1440, height: 900 }],
    ["payroll-ar-desktop", "/payroll", "payroll-ar-1440.png", { width: 1440, height: 900 }],
    ["payroll-ar-mobile", "/payroll", "payroll-ar-390.png", { width: 390, height: 844 }],
    ["hr-workforce-ar", "/workforce", null, { width: 1440, height: 900 }],
    ["hr-comms-ar", "/hr/communications", null, { width: 1440, height: 900 }],
  ]) {
    await page.goto(`${srv.url}${route}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(350);
    const cv = await page.evaluate(() => window.__cspViolations || []);
    await auditView(page, name, route, { lang: "ar", viewport: vp, shot, cspEvents: cv });
  }

  // Executive Reports (EN) — verify tightened CSP renders cleanly
  await loginTenant(page, "ceo@alpha.test", "en");
  await page.goto(`${srv.url}/executive`, { waitUntil: "domcontentloaded" });
  await auditView(page, "executive-dashboard", "/executive", { lang: "en", viewport: { width: 1440, height: 900 }, shot: "executive-en-1440.png" });
  await page.goto(`${srv.url}/reports`, { waitUntil: "domcontentloaded" });
  const repCsp = await page.evaluate(() => window.__cspViolations || []);
  await auditView(page, "reports-en", "/reports", { lang: "en", viewport: { width: 1440, height: 900 }, shot: "reports-en-1440.png", cspEvents: repCsp });

  // Employee Dashboard & Tasks
  await loginTenant(page, "emp@alpha.test", "en");
  await auditView(page, "employee-dashboard", "/dashboard", { lang: "en", viewport: { width: 1440, height: 900 }, shot: "employee-en-1440.png" });
  await page.goto(`${srv.url}/tasks-management`, { waitUntil: "domcontentloaded" });
  await auditView(page, "tasks-management", "/tasks-management", { lang: "en", viewport: { width: 1440, height: 900 } });

  // Frozen workspace
  await loginTenant(page, "admin@frozen-sub.test", "en");
  await auditView(page, "frozen-workspace", "/workspace-suspended", { lang: "en", viewport: { width: 1440, height: 900 }, shot: "frozen-en-1440.png" });

  // Platform console (with MFA)
  await loginPlatform(page, "en");
  await auditView(page, "platform-console", "/platform", { lang: "en", viewport: { width: 1440, height: 900 }, shot: "platform-en-1440.png" });

  const allCsp = await page.evaluate(() => window.__cspViolations || []);
  expect.soft(allCsp.length, `CSP violations: ${JSON.stringify(allCsp)}`).toBe(0);
});
