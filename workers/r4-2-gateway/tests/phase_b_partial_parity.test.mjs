// Phase B — Direct positive & negative HTTP contract tests closing 22 remaining PARTIAL_PARITY items.
// (23rd item PositionsController.GetPosition is covered directly in notification.test.mjs.)
// Evidence level: Local integration (LocalD1ContractAdapter; mocked AI fetch where noted).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { generateTotpCode } from "../src/core/totp_mfa.mjs";

const JWT_SECRET = "phase-b-parity-jwt-secret-32-bytes-minimum!!";
const MFA_ENC_KEY = "phase-b-mfa-encryption-test-key-32-bytes!!";
const BYOK_KEY = "phase-b-byok-keyring-v1-secret-32-bytes!!";

async function setup(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = new Date().toISOString();
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Tenant A', 'tenant-a', 'Active', '${now}', '${now}'),
      (2, 'Tenant B', 'tenant-b', 'Active', '${now}', '${now}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
      (1, 10, 'admin@a.test', 'Alice Admin', 'Admin', 5, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 11, 'ceo@a.test', 'Carol CEO', 'Owner', 4, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 12, 'hr@a.test', 'Hana HR', 'Manager', 3, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 13, 'mgr@a.test', 'Mark Manager', 'Manager', 2, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 14, 'sup@a.test', 'Sam Supervisor', 'Manager', 1, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 15, 'emp@a.test', 'Eve Employee', 'Member', 0, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (2, 20, 'admin@b.test', 'Bob Admin', 'Admin', 5, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (2, 21, 'emp@b.test', 'Ben Employee', 'Member', 0, 1, 'fixture', 'pbkdf2', 0, 1, '${now}', '${now}');
  `);
  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const gateway = createR42Gateway();
  const baseEnv = {
    JWT_SECRET,
    MFA_ENC_KEY,
    BYOK_ENC_KEY_ACTIVE_ID: "v1",
    BYOK_ENC_KEYS_JSON: JSON.stringify({ v1: BYOK_KEY }),
    ENFORCE_DAILY_QUOTA: "false",
    ...extraEnv,
  };
  const send = (method, path, body, token = null, envOverrides = {}) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    return gateway.fetch(
      new Request(`https://example.test${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ...baseEnv, DB: reqDb, ...envOverrides },
    );
  };
  const tok = (sub, companyId, role) => jwt.issue({ sub, companyId, role });
  return { db, send, tok, now };
}

test("Phase B: HealthCheckController.Check GET /api/health (200 healthy, 503 degraded/unhealthy, no secret leak)", async (t) => {
  const { send } = await setup(t);
  const ok = await send("GET", "/api/health");
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.status, "Healthy");
  assert.ok(typeof body.timestamp === "string");
  assert.equal(JSON.stringify(body).includes(JWT_SECRET), false);

  const degraded = await send("GET", "/api/health", undefined, null, { DB: null });
  assert.equal(degraded.status, 503);
  assert.equal((await degraded.json()).status, "Degraded");

  const brokenDb = { prepare: () => { throw new Error("secret-connection-string"); } };
  const unhealthy = await send("GET", "/api/health", undefined, null, { DB: brokenDb });
  assert.equal(unhealthy.status, 503);
  const unText = await unhealthy.text();
  assert.equal(unText.includes("secret-connection-string"), false);
});

