// Phase 3 — Query Plan (EXPLAIN QUERY PLAN), Composite Index, Tenant-FK Triggers & Cursor Pagination Suite
import assert from "node:assert/strict";
import test from "node:test";
import { LocalD1Harness } from "./helpers/local_d1_harness.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { hashPassword } from "../src/core/password_policy.mjs";

const JWT_SECRET = "phase3-query-plan-jwt-secret-min-32-bytes!!";

function seed200MinimalTenants(db) {
  const ts = "2026-12-31T00:00:00.000Z";
  db.exec("BEGIN");
  const insCo = db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'Active', ?, ?)");
  const insLc = db.prepare("INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES (?, 'active', 1, 1, ?)");
  const insSub = db.prepare("INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES (?, 103, 'Active', ?, '2027-12-31T00:00:00.000Z', ?)");
  const insUsr = db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 'fixture', ?, ?)");
  const insProj = db.prepare("INSERT INTO projects (company_id, id, name, status, manager_id, version, created_at, updated_at) VALUES (?, ?, ?, 'Active', 1, 1, ?, ?)");
  const insTask = db.prepare("INSERT INTO tasks (company_id, id, project_id, title, status, priority, assignee_user_id, version, created_at, updated_at) VALUES (?, ?, 1, ?, 'Open', 'Medium', 1, 1, ?, ?)");
  const insAudit = db.prepare("INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, 1, 'TASK_CREATE', 'Task', ?, 'corr', '{}', ?)");
  for (let c = 1; c <= 200; c++) {
    insCo.run(c, `Tenant ${c}`, `tenant-${c}`, ts, ts);
    insLc.run(c, ts);
    insSub.run(c, ts, ts);
    for (let u = 1; u <= 5; u++) {
      insUsr.run(c, u, `u${u}@t${c}.test`, `User ${u}`, u === 1 ? "Admin" : "Member", u === 1 ? 5 : 0, ts, ts);
    }
    insProj.run(c, 1, `Project ${c}-1`, ts, ts);
    for (let k = 1; k <= 5; k++) {
      insTask.run(c, k, `Task ${c}-${k}`, ts, ts);
      insAudit.run(c, String(k), ts);
    }
  }
  db.exec("COMMIT");
  db.exec("ANALYZE");
}

test("Phase 3: EXPLAIN QUERY PLAN confirms index usage across high-traffic tenant queries on 200-tenant DB", () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    seed200MinimalTenants(harness.rawDb);
    const queries = [
      ["users list", "SELECT id, email FROM users WHERE company_id = 42 AND is_active = 1 ORDER BY id ASC LIMIT 25"],
      ["projects list", "SELECT id, name FROM projects WHERE company_id = 42 AND status = 'Active' ORDER BY updated_at DESC, id DESC LIMIT 25"],
      ["tasks by project+status", "SELECT id, title FROM tasks WHERE company_id = 42 AND project_id = 1 AND status = 'Open' ORDER BY id DESC LIMIT 25"],
      ["tasks by assignee", "SELECT id, title FROM tasks WHERE company_id = 42 AND assignee_user_id = 1 AND status = 'Open' LIMIT 25"],
      ["audit_logs cursor", "SELECT id, action FROM audit_logs WHERE company_id = 42 ORDER BY created_at DESC, id DESC LIMIT 50"],
      ["notifications unread", "SELECT id, title FROM notifications WHERE company_id = 42 AND user_id = 1 AND is_read = 0 ORDER BY id DESC LIMIT 20"],
      ["billing invoices", "SELECT id, status FROM billing_invoices WHERE company_id = 42 AND status = 'Paid' ORDER BY issued_at DESC, id DESC LIMIT 24"],
      ["async_jobs pending", "SELECT id, status FROM async_jobs WHERE company_id = 42 AND status = 'Pending' ORDER BY next_run_at ASC, id ASC LIMIT 10"],
      ["attendance by user+date", "SELECT id, status FROM attendance_records WHERE company_id = 42 AND user_id = 1 ORDER BY work_date DESC, id DESC LIMIT 31"],
      ["payslips by period", "SELECT id, net_pay FROM payslips WHERE company_id = 42 AND payroll_period_id = 1 AND user_id = 1 ORDER BY id DESC LIMIT 10"],
      ["ai_usage_ledger", "SELECT id, total_tokens FROM ai_usage_ledger WHERE company_id = 42 ORDER BY created_at DESC, id DESC LIMIT 50"],
    ];

    for (const [label, sql] of queries) {
      const plan = harness.rawDb.prepare(`EXPLAIN QUERY PLAN ${sql}`).all();
      const details = plan.map((r) => r.detail).join(" | ");
      assert.match(details, /USING (?:COVERING )?INDEX|PRIMARY KEY/i, `Expected index scan for ${label}, got: ${details}`);
      assert.doesNotMatch(details, /\bSCAN\s+(?:users|projects|tasks|audit_logs|notifications|billing_invoices|async_jobs|attendance_records|payslips|ai_usage_ledger)\b/i, `Unexpected full table SCAN for ${label}: ${details}`);
    }
  } finally {
    harness.close();
  }
});

