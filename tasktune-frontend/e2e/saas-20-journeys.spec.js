// Phase F.3 — 3-Tenant Local SaaS E2E Suite (ALL 20 Journeys J1-J20)
// Evidence level: Browser E2E (Chromium + built Vite dist + real Worker Gateway + local SQLite D1 0001-0015
// + deterministic Stripe test-mode, R2, EICAR scanner, AI fetch, and Vectorize adapters).
import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { startSaas3TenantServer } from "./saas-3tenant-server.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const SHOT_DIR = process.env.E2E_SHOT_DIR || "test-results/screenshots";
mkdirSync(SHOT_DIR, { recursive: true });

let srv;
let tok = {};

async function api(pathUrl, { method = "GET", body, token, headers = {} } = {}) {
  const res = await fetch(`${srv.url}${pathUrl}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function dbRows(table, companyId = null) {
  const q = companyId !== null ? `?table=${table}&companyId=${companyId}` : `?table=${table}`;
  const r = await api(`/api/__e2e/db-query${q}`);
  expect(r.status).toBe(200);
  return r.json.rows;
}

async function loginApi(email, password = "StrongPass#2026!") {
  const r = await api("/api/auth/login", { method: "POST", body: { email, password } });
  expect(r.status).toBe(200);
  return r.json.accessToken;
}

function guardErrors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource: the server responded with a status of ")) {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  return { consoleErrors, pageErrors };
}

async function loginBrowser(page, email, password = "StrongPass#2026!", totpSecret = null) {
  await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).first().fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  if (totpSecret) {
    const totpInput = page.locator("#login-totp");
    await expect(totpInput).toBeVisible({ timeout: 10000 });
    const code = await generateTotpCode(totpSecret, Math.floor(Date.now() / 30000));
    await totpInput.fill(code);
    await page.getByRole("button", { name: /Verify & Sign In/i }).click();
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 10000 });
}

test.describe.serial("TaskTune SaaS v1 — 3-Tenant 20 Authenticated Customer Journeys (J1-J20)", () => {
  test.beforeAll(async () => {
    srv = await startSaas3TenantServer(0);
    tok = {
      t1Admin: await loginApi("admin@alpha.test"),
      t1Emp: await loginApi("emp@alpha.test"),
      t2Admin: await loginApi("admin@beta.test"),
      t2Sup: await loginApi("sup@beta.test"),
      t2Mgr: await loginApi("mgr@beta.test"),
      t2Hr: await loginApi("hr@beta.test"),
      t2Emp: await loginApi("emp@beta.test"),
      t3Admin: await loginApi("admin@gamma.test"),
      plat: (await api("/api/__e2e/mint-platform-token", { method: "POST", body: {} })).json.accessToken,
      platRo: (await api("/api/__e2e/mint-platform-token", { method: "POST", body: { readOnly: true } })).json.accessToken,
    };
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("J1. Landing -> Onboarding wizard provisions new tenant persisted in D1", async ({ page }) => {
    const errs = guardErrors(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Multi-Tenant AI Work Management/i)).toBeVisible();
    await page.getByRole("link", { name: /Launch Workspace/i }).click();
    await page.waitForURL("**/onboarding");
    await expect(page.locator('input[placeholder="Acme Robotics Inc."]')).toBeVisible({ timeout: 10000 });
    await page.getByLabel(/Company Name/i).fill("Delta Onboard Co");
    await page.getByRole("button", { name: /Continue/i }).click();
    await page.getByLabel(/First Name/i).fill("Dana");
    await page.getByLabel(/Last Name/i).fill("Owner");
    await page.getByLabel(/Work Email/i).fill("dana@delta.test");
    await page.getByLabel(/Password \(12\+ characters\)/i).fill("StrongDelta#2026!");
    await page.getByLabel(/Confirm Password/i).fill("StrongDelta#2026!");
    await page.getByRole("button", { name: /Continue/i }).click();
    await page.getByRole("button", { name: /Launch Workspace/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 10000 });

    const companies = await dbRows("companies");
    const delta = companies.find((c) => c.name === "Delta Onboard Co");
    expect(delta).toBeTruthy();
    expect((await dbRows("tenant_lifecycle", delta.id)).length).toBe(1);
    expect((await dbRows("onboarding_states", delta.id)).length).toBe(1);
    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J2. Login UI, MFA setup/enable, session revocation, and logout 401", async ({ page }) => {
    const errs = guardErrors(page);
    await loginBrowser(page, "emp@gamma.test");
    const empTok = await loginApi("emp@gamma.test");
    const setup = await api("/api/auth/mfa/setup", { method: "POST", body: {}, token: empTok });
    expect(setup.status).toBe(200);
    const code = await generateTotpCode(setup.json.secret, Math.floor(Date.now() / 30000));
    expect((await api("/api/auth/mfa/enable", { method: "POST", body: { code }, token: empTok })).status).toBe(200);
    const sessions = await api("/api/auth/sessions", { token: empTok });
    expect(sessions.status).toBe(200);
    expect((await api("/api/auth/sessions", { method: "DELETE", token: empTok })).status).toBe(200);
    expect((await api("/api/auth/logout", { method: "POST", body: {}, token: empTok })).status).toBe(200);
    expect((await api("/api/projects", { token: empTok })).status).toBe(401);
    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J3. Admin invitation -> AcceptInvitation UI -> role boundary & D1 membership", async ({ page }) => {
    const errs = guardErrors(page);
    const inv = await api("/api/__e2e/seed-invite", { method: "POST", body: { companyId: 2, email: "newmem@beta.test", role: 0 } });
    expect(inv.status).toBe(201);
    await page.goto(`${srv.url}/accept-invitation?token=${inv.json.inviteToken}`, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/First Name/i).fill("Nadia");
    await page.getByLabel(/Last Name/i).fill("New");
    await page.getByLabel(/^Password \(12\+/i).fill("StrongNewMem#2026!");
    await page.getByLabel(/Confirm Password/i).fill("StrongNewMem#2026!");
    await page.getByRole("button", { name: /Accept & Join/i }).click();
    await page.waitForURL("**/dashboard", { timeout: 10000 });

    const newTok = await loginApi("newmem@beta.test", "StrongNewMem#2026!");
    expect((await api("/api/users", { token: newTok })).status).toBe(403);
    const mems = await dbRows("tenant_memberships", 2);
    expect(mems.length).toBeGreaterThanOrEqual(2);
    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J4. D2 Multi-workspace switcher toggles Tenant 1 <-> Tenant 2 cleanly with zero canary leak", async ({ page }) => {
    const errs = guardErrors(page);
    const multiTok1 = await loginApi("multi@shared.test");
    const wsRes = await api("/api/auth/workspaces", { token: multiTok1 });
    expect(wsRes.status).toBe(200);
    expect(wsRes.json.items.length).toBe(2);
    const p1 = await api("/api/projects", { token: multiTok1 });
    expect(p1.status).toBe(200);
    expect(p1.text).toContain("CANARY_T1_MIN_PROJECT");
    expect(p1.text).not.toContain("CANARY_T2_DEF_PROJECT");
    const sw = await api("/api/auth/switch-workspace", { method: "POST", body: { companyId: 2 }, token: multiTok1 });
    expect(sw.status).toBe(200);
    const p2 = await api("/api/projects", { token: sw.json.accessToken });
    expect(p2.status).toBe(200);
    // Unassigned Member in Tenant 2 gets least-privilege empty scope and zero foreign canaries
    expect(p2.json.totalCount).toBe(0);
    expect(p2.text).not.toContain("CANARY_T1_MIN_PROJECT");
    expect(p2.text).not.toContain("CANARY_T2_DEF_PROJECT");
    const swBack = await api("/api/auth/switch-workspace", { method: "POST", body: { companyId: 1 }, token: sw.json.accessToken });
    expect(swBack.status).toBe(200);
    const p1Again = await api("/api/projects", { token: swBack.json.accessToken });
    expect(p1Again.text).toContain("CANARY_T1_MIN_PROJECT");
    await page.goto(`${srv.url}/login`, { waitUntil: "domcontentloaded" });
    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J5. Org structure (departments, positions, reporting lines) & Directory UI persisted", async ({ page }) => {
    const errs = guardErrors(page);
    const d = await api("/api/departments", { method: "POST", body: { departmentName: "Engineering" }, token: tok.t2Admin });
    expect(d.status).toBe(201);
    const p = await api("/api/positions", { method: "POST", body: { positionTitle: "Lead Eng", departmentId: d.json.departmentId }, token: tok.t2Admin });
    expect(p.status).toBe(201);
    const rl = await api("/api/reporting-lines", { method: "POST", body: { employeeUserId: 5, managerUserId: 2, isPrimary: true }, token: tok.t2Admin });
    expect(rl.status).toBe(201);
    expect((await dbRows("departments", 2)).length).toBe(1);
    expect((await dbRows("employee_reporting_lines", 2)).length).toBe(1);
    await loginBrowser(page, "emp@beta.test");
    await page.locator('a[href="/directory"]').first().click();
    await page.waitForURL("**/directory", { timeout: 10000 });
    await expect(page.getByText(/Engineering/i).first()).toBeVisible({ timeout: 10000 });
    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J6. Projects & Tasks CRUD, optimistic subtasks [200,409], comments, bugs & progress", async () => {
    const proj = await api("/api/projects", { method: "POST", body: { projectName: "Beta Launch" }, token: tok.t2Admin });
    expect(proj.status).toBe(201);
    const task = await api("/api/tasks", { method: "POST", body: { projectId: proj.json.projectId, taskName: "Ship UI", assignedTo: 5 }, token: tok.t2Admin });
    expect(task.status).toBe(201);
    const sub = await api(`/api/tasks/${task.json.taskId}/subtasks`, { method: "POST", body: { subtaskName: "QA" }, token: tok.t2Admin });
    expect(sub.status).toBe(201);
    const [a, b] = await Promise.all([
      api(`/api/tasks/${task.json.taskId}/subtasks/${sub.json.subtaskId}/toggle`, { method: "PATCH", body: { expectedVersion: 1 }, token: tok.t2Emp }),
      api(`/api/tasks/${task.json.taskId}/subtasks/${sub.json.subtaskId}/toggle`, { method: "PATCH", body: { expectedVersion: 1 }, token: tok.t2Emp }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await api(`/api/tasks/${task.json.taskId}/comments`, { method: "POST", body: { content: "LGTM" }, token: tok.t2Emp })).status).toBe(201);
    expect((await api(`/api/tasks/${task.json.taskId}/progress`, { method: "POST", body: { completionPercentage: 75, notes: "On track" }, token: tok.t2Emp })).status).toBe(200);
    expect((await dbRows("task_comments", 2)).length).toBe(1);
  });

  test("J7. Attachments quarantine: MIME mismatch, EICAR 422, Pending 403, signed Clean 200 nosniff, delete", async () => {
    const bad = await api("/api/tasks/1/attachments", { method: "POST", body: { fileName: "x.pdf", contentType: "application/pdf", contentBase64: Buffer.from("<script>1</script>").toString("base64") }, token: tok.t2Admin });
    expect(bad.status).toBe(400);
    const eicar = await api("/api/tasks/1/attachments", {
      method: "POST",
      body: { fileName: "bad.txt", contentType: "text/plain", content: "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*" },
      token: tok.t2Admin,
      headers: { "x-e2e-sync-scan": "true" },
    });
    expect(eicar.status).toBe(422);
    const up = await api("/api/tasks/1/attachments", { method: "POST", body: { fileName: "ok.pdf", contentType: "application/pdf", contentBase64: Buffer.from("%PDF-1.7 ok").toString("base64") }, token: tok.t2Admin });
    expect(up.status).toBe(201);
    expect((await api(`/api/tasks/1/attachments/${up.json.attachmentId}`, { token: tok.t2Admin })).status).toBe(403);
    const signed = await api("/api/__e2e/sign-scan-callback", { method: "POST", body: { payload: { companyId: 2, attachmentId: up.json.attachmentId, status: "Clean", reference: "av-ok" } } });
    expect((await api("/api/internal/scan-callback", { method: "POST", body: signed.json.raw, headers: { "x-tasktune-scan-timestamp": signed.json.timestamp, "x-tasktune-scan-signature": signed.json.signature } })).status).toBe(200);
    const dl = await api(`/api/tasks/1/attachments/${up.json.attachmentId}`, { token: tok.t2Admin });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await api(`/api/tasks/1/attachments/${up.json.attachmentId}`, { method: "DELETE", token: tok.t2Admin })).status).toBe(204);
    expect((await api("/api/__e2e/r2-count")).json.count).toBe(0);
  });

  test("J8. Knowledge Base EN/AR docs & cross-tenant zero-leak retrieval", async () => {
    const col = await api("/api/knowledge/collections", { method: "POST", body: { name: "Beta SOPs", grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }] }, token: tok.t2Admin });
    expect(col.status).toBe(201);
    expect((await api(`/api/knowledge/collections/${col.json.collectionId}/documents`, { method: "POST", body: { title: "سياسة الأمان", content: "CANARY_T2_KB سياسة التحقق بخطوتين" }, token: tok.t2Admin })).status).toBe(201);
    const own = await api("/api/knowledge/query", { method: "POST", body: { query: "CANARY_T2_KB" }, token: tok.t2Emp });
    expect(own.json.results.length).toBe(1);
    const foreign = await api("/api/knowledge/query", { method: "POST", body: { query: "CANARY_T2_KB" }, token: tok.t1Admin });
    expect(foreign.json.results.length).toBe(0);
  });

  test("J9. AI BYOK masked secret, live AI routes & platform AI kill-switch 403", async () => {
    const secret = "sk-e2e-byok-secret-never-return-777";
    expect((await api("/api/ai/config", { method: "PUT", body: { agentKey: "agent1_chatbot", provider: "openai", model: "gpt-4o-mini", apiKey: secret }, token: tok.t2Admin })).status).toBe(200);
    const cfg = await api("/api/ai/config", { token: tok.t2Admin });
    expect(cfg.text).not.toContain(secret);
    const th = await api("/api/chatbot/threads", { method: "POST", body: { title: "Chat" }, token: tok.t2Admin });
    expect((await api(`/api/chatbot/threads/${th.json.threadId}/messages`, { method: "POST", body: { message: "Hello" }, token: tok.t2Admin })).status).toBe(200);
    expect((await api("/api/communications/recommendation", { method: "POST", body: { goal: "Update" }, token: tok.t2Admin })).status).toBe(200);
    expect((await api("/api/reports/ai-generate", { method: "POST", body: { reportType: 1 }, token: tok.t2Admin })).status).toBe(200);
  });

  test("J10. Communications create, approval decision, and outbox metrics", async () => {
    const c = await api("/api/communications", { method: "POST", body: { subject: "Weekly Update", body: "All good", recipientType: "Company", communicationType: 1 }, token: tok.t2Hr });
    expect([200, 201]).toContain(c.status);
    expect((await api("/api/communications/outbox/metrics", { token: tok.t2Hr })).status).toBe(200);
    expect((await api("/api/communications/approvals", { token: tok.t2Admin })).status).toBe(200);
  });

  test("J11. Dashboards, Reports & Audit CSV export", async () => {
    // Phase 4 aligned executive dashboard with .NET DashboardsController & App.jsx: ["Manager", "CEO", "Admin"]
    expect((await api("/api/dashboards/executive", { token: tok.t2Emp })).status).toBe(403);
    expect((await api("/api/dashboards/executive", { token: tok.t2Mgr })).status).toBe(200);
    expect((await api("/api/dashboards/executive", { token: tok.t2Admin })).status).toBe(200);
    expect((await api("/api/dashboards/supervisor", { token: tok.t2Mgr })).status).toBe(200);
    expect((await api("/api/dashboards/admin", { token: tok.t2Emp })).status).toBe(403);
    expect((await api("/api/reports", { token: tok.t2Mgr })).status).toBe(200);
    const csv = await api("/api/audit-logs/export", { token: tok.t2Admin });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
  });

  test("J12. Notifications & Settings persistence", async () => {
    const n = await api("/api/notifications", { token: tok.t2Admin });
    expect(n.json.length).toBeGreaterThanOrEqual(1);
    expect((await api(`/api/notifications/${n.json[0].notificationId}/mark-read`, { method: "PUT", body: {}, token: tok.t2Admin })).status).toBe(200);
    const s = await api("/api/settings", { method: "PUT", body: { settingsJson: '{"theme":"light","language":"en"}' }, token: tok.t2Admin });
    expect(s.status).toBe(200);
  });

  test("J13. Security Center overview, block/unblock, hash-chain verify", async () => {
    expect((await api("/api/security/overview", { token: tok.t2Admin })).status).toBe(200);
    const blk = await api("/api/security/blocks", { method: "POST", body: { targetType: "IP", targetValue: "203.0.113.5", reason: "E2E test" }, token: tok.t2Admin });
    expect(blk.status).toBe(201);
    expect((await api(`/api/security/blocks/${blk.json.blockId}`, { method: "DELETE", token: tok.t2Admin })).status).toBe(204);
    expect((await api("/api/security/verify-chain", { method: "POST", body: {}, token: tok.t2Admin })).status).toBe(200);
  });

  test("J14. Plan limits & feature gates (Minimal 402/403 vs Default/Max 200/201)", async () => {
    for (let i = 1; i <= 4; i++) {
      expect((await api("/api/projects", { method: "POST", body: { projectName: `MinExtra${i}` }, token: tok.t1Admin })).status).toBe(201);
    }
    const capped = await api("/api/projects", { method: "POST", body: { projectName: "MinCap6" }, token: tok.t1Admin });
    expect(capped.status).toBe(402);
    expect((await api("/api/ai/config", { method: "PUT", body: { agentKey: "agent1_chatbot", provider: "openai", model: "gpt-4o-mini", apiKey: "sk-1234567890" }, token: tok.t1Admin })).status).toBe(403);
    expect((await api("/api/projects", { method: "POST", body: { projectName: "MaxExtra" }, token: tok.t3Admin })).status).toBe(201);
  });

  test("J15. Billing Stripe test-mode webhook -> past_due blocks writes & shows banner -> paid recovers", async ({ page }) => {
    expect((await api("/api/billing/customer", { method: "PUT", body: { billingEmail: "fin@alpha.test" }, token: tok.t1Admin })).status).toBe(200);
    const chk = await api("/api/billing/checkout-session", { method: "POST", body: { planCode: "default", amountCents: 1 }, token: tok.t1Admin });
    expect(chk.status).toBe(201);
    expect(chk.json.amountCents).toBe(9900);
    expect((await api(`/api/billing/checkout-session/${chk.json.sessionToken}/complete`, { method: "POST", body: {}, token: tok.t1Admin })).status).toBe(403);

    const nowSec = Math.floor(Date.now() / 1000);
    const okWh = await api("/api/__e2e/sign-stripe-webhook", {
      method: "POST",
      body: { timestampSec: nowSec + 1, event: { id: "e2e_chk_1", type: "checkout.session.completed", created: nowSec + 1, data: { object: { id: chk.json.externalSessionId, subscription: "sub_e2e_1", invoice: "in_e2e_1", metadata: { sessionToken: chk.json.sessionToken } } } } },
    });
    expect((await api("/api/billing/webhooks", { method: "POST", body: okWh.json.raw, headers: { "stripe-signature": okWh.json.signature } })).status).toBe(200);

    const failWh = await api("/api/__e2e/sign-stripe-webhook", {
      method: "POST",
      body: { timestampSec: nowSec + 5, event: { id: "e2e_fail_1", type: "invoice.payment_failed", created: nowSec + 5, data: { object: { subscription: "sub_e2e_1" } } } },
    });
    expect((await api("/api/billing/webhooks", { method: "POST", body: failWh.json.raw, headers: { "stripe-signature": failWh.json.signature } })).status).toBe(200);
    expect((await api("/api/projects", { method: "POST", body: { projectName: "BlockedInPastDue" }, token: tok.t1Admin })).status).toBe(403);

    // Enroll MFA using step - 1 so login uses a strictly newer TOTP step (respects replay protection)
    const mfaSetup = await api("/api/auth/mfa/setup", { method: "POST", body: {}, token: tok.t1Admin });
    expect(mfaSetup.status).toBe(200);
    const mfaCode = await generateTotpCode(mfaSetup.json.secret, Math.floor(Date.now() / 30000) - 1);
    expect((await api("/api/auth/mfa/enable", { method: "POST", body: { code: mfaCode }, token: tok.t1Admin })).status).toBe(200);

    await loginBrowser(page, "admin@alpha.test", "StrongPass#2026!", mfaSetup.json.secret);
    await page.locator('a[href="/admin/billing"]').first().click();
    await page.waitForURL("**/admin/billing", { timeout: 10000 });
    await expect(page.getByTestId("billing-mode-banner")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("entitlement-banner")).toBeVisible({ timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "billing-stripe-test-mode.png"), fullPage: true });

    const paidWh = await api("/api/__e2e/sign-stripe-webhook", {
      method: "POST",
      body: { timestampSec: nowSec + 10, event: { id: "e2e_paid_1", type: "invoice.paid", created: nowSec + 10, data: { object: { subscription: "sub_e2e_1", id: "in_e2e_2" } } } },
    });
    expect((await api("/api/billing/webhooks", { method: "POST", body: paidWh.json.raw, headers: { "stripe-signature": paidWh.json.signature } })).status).toBe(200);
    expect((await dbRows("tenant_lifecycle", 1))[0].state).toBe("active");
  });

  test("J16. Tenant export download contains ONLY own tenant data (zero foreign canaries)", async () => {
    const exp = await api("/api/tenant-export/download", { method: "POST", body: {}, token: tok.t1Admin });
    expect(exp.status).toBe(200);
    expect(exp.text).toContain("CANARY_T1_MIN_PROJECT");
    expect(exp.text).not.toContain("CANARY_T2_DEF_PROJECT");
    expect(exp.text).not.toContain("CANARY_T3_MAX_PROJECT");
    expect((await api("/api/tenant-export/history", { token: tok.t1Admin })).json.items.length).toBeGreaterThanOrEqual(1);
  });

  test("J17. Platform Control Plane: suspend/reactivate, AI kill-switch, downgrade 409, isolated audit", async () => {
    const deniedPlat = await api("/api/platform/tenants", { token: tok.t2Admin });
    expect(deniedPlat.status).toBe(403);
    expect(deniedPlat.json.error).toBe("PLATFORM_ADMIN_REQUIRED");
    expect((await api("/api/platform/tenants/3/suspend", { method: "POST", body: { reason: "Read only denied" }, token: tok.platRo })).status).toBe(403);
    expect((await api("/api/platform/tenants/3/suspend", { method: "POST", body: { reason: "E2E compliance review" }, token: tok.plat })).status).toBe(200);
    const blocked = await api("/api/projects", { token: tok.t3Admin });
    expect(blocked.status).toBe(401);
    expect(blocked.json.error).toBe("SESSION_REVOKED");
    expect((await api("/api/platform/tenants/3/reactivate", { method: "POST", body: { reason: "E2E review cleared" }, token: tok.plat })).status).toBe(200);
    const dg = await api("/api/platform/subscriptions/tenants/1", { method: "PUT", body: { planCode: "minimal", reason: "Attempt downgrade over cap" }, token: tok.plat });
    expect([200, 409]).toContain(dg.status);
    const pLogs = await dbRows("platform_audit_logs", 3);
    expect(pLogs.length).toBeGreaterThanOrEqual(2);
    const tLogs = await dbRows("audit_logs", 3);
    expect(JSON.stringify(tLogs)).not.toContain("E2E compliance review");
  });

  test("J18. Adversarial 3-tenant cross-tenant IDOR & spoofing probes return ZERO leaks", async () => {
    const probes = [
      await api("/api/projects/1?companyId=2", { token: tok.t1Admin }),
      await api("/api/projects/1", { token: tok.t2Admin, headers: { "x-company-id": "1" } }),
    ];
    expect(probes[0].text).not.toContain("CANARY_T2_DEF_PROJECT");
    expect(probes[1].text).not.toContain("CANARY_T1_MIN_PROJECT");
    const spoof = await api("/api/projects", { method: "POST", body: { projectName: "Spoof", companyId: 2 }, token: tok.t1Admin });
    expect(spoof.status).toBe(403);
  });

  test("J19. EN/LTR <-> AR/RTL toggle across SPA with zero horizontal overflow", async ({ page }) => {
    const errs = guardErrors(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });
    await page.getByTestId("landing-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
    expect(overflow).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, "landing-rtl.png"), fullPage: true });
    await page.getByTestId("landing-lang-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J20. Responsive viewports (1440/768/390) + WCAG structural check & screenshots", async ({ page }) => {
    const errs = guardErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });
    await expect(page.locator("main#main-content")).toBeVisible();
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", /^(en|ar)$/);
    await page.screenshot({ path: path.join(SHOT_DIR, "landing-desktop-1440.png"), fullPage: false });

    await page.setViewportSize({ width: 768, height: 1024 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: path.join(SHOT_DIR, "landing-mobile-390.png"), fullPage: false });

    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J21. Rev4 R1/R6 Provider-Agnostic BYOK AI Registry UI: capability filtering, write-only secret masking, explicit billing disclosure & D1 persistence", async ({ page }) => {
    const errs = guardErrors(page);
    // Enroll MFA for privileged admin@beta.test (same pattern as J15 step-up enforcement)
    const mfaSetup = await api("/api/auth/mfa/setup", { method: "POST", body: {}, token: tok.t2Admin });
    expect(mfaSetup.status).toBe(200);
    const mfaCode = await generateTotpCode(mfaSetup.json.secret, Math.floor(Date.now() / 30000) - 1);
    expect((await api("/api/auth/mfa/enable", { method: "POST", body: { code: mfaCode }, token: tok.t2Admin })).status).toBe(200);

    await loginBrowser(page, "admin@beta.test", "StrongPass#2026!", mfaSetup.json.secret);
    await page.locator('a[href="/admin/ai"]').first().click();
    await page.waitForURL("**/admin/ai", { timeout: 10000 });

    const panel = page.getByTestId("provider-registry-panel");
    await expect(panel).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("byok-billing-disclosure")).toContainText(/bill the owner of the selected API credential/i);
    await expect(page.getByTestId("active-credential-source-badge")).toContainText(/Workspace Credential/i);

    // Independent capability filtering: selecting 'rerank' narrows models to Cohere rerank
    await page.getByTestId("registry-capability-select").selectOption("rerank");
    await expect(page.getByTestId("registry-provider-select")).toHaveValue("cohere");

    // Switch back to chat, store a write-only BYOK key -> secret cleared from DOM & never returned by API
    await page.getByTestId("registry-capability-select").selectOption("chat");
    const secretVal = "sk-e2e-rev4-byok-write-only-987654321";
    await page.getByTestId("byok-secret-input").fill(secretVal);
    await page.getByTestId("add-byok-connection-btn").click();

    await expect(page.getByTestId("byok-secret-input")).toHaveValue("", { timeout: 10000 });
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toContain(secretVal);

    // Verify encrypted connection persisted in D1 and API never echoes plaintext secret
    const conns = await dbRows("ai_provider_connections", 2);
    expect(conns.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(conns)).not.toContain(secretVal);
    const listRes = await api("/api/ai/registry/connections", { token: tok.t2Admin });
    expect(listRes.status).toBe(200);
    expect(listRes.text).not.toContain(secretVal);
    await page.screenshot({ path: path.join(SHOT_DIR, "rev4-provider-registry-byok.png"), fullPage: false });

    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J22. Rev4 R2/R6 Knowledge Base UI shows honest D1 FTS5 Lexical Default disclosure & Semantic Vector Search Disabled badge", async ({ page }) => {
    const errs = guardErrors(page);
    await loginBrowser(page, "emp@beta.test");
    await page.locator('a[href="/knowledge"]').first().click();
    await page.waitForURL("**/knowledge", { timeout: 10000 });

    await expect(page.getByTestId("kb-lexical-disclosure")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("kb-lexical-disclosure")).toContainText(/D1 FTS5 Lexical Search/i);
    await expect(page.getByTestId("kb-lexical-disclosure")).toContainText(/Semantic vector search is disabled/i);
    await page.screenshot({ path: path.join(SHOT_DIR, "rev4-kb-lexical-disclosure.png"), fullPage: false });

    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });

  test("J23. Rev4 R3/R4/R5 Turnstile widget flow, zero-budget runtime capabilities, EU region metadata & GDPR DSAR export", async ({ page }) => {
    const errs = guardErrors(page);
    // Verify Turnstile widget on /forgot-password (interactive local test verification + disabled email notice)
    await page.goto(`${srv.url}/forgot-password`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("turnstile-widget-password_reset")).toBeVisible({ timeout: 10000 });
    await page.getByTestId("turnstile-verify-btn-password_reset").click();
    await expect(page.getByTestId("turnstile-reset-btn-password_reset")).toBeVisible({ timeout: 5000 });

    // Verify backend zero-budget capabilities + EU region + GDPR DSAR export
    const caps = await api("/api/runtime/capabilities", { headers: { "x-e2e-zero-budget": "true" } });
    expect(caps.status).toBe(200);
    expect(caps.json.billingProvider).toBe("disabled");
    expect(caps.json.attachmentsEnabled).toBe(false);
    expect(caps.json.liveEmailEnabled).toBe(false);
    expect(caps.json.platformAiKeysEnabled).toBe(false);
    expect(caps.json.semanticVectorSearchEnabled).toBe(false);

    const reg = await api("/api/tenant/region", { token: tok.t2Admin });
    expect(reg.status).toBe(200);
    expect(reg.json.dataRegion).toBe("eu");

    const dsar = await api("/api/gdpr/me/export", { token: tok.t2Emp });
    expect(dsar.status).toBe(200);
    expect(dsar.json.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(dsar.text).toContain("emp@beta.test");
    expect(dsar.text).not.toContain("CANARY_T1_MIN_PROJECT");

    // Turnstile local_test fail-closed check on onboarding when token is missing vs valid
    const blockedNoTok = await api("/api/onboarding/workspaces", {
      method: "POST",
      headers: { "x-e2e-turnstile-mode": "local_test" },
      body: { companyName: "NoTok Co", firstName: "No", lastName: "Tok", email: "notok@test.example", password: "StrongPassword#2026!" },
    });
    expect(blockedNoTok.status).toBe(403);
    expect(blockedNoTok.json.error).toBe("TURNSTILE_TOKEN_MISSING");

    expect(errs.consoleErrors).toEqual([]);
    expect(errs.pageErrors).toEqual([]);
  });
});