test("Phase B: AIConfig GetModels/GetUsageByKey, TenantUsage GetCurrentMonth, Chatbot GetThreads", async (t) => {
  const { db, send, tok, now } = await setup(t);
  const adminA = await tok(10, 1, "Admin");
  const empA = await tok(15, 1, "Employee");

  // Unauthenticated -> 401
  assert.equal((await send("GET", "/api/ai/models")).status, 401);
  // AIConfigController.GetModels -> 200
  const modelsRes = await send("GET", "/api/ai/models", undefined, empA);
  assert.equal(modelsRes.status, 200);
  const modelsJson = await modelsRes.json();
  assert.ok(Array.isArray(modelsJson.providers) && modelsJson.providers.includes("openai"));

  // AIConfigController.GetUsageByKey -> 403 Employee, 200 Admin
  assert.equal((await send("GET", "/api/ai/usage-by-key", undefined, empA)).status, 403);
  const usageKeyRes = await send("GET", "/api/ai/usage-by-key", undefined, adminA);
  assert.equal(usageKeyRes.status, 200);
  assert.ok(Array.isArray((await usageKeyRes.json()).items));

  // TenantUsageController.GetCurrentMonth -> 401 unauth, 400 invalid year/month, 200 valid
  assert.equal((await send("GET", "/api/tenant/usage")).status, 401);
  assert.equal((await send("GET", "/api/tenant/usage?year=1999", undefined, adminA)).status, 400);
  assert.equal((await send("GET", "/api/tenant/usage?month=13", undefined, adminA)).status, 400);
  const curMonth = await send("GET", "/api/tenant/usage", undefined, adminA);
  assert.equal(curMonth.status, 200);
  const curMonthJson = await curMonth.json();
  assert.equal(curMonthJson.companyId, 1);

  // ChatbotController.GetThreads -> 401 unauth, 200 tenant-isolated list
  db.exec(`INSERT INTO ai_conversations (company_id, id, user_id, agent_key, title, created_at, updated_at) VALUES
    (1, 1, 15, 'agent1_chatbot', 'Tenant A Thread', '${now}', '${now}'),
    (2, 1, 21, 'agent1_chatbot', 'Tenant B Secret Thread', '${now}', '${now}');`);
  assert.equal((await send("GET", "/api/chatbot/threads")).status, 401);
  const threadsRes = await send("GET", "/api/chatbot/threads", undefined, empA);
  assert.equal(threadsRes.status, 200);
  const threadsJson = await threadsRes.json();
  assert.equal(threadsJson.items.length, 1);
  assert.equal(threadsJson.items[0].title, "Tenant A Thread");
});

test("Phase B: AuthController DisableMfa, RevokeAllOtherSessions, RevokeSession (persistent auth enabled)", async (t) => {
  const { send } = await setup(t, { ENABLE_PERSISTENT_AUTH: "true" });

  // Unauthenticated -> 401
  assert.equal((await send("POST", "/api/auth/mfa/disable", {})).status, 401);
  assert.equal((await send("DELETE", "/api/auth/sessions")).status, 401);

  // Register account (creates session 1)
  const password = "StrongPhaseB#Password2026!";
  const reg = await send("POST", "/api/auth/register", {
    companyName: "AuthCo", email: "owner@authco.test", password, firstName: "Olivia", lastName: "Owner",
  });
  assert.equal(reg.status, 201);
  const s1 = await reg.json();

  // Create session 2 and session 3 via login
  const s2 = await (await send("POST", "/api/auth/login", { email: "owner@authco.test", password })).json();
  const s3 = await (await send("POST", "/api/auth/login", { email: "owner@authco.test", password })).json();
  const listBefore = await (await send("GET", "/api/auth/sessions", undefined, s1.accessToken)).json();
  assert.equal(listBefore.items.length, 3);
  const s2Row = listBefore.items.find((x) => !x.isCurrent && x.sessionId);
  assert.ok(s2Row);

  // AuthController.RevokeSession (single session) -> 204, cross-user 404
  const delOne = await send("DELETE", `/api/auth/sessions/${s2Row.sessionId}`, undefined, s1.accessToken);
  assert.equal(delOne.status, 204);
  assert.equal((await send("DELETE", "/api/auth/sessions/00000000-0000-0000-0000-000000000099", undefined, s1.accessToken)).status, 404);

  // Verify the remaining non-current session is revoked by RevokeAllOtherSessions while s1 stays active!
  const revokeOthers = await send("DELETE", "/api/auth/sessions", undefined, s1.accessToken);
  assert.equal(revokeOthers.status, 200);
  const revokeJson = await revokeOthers.json();
  assert.equal(revokeJson.revokedCount, 1);
  assert.equal((await send("GET", "/api/auth/sessions", undefined, s1.accessToken)).status, 200);
  const afterList = await (await send("GET", "/api/auth/sessions", undefined, s1.accessToken)).json();
  assert.equal(afterList.items.length, 1);
  assert.equal(afterList.items[0].isCurrent, true);
  // Both s2 and s3 must now fail 401 SESSION_REVOKED
  const s2Check = await send("GET", "/api/auth/sessions", undefined, s2.accessToken);
  const s3Check = await send("GET", "/api/auth/sessions", undefined, s3.accessToken);
  assert.equal(s2Check.status, 401);
  assert.equal(s3Check.status, 401);

  // AuthController.DisableMfa: setup -> enable -> reject bad pw/code -> disable 200 w/ password + recovery/TOTP
  const mfaSetup = await (await send("POST", "/api/auth/mfa/setup", {}, s1.accessToken)).json();
  const enableStep = Math.floor(Date.now() / 30000);
  const enableCode = await generateTotpCode(mfaSetup.secret, enableStep);
  assert.equal((await send("POST", "/api/auth/mfa/enable", { code: enableCode }, s1.accessToken)).status, 200);

  // Bad password -> 400
  assert.equal((await send("POST", "/api/auth/mfa/disable", { currentPassword: "WrongPassword#1!", code: mfaSetup.recoveryCodes[0] }, s1.accessToken)).status, 400);
  // Bad code -> 400
  assert.equal((await send("POST", "/api/auth/mfa/disable", { currentPassword: password, code: "000000" }, s1.accessToken)).status, 400);
  // Valid password + valid recovery code -> 200 & MFA disabled & recovery codes cleared
  const disRes = await send("POST", "/api/auth/mfa/disable", { currentPassword: password, code: mfaSetup.recoveryCodes[0] }, s1.accessToken);
  assert.equal(disRes.status, 200);
  assert.equal((await disRes.json()).enabled, false);
  const mfaStatus = await (await send("GET", "/api/auth/mfa/status", undefined, s1.accessToken)).json();
  assert.equal(mfaStatus.enabled, false);
  assert.equal(mfaStatus.recoveryCodesRemaining, 0);
});

