// Revision 4 Phase R4 — Tenant Region Routing, Portable Repository Seam, Free-Tier D1 Quotas,
// Write-Amplification Profiler, Bounded Cron Async Outbox & GDPR User DSAR / Pseudonymized Erasure.
//
// HONESTY INVARIANTS (ADR-005 / ADR-007):
//   - Bounded D1 `async_jobs` + Cron Trigger is BEST-EFFORT POLLING (<=15 min latency, <=10 ms CPU cap)
//     and is explicitly NOT a production queue SLA!
//   - Cloudflare Free Workers execute globally; EU jurisdiction (`--jurisdiction=eu`) pins D1 & DO data at rest.
//   - `resolveTenantDb(env, region)` fails CLOSED if a tenant requires an unprovisioned regional cell (e.g. 'eg').

import { GatewayError, jsonResponse, readBoundedJson } from "./errors.mjs";
import { sha256Hex } from "./password_policy.mjs";
import { processAsyncJob } from "./cf06_integrations.mjs";
import { D1TenantScopedRepository } from "./d1_sql_repo.mjs";

function nowIso() {
  return new Date().toISOString();
}

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

// ── 1. Portable Region-Aware Database Router & Repository Seam ───────────

export function resolveTenantDb(env, region = "eu") {
  const norm = String(region || "eu").trim().toLowerCase();
  if (norm === "eu" || norm === "global_test") {
    const db = env?.DB_EU || env?.DB;
    if (!db) throw new GatewayError(503, "D1_NOT_CONFIGURED", "EU primary database binding is not configured.");
    return { db, region: norm, shardKey: "eu-primary", backend: "d1_eu_portable" };
  }
  if (norm === "eg") {
    // Never silently store Egypt-pinned production tenant data in an EU database!
    if (env?.DB_EG) {
      return { db: env.DB_EG, region: "eg", shardKey: "eg-cell", backend: "regional_cell" };
    }
    throw new GatewayError(
      503,
      "REGION_CELL_UNAVAILABLE",
      "Egypt regional database cell is not provisioned yet (Phase R14); refusing silent fallback to EU database.",
    );
  }
  throw new GatewayError(400, "UNSUPPORTED_DATA_REGION", `Unsupported tenant data region: ${region}`);
}

export class PortableTenantRepository {
  constructor({ db, tenant, region = "eu" }) {
    this.db = db;
    this.tenant = tenant;
    this.region = region;
  }

  async getRegionConfig() {
    return getTenantRegionConfig(this.db, this.tenant.companyId);
  }

  async getFreeTierQuotaStatus() {
    return getTenantFreeTierUsage(this.db, this.tenant.companyId);
  }
}

// ── 2. D1 Read/Write Amplification Profiler (Incl. FTS5 Triggers) ────────

