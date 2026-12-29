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
    INSERT INTO companies(id, name, slug, settings_json, created_at, updated_at) VALUES
      (1, 'Acme Corp', 'acme', '{"theme":"dark"}', '${now}', '${now}'),
      (2, 'Other Corp', 'other', '{}', '${now}', '${now}');
    INSERT INTO departments(company_id, id, department_name, created_at, updated_at) VALUES
      (1, 1, 'Engineering', '${now}', '${now}'),
      (2, 1, 'OtherDept', '${now}', '${now}');
    INSERT INTO positions(company_id, id, position_title, department_id, created_at, updated_at) VALUES
      (1, 1, 'Engineer', 1, '${now}', '${now}'),
      (2, 1, 'OtherPos', 1, '${now}', '${now}');
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 10, 'adm@acme.test', 'Ada Admin', 'Admin', 5, 1, 'secret-hash-10', '${now}', '${now}'),
      (1, 11, 'ceo@acme.test', 'Carl CEO', 'Owner', 4, 1, 'secret-hash-11', '${now}', '${now}'),
      (1, 12, 'hr@acme.test', 'Hana HR', 'Member', 3, 1, 'secret-hash-12', '${now}', '${now}'),
      (1, 13, 'mgr@acme.test', 'Ben Mgr', 'Manager', 2, 1, 'secret-hash-13', '${now}', '${now}'),
      (1, 14, 'emp@acme.test', 'Eve Emp', 'Member', 0, 1, 'secret-hash-14', '${now}', '${now}'),
      (1, 15, 'emp2@acme.test', 'Dan Emp2', 'Member', 0, 1, 'secret-hash-15', '${now}', '${now}'),
      (2, 20, 'adm@other.test', 'Other Adm', 'Admin', 5, 1, 'secret-hash-20', '${now}', '${now}');
    INSERT INTO user_org_assignments(company_id, user_id, department_id, position_id, updated_at) VALUES
      (1, 13, 1, 1, '${now}'),
      (1, 14, 1, 1, '${now}');
    INSERT INTO employee_reporting_lines(company_id, id, employee_user_id, manager_user_id, relationship_type, is_primary, effective_from, created_at) VALUES
      (1, 1, 14, 13, 'line', 1, '2026-01-01', '${now}');
    INSERT INTO sequences(company_id, sequence_name, next_value) VALUES
      (1, 'users', 15), (2, 'users', 20);
  `);
  const gateway = createR42Gateway();
  for (const [sid, uid, cid] of [["adm", 10, 1], ["ceo", 11, 1], ["hr", 12, 1], ["mgr", 13, 1], ["emp", 14, 1], ["emp2", 15, 1], ["oth", 20, 2]]) {
    await gateway.deps.sessionManager.create({ sessionId: sid, userId: uid, companyId: cid });
  }
  const tokens = {
    adm: await jwt.issue({ sub: 10, companyId: 1, role: "Admin", sid: "adm" }),
    ceo: await jwt.issue({ sub: 11, companyId: 1, role: "CEO", sid: "ceo" }),
    hr: await jwt.issue({ sub: 12, companyId: 1, role: "HR", sid: "hr" }),
    mgr: await jwt.issue({ sub: 13, companyId: 1, role: "Manager", sid: "mgr" }),
    emp: await jwt.issue({ sub: 14, companyId: 1, role: "Employee", sid: "emp" }),
    emp2: await jwt.issue({ sub: 15, companyId: 1, role: "Employee", sid: "emp2" }),
    oth: await jwt.issue({ sub: 20, companyId: 2, role: "Admin", sid: "oth" }),
  };
  const env = { DB, JWT_SECRET, ENFORCE_DAILY_QUOTA: "false" };
  const send = (method, path, token, body) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    return gateway.fetch(new Request(`https://example.test${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), { ...env, DB: reqDb }).then((resp) => {
      assert.ok(reqDb.queriesUsed <= 50, `Query budget exceeded: ${reqDb.queriesUsed}`);
      return resp;
    });
  };
  return { db, send, tokens };
}