test("Phase B: Communications RejectCommunication, RolePermissions GetPermissions, SecurityCenter GetEvents", async (t) => {
  const { db, send, tok, now } = await setup(t);
  const adminA = await tok(10, 1, "Admin");
  const empA = await tok(15, 1, "Employee");
  const adminB = await tok(20, 2, "Admin");

  // Seed communication approval in Tenant A
  const created = await (await send("POST", "/api/communications", {
    subject: "Launch Memo", body: "Needs review", recipientUserIds: [15], requiresApproval: true,
  }, adminA)).json();
  const appId = created.approvalId;
  assert.ok(appId);

  // Non-admin 403, cross-tenant 404, positive 200 reject, repeat 409
  assert.equal((await send("POST", `/api/communications/approvals/${appId}/reject`, { reason: "Nope" }, empA)).status, 403);
  assert.equal((await send("POST", `/api/communications/approvals/${appId}/reject`, { reason: "Cross" }, adminB)).status, 404);
  const rej = await send("POST", `/api/communications/approvals/${appId}/reject`, { reason: "Missing numbers" }, adminA);
  assert.equal(rej.status, 200);
  assert.equal((await rej.json()).decision, "Rejected");
  assert.equal((await send("POST", `/api/communications/approvals/${appId}/reject`, { reason: "Again" }, adminA)).status, 409);

  // RolePermissionsController.GetPermissions -> 403 Employee, 200 Admin
  assert.equal((await send("GET", "/api/role-permissions", undefined, empA)).status, 403);
  await send("PUT", "/api/role-permissions", { permissions: [{ roleId: 0, resource: "tasks", action: "read", canPerform: true }] }, adminA);
  const rpRes = await send("GET", "/api/role-permissions", undefined, adminA);
  assert.equal(rpRes.status, 200);
  assert.equal((await rpRes.json()).items.length, 1);

  // SecurityCenterController.GetEvents -> 403 Employee, 200 Admin, tenant-isolated
  db.exec(`INSERT INTO security_chain_heads (chain_key, last_seq, last_hash_hex, updated_at) VALUES
    ('tenant:1', 1, 'aa', '${now}'),
    ('tenant:2', 1, 'bb', '${now}');
    INSERT INTO security_events (scope, company_id, chain_key, chain_seq, event_type, severity, user_id, ip_address, action_taken, details_json, prev_hash_hex, event_hash_hex, created_at) VALUES
    ('tenant', 1, 'tenant:1', 1, 'LoginSuccess', 'Info', 10, '127.0.0.1', 'Allowed', '{}', '00', 'aa', '${now}'),
    ('tenant', 2, 'tenant:2', 1, 'TenantBEvent', 'Warning', 20, '127.0.0.1', 'Logged', '{}', '00', 'bb', '${now}');`);
  assert.equal((await send("GET", "/api/security/events", undefined, empA)).status, 403);
  const evRes = await send("GET", "/api/security/events?page=1&pageSize=10", undefined, adminA);
  assert.equal(evRes.status, 200);
  const evJson = await evRes.json();
  assert.equal(evJson.items.length, 1);
  assert.equal(evJson.items[0].event_type, "LoginSuccess");
});