export function createProfiledDbProxy(db) {
  const stats = { reads: 0, writes: 0, batches: 0, ftsWriteAmplificationEstimate: 0, statements: [] };

  const classifySql = (sql) => {
    const trimmed = String(sql || "").trim().toUpperCase();
    const isWrite = /^(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/.test(trimmed);
    const touchesKnowledgeChunks = /\bKNOWLEDGE_CHUNKS\b/i.test(trimmed);
    return { isWrite, touchesKnowledgeChunks };
  };

  const wrapStmt = (stmt, sql) => {
    const { isWrite, touchesKnowledgeChunks } = classifySql(sql);
    const record = (method, res) => {
      if (isWrite) {
        const changes = Number(res?.meta?.changes ?? 1);
        stats.writes += Math.max(1, changes);
        // FTS5 trigger writes roughly +2 internal rows per knowledge_chunks write (RSK-25)
        if (touchesKnowledgeChunks) {
          stats.ftsWriteAmplificationEstimate += Math.max(1, changes) * 2;
        }
      } else {
        const count = Array.isArray(res?.results) ? res.results.length : res ? 1 : 0;
        stats.reads += Math.max(1, count);
      }
      stats.statements.push({ method, isWrite, touchesKnowledgeChunks });
    };

    const proxy = {
      __raw: stmt,
      bind(...args) {
        const bound = stmt.bind(...args);
        return wrapStmt(bound, sql);
      },
      async first(...args) {
        const res = await stmt.first(...args);
        record("first", res);
        return res;
      },
      async all(...args) {
        const res = await stmt.all(...args);
        record("all", res);
        return res;
      },
      async run(...args) {
        const res = await stmt.run(...args);
        record("run", res);
        return res;
      },
    };
    return proxy;
  };

  const proxyDb = {
    stats,
    prepare(sql) {
      return wrapStmt(db.prepare(sql), sql);
    },
    async batch(stmts) {
      stats.batches += 1;
      const unwrapped = stmts.map((s) => (s && s.__raw ? s.__raw : s));
      const results = await db.batch(unwrapped);
      stats.writes += stmts.length;
      return results;
    },
  };
  return proxyDb;
}

// ── 3. Tenant Region Config & Per-Tenant Free-Tier D1 Quotas ─────────────

export async function getTenantRegionConfig(db, companyId) {
  const row = await db
    .prepare(
      `SELECT company_id, data_region, db_shard_key, residency_mode, allowed_ai_regions_json,
              max_daily_requests, max_daily_d1_writes, max_daily_d1_reads, retention_days, updated_at
       FROM tenant_region_config
       WHERE company_id = ?`,
    )
    .bind(Number(companyId))
    .first();
  if (!row) {
    return {
      companyId: Number(companyId),
      dataRegion: "eu",
      dbShardKey: "eu-primary",
      residencyMode: "eu_data_at_rest",
      allowedAiRegions: ["eu"],
      maxDailyRequests: 2000,
      maxDailyD1Writes: 2000,
      maxDailyD1Reads: 100000,
      retentionDays: 365,
      computeResidencyDisclosure: "Primary database uses EU jurisdiction (--jurisdiction=eu); Cloudflare Workers edge execution, Turnstile, and sampled redacted logs operate globally.",
      updatedAt: null,
    };
  }
  let allowedAiRegions = ["eu"];
  try {
    allowedAiRegions = JSON.parse(row.allowed_ai_regions_json || '["eu"]');
  } catch { /* default */ }
  return {
    companyId: Number(row.company_id),
    dataRegion: row.data_region,
    dbShardKey: row.db_shard_key,
    residencyMode: row.residency_mode,
    allowedAiRegions,
    maxDailyRequests: Number(row.max_daily_requests),
    maxDailyD1Writes: Number(row.max_daily_d1_writes),
    maxDailyD1Reads: Number(row.max_daily_d1_reads),
    retentionDays: Number(row.retention_days),
    computeResidencyDisclosure: "Primary database uses EU jurisdiction (--jurisdiction=eu); Cloudflare Workers edge execution, Turnstile, and sampled redacted logs operate globally.",
    updatedAt: row.updated_at,
  };
}

export async function updateTenantRegionConfig(db, tenant, body) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Workspace Admin/CEO can update region and retention settings.");
  }
  const current = await getTenantRegionConfig(db, tenant.companyId);
  const retentionDays = body?.retentionDays !== undefined ? Math.trunc(Number(body.retentionDays)) : current.retentionDays;
  if (!Number.isInteger(retentionDays) || retentionDays < 30 || retentionDays > 3650) {
    throw new GatewayError(400, "VALIDATION_ERROR", "retentionDays must be between 30 and 3650.");
  }
  // Primary data_region is immutable after provisioning (irreversible D1 jurisdiction); reject silent change!
  if (body?.dataRegion && String(body.dataRegion).toLowerCase() !== current.dataRegion) {
    throw new GatewayError(
      409,
      "REGION_MIGRATION_REQUIRED",
      `Tenant primary data_region '${current.dataRegion}' is immutable in-place; migrating to '${body.dataRegion}' requires an explicit cross-region migration procedure.`,
    );
  }
  const allowedAiRegions = Array.isArray(body?.allowedAiRegions) && body.allowedAiRegions.length > 0
    ? body.allowedAiRegions.map((r) => String(r).trim().toLowerCase()).filter((r) => ["eu", "us", "global", "eg"].includes(r))
    : current.allowedAiRegions;
  const ts = nowIso();
  await db
    .prepare(
      `INSERT INTO tenant_region_config
         (company_id, data_region, db_shard_key, residency_mode, allowed_ai_regions_json,
          max_daily_requests, max_daily_d1_writes, max_daily_d1_reads, retention_days, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (company_id) DO UPDATE SET
         allowed_ai_regions_json = excluded.allowed_ai_regions_json,
         retention_days = excluded.retention_days,
         updated_at = excluded.updated_at`,
    )
    .bind(
      tenant.companyId,
      current.dataRegion,
      current.dbShardKey,
      current.residencyMode,
      JSON.stringify(allowedAiRegions),
      current.maxDailyRequests,
      current.maxDailyD1Writes,
      current.maxDailyD1Reads,
      retentionDays,
      ts,
    )
    .run();
  return getTenantRegionConfig(db, tenant.companyId);
}

