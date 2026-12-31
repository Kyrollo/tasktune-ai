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
    INSERT INTO departments(company_id, id, department_name, created_at, updated_at) VALUES
      (1, 1, 'Engineering', '${now}', '${now}');
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 10, 'adm@acme.test', 'Ada Admin', 'Admin', 5, 1, 'fixture', '${now}', '${now}'),
      (1, 12, 'hr@acme.test', 'Hana HR', 'Member', 3, 1, 'fixture', '${now}', '${now}'),
      (1, 13, 'mgr@acme.test', 'Ben Mgr', 'Manager', 2, 1, 'fixture', '${now}', '${now}'),
      (1, 14, 'emp@acme.test', 'Eve Emp', 'Member', 0, 1, 'fixture', '${now}', '${now}'),
      (2, 20, 'adm@other.test', 'Other Adm', 'Admin', 5, 1, 'fixture', '${now}', '${now}');
    INSERT INTO user_org_assignments(company_id, user_id, department_id, updated_at) VALUES (1, 14, 1, '${now}');
    INSERT INTO projects(company_id, id, name, status, manager_id, created_at, updated_at) VALUES
      (1, 1, 'Core', 'Active', 13, '${now}', '${now}');
    INSERT INTO tasks(company_id, id, project_id, title, assignee_user_id, status, priority, version, created_at, updated_at) VALUES
      (1, 101, 1, 'Task 1', 14, 'Open', 'High', 1, '${now}', '${now}'),
      (1, 102, 1, 'Task 2', 14, 'Done', 'Medium', 1, '${now}', '${now}');
  `);
  const gateway = createR42Gateway();
  for (const [sid, uid, cid] of [["adm", 10, 1], ["hr", 12, 1], ["mgr", 13, 1], ["emp", 14, 1], ["oth", 20, 2]]) {
    await gateway.deps.sessionManager.create({ sessionId: sid, userId: uid, companyId: cid });
  }
  const tokens = {
    adm: await jwt.issue({ sub: 10, companyId: 1, role: "Admin", sid: "adm" }),
    hr: await jwt.issue({ sub: 12, companyId: 1, role: "HR", sid: "hr" }),
    mgr: await jwt.issue({ sub: 13, companyId: 1, role: "Manager", sid: "mgr" }),
    emp: await jwt.issue({ sub: 14, companyId: 1, role: "Employee", sid: "emp" }),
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

test("CF-04 P2 CommunicationsController: CRUD, recipient XOR, idempotency, approvals CAS, outbox metrics/DLQ/replay", async (t) => {
  const { db, send, tokens } = await setup(t);

  // Employee/Manager forbidden
  assert.equal((await send("GET", "/api/communications", tokens.emp)).status, 403);
  assert.equal((await send("GET", "/api/communications", tokens.mgr)).status, 403);

  // Overview
  const ov = await (await send("GET", "/api/communications/overview", tokens.hr)).json();
  assert.equal(ov.users.length, 4);
  assert.equal(ov.departments.length, 1);
  assert.ok(ov.templates.length >= 3);

  // Recommendation fails closed 503 until CF-06
  assert.equal((await send("POST", "/api/communications/recommendation", tokens.hr, { prompt: "hi" })).status, 503);

  // Recipient XOR enforced: specifying both recipientUserId and recipientEmail fails 400
  assert.equal((await send("POST", "/api/communications", tokens.hr, {
    subject: "Bad",
    body: "Both",
    recipients: [{ recipientUserId: 14, recipientEmail: "emp@acme.test" }],
  })).status, 400);
  // Cross-tenant recipientUserId rejected 400
  assert.equal((await send("POST", "/api/communications", tokens.hr, {
    subject: "BadTenant",
    body: "Cross",
    recipients: [{ recipientUserId: 20 }],
  })).status, 400);

  // Valid create with idempotencyKey -> 201, replay -> 200 same ID
  const c1 = await send("POST", "/api/communications", tokens.hr, {
    subject: "All Hands",
    body: "Quarterly sync",
    recipientType: "Individual",
    idempotencyKey: "comm-key-1",
    recipients: [{ recipientUserId: 14 }],
  });
  assert.equal(c1.status, 201);
  const c1Json = await c1.json();
  const c1Replay = await send("POST", "/api/communications", tokens.hr, {
    subject: "All Hands",
    body: "Quarterly sync",
    recipientType: "Individual",
    idempotencyKey: "comm-key-1",
    recipients: [{ recipientUserId: 14 }],
  });
  assert.equal(c1Replay.status, 200);
  assert.equal((await c1Replay.json()).communicationId, c1Json.communicationId);

  // Approval workflow: HR creates requiring approval -> Admin approves -> second approve 409
  const c2 = await (await send("POST", "/api/communications", tokens.hr, {
    subject: "Policy Change",
    body: "Needs approval",
    requiresApproval: true,
    recipients: [{ recipientEmail: "external@partner.test" }],
  })).json();
  assert.equal(c2.status, "PendingApproval");
  const apps = await (await send("GET", "/api/communications/approvals?status=Pending", tokens.adm)).json();
  assert.equal(apps.totalCount, 1);
  assert.equal((await send("POST", `/api/communications/approvals/${c2.approvalId}/approve`, tokens.hr, {})).status, 403);
  const approved = await send("POST", `/api/communications/approvals/${c2.approvalId}/approve`, tokens.adm, { reason: "LGTM" });
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).decision, "Approved");
  assert.equal((await send("POST", `/api/communications/approvals/${c2.approvalId}/reject`, tokens.adm, { reason: "Too late" })).status, 409);

  // Outbox metrics, dead-letter & replay
  const m1 = await (await send("GET", "/api/communications/outbox/metrics", tokens.hr)).json();
  assert.equal(m1.pending, 2);
  db.prepare("UPDATE outbox_events SET status = 'DeadLetter' WHERE company_id = 1 AND aggregate_id = ?").run(c1Json.communicationId);
  const dlq = await (await send("GET", "/api/communications/outbox/dead-letter", tokens.hr)).json();
  assert.equal(dlq.items.length, 1);
  const rep = await send("POST", `/api/communications/outbox/${dlq.items[0].outboxId}/replay`, tokens.adm, {});
  assert.equal(rep.status, 200);
  assert.equal((await rep.json()).status, "Pending");

  // Cross-tenant isolation: Other tenant sees 0 communications & 0 approvals
  assert.equal((await (await send("GET", "/api/communications", tokens.oth)).json()).totalCount, 0);
  assert.equal((await (await send("GET", "/api/communications/approvals", tokens.oth)).json()).totalCount, 0);
});

test("CF-04 P2 ReportsController: generate aggregations, role scoping, manual create, 503 ai-generate, cross-tenant 404", async (t) => {
  const { send, tokens } = await setup(t);

  assert.equal((await send("GET", "/api/reports", tokens.emp)).status, 403);
  const health = await (await send("GET", "/api/reports/ai-health", tokens.mgr)).json();
  assert.deepEqual(health, { online: false, statusCode: 503 });
  assert.equal((await send("POST", "/api/reports/ai-generate", tokens.adm, {})).status, 503);

  // Validation: start > end, invalid reportType, Employee forbidden on /generate, Manager allowed (Phase 4)
  assert.equal((await send("POST", "/api/reports/generate", tokens.emp, { reportType: "performance" })).status, 403);
  assert.equal((await send("POST", "/api/reports/generate", tokens.mgr, { reportType: "performance" })).status, 200);
  assert.equal((await send("POST", "/api/reports/generate", tokens.adm, { reportType: "unknown" })).status, 400);
  assert.equal((await send("POST", "/api/reports/generate", tokens.adm, { reportType: "performance", startDate: "2026-12-31", endDate: "2026-01-01" })).status, 400);

  // Generate all 4 report types and verify tenant-scoped aggregation
  for (const rt of ["performance", "department", "project", "user"]) {
    const gen = await send("POST", "/api/reports/generate", tokens.adm, { reportType: rt, startDate: "2026-01-01", endDate: "2026-12-31" });
    assert.equal(gen.status, 200);
    const body = await gen.json();
    assert.equal(body.reportTypeName, rt);
    assert.ok(Array.isArray(body.chartData) && body.chartData.length >= 1);
  }

  // Manager creates own manual report; Manager only sees own reports (1 generated + 1 manual), not Admin's 4 generated reports
  const mCreate = await send("POST", "/api/reports", tokens.mgr, { title: "Sprint 1", summary: "On track" });
  assert.equal(mCreate.status, 201);
  const mRep = await mCreate.json();
  assert.equal((await (await send("GET", "/api/reports", tokens.mgr)).json()).totalCount, 2);
  assert.equal((await (await send("GET", "/api/reports", tokens.adm)).json()).totalCount, 6);
  assert.equal((await send("GET", `/api/reports/${mRep.reportId}`, tokens.mgr)).status, 200);
  assert.equal((await send("GET", `/api/reports/${mRep.reportId}`, tokens.oth)).status, 404);
});
