// Phase D — Server-Side Entitlement Engine & Partitioned Usage Meters (Correction E)
// Invariants:
//   - All plan checks read strongly from D1 (never eventually consistent cache or client hints).
//   - Partitioned meters keyed by (company_id, meter_code, period_key) avoid hot tenant rows.
//   - Standardized error codes: 403 PLAN_FEATURE_LOCKED, 402 PLAN_LIMIT_EXCEEDED, 409 DOWNGRADE_BLOCKED_OVER_LIMIT.
//   - Backwards compatible if plan_features / tenant_usage_counters tables do not exist in legacy fixtures.

import { GatewayError } from "./errors.mjs";

function nowIso() {
  return new Date().toISOString();
}

export function currentUtcMonthKey(now = new Date()) {
  const iso = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  return iso.slice(0, 7); // YYYY-MM
}

function isMissingTableError(err) {
  return /no such table:\s*(plan_features|tenant_entitlement_overrides|tenant_usage_counters|subscription_plans|tenant_subscriptions)/i.test(
    String(err?.message || ""),
  );
}

/**
 * Resolves effective feature flags and limits for a company from D1.
 * Falls back to the seeded 'default' placeholder plan (id=102) when a company has no explicit subscription row.
 * Returns null only if Phase C/D schema tables are absent in a minimal legacy test database.
 */
export async function resolveTenantEntitlementsMap(db, companyId) {
  const cid = Number(companyId);
  try {
    const sub = await db
      .prepare(
        `SELECT ts.plan_id, ts.status, sp.code AS plan_code, sp.name AS plan_name,
                sp.max_users, sp.max_daily_ai_tokens, sp.max_storage_mb
         FROM tenant_subscriptions ts
         JOIN subscription_plans sp ON sp.id = ts.plan_id
         WHERE ts.company_id = ?`,
      )
      .bind(cid)
      .first();

    let plan = sub;
    if (!plan) {
      const def = await db
        .prepare("SELECT id AS plan_id, code AS plan_code, name AS plan_name, max_users, max_daily_ai_tokens, max_storage_mb FROM subscription_plans WHERE code = 'default' LIMIT 1")
        .first();
      if (!def) return null;
      plan = { ...def, status: "Trial" };
    }

    const featsRes = await db
      .prepare(
        `SELECT pf.feature_code,
                COALESCE(ov.is_enabled, pf.is_enabled) AS eff_enabled,
                CASE WHEN ov.company_id IS NOT NULL AND ov.limit_value IS NOT NULL THEN ov.limit_value ELSE pf.limit_value END AS eff_limit,
                pf.limit_unit, pf.reset_period, pf.enforcement_mode,
                CASE WHEN ov.company_id IS NOT NULL THEN 'override' ELSE 'plan' END AS eff_source
         FROM plan_features pf
         LEFT JOIN tenant_entitlement_overrides ov
           ON ov.company_id = ? AND ov.feature_code = pf.feature_code
         WHERE pf.plan_id = ?`,
      )
      .bind(cid, Number(plan.plan_id))
      .all();

    const map = new Map();
    for (const f of featsRes.results || []) {
      map.set(f.feature_code, {
        featureCode: f.feature_code,
        isEnabled: Number(f.eff_enabled) === 1,
        limitValue: f.eff_limit !== null && f.eff_limit !== undefined ? Number(f.eff_limit) : null,
        limitUnit: f.limit_unit ?? null,
        resetPeriod: f.reset_period ?? null,
        enforcementMode: f.enforcement_mode || "hard",
        source: f.eff_source,
      });
    }

    return {
      companyId: cid,
      planId: Number(plan.plan_id),
      planCode: plan.plan_code,
      planName: plan.plan_name,
      subscriptionStatus: plan.status,
      maxDailyAiTokens: Number(plan.max_daily_ai_tokens ?? 50000),
      features: map,
    };
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
}

export async function assertFeatureEnabled(db, tenant, featureCode) {
  const ent = await resolveTenantEntitlementsMap(db, tenant.companyId);
  if (!ent) return null;
  const feat = ent.features.get(featureCode);
  if (!feat) return ent;
  if (!feat.isEnabled) {
    throw new GatewayError(403, "PLAN_FEATURE_LOCKED", `Feature '${featureCode}' is not enabled on plan '${ent.planCode}'.`);
  }
  return ent;
}

export async function assertWithinHardCap(db, tenant, featureCode, currentCount, delta = 1) {
  const ent = await resolveTenantEntitlementsMap(db, tenant.companyId);
  if (!ent) return null;
  const feat = ent.features.get(featureCode);
  if (!feat) return ent;
  if (!feat.isEnabled) {
    throw new GatewayError(403, "PLAN_FEATURE_LOCKED", `Feature '${featureCode}' is not enabled on plan '${ent.planCode}'.`);
  }
  if (feat.limitValue !== null && Number(currentCount) + Number(delta) > feat.limitValue) {
    throw new GatewayError(
      402,
      "PLAN_LIMIT_EXCEEDED",
      `Plan limit exceeded for '${featureCode}' (limit=${feat.limitValue}, current=${currentCount}, requested=${delta}).`,
    );
  }
  return ent;
}

/**
 * Concurrency-safe atomic reservation on partitioned usage counter (company_id, meter_code, period_key).
 * Returns { skipped: true } only if no plan_features row constrains this meter or table is absent.
 */
export async function reservePartitionedMeter(db, tenant, { meterCode, periodKey, delta, limitFeatureCode = meterCode, entitlements = null }) {
  const amount = Math.trunc(Number(delta));
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Meter delta must be a positive integer.");
  }
  const ent = entitlements !== null ? entitlements : await resolveTenantEntitlementsMap(db, tenant.companyId);
  if (!ent) return { skipped: true };
  const feat = ent.features.get(limitFeatureCode);
  if (!feat) return { skipped: true };
  if (!feat.isEnabled) {
    throw new GatewayError(403, "PLAN_FEATURE_LOCKED", `Feature '${limitFeatureCode}' is not enabled on plan '${ent.planCode}'.`);
  }
  if (feat.limitValue === null) {
    return { skipped: true, unlimited: true };
  }

  const ts = nowIso();
  const cid = Number(tenant.companyId);
  await db
    .prepare(
      `INSERT INTO tenant_usage_counters (company_id, meter_code, period_key, used_value, reserved_value, updated_at)
       VALUES (?, ?, ?, 0, 0, ?)
       ON CONFLICT (company_id, meter_code, period_key) DO NOTHING`,
    )
    .bind(cid, meterCode, periodKey, ts)
    .run();

  const cas = await db
    .prepare(
      `UPDATE tenant_usage_counters
       SET reserved_value = reserved_value + ?, updated_at = ?
       WHERE company_id = ? AND meter_code = ? AND period_key = ?
         AND (used_value + reserved_value + ?) <= ?`,
    )
    .bind(amount, ts, cid, meterCode, periodKey, amount, feat.limitValue)
    .run();

  if (!cas?.meta?.changes) {
    throw new GatewayError(
      402,
      "PLAN_LIMIT_EXCEEDED",
      `Monthly plan quota exceeded for '${meterCode}' (limit=${feat.limitValue}, period=${periodKey}).`,
    );
  }
  return { skipped: false, companyId: cid, meterCode, periodKey, reserved: amount, limit: feat.limitValue };
}

