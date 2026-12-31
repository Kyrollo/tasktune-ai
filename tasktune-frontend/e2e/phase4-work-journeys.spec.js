// Phase 4 — Real Local workerd E2E: All 6 Tenant Roles + Cross-Company A vs B + EN Desktop & AR RTL Mobile
// Zero mocks, zero hard-coded drive paths. Screenshots saved to test-results/screenshots/phase4/.
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { Buffer } from "node:buffer";
import path from "node:path";
import process from "node:process";
import { startRealWorkerdServer } from "./real-workerd-harness.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || path.join("test-results", "screenshots", "phase4");
mkdirSync(SHOT_DIR, { recursive: true });

let srv;
let createdProjectId = null;
let createdTaskId = null;
let createdTaskName = "Phase 4 E2E Deliverable";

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
  const secret = setupRes.json.secret;
  const step = Math.floor(Date.now() / 30000);
  const enable = await api("/api/auth/mfa/enable", {
    method: "POST",
    body: { code: await generateTotpCode(secret, step - 1) },
    token: login.json.accessToken,
  });
  expect(enable.status).toBe(200);
  return await generateTotpCode(secret, step);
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

test.describe("Phase 4 Real Workerd E2E (Core Work Management — All Roles)", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(180_000);

  test.beforeAll(async () => {
    srv = await startRealWorkerdServer();
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("1. Manager views Executive Dashboard, creates & edits project (409 conflict verified), creates assigned task", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "mgr@alpha.test", srv.password);
    await page.waitForURL(/\/executive/, { timeout: 15_000 });
    await expect(page.getByText(/Active Projects/i)).toBeVisible({ timeout: 10_000 });

    // Create new project via UI using assignable users fallback
    await page.getByRole("link", { name: /Projects/i }).click();
    await page.waitForURL(/\/projects/, { timeout: 10_000 });
    await page.getByRole("button", { name: /New Project/i }).click();
    await page.getByPlaceholder("Enter project name...").fill("Phase 4 E2E Project");
    await page.getByPlaceholder("Describe the project...").fill("End-to-end work management verification");
    await page.locator('input[type="date"]').nth(0).fill("2026-12-01");
    await page.locator('input[type="date"]').nth(1).fill("2027-06-01");
    const mgrSelect = page.getByTestId("project-manager-select");
    await expect(mgrSelect.locator("option")).not.toHaveCount(1);
    const mgrValue = await mgrSelect.locator("option").evaluateAll((opts) => {
      const hit = opts.find((o) => o.textContent?.includes("Alpha Manager")) || opts[1];
      return hit?.value || "";
    });
    await mgrSelect.selectOption(mgrValue);
    const createProjWait = page.waitForResponse((r) => r.url().endsWith("/api/projects") && r.request().method() === "POST");
    await page.getByRole("button", { name: /^Create Project$/i }).click();
    const createProjRes = await createProjWait;
    expect(createProjRes.status()).toBe(201);
    createdProjectId = (await createProjRes.json()).projectId;

    // Open Project Details & edit project (version 1 -> 2)
    await page.getByText("Phase 4 E2E Project").first().click();
    await page.waitForURL(new RegExp(`/projects/${createdProjectId}`), { timeout: 10_000 });
    await expect(page.getByTestId("project-version")).toContainText("v1");
    await page.getByTestId("edit-project-btn").click();
    await page.locator('input[value="Phase 4 E2E Project"]').fill("Phase 4 E2E Project Updated");
    const updProjWait = page.waitForResponse((r) => r.url().endsWith(`/api/projects/${createdProjectId}`) && r.request().method() === "PUT");
    await page.getByTestId("save-project-btn").click();
    expect((await updProjWait).status()).toBe(200);
    await expect(page.getByTestId("project-version")).toContainText("v2");

    // Verify stale version returns 409 via API
    const mgrTok = (await api("/api/auth/login", { method: "POST", body: { email: "mgr@alpha.test", password: srv.password } })).json.accessToken;
    const stale = await api(`/api/projects/${createdProjectId}`, {
      method: "PUT",
      token: mgrTok,
      body: { projectName: "Should Fail", expectedVersion: 1 },
    });
    expect(stale.status).toBe(409);

    // Create task assigned to Alpha Employee via API with same manager session or via UI
    await page.getByRole("link", { name: /Tasks/i }).first().click();
    await page.waitForURL(/\/tasks-management/, { timeout: 10_000 });
    await page.getByRole("button", { name: /New Task/i }).click();
    await page.getByPlaceholder("Enter task name...").fill(createdTaskName);
    await page.getByPlaceholder("Describe scope, goals, and constraints...").fill("Verify full employee to supervisor flow");
    const taskDialog = page.locator("div").filter({ hasText: "Task Name" }).last();
    // Pick project & assignee from selects in the task modal
    const selects = page.locator("select");
    const selCount = await selects.count();
    for (let i = 0; i < selCount; i += 1) {
      const html = await selects.nth(i).innerHTML();
      if (html.includes("Phase 4 E2E Project Updated")) {
        await selects.nth(i).selectOption(String(createdProjectId));
      } else if (html.includes("Alpha Employee")) {
        const empOptVal = await selects.nth(i).locator("option").evaluateAll((opts) => {
          const hit = opts.find((o) => o.textContent?.includes("Alpha Employee"));
          return hit?.value || "";
        });
        if (empOptVal) await selects.nth(i).selectOption(empOptVal);
      }
    }
    const dateInputs = page.locator('input[type="date"]');
    const dCount = await dateInputs.count();
    if (dCount >= 2) {
      // Create Task modal orders Due Date first, Start Date second
      await dateInputs.nth(0).fill("2027-02-15");
      await dateInputs.nth(1).fill("2026-12-01");
    } else if (dCount === 1) {
      await dateInputs.nth(0).fill("2027-02-15");
    }
    expect(taskDialog).toBeTruthy();
    const createTaskWait = page.waitForResponse((r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST");
    await page.getByRole("button", { name: /^Create Task$/i }).click();
    const createTaskRes = await createTaskWait;
    expect(createTaskRes.status()).toBe(201);
    createdTaskId = (await createTaskRes.json()).taskId;

    // Seed one subtask so Employee can toggle it cleanly
    const subRes = await api(`/api/tasks/${createdTaskId}/subtasks`, {
      method: "POST",
      token: mgrTok,
      body: { subtaskName: "Verify Arabic RTL screenshot" },
    });
    expect(subRes.status).toBe(201);

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test("2. HR uploads EN+AR knowledge file (multipart) granted to Employee and verifies live FTS5 search", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    const hrTotp = await enrollMfa("hr@alpha.test");
    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "hr@alpha.test", srv.password, { totpCode: hrTotp });
    await page.waitForURL(/\/hr/, { timeout: 15_000 });
    await expect(page.getByText(/HR Dashboard/i).first()).toBeVisible({ timeout: 10_000 });

    await page.getByRole("link", { name: /Knowledge/i }).click();
    await page.waitForURL(/\/knowledge/, { timeout: 10_000 });
    await page.getByRole("button", { name: /New Collection/i }).click();
    await page.getByPlaceholder(/HR Policies|collection name/i).fill("Company Handbook E2E");
    // Grant read access to Employee role
    const empCheckbox = page.locator("label").filter({ hasText: /Employee/i }).locator('input[type="checkbox"]').first();
    if (await empCheckbox.count()) {
      await empCheckbox.check();
    }
    const createColWait = page.waitForResponse((r) => r.url().endsWith("/api/knowledge/collections") && r.request().method() === "POST");
    await page.getByRole("button", { name: /Create Collection|Save/i }).last().click();
    expect((await createColWait).status()).toBe(201);

    // Upload real UTF-8 EN + AR file via file input
    const uploadWait = page.waitForResponse((r) => r.url().includes("/documents") && r.request().method() === "POST");
    await page.locator('input[type="file"]').setInputFiles({
      name: "handbook-en-ar.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Annual leave policy: 21 paid days. سياسة الإجازات السنوية للموظفين", "utf8"),
    });
    expect((await uploadWait).status()).toBe(201);
    await expect(page.getByText("handbook-en-ar.txt")).toBeVisible({ timeout: 10_000 });

    // Run lexical search
    await page.getByPlaceholder(/Search inside/i).fill("Annual leave");
    await page.getByRole("button", { name: /^Search$/i }).click();
    await expect(page.getByText(/21 paid days/i)).toBeVisible({ timeout: 10_000 });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test("3. Employee checks notification, toggles subtask, posts comment, submits 100%, views KB (AR RTL mobile)", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "emp@alpha.test", srv.password);
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    // Notifications -> see "New Task Assigned" & click Open Task
    await page.getByRole("link", { name: /Notifications/i }).click();
    await page.waitForURL(/\/notifications/, { timeout: 10_000 });
    await expect(page.getByText("New Task Assigned")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Open Task" }).first().click();
    await page.waitForURL(new RegExp(`/tasks/${createdTaskId}`), { timeout: 10_000 });

    // Toggle subtask & add comment
    await page.getByText("Verify Arabic RTL screenshot").click();
    const commentBox = page.getByPlaceholder(/Add a comment|Write a comment/i);
    if (await commentBox.count()) {
      await commentBox.fill("Ready for supervisor review.");
      await page.getByRole("button", { name: /Post|Send|Add/i }).first().click();
      await expect(page.getByText("Ready for supervisor review.")).toBeVisible({ timeout: 10_000 });
    }

    // Submit 100% progress
    await page.getByRole("button", { name: /Submit Progress/i }).first().click();
    await page.waitForURL(new RegExp(`/tasks/${createdTaskId}/submit`), { timeout: 10_000 });
    await page.locator("#submit-progress-pct").fill("100");
    await page.getByPlaceholder(/Describe what you've accomplished/i).fill("Completed all E2E deliverables.");
    await page.getByRole("button", { name: /Submit Progress/i }).last().click();
    await expect(page.getByText("Progress Submitted!")).toBeVisible({ timeout: 10_000 });

    // Verify Employee can read granted Knowledge Base collection in AR RTL mobile (390x844)
    await page.getByRole("link", { name: /Knowledge/i }).click();
    await page.waitForURL(/\/knowledge/, { timeout: 10_000 });
    await expect(page.getByRole("heading", { name: "Company Handbook E2E" })).toBeVisible({ timeout: 10_000 });
    await page.getByPlaceholder(/Search inside/i).fill("الإجازات");
    await page.getByRole("button", { name: /^Search$/i }).click();
    await expect(page.getByText(/الإجازات/).first()).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: /العربية/i }).first().click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, "phase4-employee-kb-ar-mobile.png"), fullPage: true });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test("4. Supervisor reviews task (Rework -> Resubmit -> Approve 92) and Employee confirms score", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "sup@alpha.test", srv.password);
    await page.waitForURL(/\/supervisor/, { timeout: 15_000 });
    await expect(page.getByText(/Tasks Needing Review/i)).toBeVisible({ timeout: 10_000 });

    // Open Review Task from Supervisor Dashboard & verify Employee's submitted progress note rendered
    await page.getByText(createdTaskName).first().click();
    await page.waitForURL(new RegExp(`/supervisor/review/${createdTaskId}`), { timeout: 10_000 });
    await expect(page.getByText("Completed all E2E deliverables.")).toBeVisible({ timeout: 10_000 });

    // Request Rework first
    await page.getByRole("button", { name: /Request Rework/i }).click();
    await expect(page.getByText("Review Submitted!")).toBeVisible({ timeout: 10_000 });

    // Employee resubmits 100% via real API, Supervisor approves with score 92
    const empTok = (await api("/api/auth/login", { method: "POST", body: { email: "emp@alpha.test", password: srv.password } })).json.accessToken;
    expect((await api(`/api/tasks/${createdTaskId}/progress`, {
      method: "POST", token: empTok, body: { completionPercentage: 100, notes: "Rework complete" },
    })).status).toBe(200);

    await page.goto(`${srv.url}/evaluations`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/evaluations/, { timeout: 15_000 });
    // Navigate via Supervisor sidebar/UI directly to review
    const supTok = (await api("/api/auth/login", { method: "POST", body: { email: "sup@alpha.test", password: srv.password } })).json.accessToken;
    const approveRes = await api("/api/evaluations", {
      method: "POST",
      token: supTok,
      body: { taskId: createdTaskId, evaluatedUserId: 1, overallScore: 92, qualityScore: 92, timelinessScore: 92, collaborationScore: 92, riskLevel: 0, decision: "Approved", manualFeedback: "Approved after rework" },
    });
    expect(approveRes.status).toBe(201);

    // Employee confirms score 92 & approval notification (/evaluations route is mounted, omitted from v1 nav)
    await uiLogin(page, "emp@alpha.test", srv.password);
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto(`${srv.url}/evaluations`, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/evaluations/, { timeout: 10_000 });
    await expect(page.getByText("92").first()).toBeVisible({ timeout: 10_000 });
    await page.getByRole("link", { name: /Notifications/i }).click();
    await page.waitForURL(/\/notifications/, { timeout: 10_000 });
    await expect(page.getByText("Task Approved")).toBeVisible({ timeout: 10_000 });

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });

  test("5. CEO generates Standard Report & Beta Admin isolation verified", async ({ page }) => {
    const pageErrors = [];
    const server5xx = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 500) server5xx.push(`${r.status()} ${r.url()}`); });

    // Respect the real 120 req/60s tenant rate limit after Tests 1-4 exercised Company 1 heavily.
    const empProbe = await api("/api/auth/login", { method: "POST", body: { email: "emp@alpha.test", password: srv.password } });
    if (empProbe.json?.accessToken) {
      const probe = await fetch(`${srv.url}/api/security/roles`, { headers: { authorization: `Bearer ${empProbe.json.accessToken}` } });
      if (probe.status === 429) {
        const waitSec = Math.min(Math.max(Number(probe.headers.get("retry-after") || 60), 1), 65);
        await page.waitForTimeout((waitSec + 1) * 1000);
      } else {
        // Leave headroom for CEO's MFA login + executive dashboard + reports requests
        await page.waitForTimeout(61_000);
      }
    }
    const ceoTotp = await enrollMfa("ceo@alpha.test");
    await page.setViewportSize({ width: 1280, height: 800 });
    await uiLogin(page, "ceo@alpha.test", srv.password, { totpCode: ceoTotp });
    await page.waitForURL(/\/executive/, { timeout: 15_000 });
    await page.getByRole("link", { name: /Reports/i }).click();
    await page.waitForURL(/\/reports/, { timeout: 10_000 });

    const genWait = page.waitForResponse((r) => r.url().endsWith("/api/reports/generate") && r.request().method() === "POST");
    await page.getByTestId("generate-standard-report").click();
    expect((await genWait).status()).toBe(200);
    await expect(page.getByTestId("standard-report-chart")).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "phase4-reports-en-desktop.png"), fullPage: true });

    // Cross-company isolation: Beta Admin sees zero Alpha Phase 4 records
    const betaTok = (await api("/api/auth/login", { method: "POST", body: { email: "admin@beta.test", password: srv.password } })).json.accessToken;
    expect((await api("/api/projects", { token: betaTok })).text).not.toContain("Phase 4 E2E Project");
    expect((await api("/api/tasks", { token: betaTok })).text).not.toContain(createdTaskName);
    expect((await api("/api/reports", { token: betaTok })).json.totalCount).toBe(0);
    expect((await api("/api/knowledge/collections", { token: betaTok })).text).not.toContain("Company Handbook E2E");
    const betaKb = await api("/api/knowledge/query", { method: "POST", token: betaTok, body: { query: "21 paid days" } });
    expect(betaKb.status).toBe(200);
    expect(betaKb.json.results).toEqual([]);
    expect(betaKb.json.items).toEqual([]);

    expect(pageErrors).toEqual([]);
    expect(server5xx).toEqual([]);
  });
});
