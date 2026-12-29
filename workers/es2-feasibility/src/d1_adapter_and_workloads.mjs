// D1 Contract Adapter (backed by Node 24 built-in node:sqlite DatabaseSync) enforcing
// real Cloudflare D1 Free-plan constraints + TaskTune transactional workloads W1-W5.
// NOTE: This is a LOCAL contract simulator for ES-2 pre-check; it does NOT replace live Cloudflare D1 tests.

import { DatabaseSync } from "node:sqlite";

const TX_CONTROL_RE = /^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

class D1PreparedStatement {
  constructor(adapter, sql, params = []) {
    this.adapter = adapter;
    this.sql = sql;
    this.params = params;
  }

  bind(...values) {
    if (values.length > 100) {
      throw new Error(`D1 limit violation: ${values.length} bound parameters exceeds max 100.`);
    }
    return new D1PreparedStatement(this.adapter, this.sql, values);
  }

  _assertAllowedSql() {
    if (TX_CONTROL_RE.test(this.sql)) {
      throw new Error("D1_ERROR: SQL transaction control statements (BEGIN/COMMIT/ROLLBACK) are rejected; use db.batch([...]).");
    }
    if (this.sql.length > 100_000) {
      throw new Error("D1 limit violation: SQL statement exceeds 100 KB.");
    }
  }

  async first() {
    this._assertAllowedSql();
    this.adapter._countQuery();
    const stmt = this.adapter.rawDb.prepare(this.sql);
    return stmt.get(...this.params) ?? null;
  }

  async all() {
    this._assertAllowedSql();
    this.adapter._countQuery();
    const stmt = this.adapter.rawDb.prepare(this.sql);
    const results = stmt.all(...this.params);
    return { success: true, results, meta: { rows_read: results.length, rows_written: 0, changes: 0 } };
  }

  async run() {
    this._assertAllowedSql();
    this.adapter._countQuery();
    const stmt = this.adapter.rawDb.prepare(this.sql);
    const info = stmt.run(...this.params);
    return {
      success: true,
      results: [],
      meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0), rows_written: Number(info.changes ?? 0) },
    };
  }
}

export class LocalD1ContractAdapter {
  constructor({ maxQueriesPerInvocation = 50 } = {}) {
    this.rawDb = new DatabaseSync(":memory:");
    this.rawDb.exec("PRAGMA foreign_keys = ON;");
    this.maxQueriesPerInvocation = maxQueriesPerInvocation;
    this.queriesUsed = 0;
  }

  resetInvocationCounter() {
    this.queriesUsed = 0;
  }

  _countQuery() {
    this.queriesUsed += 1;
    if (this.queriesUsed > this.maxQueriesPerInvocation) {
      throw new Error(`Too many API requests by single Worker invocation (${this.queriesUsed} > ${this.maxQueriesPerInvocation}).`);
    }
  }

  prepare(sql) {
    return new D1PreparedStatement(this, sql);
  }

  async exec(sql) {
    this.rawDb.exec(sql);
    return { count: 1 };
  }

  /**
   * Emulates D1 db.batch([...]): counts as 1 query against invocation limit and executes
   * ALL statements inside a single atomic SQLite transaction (full rollback on any error).
   */
  async batch(statements) {
    if (!Array.isArray(statements) || statements.length === 0) return [];
    this._countQuery();
    this.rawDb.exec("BEGIN IMMEDIATE;");
    try {
      const outputs = [];
      for (const s of statements) {
        s._assertAllowedSql();
        const compiled = this.rawDb.prepare(s.sql);
        const isReturningOrSelect = /^\s*SELECT\b/i.test(s.sql) || /\bRETURNING\b/i.test(s.sql);
        if (isReturningOrSelect) {
          const rows = compiled.all(...s.params);
          outputs.push({ success: true, results: rows, meta: { changes: rows.length } });
        } else {
          const info = compiled.run(...s.params);
          outputs.push({
            success: true,
            results: [],
            meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
          });
        }
      }
      this.rawDb.exec("COMMIT;");
      return outputs;
    } catch (err) {
      this.rawDb.exec("ROLLBACK;");
      throw err;
    }
  }