export async function settlePartitionedMeter(db, companyId, { meterCode, periodKey, reservedDelta, actualDelta }) {
  const resD = Math.max(0, Math.trunc(Number(reservedDelta || 0)));
  const actD = Math.max(0, Math.trunc(Number(actualDelta || 0)));
  try {
    await db
      .prepare(
        `UPDATE tenant_usage_counters
         SET reserved_value = MAX(0, reserved_value - ?),
             used_value = used_value + ?,
             updated_at = ?
         WHERE company_id = ? AND meter_code = ? AND period_key = ?`,
      )
      .bind(resD, actD, nowIso(), Number(companyId), meterCode, periodKey)
      .run();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }
}

export async function releasePartitionedMeter(db, companyId, { meterCode, periodKey, reservedDelta }) {
  const resD = Math.max(0, Math.trunc(Number(reservedDelta || 0)));
  try {
    await db
      .prepare(
        `UPDATE tenant_usage_counters
         SET reserved_value = MAX(0, reserved_value - ?),
             updated_at = ?
         WHERE company_id = ? AND meter_code = ? AND period_key = ?`,
      )
      .bind(resD, nowIso(), Number(companyId), meterCode, periodKey)
      .run();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }
}

export async function consumePartitionedMeter(db, tenant, { meterCode, periodKey, delta = 1, limitFeatureCode = meterCode }) {
  const r = await reservePartitionedMeter(db, tenant, { meterCode, periodKey, delta, limitFeatureCode });
  if (!r.skipped) {
    await settlePartitionedMeter(db, tenant.companyId, {
      meterCode,
      periodKey,
      reservedDelta: r.reserved,
      actualDelta: r.reserved,
    });
  }
  return r;
}