test("Phase B: DashboardsController (employee/supervisor/hr/executive RBAC + tenant isolation)", async (t) => {
  const { send, tok } = await setup(t);
  const adminA = await tok(10, 1, "Admin");
  const ceoA = await tok(11, 1, "CEO");
  const hrA = await tok(12, 1, "HR");
  const mgrA = await tok(13, 1, "Manager");
  const supA = await tok(14, 1, "Supervisor");
  const empA = await tok(15, 1, "Employee");

  // Employee dashboard
  assert.equal((await send("GET", "/api/dashboards/employee")).status, 401);
  const empDash = await send("GET", "/api/dashboards/employee", undefined, empA);
  assert.equal(empDash.status, 200);
  assert.equal((await empDash.json()).companyId, 1);

  // Supervisor dashboard
  assert.equal((await send("GET", "/api/dashboards/supervisor", undefined, empA)).status, 403);
  assert.equal((await send("GET", "/api/dashboards/supervisor", undefined, supA)).status, 200);
  assert.equal((await send("GET", "/api/dashboards/supervisor", undefined, mgrA)).status, 200);

  // HR dashboard
  assert.equal((await send("GET", "/api/dashboards/hr", undefined, empA)).status, 403);
  assert.equal((await send("GET", "/api/dashboards/hr", undefined, supA)).status, 403);
  const hrDash = await send("GET", "/api/dashboards/hr", undefined, hrA);
  assert.equal(hrDash.status, 200);
  assert.equal((await hrDash.json()).dashboard, "hr");

  // Executive dashboard
  assert.equal((await send("GET", "/api/dashboards/executive", undefined, empA)).status, 403);
  assert.equal((await send("GET", "/api/dashboards/executive", undefined, hrA)).status, 403);
  assert.equal((await send("GET", "/api/dashboards/executive", undefined, ceoA)).status, 200);
  assert.equal((await send("GET", "/api/dashboards/executive", undefined, adminA)).status, 200);
});

test("Phase B: KnowledgeBase GetAssignees/GetCollections/GetDocuments/UpdateCollection", async (t) => {
  const { send, tok } = await setup(t);
  const adminA = await tok(10, 1, "Admin");
  const empA = await tok(15, 1, "Employee");
  const adminB = await tok(20, 2, "Admin");

  // GetAssignees -> 403 Employee, 200 Admin
  assert.equal((await send("GET", "/api/knowledge/assignees", undefined, empA)).status, 403);
  const assRes = await send("GET", "/api/knowledge/assignees", undefined, adminA);
  assert.equal(assRes.status, 200);
  const assJson = await assRes.json();
  assert.ok(Array.isArray(assJson.users) && assJson.users.every((u) => u.email.endsWith("@a.test")));

  // Create collection granted to Employee role + private ungranted collection + doc in Tenant A
  const col = await (await send("POST", "/api/knowledge/collections", {
    name: "Policies v1",
    description: "Old",
    grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }],
  }, adminA)).json();
  const privCol = await (await send("POST", "/api/knowledge/collections", { name: "Private Admin", description: "Hidden" }, adminA)).json();
  await send("POST", `/api/knowledge/collections/${col.collectionId}/documents`, { title: "Handbook", content: "Welcome to Tenant A" }, adminA);

  // GetCollections -> 200 tenant-isolated & grant-scoped (ungranted private hidden from Employee)
  const colsA = await send("GET", "/api/knowledge/collections", undefined, empA);
  assert.equal(colsA.status, 200);
  assert.equal((await colsA.json()).items.length, 1);
  assert.equal((await send("GET", `/api/knowledge/collections/${privCol.collectionId}/documents`, undefined, empA)).status, 404);
  assert.equal((await (await send("GET", "/api/knowledge/collections", undefined, adminB)).json()).items.length, 0);

  // GetDocuments -> 200 positive, 404 cross-tenant
  const docsOk = await send("GET", `/api/knowledge/collections/${col.collectionId}/documents`, undefined, empA);
  assert.equal(docsOk.status, 200);
  assert.equal((await docsOk.json()).items[0].title, "Handbook");
  assert.equal((await send("GET", `/api/knowledge/collections/${col.collectionId}/documents`, undefined, adminB)).status, 404);

  // UpdateCollection -> 403 Employee, 404 cross-tenant, 200 persisted update
  assert.equal((await send("PUT", `/api/knowledge/collections/${col.collectionId}`, { name: "Nope" }, empA)).status, 403);
  assert.equal((await send("PUT", `/api/knowledge/collections/${col.collectionId}`, { name: "Cross" }, adminB)).status, 404);
  const upd = await send("PUT", `/api/knowledge/collections/${col.collectionId}`, { name: "Policies v2", description: "Updated" }, adminA);
  assert.equal(upd.status, 200);
  const updJson = await upd.json();
  assert.equal(updJson.name, "Policies v2");
  assert.equal(updJson.description, "Updated");
});

