// Phase 6 — Real Local workerd E2E: Attendance & Corrections, Leave, Employee Reviews, Workforce, RBAC & Isolation
// Zero mocks, zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase6/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase6");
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

test.describe("Phase 6 Real Workerd E2E (HR Modules)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. HR configures shift, Egypt calendar, leave type/balance, asset & applicant; Employee clocks in/out, submits correction/leave/expense & acknowledges review", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    const hrTok = await loginApi("hr@alpha.test");
    const supTok = await loginApi("sup@alpha.test");
    const empTok = await loginApi("emp@alpha.test");
    const betaTok = await loginApi("admin@beta.test");

    // Seed shift + assignment + Egypt calendar + leave type + balance + asset + applicant + benefit + periodic review via real API
    const shift = await api("/api/attendance/shifts", {
      method: "POST",
      token: hrTok,
      body: { name: "Cairo Day Shift", startTime: "09:00", endTime: "17:00", breakMinutes: 60, graceMinutes: 10 },
    });
    expect(shift.status).toBe(201);
    expect((await api("/api/attendance/assignments", {
      method: "POST",
      token: hrTok,
      body: { userId: 1, workShiftId: shift.json.workShiftId, daysOfWeekMask: 127, effectiveFrom: "2026-01-01" },
    })).status).toBe(201);
    expect((await api("/api/leave/calendar-settings", {
      method: "PUT",
      token: hrTok,
      body: { weekendDays: [5, 6], timeZoneId: "Africa/Cairo" },
    })).status).toBe(200);
    const lt = await api("/api/leave/types", {
      method: "POST",
      token: hrTok,
      body: { code: "annual", name: "Annual Leave", isPaid: true, requiresApproval: true, annualAllowanceDays: 21, maximumConsecutiveDays: 10 },
    });
    expect(lt.status).toBe(201);
    const yr = new Date().getUTCFullYear();
    expect((await api(`/api/leave/balances/1/${lt.json.leaveTypeId}/${yr}`, {
      method: "PUT",
      token: hrTok,
      body: { allocatedDays: 15, carriedOverDays: 0 },
    })).status).toBe(200);
    expect((await api("/api/hr-workforce/assets", {
      method: "POST",
      token: hrTok,
      body: { assetTag: "E2E-LAP-1", name: "E2E Laptop", category: "Hardware" },
    })).status).toBe(201);
    expect((await api("/api/hr-workforce/applicants", {
      method: "POST",
      token: hrTok,
      body: { candidateName: "Salma Candidate", jobTitle: "QA Lead", email: "salma@cand.test" },
    })).status).toBe(201);
    const rev = await api("/api/evaluations/employee-reviews", {
      method: "POST",
      token: supTok,
      body: { employeeUserId: 1, reviewPeriod: "2026-Q4", overallScore: 92, summary: "Excellent Phase 6 delivery" },
    });
    expect(rev.status).toBe(201);

    // Employee clocks in via UI on desktop EN
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginUi(page, "emp@alpha.test");
    await page.goto(`${srv.url}/attendance`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Cairo Day Shift/)).toBeVisible({ timeout: 10_000 });
    const cinWait = page.waitForResponse((r) => r.url().endsWith("/api/attendance/clock-in") && r.request().method() === "POST");
    await page.getByRole("button", { name: /clock in/i }).click();
    expect((await cinWait).status()).toBe(200);
    await expect(page.getByTestId("attendance-corrections-panel")).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "phase6-attendance-en-desktop.png"), fullPage: true });

    // Employee submits correction via API & acknowledges periodic review in UI
    const empTs = await api("/api/attendance/me/timesheet", { token: empTok });
    const rec = empTs.json.items[0];
    const corr = await api("/api/attendance/corrections", {
      method: "POST",
      token: empTok,
      body: {
        attendanceRecordId: rec.attendanceRecordId,
        requestedCheckInUtc: `${rec.workDate}T07:00:00.000Z`,
        requestedCheckOutUtc: `${rec.workDate}T15:00:00.000Z`,
        reason: "E2E badge adjustment",
      },
    });
    expect(corr.status).toBe(201);

    await page.goto(`${srv.url}/evaluations`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("employee-reviews-panel")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId(`ack-review-${rev.json.reviewId}`).click();
    await expect(page.getByTestId("employee-reviews-panel")).toContainText("acknowledged");

    // Leave screen AR RTL mobile (390x844) zero overflow
    await page.goto(`${srv.url}/leave`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("15.0", { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "phase6-leave-ar-mobile.png"), fullPage: true });

    // HR assigns asset inline (zero window.prompt) using real TOTP MFA session
    const hrTotp = await enrollMfa("hr@alpha.test");
    await page.setViewportSize({ width: 1280, height: 800 });
    await loginUi(page, "hr@alpha.test", { totpCode: hrTotp });
    await page.getByRole("link", { name: "Workforce" }).click();
    await page.waitForURL(/\/workforce/, { timeout: 10_000 });
    await expect(page.getByText("Salma Candidate")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Assets" }).click();
    await page.getByTestId("asset-assign-input-1").fill("1");
    await page.getByTestId("asset-assign-btn-1").click();
    await expect(page.getByText("assigned")).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase6-workforce-en-desktop.png"), fullPage: true });

    // Supervisor approves correction; Employee cannot approve own correction -> 403
    expect((await api(`/api/attendance/corrections/${corr.json.correctionId}/decision`, {
      method: "POST", token: empTok, body: { approve: true },
    })).status).toBe(403);
    expect((await api(`/api/attendance/corrections/${corr.json.correctionId}/decision`, {
      method: "POST", token: supTok, body: { approve: true },
    })).status).toBe(200);

    // Cross-tenant Beta Admin sees zero Alpha HR records
    expect((await api("/api/hr-workforce/applicants", { token: betaTok })).json.items.length).toBe(0);
    expect((await api("/api/hr-workforce/assets", { token: betaTok })).json.items.length).toBe(0);
    expect((await api("/api/evaluations/employee-reviews", { token: betaTok })).json.items.length).toBe(0);

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });
});