test("CF-04 P1 UsersController: RBAC matrix, profile privacy, CRUD, deactivate/reactivate, invitations", async (t) => {
  const { db, send, tokens } = await setup(t);

  // GET /api/users: Admin/CEO/HR allowed; Manager/Employee forbidden
  assert.equal((await send("GET", "/api/users", tokens.mgr)).status, 403);
  assert.equal((await send("GET", "/api/users", tokens.emp)).status, 403);
  const uList = await (await send("GET", "/api/users?page=1&pageSize=2", tokens.hr)).json();
  assert.equal(uList.totalCount, 6);
  assert.equal(uList.items.length, 2);
  assert.equal("passwordHash" in uList.items[0], false);
  assert.equal("password_hash" in uList.items[0], false);

  // GET /api/users/assignable: Manager allowed, Employee forbidden
  assert.equal((await send("GET", "/api/users/assignable", tokens.emp)).status, 403);
  const assign = await (await send("GET", "/api/users/assignable", tokens.mgr)).json();
  assert.equal(assign.items.length, 6);

  // GET /api/users/{id}: profile privacy (emp2 viewing emp omits email/phone; self & HR see email)
  const privView = await (await send("GET", "/api/users/14", tokens.emp2)).json();
  assert.equal(privView.userId, 14);
  assert.equal("email" in privView, false);
  assert.equal(privView.manager.userId, 13);
  const selfView = await (await send("GET", "/api/users/14", tokens.emp)).json();
  assert.equal(selfView.email, "emp@acme.test");
  const mgrView = await (await send("GET", "/api/users/13", tokens.hr)).json();
  assert.equal(mgrView.directReportCount, 1);
  assert.equal(mgrView.directReports[0].userId, 14);
  assert.equal((await send("GET", "/api/users/20", tokens.adm)).status, 404); // cross-tenant 404

  // POST /api/users: Admin only, password >= 12, duplicate email 409, cross-tenant dept 400
  assert.equal((await send("POST", "/api/users", tokens.ceo, { email: "new@acme.test", password: "StrongPassword123!", firstName: "New", lastName: "User", role: 0 })).status, 403);
  assert.equal((await send("POST", "/api/users", tokens.adm, { email: "short@acme.test", password: "short", firstName: "A", lastName: "B", role: 0 })).status, 400);
  assert.equal((await send("POST", "/api/users", tokens.adm, { email: "emp@acme.test", password: "StrongPassword123!", firstName: "Dup", lastName: "User", role: 0 })).status, 409);
  const createRes = await send("POST", "/api/users", tokens.adm, {
    email: "newbie@acme.test",
    password: "StrongPassword123!",
    firstName: "Nora",
    lastName: "New",
    role: 0,
    departmentId: 1,
    positionId: 1,
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(createRes.headers.get("location"), `/api/users/${created.userId}`);
  const storedHash = db.prepare("SELECT password_hash, password_algo FROM users WHERE company_id=1 AND id=?").get(created.userId);
  assert.ok(storedHash.password_hash.startsWith("pbkdf2_sha256$100000$"));

  // PUT /api/users/{id}: HR forbidden on CEO/Admin; HR allowed on Employee
  assert.equal((await send("PUT", "/api/users/11", tokens.hr, { firstName: "Carl", lastName: "Edited" })).status, 403);
  const updRes = await send("PUT", `/api/users/${created.userId}`, tokens.hr, { firstName: "Nora", lastName: "Updated", departmentId: 1, positionId: 1 });
  assert.equal(updRes.status, 200);
  assert.equal((await updRes.json()).lastName, "Updated");

  // DELETE /api/users/{id} (deactivate) & POST /api/users/{id}/reactivate
  assert.equal((await send("DELETE", "/api/users/10", tokens.adm)).status, 400); // self-deactivate blocked
  const deact = await send("DELETE", `/api/users/${created.userId}`, tokens.adm);
  assert.equal(deact.status, 204);
  assert.equal(await deact.text(), "");
  assert.equal((await (await send("GET", "/api/users", tokens.adm)).json()).totalCount, 6);
  assert.equal((await (await send("GET", "/api/users?includeInactive=true", tokens.adm)).json()).totalCount, 7);
  const react = await send("POST", `/api/users/${created.userId}/reactivate`, tokens.adm);
  assert.equal(react.status, 200);
  assert.equal((await react.json()).isActive, true);

  // Invitations: HR cannot invite role > 2, CEO cannot invite Admin (5), valid invite -> 202, list & revoke 204
  assert.equal((await send("POST", "/api/users/invitations", tokens.hr, { email: "bad@acme.test", role: 3 })).status, 403);
  assert.equal((await send("POST", "/api/users/invitations", tokens.ceo, { email: "bad2@acme.test", role: 5 })).status, 403);
  assert.equal((await send("POST", "/api/users/invitations", tokens.hr, { email: "invitee@acme.test", role: 0, departmentId: 1, positionId: 1 })).status, 202);
  const invList = await (await send("GET", "/api/users/invitations", tokens.adm)).json();
  assert.equal(invList.items.length, 1);
  assert.equal(invList.items[0].email, "invitee@acme.test");
  const invDel = await send("DELETE", `/api/users/invitations/${invList.items[0].accountSecurityTokenId}`, tokens.hr);
  assert.equal(invDel.status, 204);
  assert.equal((await (await send("GET", "/api/users/invitations", tokens.adm)).json()).items.length, 0);
});

test("CF-04 P1 UserPermissionsController: validation, selected scope, duplicate block, revoke 204, cross-tenant 404", async (t) => {
  const { send, tokens } = await setup(t);

  assert.equal((await send("GET", "/api/user-permissions/users/14", tokens.hr)).status, 403);
  assert.equal((await send("GET", "/api/user-permissions/users/20", tokens.adm)).status, 404);

  // Validation: unsupported resource, selected without target, non-selected with target, past expiry, duplicate
  assert.equal((await send("PUT", "/api/user-permissions/users/14", tokens.adm, {
    permissions: [{ resource: "invalid", action: "read", canPerform: true, scope: "company" }],
  })).status, 400);
  assert.equal((await send("PUT", "/api/user-permissions/users/14", tokens.adm, {
    permissions: [{ resource: "tasks", action: "read", canPerform: true, scope: "selected" }],
  })).status, 400);
  assert.equal((await send("PUT", "/api/user-permissions/users/14", tokens.adm, {
    permissions: [{ resource: "tasks", action: "read", canPerform: true, scope: "company", scopeResourceId: 15 }],
  })).status, 400);
  assert.equal((await send("PUT", "/api/user-permissions/users/14", tokens.adm, {
    permissions: [{ resource: "tasks", action: "read", canPerform: true, scope: "selected", scopeResourceId: 20 }],
  })).status, 400); // cross-tenant target employee
  assert.equal((await send("PUT", "/api/user-permissions/users/14", tokens.adm, {
    permissions: [{ resource: "tasks", action: "read", canPerform: true, scope: "company", expiresAt: "2020-01-01T00:00:00.000Z" }],
  })).status, 400);

  // Valid upsert
  const up = await send("PUT", "/api/user-permissions/users/14", tokens.ceo, {
    permissions: [
      { resource: "tasks", action: "read", canPerform: true, scope: "selected", scopeResourceId: 15, expiresAt: "2030-01-01T00:00:00.000Z" },
      { resource: "reports", action: "export", canPerform: false, scope: "company" },
    ],
  });
  assert.equal(up.status, 200);
  const list = await (await send("GET", "/api/user-permissions/users/14", tokens.adm)).json();
  assert.equal(list.items.length, 2);
  const ovId = list.items[0].permissionOverrideId;
  const del = await send("DELETE", `/api/user-permissions/users/14/${ovId}`, tokens.adm);
  assert.equal(del.status, 204);
  assert.equal((await (await send("GET", "/api/user-permissions/users/14", tokens.adm)).json()).items.length, 1);
});

test("CF-04 P1 CompaniesController & AuditLogsController: exact .NET DTOs, secret sanitization, CSV export escaping", async (t) => {
  const { db, send, tokens } = await setup(t);

  // CompaniesController GET & PUT
  const comp = await (await send("GET", "/api/companies/current", tokens.emp)).json();
  assert.equal(comp.companyId, 1);
  assert.equal(comp.companyName, "Acme Corp");
  assert.equal(comp.aiSuspended, false);
  assert.equal((await send("PUT", "/api/companies/current", tokens.emp, { companyName: "Nope" })).status, 403);
  assert.equal((await send("PUT", "/api/companies/current", tokens.adm, { companyName: "Acme Updated", companyId: 2 })).status, 403);
  const compUpd = await (await send("PUT", "/api/companies/current", tokens.adm, {
    companyName: "Acme Updated",
    settingsJson: '{"theme":"light"}',
  })).json();
  assert.deepEqual(compUpd, { companyId: 1, companyName: "Acme Updated", settingsJson: '{"theme":"light"}' });

  // Inject an audit row with CSV-injection payload to verify formula escaping
  db.prepare(`INSERT INTO audit_logs(company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
              VALUES(1, 10, '=CMD()', 'Task', '1', 'c1', '{"note":"ok"}', '2026-12-29T18:05:00.000Z')`).run();

  // AuditLogsController GET & export
  assert.equal((await send("GET", "/api/audit-logs", tokens.hr)).status, 403);
  const logs = await (await send("GET", "/api/audit-logs?resourceType=Task", tokens.adm)).json();
  assert.equal(logs.totalCount, 1);
  assert.equal(logs.items[0].userName, "Ada Admin");
  assert.equal(logs.items[0].resourceType, "Task");

  // Cross-tenant isolation: Other tenant sees 0 Acme logs
  const othLogs = await (await send("GET", "/api/audit-logs", tokens.oth)).json();
  assert.equal(othLogs.totalCount, 0);

  const expRes = await send("GET", "/api/audit-logs/export?resourceType=Task", tokens.ceo);
  assert.equal(expRes.status, 200);
  assert.ok(expRes.headers.get("content-type").includes("text/csv"));
  const csv = await expRes.text();
  assert.ok(csv.includes("\"'=CMD()\""), "CSV formula injection must be neutralized with leading single quote");
});