test("Phase 3: Migration 0027 triggers enforce valid companies(id) FK on all 9 HR/Payroll tables", () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    const db = harness.rawDb;
    const ts = "2026-12-31T00:00:00.000Z";
    db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (1, 'ValidCo', 'valid-co', 'Active', ?, ?)").run(ts, ts);

    const orphanInserts = [
      ["company_work_calendars", "INSERT INTO company_work_calendars (company_id, weekend_days_json, time_zone_id, version, updated_at) VALUES (999, '[5,6]', 'UTC', 1, ?)"],
      ["work_shifts", "INSERT INTO work_shifts (company_id, id, name, start_time, end_time, break_minutes, grace_minutes, is_active, version, created_at, updated_at) VALUES (999, 1, 'S', '09:00', '17:00', 30, 10, 1, 1, ?, ?)"],
      ["leave_types", "INSERT INTO leave_types (company_id, id, code, name, is_paid, requires_attachment, requires_approval, annual_allowance_days, maximum_consecutive_days, is_active, version, created_at, updated_at) VALUES (999, 1, 'ANN', 'Annual', 1, 0, 1, 21, 10, 1, 1, ?, ?)"],
      ["leave_balances", "INSERT INTO leave_balances (company_id, id, user_id, leave_type_id, year, allocated_days, carried_over_days, used_days, pending_days, version, updated_at) VALUES (999, 1, 1, 1, 2026, 21, 0, 0, 0, 1, ?)"],
      ["company_assets", "INSERT INTO company_assets (company_id, id, asset_tag, name, category, status, version, created_at) VALUES (999, 1, 'TAG1', 'Laptop', 'IT', 'available', 1, ?)"],
      ["benefit_plans", "INSERT INTO benefit_plans (company_id, id, name, provider_name, description, employee_contribution, employer_contribution, currency_code, is_active, effective_from, created_at) VALUES (999, 1, 'Med', 'Prov', 'Desc', 0, 100, 'USD', 1, '2026-01-01', ?)"],
      ["benefit_enrollments", "INSERT INTO benefit_enrollments (company_id, id, benefit_plan_id, user_id, status, created_at) VALUES (999, 1, 1, 1, 'pending', ?)"],
      ["payroll_components", "INSERT INTO payroll_components (company_id, id, code, name, kind, calculation_type, default_value, is_active, version, created_at, updated_at) VALUES (999, 1, 'BASIC', 'Basic', 'earning', 'fixed', 1000, 1, 1, ?, ?)"],
      ["payroll_idempotency_keys", "INSERT INTO payroll_idempotency_keys (company_id, idempotency_key, operation, response_json, created_at) VALUES (999, 'ik-1', 'calc', '{}', ?)"],
    ];

    for (const [tbl, sql] of orphanInserts) {
      const qCount = (sql.match(/\?/g) || []).length;
      const args = Array(qCount).fill(ts);
      assert.throws(() => db.prepare(sql).run(...args), /FOREIGN KEY constraint failed/i, `INSERT trigger missing on ${tbl}`);
    }

    // Valid row inserts then UPDATE to orphan company_id must ALSO abort
    db.prepare("INSERT INTO payroll_components (company_id, id, code, name, kind, calculation_type, default_value, is_active, version, created_at, updated_at) VALUES (1, 1, 'BASIC', 'Basic', 'earning', 'fixed', 1000, 1, 1, ?, ?)").run(ts, ts);
    assert.throws(
      () => db.prepare("UPDATE payroll_components SET company_id = 888 WHERE id = 1").run(),
      /FOREIGN KEY constraint failed/i,
    );
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    harness.close();
  }
});

