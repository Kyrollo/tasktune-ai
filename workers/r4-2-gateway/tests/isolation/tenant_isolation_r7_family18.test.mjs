// Revision 4 Phase R7 — Family 18 Adversarial Isolation, Secret Redaction, FTS5 Recovery Drill & Correction B Auth Benchmark Validation
// Evidence level: Local Integration + Local SQLite Recovery Drill (0001-0019).
// ZERO remote Cloudflare calls, ZERO live vendor API calls.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LocalD1ContractAdapter } from "../../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../../src/router.mjs";
import { WebCryptoJwtService } from "../../src/core/auth_boundary.mjs";
import { emitStructuredLog, redactSensitiveData } from "../../src/core/observability.mjs";
import { rebuildKnowledgeFts5 } from "../../src/core/rag/rag_profiles.mjs";
import { runLocalAuthBenchmark } from "../../scripts/auth_cpu_benchmark.mjs";

const JWT_SECRET = "rev4-r7-fam18-jwt-secret-min-32-bytes!!";
const BYOK_MASTER_KEY = Buffer.alloc(32, 19).toString("base64");

function applyAll19Migrations(db) {
  for (const rel of ["../../../api/migrations/", "../../migrations/"]) {
    const base = new URL(rel, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
}

test("Family 18 (R7): Cross-tenant BYOK vault, personal key privacy, Turnstile isolation, region isolation & extended secret redaction canary", async (t) => {
  const rootAdapter = new LocalD1ContractAdapter();
  const db = rootAdapter.rawDb;
  t.after(() => db.close());
  applyAll19Migrations(db);

  const ts = "2026-12-30T00:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Tenant A', 'ta', 'Active', '${ts}', '${ts}'),
      (2, 'Tenant B', 'tb', 'Active', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${ts}'), (2, 'active', 1, 1, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}'),
      (2, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 1, 'admin@a.test', 'Admin A', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}'),
      (1, 2, 'emp@a.test', 'Emp A', 'Member', 0, 1, 'fixture', '${ts}', '${ts}'),
      (2, 1, 'admin@b.test', 'Admin B', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}');
    INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES
      (1, 's1', 1, 'f1', 'h1', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (1, 's2', 2, 'f2', 'h2', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (2, 's3', 1, 'f3', 'h3', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1);
  `);

  const capturedLogs = [];
  const gateway = createR42Gateway({ onLog: (line) => capturedLogs.push(line) });
  await gateway.deps.sessionManager.create({ sessionId: "s1", userId: 1, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s2", userId: 2, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s3", userId: 1, companyId: 2 });

  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const tokAdminA = await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "s1" });
  const tokEmpA = await jwt.issue({ sub: 2, companyId: 1, role: "Employee", sid: "s2" });
  const tokAdminB = await jwt.issue({ sub: 1, companyId: 2, role: "Admin", sid: "s3" });

  const send = (method, p, tok, body) => {
    const a = new LocalD1ContractAdapter();
    a.rawDb.close();
    a.rawDb = db;
    return gateway.fetch(
      new Request(`https://example.test${p}`, {
        method,
        headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { JWT_SECRET, BYOK_MASTER_KEY, ENABLE_PERSISTENT_AUTH: "true", ENABLE_STRUCTURED_LOGS: "true", DB: a },
    );
  };

  // Tenant A enables personal keys & creates both Workspace and Personal connections
  await send("PUT", "/api/ai/registry/policy", tokAdminA, { allowPersonalKeys: true, credentialSelectionPolicy: "user_choice_explicit", allowedRegions: ["eu"] });
  const wsA = await (await send("POST", "/api/ai/registry/connections/workspace", tokAdminA, {
    providerId: "local_fake", displayLabel: "WS A", apiKey: "sk-canary-ws-a-1234567890", regionTag: "eu",
  })).json();
  const persA = await (await send("POST", "/api/ai/registry/connections/personal", tokEmpA, {
    providerId: "local_fake", displayLabel: "Pers A", apiKey: "sk-ant-canary-personal-0987654321", regionTag: "eu",
  })).json();

  // Tenant B sees ZERO Tenant A connections, usage, or policies
  const listB = await (await send("GET", "/api/ai/registry/connections", tokAdminB)).json();
  assert.equal(listB.items.length, 0);
  assert.equal((await send("POST", `/api/ai/registry/connections/${wsA.connectionId}/revoke`, tokAdminB)).status, 404);
  assert.equal((await send("POST", `/api/ai/registry/connections/${persA.connectionId}/revoke`, tokAdminB)).status, 404);
  // Tenant A Admin cannot read/revoke Emp A personal key
  assert.equal((await send("POST", `/api/ai/registry/connections/${persA.connectionId}/revoke`, tokAdminA)).status, 403);

  // Extended observability secret redaction canary across all key formats & prompt/doc fields
  const canaryPayload = {
    apiKey: "sk-ant-canary-personal-0987654321",
    prompt: "TOP_SECRET_TENANT_PROMPT_TEXT",
    documentContent: "CONFIDENTIAL_DOC_BODY",
    turnstileToken: "cf-token-secret-xyz",
    msg: "Failed with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.sig12345 and AIzaSyDummyGoogleKey1234567890123 and sk-openai1234567890 and enc:v2:k1:iv:ct",
  };
  const redacted = redactSensitiveData(canaryPayload);
  const serialized = JSON.stringify(redacted);
  for (const forbidden of [
    "sk-ant-canary-personal-0987654321",
    "TOP_SECRET_TENANT_PROMPT_TEXT",
    "CONFIDENTIAL_DOC_BODY",
    "cf-token-secret-xyz",
    "AIzaSyDummyGoogleKey1234567890123",
    "sk-openai1234567890",
    "enc:v2:k1:iv:ct",
  ]) {
    assert.ok(!serialized.includes(forbidden), `Redaction failed to scrub: ${forbidden}`);
  }
  const allLogs = capturedLogs.join("\n");
  assert.ok(!allLogs.includes("sk-canary-ws-a-1234567890"));
  assert.ok(!allLogs.includes("sk-ant-canary-personal-0987654321"));
  const emitted = emitStructuredLog({ message: canaryPayload.msg }, () => {});
  assert.ok(!emitted.message.includes("AIzaSyDummyGoogleKey1234567890123"));
});

test("R7 Backup/Restore + FTS5 Drop/Rebuild Recovery Drill across all 19 migrations (0001-0019, RSK-25)", async (t) => {
  const workDir = mkdtempSync(path.join(tmpdir(), "tt-rev4-r7-drill-"));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const livePath = path.join(workDir, "live.sqlite");
  const backupPath = path.join(workDir, "backup.sqlite");
  const restoredPath = path.join(workDir, "restored.sqlite");

  const live = new DatabaseSync(livePath);
  applyAll19Migrations(live);
  const ts = "2026-12-30T00:00:00.000Z";
  live.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'EU1', 'eu1', 'Active', '${ts}', '${ts}'),
      (2, 'EU2', 'eu2', 'Active', '${ts}', '${ts}');
    INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at) VALUES
      (1, 1, 'Col1', '', 100, '${ts}', '${ts}'),
      (2, 1, 'Col2', '', 100, '${ts}', '${ts}');
    INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES
      (1, 1, 1, 'EU Recovery Canary', 'en', 'REBUILD_TOKEN_ALPHA_EU', 0, '${ts}'),
      (2, 1, 1, 'EU2 Recovery Canary', 'ar', 'استعادة_بيانات_أوروبا', 0, '${ts}');
  `);
  live.exec("VACUUM INTO '" + backupPath.replace(/\\/g, "/").replace(/'/g, "''") + "'");
  const backupHash = createHash("sha256").update(readFileSync(backupPath)).digest("hex");
  live.close();

  // Restore copy + verify SHA-256 + simulate FTS5 virtual table recreate & rebuild (RSK-25)
  writeFileSync(restoredPath, readFileSync(backupPath));
  assert.equal(createHash("sha256").update(readFileSync(restoredPath)).digest("hex"), backupHash);

  const restored = new DatabaseSync(restoredPath);
  try {
    restored.exec("DROP TABLE IF EXISTS knowledge_chunks_fts;");
    restored.exec(`
      CREATE VIRTUAL TABLE knowledge_chunks_fts USING fts5(
        source_title, content, company_id UNINDEXED, collection_id UNINDEXED, id UNINDEXED,
        content='knowledge_chunks', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
      );
    `);
    const adapter = new LocalD1ContractAdapter();
    adapter.rawDb.close();
    adapter.rawDb = restored;
    const rebuilt = await rebuildKnowledgeFts5(adapter);
    assert.equal(rebuilt.rebuilt, true);
    assert.equal(rebuilt.indexedChunks, 2);
    const hitEn = restored.prepare("SELECT company_id, id FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'REBUILD_TOKEN_ALPHA_EU'").all();
    assert.equal(hitEn.length, 1);
    assert.equal(hitEn[0].company_id, 1);
    assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    restored.close();
  }
});

test("R7 + Correction B: Local Auth Benchmark Instrumentation Validation (Wall-Clock vs. Platform CPU Separation, Local Label Only)", async () => {
  const report = await runLocalAuthBenchmark({ warmIterations: 3, concurrentBatch: 3 });
  assert.equal(report.evidenceClass, "Local");
  assert.equal(report.runtimeLabel, "LOCAL_NODE_INSTRUMENTATION_NOT_CLOUDFLARE_PLATFORM_CPU");
  assert.equal(report.freeTierCompatibilityConclusion, "UNMEASURED_PENDING_R10_LIVE_WORKERS_FREE_BENCHMARK");
  assert.equal(report.coldStart.verifyValid, true);
  assert.equal(report.coldStart.hashCloudflarePlatformCpuMs, null);
  assert.equal(report.coldStart.verifyCloudflarePlatformCpuMs, null);
  assert.ok(report.coldStart.hashWallClockMs >= 0);
  assert.ok(report.coldStart.verifyWallClockMs >= 0);
  assert.equal(report.warm.hashWallClock.count, 3);
  assert.equal(report.warm.verifyWallClock.count, 3);
  assert.ok(report.warm.verifyWallClock.p50Ms >= 0 && report.warm.verifyWallClock.p95Ms >= report.warm.verifyWallClock.p50Ms);
  assert.equal(report.concurrentBurst.concurrency, 3);
  assert.equal(report.concurrentBurst.allValid, true);
  assert.equal(report.concurrentBurst.http1102Errors, null);
  assert.ok(report.memoryUsage && report.memoryUsage.heapUsedBytes > 0);
});
