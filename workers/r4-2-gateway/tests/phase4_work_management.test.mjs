// Phase 4 Exit-Proof Backend Test Suite:
//   1. Projects CRUD, pagination (page + keyset), optimistic concurrency (409 VERSION_CONFLICT), RBAC
//   2. Tasks, subtasks, dependencies (cycle check), comments, bugs, apply-subtasks, 409 conflict
//   3. Full Progress -> Review -> Rework -> Resubmit -> Approve -> Evaluation -> Notification lifecycle
//   4. Reports (standard DB generation, manual creation, pagination, Supervisor own-scope, Employee 403)
//   5. Knowledge Base (multipart/form-data EN+AR upload, auto FTS5 sync, grants ACL, ungranted hidden)
//   6. Dashboards (all 5 roles incl. Manager on executive!) & Global Search
//   7. Cross-Company A vs B isolation across every Phase 4 surface

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { InMemoryRateLimiter } from "../src/core/rate_limit.mjs";

const JWT_SECRET = `phase4-test-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
const jwt = new WebCryptoJwtService(JWT_SECRET);

async function setupEnv(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = new Date().toISOString();
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Alpha Work Co', 'alpha-work', 'Active', '${now}', '${now}'),
      (2, 'Beta Work Co', 'beta-work', 'Active', '${now}', '${now}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${now}'),
      (2, 'active', 1, 1, '${now}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at) VALUES
      (1, 102, 'Active', '${now}', '2028-01-01T00:00:00.000Z', 0, '${now}'),
      (2, 102, 'Active', '${now}', '2028-01-01T00:00:00.000Z', 0, '${now}');
    INSERT INTO sequences (company_id, sequence_name, next_value) VALUES
      (1, 'users', 20), (2, 'users', 20),
      (1, 'projects', 10), (2, 'projects', 10),
      (1, 'tasks', 10), (2, 'tasks', 10),
      (1, 'departments', 10), (2, 'departments', 10);
    INSERT INTO departments (company_id, id, department_name, created_at, updated_at) VALUES
      (1, 1, 'Engineering', '${now}', '${now}'),
      (1, 2, 'Operations', '${now}', '${now}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
      (1, 1, 'emp@alpha.test', 'Alpha Emp', 'Member', 0, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 2, 'sup@alpha.test', 'Alpha Sup', 'Manager', 1, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 3, 'mgr@alpha.test', 'Alpha Mgr', 'Manager', 2, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 4, 'hr@alpha.test', 'Alpha HR', 'Manager', 3, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 5, 'ceo@alpha.test', 'Alpha CEO', 'Owner', 4, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 6, 'admin@alpha.test', 'Alpha Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 7, 'emp2@alpha.test', 'Other Dept Emp', 'Member', 0, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (2, 2, 'emp@beta.test', 'Beta Emp', 'Member', 0, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}');
    INSERT INTO user_org_assignments (company_id, user_id, department_id, updated_at) VALUES
      (1, 1, 1, '${now}'),
      (1, 2, 1, '${now}'),
      (1, 7, 2, '${now}');
  `);

  const env = { DB, JWT_SECRET, MFA_ENCRYPTION_KEY: `mfa-${crypto.randomUUID()}` };
  const gw = createR42Gateway({ rateLimiter: new InMemoryRateLimiter({ maxRequests: 5000, windowMs: 60_000 }) });

  const tok = async (companyId, userId, role) =>
    jwt.issue({ sub: String(userId), userId, companyId, role, email: `u${userId}@c${companyId}.test`, jti: crypto.randomUUID(), typ: "access", mfaAuthenticated: true });

  const tokens = {
    aEmp: await tok(1, 1, "Employee"),
    aSup: await tok(1, 2, "Supervisor"),
    aMgr: await tok(1, 3, "Manager"),
    aHr: await tok(1, 4, "HR"),
    aCeo: await tok(1, 5, "CEO"),
    aAdmin: await tok(1, 6, "Admin"),
    aEmp2: await tok(1, 7, "Employee"),
    bAdmin: await tok(2, 1, "Admin"),
    bEmp: await tok(2, 2, "Employee"),
  };

  const call = async (urlPath, { method = "GET", body, token, formData } = {}) => {
    DB.resetInvocationCounter();
    const headers = new Headers();
    if (token) headers.set("authorization", `Bearer ${token}`);
    let reqBody;
    if (formData) {
      reqBody = formData;
    } else if (body !== undefined) {
      headers.set("content-type", "application/json");
      reqBody = JSON.stringify(body);
    }
    const res = await gw.fetch(new Request(`https://app.tasktune.test${urlPath}`, { method, headers, body: reqBody }), env);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    return { status: res.status, json, text };
  };

  return { db, env, tokens, call };
}

