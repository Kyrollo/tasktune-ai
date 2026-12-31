// Enterprise Phase 8 — Operational Monitoring, DLQ Replay RBAC/Audit & 0001-0027 Backup/Restore + FTS5 Rebuild Drill
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalD1Harness } from "./helpers/local_d1_harness.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";

const JWT_SECRET = "phase8-ops-dlq-backup-secret-min-32-bytes!";

test("Phase 8: monitoring exposes dbLatencyMs + tenantBreakdown; DLQ list/retry enforce RBAC, tenant match & audit log", async () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    const db = harness.rawDb;
    const ts = "2026-12-31T00:00:00.000Z";
    db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (1, 'Co1', 'co1', 'Active', ?, ?), (2, 'Co2', 'co2', 'Active', ?, ?)").run(ts, ts, ts, ts);
    db.prepare("INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES (1, 'super@ops.test', 'Super', 'PlatformSuperAdmin', 1, 1, ?, ?), (2, 'ro@ops.test', 'RO', 'PlatformSupportReadOnly', 1, 1, ?, ?)").run(ts, ts, ts, ts);
    db.prepare("INSERT INTO tenant_daily_d1_usage (company_id, usage_day, d1_writes, d1_reads, updated_at) VALUES (1, ?, 42, 300, ?)").run(new Date().toISOString().slice(0, 10), ts);
    db.prepare("INSERT INTO async_jobs (company_id, id, job_type, idempotency_key, status, attempts, max_attempts, payload_json, last_error, correlation_id, next_run_at, created_at, updated_at) VALUES (1, 101, 'email_send', 'idem-1', 'DeadLetter', 3, 3, '{}', 'timeout', 'corr-1', ?, ?, ?)").run(ts, ts, ts);

    const jwt = new WebCryptoJwtService(JWT_SECRET);
    const nowSec = Math.floor(Date.now() / 1000);
    const superTok = await jwt.issue({ sub: 1, platformAdminId: 1, companyId: 0, role: "Admin", scope: "platform_admin", mfaVerified: true, mfaVerifiedAt: nowSec });
    const roTok = await jwt.issue({ sub: 2, platformAdminId: 2, companyId: 0, role: "Member", scope: "platform_admin", mfaVerified: true, mfaVerifiedAt: nowSec });
    const env = { DB: harness, JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true" };
    const gw = createR42Gateway();
    const call = (method, p, token, body) =>
      gw.fetch(
        new Request(`https://gw${p}`, {
          method,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }),
        env,
      );

    // 1. Monitoring includes dbLatencyMs, asyncJobsDeadLetter & tenantBreakdown
    const monRes = await call("GET", "/api/platform/monitoring", superTok);
    assert.equal(monRes.status, 200);
    const mon = await monRes.json();
    assert.equal(typeof mon.dbLatencyMs, "number");
    assert.ok(mon.dbLatencyMs >= 0);
    assert.equal(mon.asyncJobsDeadLetter, 1);
    assert.ok(Array.isArray(mon.tenantBreakdown));
    assert.equal(mon.tenantBreakdown[0].companyId, 1);
    assert.equal(mon.tenantBreakdown[0].writesUsed, 42);

    // 2. DLQ list accessible to ReadOnly & SuperAdmin
    const dlqRo = await call("GET", "/api/platform/jobs/dlq", roTok);
    assert.equal(dlqRo.status, 200);
    const dlqData = await dlqRo.json();
    assert.equal(dlqData.items.length, 1);
    assert.equal(dlqData.items[0].jobId, 101);
    assert.equal(dlqData.items[0].companyId, 1);

    // 3. DLQ retry forbidden for ReadOnly (403)
    const retryRo = await call("POST", "/api/platform/jobs/101/retry", roTok, {
      companyId: 1,
      reason: "Operator retry verification",
    });
    assert.equal(retryRo.status, 403);

    // 4. Cross-tenant companyId mismatch returns 404
    const retryWrongCo = await call("POST", "/api/platform/jobs/101/retry", superTok, {
      companyId: 2,
      reason: "Wrong company retry check",
    });
    assert.equal(retryWrongCo.status, 404);

    // 5. SuperAdmin retry succeeds (200) and writes platform_audit_logs
    const retryOk = await call("POST", "/api/platform/jobs/101/retry", superTok, {
      companyId: 1,
      reason: "Provider recovered; safe replay",
    });
    assert.equal(retryOk.status, 200);
    const jobRow = db.prepare("SELECT status, attempts, last_error FROM async_jobs WHERE company_id = 1 AND id = 101").get();
    assert.equal(jobRow.status, "Pending");
    assert.equal(jobRow.attempts, 0);
    assert.equal(jobRow.last_error, null);
    const audit = db.prepare("SELECT action, target_company_id FROM platform_audit_logs WHERE action = 'PLATFORM_JOB_DLQ_RETRY'").get();
    assert.equal(audit.target_company_id, 1);
  } finally {
    harness.close();
  }
});

test("Phase 8: isolated 0001-0027 SQLite backup/restore + FTS5 rebuild drill", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tt-p8-backup-"));
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    const db = harness.rawDb;
    const ts = "2026-12-31T00:00:00.000Z";
    db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (1, 'Backup Co', 'backup-co', 'Active', ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at) VALUES (1, 1, 'Docs', 'kb', 50, ?, ?)").run(ts, ts);
    db.prepare("INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES (1, 1, 1, 'Runbook', 'en', 'TaskTune disaster recovery canary token', 0, ?)").run(ts);

    const srcFile = path.join(dir, "source.sqlite");
    const dstFile = path.join(dir, "restored.sqlite");
    db.exec(`VACUUM INTO '${srcFile.replaceAll("'", "''")}'`);
    writeFileSync(dstFile, readFileSync(srcFile));

    const restored = new DatabaseSync(dstFile);
    try {
      // Simulate FTS5 rebuild required after logical D1 export/import
      restored.exec("INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild')");
      const integrity = restored.prepare("PRAGMA integrity_check").get();
      assert.equal(integrity.integrity_check, "ok");
      const fk = restored.prepare("PRAGMA foreign_key_check").all();
      assert.equal(fk.length, 0);
      const mig = restored.prepare("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1").get();
      assert.equal(mig.version, "0027");
      const hit = restored.prepare("SELECT COUNT(*) AS cnt FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'disaster'").get();
      assert.equal(hit.cnt, 1);
    } finally {
      restored.close();
    }
  } finally {
    harness.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