  close() {
    this.rawDb.close();
  }
}

export async function initTaskTuneD1Schema(db) {
  await db.exec(`
    CREATE TABLE companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      max_users INTEGER NOT NULL CHECK (max_users > 0),
      max_storage_bytes INTEGER NOT NULL CHECK (max_storage_bytes > 0),
      monthly_ai_token_limit INTEGER NOT NULL CHECK (monthly_ai_token_limit >= 0)
    );

    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
      UNIQUE (company_id, id),
      UNIQUE (company_id, email)
    );

    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL,
      UNIQUE (company_id, id)
    );

    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (company_id, id),
      FOREIGN KEY (company_id, project_id) REFERENCES projects(company_id, id)
    );

    CREATE TABLE ai_quota_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      idempotency_key TEXT NOT NULL,
      reserved_tokens INTEGER NOT NULL CHECK (reserved_tokens >= 0),
      actual_tokens INTEGER,
      status TEXT NOT NULL CHECK (status IN ('Reserved', 'Settled', 'Refunded')),
      UNIQUE (company_id, idempotency_key)
    );

    CREATE TABLE knowledge_docs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      title TEXT NOT NULL,
      byte_size INTEGER NOT NULL CHECK (byte_size >= 0)
    );

    CREATE TABLE payroll_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      period TEXT NOT NULL,
      total_minor_units INTEGER NOT NULL CHECK (total_minor_units >= 0),
      maker_user_id INTEGER NOT NULL,
      checker_user_id INTEGER,
      status TEXT NOT NULL CHECK (status IN ('Draft', 'PendingApproval', 'Approved')),
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (company_id, id),
      FOREIGN KEY (company_id, maker_user_id) REFERENCES users(company_id, id)
    );

    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      action TEXT NOT NULL,
      actor_user_id INTEGER NOT NULL,
      detail TEXT NOT NULL
    );

    CREATE TABLE communication_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      status TEXT NOT NULL CHECK (status IN ('Pending', 'Processing', 'Sent', 'DeadLetter')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      lease_token TEXT,
      lease_expires_at TEXT,
      next_attempt_at TEXT NOT NULL
    );

    CREATE TABLE sequences (
      name TEXT PRIMARY KEY,
      next_value INTEGER NOT NULL
    );
    INSERT INTO sequences (name, next_value) VALUES ('billing_invoice_seq', 1000);
  `);
}

// W1: Atomic AI quota reservation + idempotency + settle/refund
export async function reserveAiQuota(db, { companyId, idempotencyKey, tokens }) {
  const existing = await db
    .prepare("SELECT id, status, reserved_tokens FROM ai_quota_reservations WHERE company_id = ? AND idempotency_key = ?")
    .bind(companyId, idempotencyKey)
    .first();
  if (existing) return { status: "Reused", reservation: existing };

  const [res] = await db.batch([
    db.prepare(`
      INSERT INTO ai_quota_reservations (company_id, idempotency_key, reserved_tokens, status)
      SELECT ?, ?, ?, 'Reserved'
      WHERE (
        COALESCE((SELECT SUM(CASE WHEN status='Reserved' THEN reserved_tokens WHEN status='Settled' THEN actual_tokens ELSE 0 END)
                  FROM ai_quota_reservations WHERE company_id = ?), 0) + ?
      ) <= (SELECT monthly_ai_token_limit FROM companies WHERE id = ?)
    `).bind(companyId, idempotencyKey, tokens, companyId, tokens, companyId),
  ]);
  if (res.meta.changes === 1) return { status: "Reserved", tokens };
  return { status: "QuotaExceeded", tokens };
}