test("1. Projects CRUD, pagination, keyset, optimistic concurrency 409, and RBAC", async (t) => {
  const { tokens, call } = await setupEnv(t);

  // Employee and HR cannot create projects
  assert.equal((await call("/api/projects", { method: "POST", token: tokens.aEmp, body: { projectName: "Nope" } })).status, 403);
  assert.equal((await call("/api/projects", { method: "POST", token: tokens.aHr, body: { projectName: "Nope" } })).status, 403);

  // Invalid date range -> 400
  assert.equal((await call("/api/projects", {
    method: "POST", token: tokens.aMgr,
    body: { projectName: "Bad Dates", managerId: 3, startDate: "2026-12-31", endDate: "2026-01-01" },
  })).status, 400);

  // Create 3 projects
  const p1 = await call("/api/projects", {
    method: "POST", token: tokens.aMgr,
    body: { projectName: "Alpha Core", description: "Main project", managerId: 3, startDate: "2026-12-01", endDate: "2027-06-01", status: 1 },
  });
  assert.equal(p1.status, 201);
  assert.equal(p1.json.version, 1);

  const p2 = await call("/api/projects", {
    method: "POST", token: tokens.aSup,
    body: { projectName: "Alpha Mobile", managerId: 2, startDate: "2026-12-01", endDate: "2027-03-01", status: 1 },
  });
  assert.equal(p2.status, 201);

  const p3 = await call("/api/projects", {
    method: "POST", token: tokens.aAdmin,
    body: { projectName: "Empty Delete Target", managerId: 6, startDate: "2026-12-01", endDate: "2027-02-01", status: 1 },
  });
  assert.equal(p3.status, 201);

  // Offset pagination & keyset pagination
  const page1 = await call("/api/projects?page=1&pageSize=2", { token: tokens.aAdmin });
  assert.equal(page1.status, 200);
  assert.equal(page1.json.items.length, 2);
  assert.equal(page1.json.totalCount, 3);
  const keyset = await call(`/api/projects?afterId=${p1.json.projectId}&limit=10`, { token: tokens.aAdmin });
  assert.equal(keyset.status, 200);
  assert.ok(keyset.json.items.every((p) => p.projectId > p1.json.projectId));

  // Valid update bumps version 1 -> 2
  const upd = await call(`/api/projects/${p1.json.projectId}`, {
    method: "PUT", token: tokens.aMgr,
    body: { projectName: "Alpha Core v2", expectedVersion: 1 },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.version, 2);

  // Stale expectedVersion -> 409 VERSION_CONFLICT
  const stale = await call(`/api/projects/${p1.json.projectId}`, {
    method: "PUT", token: tokens.aMgr,
    body: { projectName: "Stale Overwrite", expectedVersion: 1 },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error, "VERSION_CONFLICT");

  // Delete empty project succeeds (204)
  assert.equal((await call(`/api/projects/${p3.json.projectId}`, { method: "DELETE", token: tokens.aAdmin })).status, 204);
  assert.equal((await call(`/api/projects/${p3.json.projectId}`, { token: tokens.aAdmin })).status, 404);
});

test("2. Tasks, subtasks, dependencies (cycle check), bugs, apply-subtasks & 409 conflict", async (t) => {
  const { tokens, call } = await setupEnv(t);
  const proj = await call("/api/projects", {
    method: "POST", token: tokens.aMgr,
    body: { projectName: "Delivery", managerId: 3, startDate: "2026-12-01", endDate: "2027-06-01" },
  });
  const pid = proj.json.projectId;

  const t1 = await call("/api/tasks", {
    method: "POST", token: tokens.aMgr,
    body: {
      projectId: pid, taskName: "Build API", description: "Core endpoints",
      priority: 2, assignedTo: 1, startDate: "2026-12-01", dueDate: "2027-01-15",
      submitMethod: "Pull Request", definitionOfDone: "All tests green",
    },
  });
  assert.equal(t1.status, 201);
  assert.equal(t1.json.startDate, "2026-12-01");
  assert.equal(t1.json.submitMethod, "Pull Request");
  assert.equal(t1.json.definitionOfDone, "All tests green");
  assert.equal(t1.json.reviewStatus, "None");
  assert.equal(t1.json.version, 1);

  const t2 = await call("/api/tasks", {
    method: "POST", token: tokens.aMgr,
    body: { projectId: pid, taskName: "Write Docs", assignedTo: 1, dueDate: "2027-01-20" },
  });
  assert.equal(t2.status, 201);

  // Employee cannot create task (403)
  assert.equal((await call("/api/tasks", { method: "POST", token: tokens.aEmp, body: { projectId: pid, taskName: "Hack" } })).status, 403);

  // Task update & stale version 409
  const upTask = await call(`/api/tasks/${t1.json.taskId}`, {
    method: "PUT", token: tokens.aMgr,
    body: { taskName: "Build API v2", expectedVersion: 1 },
  });
  assert.equal(upTask.status, 200);
  assert.equal(upTask.json.version, 2);
  assert.equal((await call(`/api/tasks/${t1.json.taskId}`, {
    method: "PUT", token: tokens.aMgr,
    body: { taskName: "Stale", expectedVersion: 1 },
  })).status, 409);

  // Apply guidance subtasks (task editor only)
  assert.equal((await call(`/api/tasks/${t1.json.taskId}/guidance/apply-subtasks`, {
    method: "POST", token: tokens.aEmp, body: { subtasks: ["Hack"] },
  })).status, 403);
  const applied = await call(`/api/tasks/${t1.json.taskId}/guidance/apply-subtasks`, {
    method: "POST", token: tokens.aMgr, body: { subtasks: ["Draft schema", "Add tests"] },
  });
  assert.equal(applied.status, 201);
  assert.equal(applied.json.createdCount, 2);

  // Employee can toggle subtask (0 -> 1 -> 2) & post comment
  const subId = applied.json.items[0].subtaskId;
  const tog = await call(`/api/tasks/${t1.json.taskId}/subtasks/${subId}/toggle`, { method: "PATCH", token: tokens.aEmp, body: {} });
  assert.equal(tog.status, 200);
  assert.equal(tog.json.status, 1);
  const tog2 = await call(`/api/tasks/${t1.json.taskId}/subtasks/${subId}/toggle`, { method: "PATCH", token: tokens.aEmp, body: {} });
  assert.equal(tog2.status, 200);
  assert.equal(tog2.json.status, 2);
  const cmt = await call(`/api/tasks/${t1.json.taskId}/comments`, { method: "POST", token: tokens.aEmp, body: { content: "Schema ready" } });
  assert.equal(cmt.status, 201);

  // Dependency + cycle rejection
  const dep = await call(`/api/tasks/${t2.json.taskId}/dependencies`, {
    method: "POST", token: tokens.aMgr, body: { dependsOnTaskId: t1.json.taskId },
  });
  assert.equal(dep.status, 201);
  const cycle = await call(`/api/tasks/${t1.json.taskId}/dependencies`, {
    method: "POST", token: tokens.aMgr, body: { dependsOnTaskId: t2.json.taskId },
  });
  assert.ok([400, 409].includes(cycle.status), `Expected cycle rejection, got ${cycle.status}`);

  // Bugs CRUD
  const bug = await call("/api/bugs", { method: "POST", token: tokens.aEmp, body: { taskId: t1.json.taskId, bugDescription: "Edge case 500", riskLevel: 2 } });
  assert.equal(bug.status, 201);
  assert.equal((await call(`/api/bugs?taskId=${t1.json.taskId}`, { token: tokens.aEmp })).json.items.length, 1);

  // Cannot delete project with tasks
  assert.ok([400, 409].includes((await call(`/api/projects/${pid}`, { method: "DELETE", token: tokens.aMgr })).status));
});

test("3. Full Progress -> Review -> Rework -> Resubmit -> Approve -> Evaluations -> Notifications lifecycle", async (t) => {
  const { tokens, call } = await setupEnv(t);
  const proj = await call("/api/projects", {
    method: "POST", token: tokens.aSup,
    body: { projectName: "QA Flow", managerId: 2, startDate: "2026-12-01", endDate: "2027-06-01" },
  });
  const task = await call("/api/tasks", {
    method: "POST", token: tokens.aSup,
    body: { projectId: proj.json.projectId, taskName: "Implement Export", assignedTo: 1, dueDate: "2027-02-01" },
  });
  const tid = task.json.taskId;

  // Employee immediately received "New Task Assigned" notification
  const empNotifs1 = await call("/api/notifications", { token: tokens.aEmp });
  assert.equal(empNotifs1.status, 200);
  assert.ok(Array.isArray(empNotifs1.json));
  assert.ok(empNotifs1.json.some((n) => n.title === "New Task Assigned" && n.relatedTaskId === tid));

  // Paginated notifications format works when page/pageSize supplied
  const empNotifsPaged = await call("/api/notifications?page=1&pageSize=10", { token: tokens.aEmp });
  assert.equal(empNotifsPaged.status, 200);
  assert.equal(empNotifsPaged.json.totalCount, 1);
  assert.equal(empNotifsPaged.json.items.length, 1);

  // Employee submits 100% progress -> task transitions to status 3 (In Review / Blocked) + PendingReview
  const prog1 = await call(`/api/tasks/${tid}/progress`, {
    method: "POST", token: tokens.aEmp,
    body: { completionPercentage: 100, notes: "Done first pass", blockers: "" },
  });
  assert.equal(prog1.status, 200);
  assert.equal(prog1.json.reviewStatus, "PendingReview");

  const taskAfter100 = await call(`/api/tasks/${tid}`, { token: tokens.aSup });
  assert.equal(taskAfter100.json.status, 3);
  assert.equal(taskAfter100.json.reviewStatus, "PendingReview");

  // Supervisor received "Task Ready for Review" notification
  const supNotifs = await call("/api/notifications", { token: tokens.aSup });
  assert.ok(supNotifs.json.some((n) => n.title === "Task Ready for Review" && n.relatedTaskId === tid));

  // Supervisor sees pending review in /api/evaluations/my
  const supMy = await call("/api/evaluations/my", { token: tokens.aSup });
  assert.equal(supMy.status, 200);
  assert.ok(supMy.json.some((e) => e.taskId === tid && e.needsReview === true && e.reviewState === "Pending Review"));

  // Employee CANNOT create evaluation (403)
  assert.equal((await call("/api/evaluations", {
    method: "POST", token: tokens.aEmp,
    body: { taskId: tid, evaluatedUserId: 1, overallScore: 100, decision: "Approved" },
  })).status, 403);

  // Wrong assignee rejected (400)
  assert.equal((await call("/api/evaluations", {
    method: "POST", token: tokens.aSup,
    body: { taskId: tid, evaluatedUserId: 7, overallScore: 90, decision: "Approved" },
  })).status, 400);

  // Supervisor requests rework -> status 1 (InProgress), ReworkRequested, completion drops to 80
  const rework = await call("/api/evaluations", {
    method: "POST", token: tokens.aSup,
    body: { taskId: tid, evaluatedUserId: 1, overallScore: 65, qualityScore: 60, timelinessScore: 70, collaborationScore: 65, riskLevel: 2, decision: "ReworkRequested", manualFeedback: "Add RTL check" },
  });
  assert.equal(rework.status, 201);
  assert.equal(rework.json.taskStatus, 1);
  const taskAfterRework = await call(`/api/tasks/${tid}`, { token: tokens.aEmp });
  assert.equal(taskAfterRework.json.status, 1);
  assert.equal(taskAfterRework.json.reviewStatus, "ReworkRequested");
  assert.equal(taskAfterRework.json.completionPercentage, 80);

  // Employee resubmits 100% -> Supervisor approves with score 94
  assert.equal((await call(`/api/tasks/${tid}/progress`, {
    method: "POST", token: tokens.aEmp,
    body: { completionPercentage: 100, notes: "Added RTL check" },
  })).status, 200);
  const approve = await call("/api/evaluations", {
    method: "POST", token: tokens.aSup,
    body: { taskId: tid, evaluatedUserId: 1, overallScore: 94, qualityScore: 95, timelinessScore: 92, collaborationScore: 95, riskLevel: 0, decision: "Approved", manualFeedback: "Great work" },
  });
  assert.equal(approve.status, 201);
  assert.equal(approve.json.taskStatus, 2);

  // Employee sees evaluation + notifications
  const empMy = await call("/api/evaluations/my", { token: tokens.aEmp });
  assert.equal(empMy.status, 200);
  assert.ok(empMy.json.some((e) => e.type === "employee" && e.overallScore === 94 && e.decision === "Approved"));

  // Cross-employee read denied (403)
  assert.equal((await call("/api/evaluations/user/1", { token: tokens.aEmp2 })).status, 403);
  // Same-dept supervisor read allowed (200)
  assert.equal((await call("/api/evaluations/user/1", { token: tokens.aSup })).status, 200);
  // Other-dept employee denied to supervisor (403)
  assert.equal((await call("/api/evaluations/user/7", { token: tokens.aSup })).status, 403);

  // Task with evaluation cannot be deleted (409)
  assert.equal((await call(`/api/tasks/${tid}`, { method: "DELETE", token: tokens.aSup })).status, 409);
});

test("4. Reports, Knowledge Base multipart EN+AR + FTS5 ACL, Dashboards (Manager exec!) & Global Search", async (t) => {
  const { tokens, call } = await setupEnv(t);
  const proj = await call("/api/projects", {
    method: "POST", token: tokens.aMgr,
    body: { projectName: "Knowledge Hub", managerId: 3, startDate: "2026-12-01", endDate: "2027-06-01" },
  });
  await call("/api/tasks", {
    method: "POST", token: tokens.aMgr,
    body: { projectId: proj.json.projectId, taskName: "Index Handbook", assignedTo: 1, dueDate: "2020-01-01" },
  });

  // Reports: Employee denied; Supervisor, Manager, CEO can generate & read own scope
  assert.equal((await call("/api/reports/generate", { method: "POST", token: tokens.aEmp, body: { reportType: "performance" } })).status, 403);
  assert.equal((await call("/api/reports/generate", { method: "POST", token: tokens.aCeo, body: { reportType: "performance", startDate: "2026-12-31", endDate: "2026-01-01" } })).status, 400);
  const rSup = await call("/api/reports/generate", { method: "POST", token: tokens.aSup, body: { reportType: "performance" } });
  const rCeo = await call("/api/reports/generate", { method: "POST", token: tokens.aCeo, body: { reportType: "department" } });
  assert.equal(rSup.status, 200);
  assert.equal(rCeo.status, 200);
  assert.ok(Array.isArray(rSup.json.chartData) && rSup.json.chartData.length > 0);
  // Supervisor only sees own report (not CEO's)
  const supList = await call("/api/reports?page=1&pageSize=25", { token: tokens.aSup });
  assert.equal(supList.json.totalCount, 1);
  assert.equal((await call(`/api/reports/${rCeo.json.reportId}`, { token: tokens.aSup })).status, 404);

  // Knowledge Base: HR creates 1 granted collection (Employee role) and 1 private collection
  const grantedCol = await call("/api/knowledge/collections", {
    method: "POST", token: tokens.aHr,
    body: { name: "Employee Handbook", description: "Policies", grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }] },
  });
  const privateCol = await call("/api/knowledge/collections", {
    method: "POST", token: tokens.aHr,
    body: { name: "HR Private", description: "Confidential", grants: [] },
  });
  assert.equal(grantedCol.status, 201);
  assert.equal(privateCol.status, 201);

  // Multipart upload EN + AR UTF-8 file
  const fd = new FormData();
  fd.append("file", new File(["Vacation Policy: 21 annual days. سياسة الإجازات السنوية للموظفين"], "handbook.txt", { type: "text/plain" }));
  const upDoc = await call(`/api/knowledge/collections/${grantedCol.json.collectionId}/documents`, {
    method: "POST", token: tokens.aHr, formData: fd,
  });
  assert.equal(upDoc.status, 201);
  assert.equal(upDoc.json.fileName, "handbook.txt");
  assert.equal(upDoc.json.status, "Ready");

  // Upload secret doc into private collection
  await call(`/api/knowledge/collections/${privateCol.json.collectionId}/documents`, {
    method: "POST", token: tokens.aHr,
    body: { title: "Executive Comp", content: "CONFIDENTIAL_BONUS_POOL Vacation Policy" },
  });

  // Employee sees ONLY granted collection, cannot list private docs, and FTS5 hits EN + AR in granted only
  const empCols = await call("/api/knowledge/collections", { token: tokens.aEmp });
  assert.equal(empCols.status, 200);
  assert.equal(empCols.json.canCreate, false);
  assert.equal(empCols.json.items.length, 1);
  assert.equal(empCols.json.items[0].collectionId, grantedCol.json.collectionId);
  assert.equal((await call(`/api/knowledge/collections/${privateCol.json.collectionId}/documents`, { token: tokens.aEmp })).status, 404);

  const enHit = await call("/api/knowledge/query", { method: "POST", token: tokens.aEmp, body: { query: "Vacation Policy" } });
  assert.equal(enHit.status, 200);
  assert.ok(!enHit.text.includes("CONFIDENTIAL_BONUS_POOL"));
  assert.ok(enHit.text.includes("21 annual days") || enHit.json.matches?.length > 0 || enHit.json.results?.length > 0);

  const arHit = await call("/api/knowledge/query", { method: "POST", token: tokens.aEmp, body: { query: "الإجازات" } });
  assert.equal(arHit.status, 200);
  assert.ok(arHit.text.includes("الإجازات"));

  // Delete document removes from search
  assert.equal((await call(`/api/knowledge/documents/${upDoc.json.documentId}`, { method: "DELETE", token: tokens.aHr })).status, 204);
  const afterDel = await call("/api/knowledge/query", { method: "POST", token: tokens.aEmp, body: { query: "21 annual days" } });
  assert.equal((afterDel.json.results || afterDel.json.items || []).length, 0);

  // Dashboards: all 5 roles incl. Manager on executive!
  const dEmp = await call("/api/dashboards/employee", { token: tokens.aEmp });
  assert.equal(dEmp.status, 200);
  assert.equal(dEmp.json.totalTasks, 1);
  assert.equal(dEmp.json.overdueTasks, 1);
  const dSup = await call("/api/dashboards/supervisor", { token: tokens.aSup });
  assert.equal(dSup.status, 200);
  const dHr = await call("/api/dashboards/hr", { token: tokens.aHr });
  assert.equal(dHr.status, 200);
  assert.equal(dHr.json.totalEmployees, 7);
  const dMgrExec = await call("/api/dashboards/executive", { token: tokens.aMgr });
  assert.equal(dMgrExec.status, 200);
  assert.equal(dMgrExec.json.activeProjects, 1);
  assert.equal(dMgrExec.json.overdueTasks, 1);
  const dAdmin = await call("/api/dashboards/admin", { token: tokens.aAdmin });
  assert.equal(dAdmin.status, 200);
  assert.equal((await call("/api/dashboards/executive", { token: tokens.aEmp })).status, 403);
  assert.equal((await call("/api/dashboards/admin", { token: tokens.aMgr })).status, 403);

  // Global search returns tenant-scoped matches
  const search = await call("/api/search?q=Knowledge", { token: tokens.aAdmin });
  assert.equal(search.status, 200);
  assert.equal(search.json.projects.length, 1);
});

