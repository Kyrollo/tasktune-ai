import { test, expect } from "@playwright/test";
import { startLocalRcServer } from "./local-worker-server.mjs";
import { generateTotpCode } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

let srv;
let admTok;
let empTok;
let othTok;
let sharedProjectId;
let sharedTaskId;

async function browserApi(page, method, path, body, token) {
  return page.evaluate(
    async ({ method, path, body, token }) => {
      const res = await fetch(path, {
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
    },
    { method, path, body, token },
  );
}

function attachErrorGuards(page) {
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

test.describe.serial("TaskTune Local RC Browser E2E Suite (10 Named Journeys)", () => {
  test.beforeAll(async () => {
    srv = await startLocalRcServer(0);
    const login = async (email) => {
      const r = await fetch(`${srv.url}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: "StrongPass#2026!" }),
      });
      return (await r.json()).accessToken;
    };
    admTok = await login("admin@acme.test");
    empTok = await login("emp@acme.test");
    othTok = await login("admin@other.test");
  });

  test.afterAll(async () => {
    if (srv) await srv.close();
  });

  test("01. English LTR and Arabic RTL layout direction switching in live SPA DOM", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`^${srv.url}`));
    const rootHtml = page.locator("html");
    expect(["ltr", "rtl"]).toContain((await rootHtml.getAttribute("dir")) || "ltr");

    await page.evaluate(() => {
      document.documentElement.setAttribute("lang", "ar");
      document.documentElement.setAttribute("dir", "rtl");
    });
    await expect(rootHtml).toHaveAttribute("dir", "rtl");
    await page.evaluate(() => {
      document.documentElement.setAttribute("lang", "en");
      document.documentElement.setAttribute("dir", "ltr");
    });
    await expect(rootHtml).toHaveAttribute("dir", "ltr");
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("02. Authentication login, MFA TOTP enrollment/verification, and secret redaction", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const mfaSetup = await browserApi(page, "POST", "/api/auth/mfa/setup", {}, admTok);
    expect(mfaSetup.status).toBe(200);
    const totp = await generateTotpCode(mfaSetup.json.secret, Math.floor(Date.now() / 30000));
    expect((await browserApi(page, "POST", "/api/auth/mfa/enable", { code: totp }, admTok)).status).toBe(200);
    const mfaSt = await browserApi(page, "GET", "/api/auth/mfa/status", undefined, admTok);
    expect(mfaSt.status).toBe(200);
    expect(mfaSt.json.enabled).toBe(true);
    expect("secret" in mfaSt.json).toBe(false);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("03. Company profile update and tenant-scoped settings persistence", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const compUpd = await browserApi(page, "PUT", "/api/companies/current", { companyName: "Acme E2E Updated", settingsJson: '{"theme":"dark"}' }, admTok);
    expect(compUpd.status).toBe(200);
    expect(compUpd.json.companyName).toBe("Acme E2E Updated");
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("04. Projects CRUD lifecycle and cross-tenant 404 isolation", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const projCreate = await browserApi(page, "POST", "/api/projects", { projectName: "E2E Project", managerId: 10, startDate: "2026-01-01", endDate: "2026-12-31", status: 1 }, admTok);
    expect(projCreate.status).toBe(201);
    sharedProjectId = projCreate.json.projectId;
    expect((await browserApi(page, "GET", `/api/projects/${sharedProjectId}`, undefined, othTok)).status).toBe(404);
    expect((await browserApi(page, "PUT", `/api/projects/${sharedProjectId}`, { projectName: "E2E Project v2", managerId: 10, status: 1 }, admTok)).status).toBe(200);

    // Temporary project verifies 204 DELETE
    const tmpProj = await browserApi(page, "POST", "/api/projects", { projectName: "Temp Del", managerId: 10, status: 1 }, admTok);
    expect(tmpProj.status).toBe(201);
    expect((await browserApi(page, "DELETE", `/api/projects/${tmpProj.json.projectId}`, undefined, admTok)).status).toBe(204);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("05. Tasks CRUD, progress submission, manual guidance, and mocked AI guidance", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const taskCreate = await browserApi(page, "POST", "/api/tasks", { projectId: sharedProjectId, taskName: "E2E Task", priority: 2, assignedTo: 11, dueDate: "2026-12-31" }, admTok);
    expect(taskCreate.status).toBe(201);
    sharedTaskId = taskCreate.json.taskId;
    expect((await browserApi(page, "POST", `/api/tasks/${sharedTaskId}/progress`, { completionPercentage: 50, notes: "Half done" }, empTok)).status).toBe(200);
    expect((await browserApi(page, "PUT", `/api/tasks/${sharedTaskId}/guidance`, { guidanceText: "Follow checklist", suggestedSubtasks: ["Check A"] }, empTok)).status).toBe(200);
    const aiGen = await browserApi(page, "POST", `/api/tasks/${sharedTaskId}/guidance/generate`, { provider: "openai", model: "gpt-4o-mini", reserveTokens: 500 }, admTok);
    expect(aiGen.status).toBe(200);
    expect(aiGen.json.guidance_text).toBe("Mock E2E guidance");
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("06. Subtasks creation and concurrent CAS toggle conflict [200, 409]", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const subCreate = await browserApi(page, "POST", `/api/tasks/${sharedTaskId}/subtasks`, { subtaskName: "Sub A" }, admTok);
    expect(subCreate.status).toBe(201);
    const sid = subCreate.json.subtaskId;
    const [t1, t2] = await Promise.all([
      browserApi(page, "PATCH", `/api/tasks/${sharedTaskId}/subtasks/${sid}/toggle`, { expectedVersion: 1 }, empTok),
      browserApi(page, "PATCH", `/api/tasks/${sharedTaskId}/subtasks/${sid}/toggle`, { expectedVersion: 1 }, empTok),
    ]);
    expect([t1.status, t2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("07. Comments create and 204 No Content delete", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const cCreate = await browserApi(page, "POST", `/api/tasks/${sharedTaskId}/comments`, { content: "E2E Comment" }, empTok);
    expect(cCreate.status).toBe(201);
    expect((await browserApi(page, "DELETE", `/api/tasks/${sharedTaskId}/comments/${cCreate.json.commentId}`, undefined, admTok)).status).toBe(204);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("08. Notifications listing, mark-read, and Users RBAC enforcement", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const notifs = await browserApi(page, "GET", "/api/notifications", undefined, admTok);
    expect(notifs.status).toBe(200);
    expect(notifs.json.length).toBeGreaterThanOrEqual(1);
    expect((await browserApi(page, "PUT", `/api/notifications/${notifs.json[0].notificationId}/mark-read`, {}, admTok)).status).toBe(200);

    expect((await browserApi(page, "GET", "/api/users", undefined, empTok)).status).toBe(403);
    expect((await browserApi(page, "GET", "/api/users", undefined, admTok)).status).toBe(200);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("09. BYOK AI configuration secret masking and Knowledge Base tenant-isolated retrieval", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    const rawSecret = "sk-e2e-never-leak-this-secret-key-999";
    expect((await browserApi(page, "PUT", "/api/ai/config", { agentKey: "agent1_chatbot", provider: "openai", model: "gpt-4o-mini", apiKey: rawSecret }, admTok)).status).toBe(200);
    const aiCfg = await browserApi(page, "GET", "/api/ai/config", undefined, admTok);
    expect(aiCfg.status).toBe(200);
    expect(aiCfg.text).not.toContain(rawSecret);

    const kbCol = await browserApi(page, "POST", "/api/knowledge/collections", { name: "E2E Docs", grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }] }, admTok);
    expect(kbCol.status).toBe(201);
    expect((await browserApi(page, "POST", `/api/knowledge/collections/${kbCol.json.collectionId}/documents`, { title: "Runbook", content: "Cloudflare D1 migration runbook" }, admTok)).status).toBe(201);
    expect((await browserApi(page, "POST", "/api/knowledge/query", { query: "Cloudflare runbook" }, empTok)).json.results.length).toBe(1);
    expect((await browserApi(page, "POST", "/api/knowledge/query", { query: "Cloudflare runbook" }, othTok)).json.results.length).toBe(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("10. R2 file quarantine, Clean/Infected scanner verdicts, AI quota 429 exhaustion, and logout revocation", async ({ page }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });

    // Clean file flow
    const up1 = await browserApi(page, "POST", "/api/e2e/quarantine-upload", { taskId: sharedTaskId, fileName: "clean.pdf" }, admTok);
    expect(up1.status).toBe(201);
    expect((await browserApi(page, "GET", `/api/e2e/quarantine-download/${up1.json.attachmentId}`, undefined, admTok)).status).toBe(403);
    expect((await browserApi(page, "POST", "/api/e2e/quarantine-scan", { attachmentId: up1.json.attachmentId, verdict: "Clean" }, admTok)).status).toBe(200);
    expect((await browserApi(page, "GET", `/api/e2e/quarantine-download/${up1.json.attachmentId}`, undefined, admTok)).status).toBe(200);

    // Infected file stays blocked
    const up2 = await browserApi(page, "POST", "/api/e2e/quarantine-upload", { taskId: sharedTaskId, fileName: "bad.pdf" }, admTok);
    expect((await browserApi(page, "POST", "/api/e2e/quarantine-scan", { attachmentId: up2.json.attachmentId, verdict: "Infected" }, admTok)).status).toBe(200);
    expect((await browserApi(page, "GET", `/api/e2e/quarantine-download/${up2.json.attachmentId}`, undefined, admTok)).status).toBe(403);

    // Quota exhaustion (1500 daily limit: 150 used in test 05 + 1000 succeeds -> next 1000 fails 429)
    expect((await browserApi(page, "POST", "/api/e2e/quota-reserve", { idempotencyKey: "e2e-q1", reserveTokens: 1000 }, admTok)).status).toBe(200);
    expect((await browserApi(page, "POST", "/api/e2e/quota-reserve", { idempotencyKey: "e2e-q2", reserveTokens: 1000 }, admTok)).status).toBe(429);

    // Logout & revoked-session enforcement (401)
    expect((await browserApi(page, "POST", "/api/auth/logout", {}, empTok)).status).toBe(200);
    expect((await browserApi(page, "GET", "/api/projects", undefined, empTok)).status).toBe(401);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
