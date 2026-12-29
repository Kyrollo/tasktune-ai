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
  const now = "2026-12-29T10:00:00.000Z";
  db.exec(`
    INSERT INTO companies(id, name, slug, created_at, updated_at) VALUES
      (1, 'Acme', 'acme', '${now}', '${now}'),
      (2, 'OtherCorp', 'other', '${now}', '${now}');
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 10, 'ceo@acme.test', 'Ada CEO', 'Owner', 4, 1, 'fixture', '${now}', '${now}'),
      (1, 11, 'mgr@acme.test', 'Ben Manager', 'Manager', 2, 1, 'fixture', '${now}', '${now}'),
      (1, 12, 'emp@acme.test', 'Eve Employee', 'Member', 0, 1, 'fixture', '${now}', '${now}'),
      (1, 13, 'off@acme.test', 'Inactive User', 'Member', 0, 0, 'fixture', '${now}', '${now}'),
      (2, 20, 'other@other.test', 'Other Admin', 'Admin', 5, 1, 'fixture', '${now}', '${now}');
    INSERT INTO departments(company_id, id, department_name, created_at, updated_at) VALUES
      (1, 1, 'Engineering', '${now}', '${now}'),
      (2, 1, 'SecretDept', '${now}', '${now}');
    INSERT INTO positions(company_id, id, department_id, position_title, hierarchy_level, created_at, updated_at) VALUES
      (1, 1, 1, 'CTO', 1, '${now}', '${now}'),
      (1, 2, 1, 'Senior Engineer', 3, '${now}', '${now}');
    INSERT INTO user_org_assignments(company_id, user_id, department_id, position_id, updated_at) VALUES
      (1, 10, 1, 1, '${now}'),
      (1, 11, 1, 2, '${now}'),
      (1, 12, 1, 2, '${now}');
    INSERT INTO employee_reporting_lines(company_id, id, employee_user_id, manager_user_id, relationship_type, is_primary, effective_from, created_at) VALUES
      (1, 1, 12, 11, 'line', 1, '2026-01-01', '${now}'),
      (1, 2, 11, 10, 'line', 1, '2026-01-01', '${now}');
    INSERT INTO projects(company_id, id, name, status, created_at, updated_at) VALUES
      (1, 1, 'Core', 'Active', '${now}', '${now}'),
      (2, 1, 'OtherProj', 'Active', '${now}', '${now}');
    INSERT INTO tasks(company_id, id, project_id, title, assignee_user_id, status, version, created_at, updated_at) VALUES
      (1, 101, 1, 'Task A', 12, 'Open', 1, '${now}', '${now}'),
      (1, 102, 1, 'Task B', 12, 'Open', 1, '${now}', '${now}'),
      (1, 103, 1, 'Task C', 12, 'Open', 1, '${now}', '${now}'),
      (2, 201, 1, 'Other Task', 20, 'Open', 1, '${now}', '${now}');
    INSERT INTO task_creators(company_id, task_id, user_id) VALUES
      (1, 101, 11), (1, 102, 11), (1, 103, 11), (2, 201, 20);
  `);
  const gateway = createR42Gateway();
  await gateway.deps.sessionManager.create({ sessionId: "mgr", userId: 11, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "emp", userId: 12, companyId: 1 });
  const mgrJwt = await jwt.issue({ sub: 11, companyId: 1, role: "Manager", sid: "mgr" });
  const empJwt = await jwt.issue({ sub: 12, companyId: 1, role: "Employee", sid: "emp" });
  const env = { DB, JWT_SECRET, ENFORCE_DAILY_QUOTA: "false" };
  const send = (method, path, token, body) => gateway.fetch(new Request(`https://example.test${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }), env);
  return { db, send, mgrJwt, empJwt };
}

test("CF-03 Slice A: OrgChart tenant isolation, active users, reporting lines, and email masking", async (t) => {
  const { db, send, mgrJwt, empJwt } = await setup(t);

  // Manager sees emails, active members only, reporting lines, and zero OtherCorp leakage
  const r1 = await send("GET", "/api/org-chart", mgrJwt);
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.company.companyId, 1);
  assert.equal(d1.ceo.userId, 10);
  assert.equal(d1.ceo.email, "ceo@acme.test");
  assert.equal(d1.departments.length, 1);
  assert.equal(d1.departments[0].departmentName, "Engineering");
  assert.equal(d1.departments[0].employeeCount, 3);
  const eve = d1.departments[0].members.find((m) => m.userId === 12);
  assert.equal(eve.managerUserId, 11);
  assert.equal(eve.managerName, "Ben Manager");

  // Employee MUST get masked emails (null)
  const r2 = await send("GET", "/api/org-chart", empJwt);
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.equal(d2.ceo.email, null);
  assert.ok(d2.departments[0].members.every((m) => m.email === null));

  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.deepEqual(db.prepare("PRAGMA integrity_check").all().map((r) => r.integrity_check), ["ok"]);
});

test("CF-03 Slice C: TaskDependencies CRUD, cycle detection, cross-tenant block, and role guard", async (t) => {
  const { db, send, mgrJwt, empJwt } = await setup(t);

  assert.equal((await send("POST", "/api/tasks/101/dependencies", empJwt, { dependsOnTaskId: 102 })).status, 403);
  assert.equal((await send("POST", "/api/tasks/101/dependencies", mgrJwt, { dependsOnTaskId: 101 })).status, 400);
  assert.equal((await send("POST", "/api/tasks/101/dependencies", mgrJwt, { dependsOnTaskId: 201 })).status, 404);

  const add1 = await send("POST", "/api/tasks/101/dependencies", mgrJwt, { dependsOnTaskId: 102, dependencyType: 1 });
  assert.equal(add1.status, 201);
  const dep1 = await add1.json();
  assert.equal(dep1.dependencyType, 1);
  assert.ok(Number.isInteger(dep1.dependencyId) && dep1.dependencyId > 0);

  assert.equal((await send("POST", "/api/tasks/101/dependencies", mgrJwt, { dependsOnTaskId: 102 })).status, 409);

  const add2 = await send("POST", "/api/tasks/102/dependencies", mgrJwt, { dependsOnTaskId: 103 });
  assert.equal(add2.status, 201);

  // Transitive 3-node cycle C -> A blocked (409)
  assert.equal((await send("POST", "/api/tasks/103/dependencies", mgrJwt, { dependsOnTaskId: 101 })).status, 409);

  const listB = await (await send("GET", "/api/tasks/102/dependencies", empJwt)).json();
  assert.equal(listB.prerequisites.length, 1);
  assert.equal(listB.prerequisites[0].dependsOnTaskId, 103);
  assert.equal(listB.dependents.length, 1);
  assert.equal(listB.dependents[0].taskId, 101);

  assert.equal((await send("DELETE", `/api/tasks/101/dependencies/${dep1.dependencyId}`, mgrJwt)).status, 204);
  assert.equal((await send("DELETE", `/api/tasks/101/dependencies/${dep1.dependencyId}`, mgrJwt)).status, 404);
  assert.equal(db.prepare("SELECT count(*) AS c FROM task_dependency_ids WHERE company_id=1 AND dependency_id=?").get(dep1.dependencyId).c, 0);

  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