export async function getUsageCounters(db, companyId, periodKey = currentUtcMonthKey()) {
  try {
    const { results } = await db
      .prepare(
        `SELECT meter_code, period_key, used_value, reserved_value, updated_at
         FROM tenant_usage_counters
         WHERE company_id = ? AND period_key = ?
         ORDER BY meter_code ASC`,
      )
      .bind(Number(companyId), periodKey)
      .all();
    return (results || []).map((r) => ({
      meterCode: r.meter_code,
      periodKey: r.period_key,
      usedValue: Number(r.used_value),
      reservedValue: Number(r.reserved_value),
      updatedAt: r.updated_at,
    }));
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}

export async function getTenantResourceUsage(db, companyId) {
  const cid = Number(companyId);
  const ts = nowIso();
  const [users, invites, projects, storage, kbCols, kbDocs] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE company_id = ? AND is_active = 1").bind(cid).first(),
    db.prepare("SELECT COUNT(*) AS cnt FROM user_invitations WHERE company_id = ? AND consumed_at IS NULL AND expires_at > ?").bind(cid, ts).first(),
    db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?").bind(cid).first(),
    db.prepare("SELECT COALESCE(SUM(size_bytes), 0) AS total FROM task_attachments WHERE company_id = ?").bind(cid).first(),
    db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_collections WHERE company_id = ?").bind(cid).first(),
    db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_chunks WHERE company_id = ?").bind(cid).first(),
  ]);
  return {
    activeUsers: Number(users?.cnt || 0),
    pendingInvitations: Number(invites?.cnt || 0),
    seatsConsumed: Number(users?.cnt || 0) + Number(invites?.cnt || 0),
    projects: Number(projects?.cnt || 0),
    storageBytes: Number(storage?.total || 0),
    kbCollections: Number(kbCols?.cnt || 0),
    kbDocuments: Number(kbDocs?.cnt || 0),
  };
}

export async function assertDowngradeAllowed(db, companyId, targetPlanCode) {
  const plan = await db
    .prepare("SELECT id, code FROM subscription_plans WHERE code = ? LIMIT 1")
    .bind(String(targetPlanCode || "").trim().toLowerCase())
    .first();
  if (!plan) return;
  const { results } = await db
    .prepare("SELECT feature_code, limit_value FROM plan_features WHERE plan_id = ? AND limit_value IS NOT NULL")
    .bind(Number(plan.id))
    .all();
  if (!results || results.length === 0) return;

  const usage = await getTenantResourceUsage(db, companyId);
  const currentByCode = {
    "seats.active": usage.seatsConsumed,
    "projects.max": usage.projects,
    "storage.bytes": usage.storageBytes,
    "kb.collections": usage.kbCollections,
    "kb.documents": usage.kbDocuments,
  };
  const violations = [];
  for (const row of results) {
    if (Object.prototype.hasOwnProperty.call(currentByCode, row.feature_code)) {
      const curr = currentByCode[row.feature_code];
      const cap = Number(row.limit_value);
      if (curr > cap) {
        violations.push({ featureCode: row.feature_code, current: curr, targetLimit: cap });
      }
    }
  }
  if (violations.length > 0) {
    throw new GatewayError(
      409,
      "DOWNGRADE_BLOCKED_OVER_LIMIT",
      `Cannot downgrade to '${plan.code}' while usage exceeds limits: ${violations.map((v) => `${v.featureCode}(${v.current}>${v.targetLimit})`).join(", ")}.`,
    );
  }
}

export async function assertSeatQuota(db, tenant) {
  const ts = nowIso();
  const [uCnt, iCnt] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE company_id = ? AND is_active = 1").bind(tenant.companyId).first(),
    db.prepare("SELECT COUNT(*) AS cnt FROM user_invitations WHERE company_id = ? AND consumed_at IS NULL AND expires_at > ?").bind(tenant.companyId, ts).first(),
  ]);
  return assertWithinHardCap(db, tenant, "seats.active", Number(uCnt?.cnt || 0) + Number(iCnt?.cnt || 0), 1);
}

export async function assertProjectQuota(db, tenant) {
  const cnt = await db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?").bind(tenant.companyId).first();
  return assertWithinHardCap(db, tenant, "projects.max", Number(cnt?.cnt || 0), 1);
}

export async function assertKbCollectionQuota(db, tenant) {
  const cnt = await db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_collections WHERE company_id = ?").bind(tenant.companyId).first();
  return assertWithinHardCap(db, tenant, "kb.collections", Number(cnt?.cnt || 0), 1);
}

export async function assertKbDocumentQuota(db, tenant) {
  const cnt = await db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_chunks WHERE company_id = ?").bind(tenant.companyId).first();
  return assertWithinHardCap(db, tenant, "kb.documents", Number(cnt?.cnt || 0), 1);
}

export async function getStorageCapBytes(db, tenant) {
  const ent = await resolveTenantEntitlementsMap(db, tenant.companyId);
  if (!ent) return { maxFileBytes: 10 * 1024 * 1024, maxStorageBytes: null };
  const fileFeat = ent.features.get("upload.max_bytes");
  const storageFeat = ent.features.get("storage.bytes");
  return {
    maxFileBytes: fileFeat?.limitValue ?? 10 * 1024 * 1024,
    maxStorageBytes: storageFeat?.limitValue ?? null,
  };
}