export async function settleOrRefundAiQuota(db, { companyId, idempotencyKey, actualTokens = null, refund = false }) {
  const status = refund ? "Refunded" : "Settled";
  const settledTokens = refund ? 0 : actualTokens;
  const [res] = await db.batch([
    db.prepare(`
      UPDATE ai_quota_reservations
      SET status = ?, actual_tokens = ?
      WHERE company_id = ? AND idempotency_key = ? AND status = 'Reserved'
    `).bind(status, settledTokens, companyId, idempotencyKey),
  ]);
  return res.meta.changes === 1;
}

// W2: Seat and storage capacity enforcement
export async function inviteUserIfSeatAvailable(db, { companyId, email, role }) {
  const [res] = await db.batch([
    db.prepare(`
      INSERT INTO users (company_id, email, role, is_active)
      SELECT ?, ?, ?, 1
      WHERE (SELECT COUNT(*) FROM users WHERE company_id = ? AND is_active = 1)
            < (SELECT max_users FROM companies WHERE id = ?)
    `).bind(companyId, email, role, companyId, companyId),
  ]);
  return res.meta.changes === 1;
}

export async function addTextDocIfStorageAvailable(db, { companyId, title, byteSize }) {
  const [res] = await db.batch([
    db.prepare(`
      INSERT INTO knowledge_docs (company_id, title, byte_size)
      SELECT ?, ?, ?
      WHERE (COALESCE((SELECT SUM(byte_size) FROM knowledge_docs WHERE company_id = ?), 0) + ?)
            <= (SELECT max_storage_bytes FROM companies WHERE id = ?)
    `).bind(companyId, title, byteSize, companyId, byteSize, companyId),
  ]);
  return res.meta.changes === 1;
}

// W3: Payroll maker-checker + integer version optimistic concurrency
export async function approvePayrollRun(db, { companyId, runId, expectedVersion, checkerUserId }) {
  const [upd, audit] = await db.batch([
    db.prepare(`
      UPDATE payroll_runs
      SET status = 'Approved', checker_user_id = ?, version = version + 1
      WHERE company_id = ? AND id = ? AND version = ?
        AND status = 'PendingApproval' AND maker_user_id != ?
    `).bind(checkerUserId, companyId, runId, expectedVersion, checkerUserId),
    db.prepare(`
      INSERT INTO audit_logs (company_id, action, actor_user_id, detail)
      SELECT ?, 'PayrollApproved', ?, 'Run ' || ?
      WHERE changes() = 1
    `).bind(companyId, checkerUserId, String(runId)),
  ]);
  return upd.meta.changes === 1 && audit.meta.changes === 1;
}

// W4: Atomic outbox lease claim & dead-letter transition (no UPDLOCK/READPAST)
export async function claimNextOutboxItem(db, { nowIso, leaseExpiresIso, leaseToken }) {
  // First move exhausted expired leases to DeadLetter atomically
  await db.batch([
    db.prepare(`
      UPDATE communication_outbox
      SET status = 'DeadLetter', lease_token = NULL, lease_expires_at = NULL
      WHERE status = 'Processing' AND lease_expires_at <= ? AND attempts >= max_attempts
    `).bind(nowIso),
  ]);
  const [claimed] = await db.batch([
    db.prepare(`
      UPDATE communication_outbox
      SET status = 'Processing', lease_token = ?, lease_expires_at = ?, attempts = attempts + 1
      WHERE id = (
        SELECT id FROM communication_outbox
        WHERE ((status = 'Pending' AND next_attempt_at <= ?)
               OR (status = 'Processing' AND lease_expires_at <= ?))
          AND attempts < max_attempts
        ORDER BY next_attempt_at ASC, id ASC
        LIMIT 1
      )
      RETURNING id, company_id, status, attempts, lease_token
    `).bind(leaseToken, leaseExpiresIso, nowIso, nowIso),
  ]);
  return claimed.results[0] ?? null;
}

// Sequence replacement for dbo.BillingInvoiceNumberSeq
export async function nextInvoiceNumber(db) {
  const [res] = await db.batch([
    db.prepare("UPDATE sequences SET next_value = next_value + 1 WHERE name = 'billing_invoice_seq' RETURNING next_value"),
  ]);
  return res.results[0]?.next_value ?? null;
}