test("Phase B: ReportingLines exact .NET paths (/employee/{id} & /me/direct-reports)", async (t) => {
  const { db, send, tok } = await setup(t);
  const adminA = await tok(10, 1, "Admin");
  const mgrA = await tok(13, 1, "Manager");
  const empB = await tok(21, 2, "Employee");

  // Seed department/position + active primary line + inactive/non-line reporting lines
  await send("POST", "/api/reporting-lines", { employeeUserId: 15, managerUserId: 13, relationshipType: "line", isPrimary: true, effectiveFrom: "2026-01-01" }, adminA);
  await send("POST", "/api/reporting-lines", { employeeUserId: 14, managerUserId: 13, relationshipType: "dotted", isPrimary: false, effectiveFrom: "2026-01-01" }, adminA);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM employee_reporting_lines WHERE company_id=1").get().c, 2);

  // GetEmployeeReportingLines -> 401 unauth, 404 cross-tenant, 200 exact DTO
  assert.equal((await send("GET", "/api/reporting-lines/employee/15")).status, 401);
  assert.equal((await send("GET", "/api/reporting-lines/employee/15", undefined, empB)).status, 404);
  const empLinesRes = await send("GET", "/api/reporting-lines/employee/15", undefined, mgrA);
  assert.equal(empLinesRes.status, 200);
  const empLinesJson = await empLinesRes.json();
  assert.equal(empLinesJson.employeeUserId, 15);
  assert.equal(empLinesJson.items.length, 1);
  assert.equal(empLinesJson.items[0].managerUserId, 13);
  assert.equal(empLinesJson.items[0].managerEmail, "mgr@a.test");

  // GetMyDirectReports -> 401 unauth, 200 only active primary 'line' reports
  assert.equal((await send("GET", "/api/reporting-lines/me/direct-reports")).status, 401);
  const drRes = await send("GET", "/api/reporting-lines/me/direct-reports", undefined, mgrA);
  assert.equal(drRes.status, 200);
  const drJson = await drRes.json();
  assert.equal(drJson.totalCount, 1);
  assert.equal(drJson.items[0].userId, 15);
});

test("Phase B: TasksController.GenerateTaskRecommendation mocked-success 200 + quota settlement (Local int, mocked AI)", async (t) => {
  const { db, send, tok } = await setup(t);
  const adminA = await tok(10, 1, "Admin");
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ recommendedPriority: "High", summary: "Assign to backend lead" }) } }],
        usage: { prompt_tokens: 90, completion_tokens: 45 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  // Unauth -> 401
  assert.equal((await send("POST", "/api/tasks/ai-recommendation", { taskName: "Ship SSO" })).status, 401);
  // Cross-tenant spoofing -> 403
  assert.equal((await send("POST", "/api/tasks/ai-recommendation", { companyId: 2, taskName: "Spoof" }, adminA, { AI_PROVIDER_FETCH: mockFetch })).status, 403);
  // Positive mocked-success -> 200 + quota settled
  const ok = await send("POST", "/api/tasks/ai-recommendation", {
    taskName: "Ship SSO", provider: "openai", model: "gpt-4o-mini", reserveTokens: 300,
  }, adminA, { AI_PROVIDER_FETCH: mockFetch });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.recommendedPriority, "High");
  assert.equal(body.usage.inputTokens, 90);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ai_quota_reservations WHERE company_id=1 AND status='Settled'").get().c, 1);
});