test("5. Cross-Company A vs B isolation across every Phase 4 endpoint", async (t) => {
  const { tokens, call } = await setupEnv(t);
  const projA = await call("/api/projects", {
    method: "POST", token: tokens.aAdmin,
    body: { projectName: "ALPHA_SECRET_PROJ", managerId: 6, startDate: "2026-12-01", endDate: "2027-06-01" },
  });
  const taskA = await call("/api/tasks", {
    method: "POST", token: tokens.aAdmin,
    body: { projectId: projA.json.projectId, taskName: "ALPHA_SECRET_TASK", assignedTo: 1, dueDate: "2027-01-10" },
  });
  await call(`/api/tasks/${taskA.json.taskId}/progress`, {
    method: "POST", token: tokens.aEmp, body: { completionPercentage: 100, notes: "ALPHA_PROG_SECRET" },
  });
  const evalA = await call("/api/evaluations", {
    method: "POST", token: tokens.aAdmin,
    body: { taskId: taskA.json.taskId, evaluatedUserId: 1, overallScore: 88, decision: "Approved", manualFeedback: "ALPHA_EVAL_SECRET" },
  });
  const repA = await call("/api/reports/generate", { method: "POST", token: tokens.aAdmin, body: { reportType: "project" } });
  const colA = await call("/api/knowledge/collections", {
    method: "POST", token: tokens.aAdmin,
    body: { name: "ALPHA_KB_SECRET", grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }] },
  });
  await call(`/api/knowledge/collections/${colA.json.collectionId}/documents`, {
    method: "POST", token: tokens.aAdmin, body: { title: "SecretDoc", content: "ALPHA_DOC_TOKEN_999" },
  });

  // Beta Admin sees zero Alpha records across every Phase 4 endpoint
  assert.equal((await call(`/api/projects/${projA.json.projectId}`, { token: tokens.bAdmin })).status, 404);
  assert.equal((await call(`/api/tasks/${taskA.json.taskId}`, { token: tokens.bAdmin })).status, 404);
  assert.equal((await call(`/api/tasks/${taskA.json.taskId}/progress`, { token: tokens.bAdmin })).status, 404);
  assert.equal((await call(`/api/evaluations/${evalA.json.evaluationId}`, { token: tokens.bAdmin })).status, 404);
  assert.equal((await call(`/api/evaluations/task/${taskA.json.taskId}`, { token: tokens.bAdmin })).status, 404);
  assert.equal((await call(`/api/reports/${repA.json.reportId}`, { token: tokens.bAdmin })).status, 404);
  assert.equal((await call(`/api/knowledge/collections/${colA.json.collectionId}/documents`, { token: tokens.bAdmin })).status, 404);
  assert.ok(!(await call("/api/notifications", { token: tokens.bAdmin })).text.includes("ALPHA_SECRET_TASK"));
  const betaKb = await call("/api/knowledge/query", { method: "POST", token: tokens.bAdmin, body: { query: "ALPHA_DOC_TOKEN_999" } });
  assert.equal(betaKb.status, 200);
  assert.equal((betaKb.json.results || betaKb.json.items || []).length, 0);
  assert.ok(!JSON.stringify(betaKb.json.results || []).includes("ALPHA_DOC_TOKEN_999"));
  assert.equal((await call("/api/search?q=ALPHA_SECRET", { token: tokens.bAdmin })).json.projects.length, 0);
  assert.equal((await call("/api/dashboards/executive", { token: tokens.bAdmin })).json.totalProjects, 0);
});