export async function consumeTenantD1WriteQuota(db, companyId, { writeDelta = 1, readDelta = 0 } = {}) {
  const cfg = await getTenantRegionConfig(db, companyId);
  const day = utcDay();
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO tenant_daily_d1_usage (company_id, usage_day, d1_reads, d1_writes, updated_at)
       VALUES (?, ?, 0, 0, ?)
       ON CONFLICT (company_id, usage_day) DO NOTHING`,
    )
    .bind(Number(companyId), day, ts)
    .run();

  if (writeDelta > 0) {
    const cas = await db
      .prepare(
        `UPDATE tenant_daily_d1_usage
         SET d1_writes = d1_writes + ?, d1_reads = d1_reads + ?, updated_at = ?
         WHERE company_id = ? AND usage_day = ? AND (d1_writes + ?) <= ?`,
      )
      .bind(writeDelta, Math.max(0, readDelta), ts, Number(companyId), day, writeDelta, cfg.maxDailyD1Writes)
      .run();
    if (!cas?.meta?.changes) {
      throw new GatewayError(429, "TENANT_DAILY_WRITE_QUOTA_EXCEEDED", "Tenant daily D1 write quota exceeded (noisy-neighbor Free-tier safeguard).", {
        "retry-after": "3600",
      });
    }
  } else if (readDelta > 0) {
    const cas = await db
      .prepare(
        `UPDATE tenant_daily_d1_usage
         SET d1_reads = d1_reads + ?, updated_at = ?
         WHERE company_id = ? AND usage_day = ? AND (d1_reads + ?) <= ?`,
      )
      .bind(readDelta, ts, Number(companyId), day, readDelta, cfg.maxDailyD1Reads)
      .run();
    if (!cas?.meta?.changes) {
      throw new GatewayError(429, "TENANT_DAILY_READ_QUOTA_EXCEEDED", "Tenant daily D1 read quota exceeded.", {
        "retry-after": "3600",
      });
    }
  }

  return getTenantFreeTierUsage(db, companyId);
}

export async function getTenantFreeTierUsage(db, companyId) {
  const [cfg, usage] = await Promise.all([
    getTenantRegionConfig(db, companyId),
    db
      .prepare("SELECT d1_reads, d1_writes, updated_at FROM tenant_daily_d1_usage WHERE company_id = ? AND usage_day = ?")
      .bind(Number(companyId), utcDay())
      .first(),
  ]);
  return {
    companyId: Number(companyId),
    usageDay: utcDay(),
    dataRegion: cfg.dataRegion,
    d1ReadsUsed: Number(usage?.d1_reads || 0),
    d1ReadsLimit: cfg.maxDailyD1Reads,
    d1WritesUsed: Number(usage?.d1_writes || 0),
    d1WritesLimit: cfg.maxDailyD1Writes,
    maxDailyRequests: cfg.maxDailyRequests,
    updatedAt: usage?.updated_at ?? null,
  };
}

// ── 4. PLATFORM_READ_ONLY Guard (Always Keeps GDPR Export/Erasure Open!) ─

export function assertNotPlatformReadOnly(env, method, path) {
  if (env?.PLATFORM_READ_ONLY !== "true") return;
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return;
  // GDPR Art. 15-20 export, user erasure, and lifecycle deletion remain open even during read-only protection!
  if (
    path.startsWith("/api/tenant-export/") ||
    path.startsWith("/api/gdpr/") ||
    path === "/api/auth/logout"
  ) {
    return;
  }
  throw new GatewayError(
    503,
    "PLATFORM_READ_ONLY",
    "Platform is temporarily in read-only capacity protection mode; data export and deletion remain available.",
    { "retry-after": "300" },
  );
}

// ── 5. Bounded D1 `async_jobs` Cron Drain (Explicitly NOT a Queue SLA) ───

export async function drainBoundedAsyncJobsCron(db, { handlers = {}, maxBatch = 5, maxCpuMs = 8 } = {}) {
  const startedAt = performance.now();
  const now = nowIso();
  const boundedLimit = Math.min(Math.max(1, Math.trunc(maxBatch)), 10);

  const pendingRes = await db
    .prepare(
      `SELECT company_id, id, job_type
       FROM async_jobs
       WHERE status IN ('Pending', 'Failed') AND next_run_at <= ?
       ORDER BY next_run_at ASC, id ASC
       LIMIT ?`,
    )
    .bind(now, boundedLimit)
    .all();

  const processed = [];
  for (const row of pendingRes.results || []) {
    if (performance.now() - startedAt > maxCpuMs) break;
    const handler = handlers[row.job_type] || (async () => ({ handled: "noop_default" }));
    const sysTenant = { companyId: Number(row.company_id), userId: 0, role: "Admin" };
    const repo = new D1TenantScopedRepository(db, sysTenant);
    const res = await processAsyncJob(repo, Number(row.id), handler, { checkLifecycle: true });
    processed.push({ companyId: Number(row.company_id), ...res });
  }

  return {
    deliveryModel: "best_effort_d1_polling_not_queue_sla",
    pollingIntervalMinutes: 15,
    maxBatch: boundedLimit,
    maxCpuBudgetMs: maxCpuMs,
    durationMs: Number((performance.now() - startedAt).toFixed(2)),
    processedCount: processed.length,
    processed,
  };
}

// ── 6. GDPR User-Level DSAR Export & Pseudonymized Erasure ───────────────

export async function exportUserDsar(db, tenant, correlationId = "") {
  const cid = tenant.companyId;
  const uid = tenant.userId;
  const [user, settings, prefs, sessions, personalConns, aiAudit] = await Promise.all([
    db.prepare("SELECT company_id, id, email, display_name, role, is_active, mfa_enabled, created_at, updated_at FROM users WHERE company_id = ? AND id = ?").bind(cid, uid).first(),
    db.prepare("SELECT settings_json, updated_at FROM user_settings WHERE company_id = ? AND user_id = ?").bind(cid, uid).first(),
    db.prepare("SELECT preferred_credential_source, preferred_provider_id, preferred_model_id, updated_at FROM ai_user_preferences WHERE company_id = ? AND user_id = ?").bind(cid, uid).first(),
    db.prepare("SELECT id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at FROM user_sessions WHERE company_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 200").bind(cid, uid).all(),
    db.prepare("SELECT id, provider_id, display_label, region_tag, key_fingerprint, status, created_at, revoked_at FROM ai_provider_connections WHERE company_id = ? AND owner_type = 'user' AND owner_user_id = ? ORDER BY created_at DESC LIMIT 200").bind(cid, uid).all(),
    db.prepare("SELECT id, credential_source, provider_id, model_id, capability, total_tokens, status, created_at FROM ai_request_audit_metadata WHERE company_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 200").bind(cid, uid).all(),
  ]);
  if (!user) throw new GatewayError(404, "NOT_FOUND", "User record not found.");

  const ts = nowIso();
  const exportData = {
    schemaVersion: "gdpr-dsar-v1",
    exportedAt: ts,
    companyId: cid,
    userId: uid,
    profile: user,
    settings: settings ?? null,
    aiPreferences: prefs ?? null,
    personalAiConnectionsMetadata: personalConns.results || [], // NEVER includes plaintext or ciphertext secrets!
    aiUsageAttribution: aiAudit.results || [],
    sessions: sessions.results || [],
  };
  const payloadJson = JSON.stringify(exportData);
  const payloadSha256 = await sha256Hex(payloadJson);

  const seq = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'gdpr_user_requests', 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(cid)
    .first();
  const reqId = Number(seq.next_value);
  await db
    .prepare(
      `INSERT INTO gdpr_user_requests (company_id, id, user_id, request_type, status, payload_sha256, correlation_id, created_at, completed_at)
       VALUES (?, ?, ?, 'dsar_export', 'completed', ?, ?, ?, ?)`,
    )
    .bind(cid, reqId, uid, payloadSha256, correlationId, ts, ts)
    .run();

  return { requestId: reqId, payloadSha256, exportedAt: ts, data: exportData };
}

/**
 * GDPR Art. 17 Pseudonymized User Erasure:
 *   - Protects last workspace Owner/Admin (`409 LAST_OWNER_PROTECTED`)
 *   - Hard-deletes user's personal BYOK API credentials, user_settings, ai_user_preferences, MFA secrets
 *   - Revokes all user sessions & refresh tokens
 *   - Pseudonymizes email & display_name on `users` so tenant composite FK audit/task history stays intact!
 */
export async function eraseUserGdpr(db, tenant, { sessionManager = null, correlationId = "" } = {}) {
  const cid = tenant.companyId;
  const uid = tenant.userId;

  if (["Admin", "CEO"].includes(tenant.role)) {
    const otherAdmins = await db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE company_id = ? AND id <> ? AND is_active = 1 AND (role IN ('Admin','Owner') OR role_code IN (4,5))")
      .bind(cid, uid)
      .first();
    if (Number(otherAdmins?.cnt || 0) === 0) {
      throw new GatewayError(409, "LAST_OWNER_PROTECTED", "Transfer workspace ownership or delete the entire workspace before erasing the last active Owner/Admin.");
    }
  }

  const ts = nowIso();
  const anonId = (await sha256Hex(`${cid}:${uid}:${ts}`)).slice(0, 12);
  const anonEmail = `erased-${anonId}@erased.invalid`;
  const anonName = `Erased User ${anonId.slice(0, 6)}`;

  const seq = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'gdpr_user_requests', 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(cid)
    .first();
  const reqId = Number(seq.next_value);

  await db.batch([
    db.prepare("DELETE FROM ai_provider_connections WHERE company_id = ? AND owner_type = 'user' AND owner_user_id = ?").bind(cid, uid),
    db.prepare("DELETE FROM ai_user_preferences WHERE company_id = ? AND user_id = ?").bind(cid, uid),
    db.prepare("DELETE FROM user_settings WHERE company_id = ? AND user_id = ?").bind(cid, uid),
    db.prepare("DELETE FROM user_mfa_settings WHERE company_id = ? AND user_id = ?").bind(cid, uid),
    db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL").bind(ts, cid, uid),
    db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL").bind(ts, cid, uid),
    db.prepare("UPDATE users SET email = ?, display_name = ?, password_hash = '[ERASED]', is_active = 0, mfa_enabled = 0, updated_at = ? WHERE company_id = ? AND id = ?").bind(anonEmail, anonName, ts, cid, uid),
    db.prepare(
      `INSERT INTO gdpr_user_requests (company_id, id, user_id, request_type, status, payload_sha256, correlation_id, created_at, completed_at)
       VALUES (?, ?, ?, 'erasure', 'completed', NULL, ?, ?, ?)`,
    ).bind(cid, reqId, uid, correlationId, ts, ts),
    db.prepare(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
       VALUES (?, ?, 'GDPR_USER_ERASURE', 'User', ?, ?, ?, ?)`,
    ).bind(cid, uid, String(uid), correlationId, JSON.stringify({ pseudonymized: true, personalByokWiped: true }), ts),
  ]);

  if (sessionManager && tenant.sessionId && typeof sessionManager.revoke === "function") {
    await sessionManager.revoke(tenant.sessionId);
  }
  return { requestId: reqId, erased: true, pseudonymizedEmail: anonEmail, completedAt: ts };
}

export async function handleRegionAndGdprRoute({ request, env, path, tenant, correlationId, sessionManager = null }) {
  const db = env.DB;
  if (path === "/api/tenant/region") {
    if (request.method === "GET") {
      return jsonResponse(await getTenantRegionConfig(db, tenant.companyId), 200, correlationId);
    }
    if (request.method === "PUT") {
      const body = await readBoundedJson(request);
      return jsonResponse(await updateTenantRegionConfig(db, tenant, body), 200, correlationId);
    }
  }
  if (path === "/api/tenant/free-tier-status" && request.method === "GET") {
    return jsonResponse(await getTenantFreeTierUsage(db, tenant.companyId), 200, correlationId);
  }
  if (path === "/api/gdpr/me/export" && request.method === "GET") {
    return jsonResponse(await exportUserDsar(db, tenant, correlationId), 200, correlationId);
  }
  if (path === "/api/gdpr/me/erase" && request.method === "POST") {
    return jsonResponse(await eraseUserGdpr(db, tenant, { sessionManager, correlationId }), 200, correlationId);
  }
  return null;
}
