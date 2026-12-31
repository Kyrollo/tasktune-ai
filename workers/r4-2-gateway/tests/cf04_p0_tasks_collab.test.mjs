import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";

const JWT_SECRET = crypto.randomUUID();
const jwt = new WebCryptoJwtService(JWT_SECRET);

async function setup(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = "2026-12-29T18:00:00.000Z";
  db.exec(`
    INSERT INTO companies(id, name, slug, created_at, updated_at) VALUES
      (1, 'Acme', 'acme', '${now}', '${now}'),
      (2, 'Other', 'other', '${now}', '${now}');
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 10, 'adm@acme.test', 'Ada Admin', 'Admin', 5, 1, 'fixture', '${now}', '${now}'),
      (1, 11, 'mgr@acme.test', 'Ben Mgr', 'Manager', 2, 1, 'fixture', '${now}', '${now}'),
      (1, 12, 'emp@acme.test', 'Eve Emp', 'Member', 0, 1, 'fixture', '${now}', '${now}'),
      (1, 13, 'emp2@acme.test', 'Dan Emp2', 'Member', 0, 1, 'fixture', '${now}', '${now}'),
      (1, 14, 'inactive@acme.test', 'Off User', 'Member', 0, 0, 'fixture', '${now}', '${now}'),
      (2, 20, 'other@other.test', 'Other Adm', 'Admin', 5, 1, 'fixture', '${now}', '${now}');
    INSERT INTO projects(company_id, id, name, description, manager_id, start_date, end_date, status, created_at, updated_at) VALUES
      (1, 1, 'Core', 'Core platform', 11, '2026-01-01', '2026-12-31', 'Active', '2026-12-29T17:00:00.000Z', '${now}'),
      (1, 2, 'SecretMgrOnly', 'Not assigned to Eve', 11, '2026-02-01', '2026-11-30', 'Active', '2026-12-29T18:00:00.000Z', '${now}'),
      (2, 1, 'OtherProj', 'Other tenant', 20, '2026-01-01', '2026-12-31', 'Active', '2026-12-29T17:00:00.000Z', '${now}');
    INSERT INTO tasks(company_id, id, project_id, title, description, assignee_user_id, status, priority, due_date, version, created_at, updated_at) VALUES
      (1, 101, 1, 'Task A', 'Alpha desc', 12, 'Open', 'High', '2026-12-31', 1, '2026-12-29T17:00:00.000Z', '${now}'),
      (1, 102, 2, 'Task B', 'Beta desc', 13, 'InProgress', 'Medium', '2026-12-30', 1, '2026-12-29T18:00:00.000Z', '${now}'),
      (2, 201, 1, 'Other Task', 'Other', 20, 'Open', 'Low', '2026-12-31', 1, '2026-12-29T17:00:00.000Z', '${now}');
    INSERT INTO task_creators(company_id, task_id, user_id) VALUES (1, 101, 11), (1, 102, 11), (2, 201, 20);
    INSERT INTO sequences(company_id, sequence_name, next_value) VALUES (1, 'projects', 2), (1, 'tasks', 102), (2, 'projects', 1), (2, 'tasks', 201);
  `);
  const gateway = createR42Gateway();
  for (const [sid, uid, cid] of [["adm", 10, 1], ["mgr", 11, 1], ["emp", 12, 1], ["emp2", 13, 1], ["inact", 14, 1], ["oth", 20, 2]]) {
    await gateway.deps.sessionManager.create({ sessionId: sid, userId: uid, companyId: cid });
  }
  const admJwt = await jwt.issue({ sub: 10, companyId: 1, role: "Admin", sid: "adm" });
  const mgrJwt = await jwt.issue({ sub: 11, companyId: 1, role: "Manager", sid: "mgr" });
  const empJwt = await jwt.issue({ sub: 12, companyId: 1, role: "Employee", sid: "emp" });
  const emp2Jwt = await jwt.issue({ sub: 13, companyId: 1, role: "Employee", sid: "emp2" });
  const inactJwt = await jwt.issue({ sub: 14, companyId: 1, role: "Employee", sid: "inact" });
  const othJwt = await jwt.issue({ sub: 20, companyId: 2, role: "Admin", sid: "oth" });
  const env = { DB, JWT_SECRET, ENFORCE_DAILY_QUOTA: "false" };
  const makeScopedDb = () => {
    const scoped = new LocalD1ContractAdapter();
    scoped.rawDb.close();
    scoped.rawDb = db;
    return scoped;
  };
  const send = (method, path, token, body) => {
    const reqDb = makeScopedDb();
    return gateway.fetch(new Request(`https://example.test${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), { ...env, DB: reqDb }).then((resp) => {
      assert.ok(reqDb.queriesUsed <= 50, `Exceeded per-invocation D1 query budget: ${reqDb.queriesUsed}`);
      return resp;
    });
  };
  return { db, send, admJwt, mgrJwt, empJwt, emp2Jwt, inactJwt, othJwt };
}

test("CF-04 P0 ProjectsController: exact .NET DTOs, pagination, Employee scope, validation, CAS, 204 DELETE", async (t) => {
  const { send, admJwt, mgrJwt, empJwt, inactJwt, othJwt } = await setup(t);

  // Inactive membership rejected 403
  assert.equal((await send("GET", "/api/projects", inactJwt)).status, 403);

  // GET /api/projects — .NET pagination (page/pageSize), descending createdAt, exact ProjectListItem DTO
  const pPage1 = await (await send("GET", "/api/projects?page=1&pageSize=1", mgrJwt)).json();
  assert.equal(pPage1.totalCount, 2);
  assert.equal(pPage1.items.length, 1);
  assert.equal(pPage1.items[0].projectId, 2);
  assert.equal(pPage1.items[0].projectName, "SecretMgrOnly");
  assert.equal(pPage1.items[0].status, 1);
  assert.equal(pPage1.items[0].managerId, 11);
  assert.equal(pPage1.items[0].managerName, "Ben Mgr");
  assert.equal(pPage1.items[0].taskCount, 1);
  assert.equal(pPage1.items[0].completedTaskCount, 0);
  assert.equal("company_id" in pPage1.items[0], false, "Must not leak raw snake_case D1 columns");

  // Page 2 & empty page 3 & invalid page/pageSize clamping
  const pPage2 = await (await send("GET", "/api/projects?page=2&pageSize=1", mgrJwt)).json();
  assert.equal(pPage2.items.length, 1);
  assert.equal(pPage2.items[0].projectId, 1);
  const pPage3 = await (await send("GET", "/api/projects?page=3&pageSize=1", mgrJwt)).json();
  assert.equal(pPage3.items.length, 0);
  assert.equal(pPage3.totalCount, 2);
  const pClamped = await (await send("GET", "/api/projects?page=-5&pageSize=999", mgrJwt)).json();
  assert.equal(pClamped.items.length, 2);

  // Employee sees ONLY projects where they are manager or have assigned/created task
  const pEmp = await (await send("GET", "/api/projects", empJwt)).json();
  assert.deepEqual(pEmp.items.map((x) => x.projectId), [1]);
  assert.equal(pEmp.totalCount, 1);
  assert.equal((await send("GET", "/api/projects/2", empJwt)).status, 404);

  // GET /api/projects/{id} — exact ProjectDetail DTO + tenant isolation
  const pDetail = await (await send("GET", "/api/projects/1", empJwt)).json();
  assert.equal(pDetail.projectId, 1);
  assert.equal(pDetail.companyId, 1);
  assert.equal(pDetail.managerName, "Ben Mgr");
  assert.equal(pDetail.tasks.length, 1);
  assert.equal(pDetail.tasks[0].taskId, 101);
  assert.equal(pDetail.tasks[0].taskName, "Task A");
  assert.equal(pDetail.tasks[0].assignedToName, "Eve Emp");
  assert.equal(pDetail.tasks[0].priority, 2); // High = 2
  assert.equal(pDetail.tasks[0].status, 0);   // Open = 0
  assert.equal((await send("GET", "/api/projects/2", othJwt)).status, 404);

  // POST /api/projects — role check, validation, cross-tenant manager rejection, exact 201 + Location
  assert.equal((await send("POST", "/api/projects", empJwt, { projectName: "Nope", managerId: 11 })).status, 403);
  assert.equal((await send("POST", "/api/projects", mgrJwt, { projectName: "   " })).status, 400);
  assert.equal((await send("POST", "/api/projects", mgrJwt, { projectName: "X".repeat(256) })).status, 400);
  assert.equal((await send("POST", "/api/projects", mgrJwt, { projectName: "BadDates", startDate: "2026-12-31", endDate: "2026-01-01" })).status, 400);
  assert.equal((await send("POST", "/api/projects", mgrJwt, { projectName: "BadMgr", managerId: 20 })).status, 400);
  assert.equal((await send("POST", "/api/projects", mgrJwt, { projectName: "InactiveMgr", managerId: 14 })).status, 400);
  assert.equal((await send("POST", "/api/projects", mgrJwt, { projectName: "Spoof", companyId: 2 })).status, 403);

  const pCreateRes = await send("POST", "/api/projects", mgrJwt, {
    projectName: "New Project",
    description: "Desc",
    managerId: 11,
    startDate: "2026-03-01",
    endDate: "2026-06-01",
    status: 1,
  });
  assert.equal(pCreateRes.status, 201);
  const pCreated = await pCreateRes.json();
  assert.equal(pCreateRes.headers.get("location"), `/api/projects/${pCreated.projectId}`);
  assert.deepEqual(Object.keys(pCreated).sort(), ["companyId", "endDate", "managerId", "projectId", "projectName", "startDate", "status", "version"]);
  assert.equal(pCreated.status, 1);

  // PUT /api/projects/{id} — CAS conflict 409, valid update, exact DTO
  const pUpd = await send("PUT", `/api/projects/${pCreated.projectId}`, admJwt, {
    projectName: "Updated Project",
    managerId: 11,
    startDate: "2026-03-01",
    endDate: "2026-07-01",
    status: 2,
    expectedVersion: 1,
  });
  assert.equal(pUpd.status, 200);
  const pUpdJson = await pUpd.json();
  assert.deepEqual(Object.keys(pUpdJson).sort(), ["endDate", "managerId", "projectId", "projectName", "startDate", "status", "version"]);
  assert.equal(pUpdJson.status, 2);
  assert.equal((await send("PUT", `/api/projects/${pCreated.projectId}`, admJwt, { projectName: "Stale", expectedVersion: 1 })).status, 409);

  // DELETE /api/projects/{id} — 409 when tasks exist, 204 empty body when empty
  assert.equal((await send("DELETE", "/api/projects/1", admJwt)).status, 409);
  const pDel = await send("DELETE", `/api/projects/${pCreated.projectId}`, admJwt);
  assert.equal(pDel.status, 204);
  assert.equal(await pDel.text(), "");
  assert.equal((await send("DELETE", `/api/projects/${pCreated.projectId}`, admJwt)).status, 404);
});

test("CF-04 P0 TasksController: exact PagedResultDto<TaskResponseDto>, validation, dependency 409, 204 DELETE", async (t) => {
  const { send, mgrJwt, empJwt, othJwt } = await setup(t);

  // GET /api/tasks — exact PagedResultDto<TaskResponseDto>
  const tList = await (await send("GET", "/api/tasks?page=1&pageSize=1", mgrJwt)).json();
  assert.equal(tList.totalCount, 2);
  assert.equal(tList.pageNumber, 1);
  assert.equal(tList.pageSize, 1);
  assert.equal(tList.totalPages, 2);
  assert.equal(tList.items.length, 1);
  const item = tList.items[0];
  assert.equal(item.taskId, 102);
  assert.equal(item.taskName, "Task B");
  assert.equal(item.projectName, "SecretMgrOnly");
  assert.equal(item.assignedToName, "Dan Emp2");
  assert.equal(item.status, 1); // InProgress
  assert.equal(item.priority, 1); // Medium
  assert.equal("assignee_user_id" in item, false, "Must not leak raw snake_case D1 columns");

  // GET /api/tasks/{id} — exact TaskResponseDto + cross-tenant 404
  const tOne = await (await send("GET", "/api/tasks/101", empJwt)).json();
  assert.equal(tOne.taskId, 101);
  assert.equal(tOne.createdBy, 11);
  assert.equal(tOne.completionPercentage, 0);
  assert.equal(tOne.aiRecommendation, null);
  assert.equal((await send("GET", "/api/tasks/101", othJwt)).status, 404);

  // POST /api/tasks — validation + initial subtasks + aiRecommendation + exact 201 + Location
  assert.equal((await send("POST", "/api/tasks", empJwt, { projectId: 1, taskName: "No" })).status, 403);
  assert.equal((await send("POST", "/api/tasks", mgrJwt, { projectId: 1, taskName: "" })).status, 400);
  assert.equal((await send("POST", "/api/tasks", mgrJwt, { projectId: 1, taskName: "BadPrio", priority: 9 })).status, 400);
  assert.equal((await send("POST", "/api/tasks", mgrJwt, { projectId: 1, taskName: "BadDates", startDate: "2026-12-31", dueDate: "2026-01-01" })).status, 400);
  assert.equal((await send("POST", "/api/tasks", mgrJwt, { projectId: 1, taskName: "CrossTenantAssignee", assignedTo: 20 })).status, 400);

  const tCreateRes = await send("POST", "/api/tasks", mgrJwt, {
    projectId: 1,
    taskName: "Ship DTO Parity",
    description: "Verify all 18 actions",
    priority: 3,
    assignedTo: 12,
    startDate: "2026-12-01",
    dueDate: "2026-12-31",
    submitMethod: "PR",
    definitionOfDone: "All tests pass",
    subtasks: [{ subtaskName: "Mapper" }, { subtaskName: "Tests" }],
    aiRecommendation: { guidance_text: "Follow .NET DTO", suggested_subtasks: ["Mapper"] },
  });
  assert.equal(tCreateRes.status, 201);
  const tCreated = await tCreateRes.json();
  assert.equal(tCreateRes.headers.get("location"), `/api/tasks/${tCreated.taskId}`);
  assert.equal(tCreated.priority, 3);
  assert.equal(tCreated.status, 0);
  assert.equal(tCreated.assignedTo, 12);
  assert.deepEqual(tCreated.aiRecommendation, { guidance_text: "Follow .NET DTO", suggested_subtasks: ["Mapper"] });

  // PUT /api/tasks/{id} — works both with and without expectedVersion, returns 409 on stale expectedVersion
  const tUpd = await send("PUT", `/api/tasks/${tCreated.taskId}`, mgrJwt, {
    projectId: 1,
    taskName: "Ship DTO Parity v2",
    priority: 2,
    assignedTo: 12,
    dueDate: "2026-12-31",
  });
  assert.equal(tUpd.status, 200);
  assert.equal((await tUpd.json()).taskName, "Ship DTO Parity v2");
  assert.equal((await send("PUT", `/api/tasks/${tCreated.taskId}`, mgrJwt, { taskName: "Stale", expectedVersion: 1 })).status, 409);

  // DELETE /api/tasks/{id} — 409 if progress exists, 204 empty body when clean
  assert.equal((await send("POST", "/api/tasks/101/progress", empJwt, { completionPercentage: 25 })).status, 200);
  assert.equal((await send("DELETE", "/api/tasks/101", mgrJwt)).status, 409);
  const tDel = await send("DELETE", `/api/tasks/${tCreated.taskId}`, mgrJwt);
  assert.equal(tDel.status, 204);
  assert.equal(await tDel.text(), "");
});

test("CF-04 P0 TasksController: progress, guidance, ai-analysis, and 503 fail-closed live-AI routes", async (t) => {
  const { db, send, empJwt, othJwt } = await setup(t);

  assert.equal((await send("POST", "/api/tasks/101/progress", empJwt, { completionPercentage: 101 })).status, 400);
  assert.equal((await send("POST", "/api/tasks/101/progress", empJwt, { completionPercentage: -1 })).status, 400);
  assert.equal((await send("POST", "/api/tasks/101/progress", othJwt, { completionPercentage: 50 })).status, 404);
  assert.equal((await send("GET", "/api/tasks/101/progress", othJwt)).status, 404);
  assert.equal((await send("GET", "/api/tasks/101/guidance", othJwt)).status, 404);

  const pRes = await send("POST", "/api/tasks/101/progress", empJwt, { completionPercentage: 65, notes: "Halfway", blockers: "None" });
  assert.equal(pRes.status, 200);
  const pList = await (await send("GET", "/api/tasks/101/progress", empJwt)).json();
  assert.equal(pList.items.length, 1);
  assert.equal(pList.latest.completionPercentage, 65);
  assert.equal(db.prepare("SELECT count(*) AS c FROM audit_logs WHERE company_id=1 AND entity_type='Task_Progress' AND entity_id=101").get().c, 1);

  assert.deepEqual(await (await send("GET", "/api/tasks/101/guidance", empJwt)).json(), { guidance_text: "", suggested_subtasks: [] });
  assert.equal((await send("PUT", "/api/tasks/101/guidance", empJwt, {
    guidanceText: "  Ship slice A  ",
    suggestedSubtasks: ["  Write tests  ", "   "],
    taskBreakdown: [{ task: "API", priority: "HIGH", subtasks: ["route", ""] }],
  })).status, 200);
  const g1 = await (await send("GET", "/api/tasks/101/guidance", empJwt)).json();
  assert.equal(g1.guidance_text, "Ship slice A");
  assert.deepEqual(g1.suggested_subtasks, ["Write tests"]);
  assert.equal(g1.task_breakdown[0].priority, "high");
  assert.equal(g1.edited_by_user, true);

  assert.deepEqual(await (await send("GET", "/api/tasks/101/progress/ai-analysis", empJwt)).json(), { analysis: null });
  db.prepare("INSERT INTO task_ai_artifacts(company_id,id,task_id,artifact_type,payload_json,model_version,created_by_user_id,created_at) VALUES(1,99,101,2,'{\"status\":\"on_track\"}','fixture',11,'2026-12-29T18:01:00.000Z')").run();
  assert.deepEqual((await (await send("GET", "/api/tasks/101/progress/ai-analysis", empJwt)).json()).analysis, { status: "on_track" });

  assert.equal((await send("POST", "/api/tasks/101/guidance/generate", empJwt, {})).status, 503);
  assert.equal((await send("POST", "/api/tasks/ai-recommendation", empJwt, {})).status, 503);
  assert.equal((await send("POST", "/api/tasks/101/progress/ai-analyze", empJwt, {})).status, 503);
});

test("CF-04 P0 Comments & Subtasks: exact .NET DTOs, 204 DELETE, concurrency & CAS", async (t) => {
  const { db, send, mgrJwt, empJwt, emp2Jwt, othJwt } = await setup(t);

  // Comments: 10x concurrent inserts, exact CommentDto with userName, author/mod DELETE 204
  const cResults = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      send("POST", "/api/tasks/101/comments", empJwt, { content: `Comment #${i}` }),
    ),
  );
  for (const r of cResults) assert.equal(r.status, 201);
  const cFirst = await cResults[0].json();
  assert.deepEqual(Object.keys(cFirst).sort(), ["commentId", "content", "createdAt", "taskId", "userId", "userName"]);
  assert.equal(cFirst.userName, "Eve Emp");
  const rows = db.prepare("SELECT company_id, id, body FROM task_comments WHERE company_id=1 AND task_id=101").all();
  assert.equal(rows.length, 10);
  assert.equal(new Set(rows.map((r) => r.id)).size, 10);

  const cList = await (await send("GET", "/api/tasks/101/comments", empJwt)).json();
  assert.equal(cList.items.length, 10);
  assert.equal(cList.items[0].userName, "Eve Emp");
  assert.equal((await send("GET", "/api/tasks/101/comments", othJwt)).status, 404);
  assert.equal((await send("DELETE", `/api/tasks/101/comments/${cFirst.commentId}`, emp2Jwt)).status, 404); // emp2 can't access task 101
  const cDel = await send("DELETE", `/api/tasks/101/comments/${cFirst.commentId}`, mgrJwt);
  assert.equal(cDel.status, 204);
  assert.equal(await cDel.text(), "");

  // Subtasks: exact SubtaskDto, auto orderIndex, CAS toggle race [200, 409], stale PUT 409, 204 DELETE
  assert.equal((await send("GET", "/api/tasks/101/subtasks", othJwt)).status, 404);
  assert.equal((await send("POST", "/api/tasks/101/subtasks", empJwt, { subtaskName: "Forbidden" })).status, 403);
  const sCreate = await send("POST", "/api/tasks/101/subtasks", mgrJwt, { subtaskName: "Sub 1", description: "Step 1" });
  assert.equal(sCreate.status, 201);
  const sub = await sCreate.json();
  assert.deepEqual(Object.keys(sub).sort(), ["description", "orderIndex", "status", "subtaskId", "subtaskName", "taskId"]);
  assert.equal(sub.orderIndex, 0);

  const sCreate2 = await (await send("POST", "/api/tasks/101/subtasks", mgrJwt, { subtaskName: "Sub 2" })).json();
  assert.equal(sCreate2.orderIndex, 1);

  const sList = await (await send("GET", "/api/tasks/101/subtasks", empJwt)).json();
  assert.equal(sList.items.length, 2);
  assert.equal(sList.items[0].subtaskId, sub.subtaskId);

  // Concurrent CAS toggle race: exactly one succeeds (200) and one gets 409 VERSION_CONFLICT
  const [t1, t2] = await Promise.all([
    send("PATCH", `/api/tasks/101/subtasks/${sub.subtaskId}/toggle`, empJwt, { expectedVersion: 1 }),
    send("PATCH", `/api/tasks/101/subtasks/${sub.subtaskId}/toggle`, empJwt, { expectedVersion: 1 }),
  ]);
  assert.deepEqual([t1.status, t2.status].sort((a, b) => a - b), [200, 409]);
  const winner = t1.status === 200 ? await t1.json() : await t2.json();
  assert.deepEqual(winner, { subtaskId: sub.subtaskId, status: 1 });

  // Stale PUT with expectedVersion=1 -> 409; valid PUT with expectedVersion=2 -> 200 exact DTO
  assert.equal((await send("PUT", `/api/tasks/101/subtasks/${sub.subtaskId}`, mgrJwt, { subtaskName: "Stale", status: 2, orderIndex: 0, expectedVersion: 1 })).status, 409);
  const sUpd = await send("PUT", `/api/tasks/101/subtasks/${sub.subtaskId}`, mgrJwt, { subtaskName: "Sub 1 Edited", status: 2, orderIndex: 3, expectedVersion: 2 });
  assert.equal(sUpd.status, 200);
  assert.deepEqual(await sUpd.json(), { subtaskId: sub.subtaskId, subtaskName: "Sub 1 Edited", description: "Step 1", status: 2, orderIndex: 3 });

  // DELETE subtask -> 204 empty body
  const sDel = await send("DELETE", `/api/tasks/101/subtasks/${sub.subtaskId}`, mgrJwt);
  assert.equal(sDel.status, 204);
  assert.equal(await sDel.text(), "");
});