test("Phase 3: Keyset cursor pagination works cleanly on users and audit_logs with malformed cursor rejected", async () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    const db = harness.rawDb;
    const ts = "2026-12-31T00:00:00.000Z";
    const pw = await hashPassword("CursorStrong#2026!");
    db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (1, 'CursorCo', 'cursor-co', 'Active', ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES (1, 'active', 1, 1, ?)").run(ts);
    db.prepare("INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES (1, 103, 'Active', ?, '2027-12-31T00:00:00.000Z', ?)").run(ts, ts);
    for (let i = 1; i <= 7; i++) {
      db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, 1, ?, 'pbkdf2', ?, ?)")
        .run(i, `u${i}@cursor.test`, `User ${i}`, i === 1 ? "Admin" : "Member", i === 1 ? 5 : 0, pw.hash, ts, ts);
      db.prepare("INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (1, 1, 'ACT', 'User', ?, 'c', '{}', ?)")
        .run(String(i), ts);
    }
    db.prepare("INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES (1, 'cs1', 1, 'f1', 'h1', '2027-12-31T00:00:00.000Z', ?, ?, 1)").run(ts, ts);

    const gw = createR42Gateway();
    const jwt = new WebCryptoJwtService(JWT_SECRET);
    const token = await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "cs1" });
    const env = { DB: harness, JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true" };

    // Page 1 users (pageSize=3)
    const p1 = await gw.fetch(new Request("https://gw/api/users?pageSize=3", { headers: { authorization: `Bearer ${token}` } }), env);
    assert.equal(p1.status, 200);
    const j1 = await p1.json();
    assert.equal(j1.items.length, 3);
    assert.equal(j1.hasMore, true);
    assert.ok(j1.nextCursor);

    // Page 2 using cursor
    const p2 = await gw.fetch(new Request(`https://gw/api/users?pageSize=3&cursor=${encodeURIComponent(j1.nextCursor)}`, { headers: { authorization: `Bearer ${token}` } }), env);
    assert.equal(p2.status, 200);
    const j2 = await p2.json();
    assert.equal(j2.items.length, 3);
    assert.equal(j2.items[0].userId, 4);
    assert.equal(j2.hasMore, true);

    // Malformed cursor rejected 400
    const bad = await gw.fetch(new Request("https://gw/api/users?cursor=!!!not-base64!!!", { headers: { authorization: `Bearer ${token}` } }), env);
    assert.equal(bad.status, 400);

    // Audit logs cursor walk
    const a1 = await gw.fetch(new Request("https://gw/api/audit-logs?pageSize=4", { headers: { authorization: `Bearer ${token}` } }), env);
    assert.equal(a1.status, 200);
    const aj1 = await a1.json();
    assert.equal(aj1.items.length, 4);
    assert.ok(aj1.nextCursor);
    const a2 = await gw.fetch(new Request(`https://gw/api/audit-logs?pageSize=4&cursor=${encodeURIComponent(aj1.nextCursor)}`, { headers: { authorization: `Bearer ${token}` } }), env);
    assert.equal(a2.status, 200);
    const aj2 = await a2.json();
    assert.equal(aj2.items.length, 3);
    assert.equal(aj2.hasMore, false);
    const seenIds = new Set([...aj1.items, ...aj2.items].map((r) => r.logId));
    assert.equal(seenIds.size, 7);
  } finally {
    harness.close();
  }
});
