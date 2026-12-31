// Track X1 & Phase C — SaaS Control Plane, Tenant Lifecycle, Onboarding, Plans/Entitlements,
// Exports, Platform Audit, Global Identity & Multi-Workspace Switching.
//
// Platform operations strictly require validated PlatformContext (never tenant tokens) and write
// ONLY to platform_audit_logs (never into tenant audit_logs).

import { GatewayError, jsonResponse, readBoundedJson } from "./errors.mjs";
import { hashPassword, sha256Hex, verifyPassword } from "./password_policy.mjs";
import { requireAuditReason, requirePlatformWriteRole } from "./platform_auth.mjs";
import { assertLifecycleTransition, classifySuspensionCategory, isActionAllowedInLifecycle } from "./tenant_lifecycle.mjs";
import { assertDowngradeAllowed } from "./entitlement_engine.mjs";
import { resolveBillingProvider, runSubscriptionLifecycleSweep } from "./billing_service.mjs";
import { issueEmailVerificationToken } from "./cf05_auth_service.mjs";
import {
  drainTransactionalEmailOutbox,
  getPlatformEmailStatus,
  listContactInquiries,
  updatePlatformEmailSettings,
} from "./email_service.mjs";

const ROLE_NAME_TO_CODE = { Employee: 0, Supervisor: 1, Manager: 2, HR: 3, CEO: 4, Admin: 5, Owner: 4, Member: 0, Viewer: 0 };
const CODE_TO_DB_ROLE = { 0: "Member", 1: "Manager", 2: "Manager", 3: "Manager", 4: "Owner", 5: "Admin" };
const CODE_TO_JWT_ROLE = { 0: "Employee", 1: "Supervisor", 2: "Manager", 3: "HR", 4: "CEO", 5: "Admin" };
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

function nowIso() {
  return new Date().toISOString();
}

function makeSlug(name) {
  const base = String(name || "workspace").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "workspace";
  return `${base}-${crypto.randomUUID().slice(0, 6)}`;
}

async function writePlatformAudit(db, platformCtx, { action, targetCompanyId = null, entityType, entityId = null, reason, metadata = {}, correlationId = "" }) {
  await db
    .prepare(
      `INSERT INTO platform_audit_logs (platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      platformCtx.platformAdminId,
      platformCtx.email,
      action,
      targetCompanyId,
      entityType,
      entityId !== null ? String(entityId) : null,
      reason,
      JSON.stringify(metadata),
      correlationId,
      nowIso(),
    )
    .run();
}

async function getPlanByCode(db, code) {
  const normalized = String(code || "default").trim().toLowerCase();
  const plan = await db
    .prepare("SELECT id, code, name, monthly_price_cents, max_users, max_daily_ai_tokens, max_storage_mb, features_json, is_active FROM subscription_plans WHERE lower(code) = ?")
    .bind(normalized)
    .first();
  if (!plan) {
    throw new GatewayError(404, "PLAN_NOT_FOUND", `Subscription plan '${code}' not found.`);
  }
  return plan;
}

// Linking to an existing identity (or unlinked legacy user) requires password proof: an email string is not proof.
async function assertIdentityProof(db, email, password, { requireVerified = false } = {}) {
  const normalized = email.trim().toLowerCase();
  const row = await db
    .prepare("SELECT id, password_hash, email_verified_at, status FROM identities WHERE lower(email) = ?")
    .bind(normalized)
    .first();
  if (row) {
    if (row.status && row.status !== "Active") {
      throw new GatewayError(403, "IDENTITY_INACTIVE", "Human identity is suspended or deleted.");
    }
    if (!(await verifyPassword(password, row.password_hash)).valid) {
      throw new GatewayError(409, "IDENTITY_PROOF_REQUIRED", "This email cannot be used with these credentials.");
    }
    if (requireVerified && !row.email_verified_at) {
      throw new GatewayError(403, "EMAIL_VERIFICATION_REQUIRED", "Please verify your email address first.");
    }
    return;
  }

  // Legacy unlinked `users` rows without an `identities` record must also prove password ownership
  // before creating an identity via onboarding, invitation acceptance, or platform tenant provisioning.
  const legacyRes = await db
    .prepare(
      `SELECT company_id, id, is_active, password_hash
       FROM users
       WHERE lower(email) = ?
       ORDER BY company_id ASC, id ASC
       LIMIT 10`,
    )
    .bind(normalized)
    .all();
  const legacyRows = legacyRes?.results || [];
  if (legacyRows.length > 0) {
    let matchedLegacy = false;
    for (const u of legacyRows) {
      if (Number(u.is_active) !== 1 || !u.password_hash) continue;
      if ((await verifyPassword(password, u.password_hash)).valid) {
        matchedLegacy = true;
        break;
      }
    }
    if (!matchedLegacy) {
      throw new GatewayError(409, "IDENTITY_PROOF_REQUIRED", "This email cannot be used with these credentials.");
    }
  }
}

async function getOrCreateIdentity(db, { email, displayName, passwordHash, passwordAlgo, ts, emailVerified = false }) {
  const normalized = email.trim().toLowerCase();
  const existing = await db.prepare("SELECT id, display_name, status, email_verified_at FROM identities WHERE lower(email) = ?").bind(normalized).first();
  if (existing) {
    if (existing.status !== "Active") {
      throw new GatewayError(403, "IDENTITY_INACTIVE", "Human identity is suspended or deleted.");
    }
    return { id: Number(existing.id), emailVerifiedAt: existing.email_verified_at ?? null };
  }
  const verifiedAt = emailVerified ? ts : null;
  const inserted = await db
    .prepare(
      `INSERT INTO identities (email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)
       RETURNING id`,
    )
    .bind(normalized, displayName, passwordHash, passwordAlgo, verifiedAt, ts, ts)
    .first();
  return { id: Number(inserted.id), emailVerifiedAt: verifiedAt };
}

// ── Shared Atomic Workspace Provisioning (idempotent) ────────────────────

async function provisionWorkspaceInternal(db, {
  companyName,
  ownerEmail,
  ownerFirstName,
  ownerLastName,
  password,
  planCode = "default",
  initialState = "trialing",
  idempotencyKey = null,
  correlationId = "",
}) {
  if (idempotencyKey) {
    const prior = await db
      .prepare("SELECT company_id, response_json FROM workspace_provisioning_idempotency WHERE idempotency_key = ?")
      .bind(idempotencyKey)
      .first();
    if (prior) {
      return { ...JSON.parse(prior.response_json), idempotentReplay: true };
    }
  }

  const plan = await getPlanByCode(db, planCode);
  const ts = nowIso();
  const slug = makeSlug(companyName);
  const email = ownerEmail.trim().toLowerCase();
  const displayName = `${ownerFirstName.trim()} ${ownerLastName.trim()}`.trim();
  await assertIdentityProof(db, email, password);
  const { hash, algo } = await hashPassword(password);
  const { id: identityId, emailVerifiedAt } = await getOrCreateIdentity(db, { email, displayName, passwordHash: hash, passwordAlgo: algo, ts, emailVerified: false });

  // Create company row
  const compRow = await db
    .prepare("INSERT INTO companies (name, slug, status, created_at, updated_at) VALUES (?, ?, 'Active', ?, ?) RETURNING id")
    .bind(companyName.trim(), slug, ts, ts)
    .first();
  const companyId = Number(compRow.id);
  const userId = 1;
  const periodEnd = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  const subStatus = initialState === "trialing" ? "Trial" : "Active";

  const responsePayload = {
    companyId,
    companyName: companyName.trim(),
    slug,
    ownerUserId: userId,
    ownerIdentityId: identityId,
    ownerEmail: email,
    emailVerified: Boolean(emailVerifiedAt),
    planCode: plan.code,
    lifecycleState: initialState,
    subscriptionStatus: subStatus,
    onboardingCompleted: false,
  };

  await db.batch([
    db.prepare("INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'users', 1)").bind(companyId),
    db
      .prepare(
        `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Admin', 5, 1, ?, ?, 0, 1, ?, ?)`,
      )
      .bind(companyId, userId, email, displayName, hash, algo, ts, ts),
    db
      .prepare(
        `INSERT INTO tenant_memberships (company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at)
         VALUES (?, ?, ?, 'Admin', 5, 1, 'Active', ?, ?)`,
      )
      .bind(companyId, userId, identityId, ts, ts),
    db
      .prepare(
        `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, updated_at)
         VALUES (?, ?, 'Provisioned', 1, 1, ?)`,
      )
      .bind(companyId, initialState, ts),
    db
      .prepare(
        `INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
      )
      .bind(companyId, Number(plan.id), subStatus, ts, periodEnd, ts),
    db
      .prepare(
        `INSERT INTO subscription_events (company_id, event_type, from_plan_id, to_plan_id, status_after, actor_type, actor_id, reason, created_at)
         VALUES (?, 'WORKSPACE_PROVISIONED', NULL, ?, ?, 'system', ?, 'Initial workspace provisioning', ?)`,
      )
      .bind(companyId, Number(plan.id), subStatus, correlationId || "system", ts),
    db
      .prepare(
        `INSERT INTO onboarding_states (company_id, current_step, completed_steps_json, is_completed, selected_plan_code, metadata_json, updated_at)
         VALUES (?, 'workspace_created', '["workspace_created"]', 0, ?, '{}', ?)`,
      )
      .bind(companyId, plan.code, ts),
    ...(idempotencyKey
      ? [
          db
            .prepare("INSERT INTO workspace_provisioning_idempotency (idempotency_key, company_id, response_json, created_at) VALUES (?, ?, ?, ?)")
            .bind(idempotencyKey, companyId, JSON.stringify(responsePayload), ts),
        ]
      : []),
  ]);

  return { ...responsePayload, idempotentReplay: false };
}

// ── Public Onboarding Actions (2/4) ──────────────────────────────────────

export async function getAvailableOnboardingPlans(db, { includeInactive = false } = {}) {
  const whereClause = includeInactive ? "" : "WHERE is_active = 1";
  const { results } = await db
    .prepare(
      `SELECT id, code, name, monthly_price_cents, annual_price_cents, currency, trial_days,
              paddle_monthly_price_id, paddle_annual_price_id, is_active, version,
              max_users, max_daily_ai_tokens, max_storage_mb, features_json
       FROM subscription_plans
       ${whereClause}
       ORDER BY id ASC`,
    )
    .all();
  const items = [];
  for (const p of results || []) {
    const feats = await db
      .prepare("SELECT feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode FROM plan_features WHERE plan_id = ? ORDER BY feature_code ASC")
      .bind(Number(p.id))
      .all();
    const monthlyCents = Number(p.monthly_price_cents);
    const annualCents = p.annual_price_cents !== null && p.annual_price_cents !== undefined
      ? Number(p.annual_price_cents)
      : monthlyCents * 10;
    items.push({
      planId: Number(p.id),
      code: p.code,
      name: p.name,
      monthlyPriceCents: monthlyCents,
      annualPriceCents: annualCents,
      monthlyPriceCentsPlaceholder: monthlyCents,
      currency: p.currency || "USD",
      trialDays: Number(p.trial_days || 0),
      paddleMonthlyPriceId: p.paddle_monthly_price_id ?? null,
      paddleAnnualPriceId: p.paddle_annual_price_id ?? null,
      isActive: Number(p.is_active) === 1,
      version: Number(p.version || 1),
      isPlaceholderPricing: monthlyCents === 0,
      pricingStatus: monthlyCents === 0 ? "PLACEHOLDER_NOT_FINAL" : "CONFIGURED",
      maxUsers: Number(p.max_users),
      maxDailyAiTokens: Number(p.max_daily_ai_tokens),
      maxStorageMb: Number(p.max_storage_mb),
      features: (feats.results || []).map((f) => ({
        featureCode: f.feature_code,
        isEnabled: Number(f.is_enabled) === 1,
        limitValue: f.limit_value !== null ? Number(f.limit_value) : null,
        limitUnit: f.limit_unit ?? null,
        resetPeriod: f.reset_period ?? null,
        enforcementMode: f.enforcement_mode,
      })),
    });
  }
  return { items };
}

export async function createOnboardingWorkspace(db, jwtService, body, correlationId = "", idempotencyHeader = null, sessionManager = null, env = {}) {
  const companyName = typeof body?.companyName === "string" ? body.companyName.trim() : "";
  const ownerEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const ownerFirstName = typeof body?.firstName === "string" ? body.firstName.trim() : "";
  const ownerLastName = typeof body?.lastName === "string" ? body.lastName.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const planCode = typeof body?.planCode === "string" && body.planCode.trim() ? body.planCode.trim().toLowerCase() : "default";
  const idempotencyKey = (idempotencyHeader || body?.idempotencyKey || "").trim() || null;

  if (!companyName || !ownerEmail.includes("@") || !ownerFirstName || !ownerLastName || password.length < 12) {
    throw new GatewayError(400, "VALIDATION_ERROR", "companyName, email, firstName, lastName, and password (>=12 chars) are required.");
  }

  const result = await provisionWorkspaceInternal(db, {
    companyName,
    ownerEmail,
    ownerFirstName,
    ownerLastName,
    password,
    planCode,
    initialState: "trialing",
    idempotencyKey,
    correlationId,
  });

  if (!result.idempotentReplay) {
    const ts = nowIso();
    const sessionId = crypto.randomUUID();
    const familyId = crypto.randomUUID();
    const refreshHash = await sha256Hex(`${crypto.randomUUID()}.${crypto.randomUUID()}`);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await db
      .prepare(
        `INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, ip_address, user_agent, expires_at, created_at, last_used_at, version)
         VALUES (?, ?, ?, ?, ?, 'onboarding', 'onboarding', ?, ?, ?, 1)`,
      )
      .bind(result.companyId, sessionId, result.ownerUserId, familyId, refreshHash, expiresAt, ts, ts)
      .run();
    let testVerificationToken = undefined;
    if (!result.emailVerified) {
      const issued = await issueEmailVerificationToken(db, {
        companyId: result.companyId,
        userId: result.ownerUserId,
        email: result.ownerEmail,
        correlationId,
        env,
        companyName: result.companyName,
      });
      if (env?.RETURN_TEST_VERIFICATION_TOKEN === "true") {
        testVerificationToken = issued.rawToken;
      }
    }
    if (sessionManager && typeof sessionManager.create === "function") {
      await sessionManager.create({ sessionId, userId: result.ownerUserId, companyId: result.companyId });
    }
    const accessToken = await jwtService.issue({
      sub: result.ownerUserId,
      companyId: result.companyId,
      role: "Admin",
      sid: sessionId,
      identityId: result.ownerIdentityId,
    });
    return {
      ...result,
      accessToken,
      sessionId,
      ...(testVerificationToken ? { _testVerificationToken: testVerificationToken } : {}),
    };
  }
  return result;
}

// ── Authenticated Tenant Control-Plane Actions (Onboarding 2/4, Entitlements 1/1, Export 2/2) ─

export async function getOnboardingState(db, tenant) {
  const row = await db
    .prepare("SELECT company_id, current_step, completed_steps_json, is_completed, selected_plan_code, metadata_json, updated_at FROM onboarding_states WHERE company_id = ?")
    .bind(tenant.companyId)
    .first();
  if (!row) {
    return {
      companyId: tenant.companyId,
      currentStep: "workspace_created",
      completedSteps: ["workspace_created"],
      isCompleted: false,
      selectedPlanCode: "default",
      metadata: {},
      updatedAt: null,
    };
  }
  return {
    companyId: Number(row.company_id),
    currentStep: row.current_step,
    completedSteps: JSON.parse(row.completed_steps_json || "[]"),
    isCompleted: Number(row.is_completed) === 1,
    selectedPlanCode: row.selected_plan_code,
    metadata: JSON.parse(row.metadata_json || "{}"),
    updatedAt: row.updated_at,
  };
}

export async function updateOnboardingState(db, tenant, body) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only CEO or Admin may update onboarding state.");
  }
  const currentStep = typeof body?.currentStep === "string" && body.currentStep.trim() ? body.currentStep.trim() : "configured";
  const completedSteps = Array.isArray(body?.completedSteps) ? body.completedSteps.map(String) : [currentStep];
  const isCompleted = body?.isCompleted === true ? 1 : 0;
  const selectedPlanCode = typeof body?.selectedPlanCode === "string" && body.selectedPlanCode.trim() ? body.selectedPlanCode.trim().toLowerCase() : "default";
  const metadataJson = JSON.stringify(body?.metadata && typeof body.metadata === "object" ? body.metadata : {});
  const ts = nowIso();
  await db
    .prepare(
      `INSERT INTO onboarding_states (company_id, current_step, completed_steps_json, is_completed, selected_plan_code, metadata_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (company_id) DO UPDATE SET
         current_step = excluded.current_step,
         completed_steps_json = excluded.completed_steps_json,
         is_completed = excluded.is_completed,
         selected_plan_code = excluded.selected_plan_code,
         metadata_json = excluded.metadata_json,
         updated_at = excluded.updated_at`,
    )
    .bind(tenant.companyId, currentStep, JSON.stringify(completedSteps), isCompleted, selectedPlanCode, metadataJson, ts)
    .run();
  return getOnboardingState(db, tenant);
}

export async function getMyTenantEntitlements(db, tenant, envName = "local") {
  const [sub, lc, ovRes] = await Promise.all([
    db
      .prepare(
        `SELECT ts.plan_id, ts.status, ts.current_period_start, ts.current_period_end,
                sp.code AS plan_code, sp.name AS plan_name
         FROM tenant_subscriptions ts
         JOIN subscription_plans sp ON sp.id = ts.plan_id
         WHERE ts.company_id = ?`,
      )
      .bind(tenant.companyId)
      .first(),
    db.prepare("SELECT state, ai_enabled, version FROM tenant_lifecycle WHERE company_id = ?").bind(tenant.companyId).first(),
    db.prepare("SELECT feature_code, is_enabled, limit_value, reason FROM tenant_entitlement_overrides WHERE company_id = ?").bind(tenant.companyId).all(),
  ]);

  let plan = sub;
  if (!plan) {
    const def = await getPlanByCode(db, "default");
    plan = { plan_id: def.id, status: "Trial", plan_code: def.code, plan_name: def.name, current_period_start: null, current_period_end: null };
  }

  const featsRes = await db
    .prepare("SELECT feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode FROM plan_features WHERE plan_id = ? ORDER BY feature_code ASC")
    .bind(Number(plan.plan_id))
    .all();

  const merged = new Map();
  for (const f of featsRes.results || []) {
    merged.set(f.feature_code, {
      featureCode: f.feature_code,
      isEnabled: Number(f.is_enabled) === 1,
      limitValue: f.limit_value !== null ? Number(f.limit_value) : null,
      limitUnit: f.limit_unit ?? null,
      resetPeriod: f.reset_period ?? null,
      enforcementMode: f.enforcement_mode,
      source: "plan",
    });
  }
  for (const ov of ovRes.results || []) {
    const base = merged.get(ov.feature_code) || { featureCode: ov.feature_code, isEnabled: true, limitValue: null, limitUnit: null, resetPeriod: null, enforcementMode: "hard" };
    merged.set(ov.feature_code, {
      ...base,
      isEnabled: ov.is_enabled !== null && ov.is_enabled !== undefined ? Number(ov.is_enabled) === 1 : base.isEnabled,
      limitValue: ov.limit_value !== null && ov.limit_value !== undefined ? Number(ov.limit_value) : base.limitValue,
      source: "override",
    });
  }

  const aiEnabled = lc ? Number(lc.ai_enabled) === 1 : true;
  const lifecycleState = lc?.state || "active";
  const planVersion = lc ? Number(lc.version) : 1;
  return {
    companyId: tenant.companyId,
    planCode: plan.plan_code,
    planName: plan.plan_name,
    subscriptionStatus: plan.status,
    lifecycleState,
    aiEnabled,
    planVersion,
    cacheKey: `${envName}:tenant:${tenant.companyId}:v${planVersion}`,
    features: [...merged.values()],
  };
}

export async function listTenantExportHistory(db, tenant) {
  const { results } = await db
    .prepare(
      `SELECT id, requested_by, status, format, record_count, payload_sha256, expires_at, created_at, completed_at
       FROM tenant_exports
       WHERE company_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 50`,
    )
    .bind(tenant.companyId)
    .all();
  return {
    items: (results || []).map((r) => ({
      exportId: Number(r.id),
      requestedBy: Number(r.requested_by),
      status: r.status,
      format: r.format,
      recordCount: Number(r.record_count),
      payloadSha256: r.payload_sha256,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    })),
  };
}

async function safeTenantAll(db, sql, cid) {
  try {
    const res = await db.prepare(sql).bind(cid).all();
    return res.results || [];
  } catch (err) {
    if (/no such table/i.test(String(err?.message || ""))) return [];
    throw err;
  }
}

export async function downloadTenantExport(db, tenant, correlationId = "") {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only CEO or Admin may export tenant data.");
  }
  const cid = tenant.companyId;
  const [company, users, projects, tasks, collections, chunks, comms] = await Promise.all([
    db.prepare("SELECT id, name, slug, status, created_at, updated_at FROM companies WHERE id = ?").bind(cid).first(),
    db.prepare("SELECT id, email, display_name, role, role_code, is_active, created_at FROM users WHERE company_id = ? ORDER BY id ASC").bind(cid).all(),
    db.prepare("SELECT id, name, description, status, created_at FROM projects WHERE company_id = ? ORDER BY id ASC").bind(cid).all(),
    db.prepare("SELECT id, project_id, title, description, status, priority, created_at FROM tasks WHERE company_id = ? ORDER BY id ASC").bind(cid).all(),
    db.prepare("SELECT id, name, description, created_at FROM knowledge_collections WHERE company_id = ? ORDER BY id ASC").bind(cid).all(),
    db.prepare("SELECT id, collection_id, source_title, language, content, created_at FROM knowledge_chunks WHERE company_id = ? ORDER BY id ASC").bind(cid).all(),
    db.prepare("SELECT id, subject, body, status, sent_at FROM communications WHERE company_id = ? ORDER BY id ASC").bind(cid).all(),
  ]);

  const [
    departments,
    positions,
    subtasks,
    taskComments,
    evaluations,
    employeeReviews,
    reports,
    workShifts,
    attendanceRecords,
    leaveTypes,
    leaveBalances,
    leaveRequests,
    jobApplicants,
    onboardingTasks,
    performanceGoals,
    expenseClaims,
    companyAssets,
    benefitPlans,
    benefitEnrollments,
    aiAgentControls,
    aiAgentRuns,
    aiAgentDrafts,
  ] = await Promise.all([
    safeTenantAll(db, "SELECT id, department_name, description, created_at FROM departments WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, position_title, department_id, created_at FROM positions WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, task_id, title, is_completed, created_at FROM subtasks WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, task_id, author_user_id, body, created_at FROM task_comments WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, task_id, evaluated_user_id, evaluator_id, overall_score, manual_feedback, status, created_at FROM task_evaluations WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, employee_user_id, reviewer_user_id, review_period, overall_score, summary, status, created_at FROM employee_reviews WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, report_type, period_start, period_end, metadata_json, generated_by, created_at FROM reports WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, name, start_time, end_time, break_minutes, grace_minutes, is_active FROM work_shifts WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, user_id, work_shift_id, work_date, status, worked_minutes, late_minutes, early_leave_minutes FROM attendance_records WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, code, name, is_paid, annual_allowance_days, is_active FROM leave_types WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, user_id, leave_type_id, year, allocated_days, carried_over_days, used_days, pending_days FROM leave_balances WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, user_id, leave_type_id, start_date, end_date, requested_days, status, submitted_at FROM leave_requests WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, candidate_name, job_title, stage, created_at FROM job_applicants WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, employee_user_id, title, status, due_date, created_at FROM onboarding_tasks WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, user_id, title, metric_name, target_value, current_value, status, created_at FROM performance_goals WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, user_id, category, amount, currency_code, status, expense_date, created_at FROM expense_claims WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, asset_tag, name, category, assigned_to_user_id, status FROM company_assets WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, name, provider_name, description, currency_code, is_active FROM benefit_plans WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, user_id, benefit_plan_id, status, created_at FROM benefit_enrollments WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT agent_key, is_enabled, max_timeout_ms, max_tokens_per_run, version, updated_at FROM ai_agent_controls WHERE company_id = ? ORDER BY agent_key ASC", cid),
    safeTenantAll(db, "SELECT id, agent_key, actor_user_id, status, locale, input_summary, refusal_code, error_code, input_tokens, output_tokens, latency_ms, created_at FROM ai_agent_runs WHERE company_id = ? ORDER BY id ASC", cid),
    safeTenantAll(db, "SELECT id, run_id, agent_key, draft_type, status, title, version, applied_entity_id, created_at FROM ai_agent_drafts WHERE company_id = ? ORDER BY id ASC", cid),
  ]);

  let payroll;
  let payrollCount = 0;
  if (tenant.role === "Admin") {
    const [payrollComponents, payrollPeriods, payslips] = await Promise.all([
      safeTenantAll(db, "SELECT id, code, name, kind, calculation_type, default_value, is_active FROM payroll_components WHERE company_id = ? ORDER BY id ASC", cid),
      safeTenantAll(db, "SELECT id, period_start, period_end, currency_code, status, created_by, approved_by, approved_at FROM payroll_periods WHERE company_id = ? ORDER BY id ASC", cid),
      safeTenantAll(db, "SELECT id, payroll_period_id, user_id, base_salary, allowances, bonus, income_tax_deduction, social_insurance_deduction, other_deductions, gross_pay, total_deductions, net_pay, currency_code, status, paid_at FROM payslips WHERE company_id = ? ORDER BY id ASC", cid),
    ]);
    payroll = { redacted: false, payrollComponents, payrollPeriods, payslips };
    payrollCount = payrollComponents.length + payrollPeriods.length + payslips.length;
  } else {
    payroll = { redacted: true, reason: "Payroll data is restricted to Company Admin and HR." };
  }

  const ts = nowIso();
  const exportPayload = {
    schemaVersion: "2.0",
    exportedAt: ts,
    companyId: cid,
    company,
    users: users.results || [],
    projects: projects.results || [],
    tasks: tasks.results || [],
    knowledgeCollections: collections.results || [],
    knowledgeChunks: chunks.results || [],
    communications: comms.results || [],
    departments,
    positions,
    subtasks,
    taskComments,
    evaluations,
    employeeReviews,
    reports,
    workShifts,
    attendanceRecords,
    leaveTypes,
    leaveBalances,
    leaveRequests,
    jobApplicants,
    onboardingTasks,
    performanceGoals,
    expenseClaims,
    companyAssets,
    benefitPlans,
    benefitEnrollments,
    aiAgentControls,
    aiAgentRuns,
    aiAgentDrafts,
    payroll,
  };
  const payloadJson = JSON.stringify(exportPayload);
  const payloadSha256 = await sha256Hex(payloadJson);
  const recordCount =
    (users.results || []).length +
    (projects.results || []).length +
    (tasks.results || []).length +
    (collections.results || []).length +
    (chunks.results || []).length +
    (comms.results || []).length +
    departments.length + positions.length + subtasks.length + taskComments.length +
    evaluations.length + employeeReviews.length + reports.length +
    workShifts.length + attendanceRecords.length +
    leaveTypes.length + leaveBalances.length + leaveRequests.length +
    jobApplicants.length + onboardingTasks.length + performanceGoals.length +
    expenseClaims.length + companyAssets.length + benefitPlans.length + benefitEnrollments.length +
    aiAgentControls.length + aiAgentRuns.length + aiAgentDrafts.length + payrollCount;

  const seq = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'tenant_exports', 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(cid)
    .first();
  const exportId = Number(seq.next_value);
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO tenant_exports (company_id, id, requested_by, status, format, record_count, payload_sha256, payload_json, expires_at, created_at, completed_at)
         VALUES (?, ?, ?, 'Completed', 'json', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(cid, exportId, tenant.userId, recordCount, payloadSha256, payloadJson, expiresAt, ts, ts),
    db
      .prepare(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
         VALUES (?, ?, 'TENANT_EXPORT', 'TenantExport', ?, ?, ?, ?)`,
      )
      .bind(cid, tenant.userId, String(exportId), correlationId, JSON.stringify({ recordCount, payloadSha256 }), ts),
  ]);

  return {
    exportId,
    companyId: cid,
    recordCount,
    payloadSha256,
    exportedAt: ts,
    expiresAt,
    data: exportPayload,
  };
}

// ── D2 Multi-Workspace Switching & Invitation Acceptance ─────────────────

export async function listUserWorkspaces(db, tenant) {
  const emailRow = await db.prepare("SELECT email FROM users WHERE company_id = ? AND id = ?").bind(tenant.companyId, tenant.userId).first();
  if (!emailRow) return { items: [] };
  const identity = await db.prepare("SELECT i.id FROM tenant_memberships m JOIN identities i ON i.id = m.identity_id WHERE m.company_id = ? AND m.user_id = ?").bind(tenant.companyId, tenant.userId).first();
  if (!identity) {
    // Fallback legacy single-tenant membership view
    const comp = await db.prepare("SELECT id, name, slug, status FROM companies WHERE id = ?").bind(tenant.companyId).first();
    return {
      items: comp
        ? [{
            companyId: Number(comp.id),
            companyName: comp.name,
            slug: comp.slug,
            userId: tenant.userId,
            role: tenant.role,
            status: "Active",
            lifecycleState: String(comp.status || "Active").toLowerCase(),
            isCurrent: true,
          }]
        : [],
    };
  }
  const { results } = await db
    .prepare(
      `SELECT m.company_id, m.user_id, m.role, m.role_code, m.is_owner, m.status,
              c.name AS company_name, c.slug, COALESCE(tl.state, lower(c.status)) AS lifecycle_state
       FROM tenant_memberships m
       JOIN companies c ON c.id = m.company_id
       LEFT JOIN tenant_lifecycle tl ON tl.company_id = m.company_id
       WHERE m.identity_id = ? AND m.status = 'Active'
       ORDER BY m.company_id ASC`,
    )
    .bind(Number(identity.id))
    .all();
  return {
    items: (results || []).map((r) => ({
      companyId: Number(r.company_id),
      companyName: r.company_name,
      slug: r.slug,
      userId: Number(r.user_id),
      role: CODE_TO_JWT_ROLE[Number(r.role_code)] || r.role,
      isOwner: Number(r.is_owner) === 1,
      status: r.status,
      lifecycleState: r.lifecycle_state,
      isCurrent: Number(r.company_id) === tenant.companyId,
    })),
  };
}

export async function switchUserWorkspace(db, jwtService, tenant, body, sessionManager = null) {
  const targetCompanyId = Number(body?.companyId);
  if (!Number.isSafeInteger(targetCompanyId) || targetCompanyId <= 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Valid target companyId is required.");
  }
  const currentUser = await db.prepare("SELECT email FROM users WHERE company_id = ? AND id = ?").bind(tenant.companyId, tenant.userId).first();
  if (!currentUser) throw new GatewayError(401, "UNAUTHORIZED", "Current user not found.");
  const identity = await db.prepare("SELECT i.id, i.status FROM tenant_memberships m JOIN identities i ON i.id = m.identity_id WHERE m.company_id = ? AND m.user_id = ?").bind(tenant.companyId, tenant.userId).first();
  if (!identity || identity.status !== "Active") {
    throw new GatewayError(403, "WORKSPACE_ACCESS_DENIED", "Multi-workspace identity is not active.");
  }
  const membership = await db
    .prepare(
      `SELECT m.company_id, m.user_id, m.role, m.role_code, m.status,
              COALESCE(tl.state, 'active') AS lifecycle_state,
              tl.state_reason AS lifecycle_reason,
              ts.status AS subscription_status
       FROM tenant_memberships m
       LEFT JOIN tenant_lifecycle tl ON tl.company_id = m.company_id
       LEFT JOIN tenant_subscriptions ts ON ts.company_id = m.company_id
       WHERE m.identity_id = ? AND m.company_id = ?`,
    )
    .bind(Number(identity.id), targetCompanyId)
    .first();
  if (!membership || membership.status !== "Active") {
    throw new GatewayError(403, "WORKSPACE_ACCESS_DENIED", "You do not have an active membership in the requested workspace.");
  }
  if (!isActionAllowedInLifecycle(membership.lifecycle_state, "login")) {
    throw new GatewayError(403, "TENANT_DELETED", "Target workspace cannot be accessed.");
  }
  const ts = nowIso();
  const sessionId = crypto.randomUUID();
  const familyId = crypto.randomUUID();
  const refreshHash = await sha256Hex(`${crypto.randomUUID()}.${crypto.randomUUID()}`);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await db
    .prepare(
      `INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, ip_address, user_agent, expires_at, created_at, last_used_at, version)
       VALUES (?, ?, ?, ?, ?, 'switch', 'workspace-switch', ?, ?, ?, 1)`,
    )
    .bind(targetCompanyId, sessionId, Number(membership.user_id), familyId, refreshHash, expiresAt, ts, ts)
    .run();
  if (sessionManager && typeof sessionManager.create === "function") {
    await sessionManager.create({ sessionId, userId: Number(membership.user_id), companyId: targetCompanyId });
  }
  const jwtRole = CODE_TO_JWT_ROLE[Number(membership.role_code)] || "Employee";
  const suspensionCategory = classifySuspensionCategory({
    lifecycleState: membership.lifecycle_state,
    stateReason: membership.lifecycle_reason ?? null,
    subscriptionStatus: membership.subscription_status ?? null,
  });
  const accessToken = await jwtService.issue({
    sub: Number(membership.user_id),
    companyId: targetCompanyId,
    role: jwtRole,
    sid: sessionId,
    identityId: Number(identity.id),
  });
  return {
    accessToken,
    sessionId,
    companyId: targetCompanyId,
    userId: Number(membership.user_id),
    role: jwtRole,
    lifecycleState: membership.lifecycle_state,
    lifecycleReason: membership.lifecycle_reason ?? null,
    suspensionCategory,
    canExport: ["CEO", "Admin"].includes(jwtRole),
  };
}

export async function acceptUserInvitation(db, jwtService, body, sessionManager = null) {
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : "";
  const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!token || !firstName || !lastName || password.length < 12) {
    throw new GatewayError(400, "VALIDATION_ERROR", "token, firstName, lastName, and password (>=12 chars) are required.");
  }
  const tokenHash = await sha256Hex(token);
  const now = nowIso();
  const inv = await db
    .prepare("SELECT company_id, id, email, invited_role, department_id, position_id, expires_at, consumed_at FROM user_invitations WHERE token_hash = ?")
    .bind(tokenHash)
    .first();
  if (!inv || inv.consumed_at !== null || inv.expires_at <= now) {
    throw new GatewayError(409, "INVALID_INVITATION", "Invitation is invalid, expired, or already accepted.");
  }
  // Check target company lifecycle BEFORE consuming the invitation token!
  const targetComp = await db
    .prepare(
      `SELECT c.status AS company_status, tl.state AS lifecycle_state
       FROM companies c
       LEFT JOIN tenant_lifecycle tl ON tl.company_id = c.id
       WHERE c.id = ?
       LIMIT 1`,
    )
    .bind(Number(inv.company_id))
    .first();
  const targetLcState = String(
    targetComp?.lifecycle_state || (String(targetComp?.company_status || "").toLowerCase() === "suspended" ? "suspended" : String(targetComp?.company_status || "").toLowerCase()),
  ).toLowerCase();
  if (!targetComp || targetLcState === "deleted" || String(targetComp.company_status || "").toLowerCase() === "deleted") {
    throw new GatewayError(403, "TENANT_DELETED", "Target workspace is no longer accessible.");
  }
  if (targetLcState === "suspended" || String(targetComp.company_status || "").toLowerCase() === "suspended") {
    throw new GatewayError(403, "TENANT_SUSPENDED", "Invitations cannot be accepted while the workspace is suspended.");
  }
  await assertIdentityProof(db, inv.email, password);
  const cas = await db
    .prepare("UPDATE user_invitations SET consumed_at = ? WHERE company_id = ? AND id = ? AND consumed_at IS NULL")
    .bind(now, Number(inv.company_id), Number(inv.id))
    .run();
  if (!cas?.meta?.changes) {
    throw new GatewayError(409, "INVITATION_ALREADY_CONSUMED", "Invitation was already accepted.");
  }
  const companyId = Number(inv.company_id);
  const roleCode = Number(inv.invited_role);
  const dbRole = CODE_TO_DB_ROLE[roleCode] || "Member";
  const jwtRole = CODE_TO_JWT_ROLE[roleCode] || "Employee";
  const displayName = `${firstName} ${lastName}`.trim();
  const { hash, algo } = await hashPassword(password);
  const { id: identityId } = await getOrCreateIdentity(db, { email: inv.email, displayName, passwordHash: hash, passwordAlgo: algo, ts: now, emailVerified: true });

  const seq = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'users', 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(companyId)
    .first();
  const userId = Number(seq.next_value);
  const sessionId = crypto.randomUUID();
  const familyId = crypto.randomUUID();
  const refreshHash = await sha256Hex(`${crypto.randomUUID()}.${crypto.randomUUID()}`);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 1, ?, ?)`,
      )
      .bind(companyId, userId, inv.email, displayName, dbRole, roleCode, hash, algo, now, now),
    db
      .prepare(
        `INSERT INTO tenant_memberships (company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?)`,
      )
      .bind(companyId, userId, identityId, dbRole, roleCode, roleCode >= 4 ? 1 : 0, now, now),
    db
      .prepare(
        `INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, ip_address, user_agent, expires_at, created_at, last_used_at, version)
         VALUES (?, ?, ?, ?, ?, 'invite', 'invite-accept', ?, ?, ?, 1)`,
      )
      .bind(companyId, sessionId, userId, familyId, refreshHash, expiresAt, now, now),
  ]);

  if (sessionManager && typeof sessionManager.create === "function") {
    await sessionManager.create({ sessionId, userId, companyId });
  }
  const accessToken = await jwtService.issue({ sub: userId, companyId, role: jwtRole, sid: sessionId, identityId });
  return { companyId, userId, identityId, email: inv.email, role: jwtRole, accessToken, sessionId };
}

// ── Platform Control-Plane Router (/api/platform/* — 12 actions) ─────────

export async function handlePlatformRoute({ request, db, path, url, platformCtx, correlationId, env = {} }) {
  // 1. GET /api/platform/tenants
  if (path === "/api/platform/tenants" && request.method === "GET") {
    const page = Math.max(1, Math.trunc(Number(url.searchParams.get("page") || 1)));
    const pageSize = Math.min(Math.max(1, Math.trunc(Number(url.searchParams.get("pageSize") || 25))), 100);
    const totalRow = await db.prepare("SELECT COUNT(*) AS cnt FROM companies").first();
    const { results } = await db
      .prepare(
        `SELECT c.id, c.name, c.slug, c.status, c.created_at,
                COALESCE(tl.state, lower(c.status)) AS lifecycle_state,
                COALESCE(tl.ai_enabled, 1) AS ai_enabled,
                sp.code AS plan_code,
                (SELECT COUNT(*) FROM users u WHERE u.company_id = c.id AND u.is_active = 1) AS active_users
         FROM companies c
         LEFT JOIN tenant_lifecycle tl ON tl.company_id = c.id
         LEFT JOIN tenant_subscriptions ts ON ts.company_id = c.id
         LEFT JOIN subscription_plans sp ON sp.id = ts.plan_id
         ORDER BY c.id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(pageSize, (page - 1) * pageSize)
      .all();
    return jsonResponse(
      {
        items: (results || []).map((r) => ({
          companyId: Number(r.id),
          name: r.name,
          slug: r.slug,
          status: r.status,
          lifecycleState: r.lifecycle_state,
          aiEnabled: Number(r.ai_enabled) === 1,
          planCode: r.plan_code ?? "default",
          activeUsers: Number(r.active_users),
          createdAt: r.created_at,
        })),
        totalCount: Number(totalRow?.cnt || 0),
        page,
        pageSize,
      },
      200,
      correlationId,
    );
  }

  // 2. POST /api/platform/tenants (CreateTenant — idempotent)
  if (path === "/api/platform/tenants" && request.method === "POST") {
    requirePlatformWriteRole(platformCtx);
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    const companyName = typeof body?.companyName === "string" ? body.companyName.trim() : "";
    const ownerEmail = typeof body?.ownerEmail === "string" ? body.ownerEmail.trim().toLowerCase() : "";
    const ownerFirstName = typeof body?.ownerFirstName === "string" ? body.ownerFirstName.trim() : "Owner";
    const ownerLastName = typeof body?.ownerLastName === "string" ? body.ownerLastName.trim() : "Admin";
    const ownerPassword = typeof body?.ownerPassword === "string" ? body.ownerPassword : "";
    if (!companyName || !ownerEmail.includes("@") || ownerPassword.length < 12) {
      throw new GatewayError(400, "VALIDATION_ERROR", "companyName, ownerEmail, ownerPassword (>=12 chars), and reason are required.");
    }
    const idempotencyKey = (request.headers.get("idempotency-key") || body?.idempotencyKey || "").trim() || null;
    const created = await provisionWorkspaceInternal(db, {
      companyName,
      ownerEmail,
      ownerFirstName,
      ownerLastName,
      password: ownerPassword,
      planCode: body?.planCode || "default",
      initialState: body?.initialState === "trialing" ? "trialing" : "active",
      idempotencyKey,
      correlationId,
    });
    if (!created.idempotentReplay) {
      await writePlatformAudit(db, platformCtx, {
        action: "CREATE_TENANT",
        targetCompanyId: created.companyId,
        entityType: "Company",
        entityId: created.companyId,
        reason,
        metadata: { planCode: created.planCode, slug: created.slug },
        correlationId,
      });
    }
    return jsonResponse(created, created.idempotentReplay ? 200 : 201, correlationId, {
      location: `/api/platform/tenants/${created.companyId}`,
    });
  }

  // 3. GET /api/platform/tenants/:id
  const tItem = path.match(/^\/api\/platform\/tenants\/(\d+)$/);
  if (tItem && request.method === "GET") {
    const cid = Number(tItem[1]);
    const comp = await db.prepare("SELECT id, name, slug, status, created_at, updated_at FROM companies WHERE id = ?").bind(cid).first();
    if (!comp) throw new GatewayError(404, "NOT_FOUND", "Tenant not found.");
    const lc = await db.prepare("SELECT state, state_reason, ai_enabled, suspended_at, version, updated_at FROM tenant_lifecycle WHERE company_id = ?").bind(cid).first();
    return jsonResponse(
      {
        company: { companyId: Number(comp.id), name: comp.name, slug: comp.slug, status: comp.status, createdAt: comp.created_at, updatedAt: comp.updated_at },
        lifecycle: lc
          ? { state: lc.state, stateReason: lc.state_reason, aiEnabled: Number(lc.ai_enabled) === 1, suspendedAt: lc.suspended_at, version: Number(lc.version), updatedAt: lc.updated_at }
          : { state: String(comp.status || "Active").toLowerCase() === "suspended" ? "suspended" : "active", stateReason: null, aiEnabled: true, suspendedAt: null, version: 1, updatedAt: comp.updated_at },
      },
      200,
      correlationId,
    );
  }

  // 4. GET /api/platform/tenants/:id/usage
  const tUsage = path.match(/^\/api\/platform\/tenants\/(\d+)\/usage$/);
  if (tUsage && request.method === "GET") {
    const cid = Number(tUsage[1]);
    const comp = await db.prepare("SELECT id FROM companies WHERE id = ?").bind(cid).first();
    if (!comp) throw new GatewayError(404, "NOT_FOUND", "Tenant not found.");
    const [users, projects, tasks, aiUsage] = await Promise.all([
      db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE company_id = ? AND is_active = 1").bind(cid).first(),
      db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?").bind(cid).first(),
      db.prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE company_id = ?").bind(cid).first(),
      db.prepare("SELECT COALESCE(SUM(settled_tokens), 0) AS tokens FROM daily_ai_token_usage WHERE company_id = ?").bind(cid).first(),
    ]);
    return jsonResponse(
      {
        companyId: cid,
        activeUsers: Number(users?.cnt || 0),
        projects: Number(projects?.cnt || 0),
        tasks: Number(tasks?.cnt || 0),
        settledAiTokens: Number(aiUsage?.tokens || 0),
      },
      200,
      correlationId,
    );
  }

  // 5-6. POST /api/platform/tenants/:id/(suspend|reactivate)
  const tState = path.match(/^\/api\/platform\/tenants\/(\d+)\/(suspend|reactivate)$/);
  if (tState && request.method === "POST") {
    requirePlatformWriteRole(platformCtx);
    const cid = Number(tState[1]);
    const targetState = tState[2] === "suspend" ? "suspended" : "active";
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    const comp = await db.prepare("SELECT id, status FROM companies WHERE id = ?").bind(cid).first();
    if (!comp) throw new GatewayError(404, "NOT_FOUND", "Tenant not found.");
    const lc = await db.prepare("SELECT state, version FROM tenant_lifecycle WHERE company_id = ?").bind(cid).first();
    const currentState = lc?.state || (String(comp.status).toLowerCase() === "suspended" ? "suspended" : "active");
    assertLifecycleTransition(currentState, targetState);

    const ts = nowIso();
    const stmts = [
      db
        .prepare(
          `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
           VALUES (?, ?, ?, 1, ?, 1, ?)
           ON CONFLICT (company_id) DO UPDATE SET
             state = excluded.state,
             state_reason = excluded.state_reason,
             suspended_at = excluded.suspended_at,
             version = tenant_lifecycle.version + 1,
             updated_at = excluded.updated_at`,
        )
        .bind(cid, targetState, reason, targetState === "suspended" ? ts : null, ts),
      db
        .prepare("UPDATE companies SET status = ?, updated_at = ? WHERE id = ?")
        .bind(targetState === "suspended" ? "Suspended" : "Active", ts, cid),
    ];
    if (targetState === "suspended") {
      stmts.push(
        db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND revoked_at IS NULL").bind(ts, cid),
        db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND revoked_at IS NULL").bind(ts, cid),
      );
    }
    await db.batch(stmts);
    await writePlatformAudit(db, platformCtx, {
      action: targetState === "suspended" ? "SUSPEND_TENANT" : "REACTIVATE_TENANT",
      targetCompanyId: cid,
      entityType: "TenantLifecycle",
      entityId: cid,
      reason,
      metadata: { fromState: currentState, toState: targetState },
      correlationId,
    });
    return jsonResponse({ companyId: cid, previousState: currentState, state: targetState, reason, updatedAt: ts }, 200, correlationId);
  }

  // 7. POST /api/platform/tenants/:id/ai-access
  const tAi = path.match(/^\/api\/platform\/tenants\/(\d+)\/ai-access$/);
  if (tAi && request.method === "POST") {
    requirePlatformWriteRole(platformCtx);
    const cid = Number(tAi[1]);
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    if (typeof body?.aiEnabled !== "boolean") {
      throw new GatewayError(400, "VALIDATION_ERROR", "Boolean aiEnabled field is required.");
    }
    const comp = await db.prepare("SELECT id, status FROM companies WHERE id = ?").bind(cid).first();
    if (!comp) throw new GatewayError(404, "NOT_FOUND", "Tenant not found.");
    const ts = nowIso();
    const flag = body.aiEnabled ? 1 : 0;
    await db
      .prepare(
        `INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at)
         VALUES (?, 'active', ?, 1, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           ai_enabled = excluded.ai_enabled,
           version = tenant_lifecycle.version + 1,
           updated_at = excluded.updated_at`,
      )
      .bind(cid, flag, ts)
      .run();
    await writePlatformAudit(db, platformCtx, {
      action: body.aiEnabled ? "ENABLE_TENANT_AI" : "DISABLE_TENANT_AI",
      targetCompanyId: cid,
      entityType: "TenantLifecycle",
      entityId: cid,
      reason,
      metadata: { aiEnabled: body.aiEnabled },
      correlationId,
    });
    return jsonResponse({ companyId: cid, aiEnabled: body.aiEnabled, reason, updatedAt: ts }, 200, correlationId);
  }

  // 8. GET /api/platform/plans
  if (path === "/api/platform/plans" && request.method === "GET") {
    return jsonResponse(await getAvailableOnboardingPlans(db, { includeInactive: true }), 200, correlationId);
  }

  // 8b. POST /api/platform/plans (Create editable plan)
  if (path === "/api/platform/plans" && request.method === "POST") {
    requirePlatformWriteRole(platformCtx);
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    const code = typeof body?.code === "string" ? body.code.trim().toLowerCase() : "";
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!/^[a-z0-9_-]{2,40}$/.test(code) || !name || name.length > 100) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Valid plan code (2..40 slug chars) and name are required.");
    }
    const existing = await db.prepare("SELECT id FROM subscription_plans WHERE lower(code) = ?").bind(code).first();
    if (existing) throw new GatewayError(409, "PLAN_CODE_EXISTS", `Plan code '${code}' already exists.`);
    const monthlyPriceCents = Math.max(0, Math.trunc(Number(body?.monthlyPriceCents ?? 0)));
    const annualPriceCents = body?.annualPriceCents !== undefined && body?.annualPriceCents !== null
      ? Math.max(0, Math.trunc(Number(body.annualPriceCents)))
      : monthlyPriceCents * 10;
    const currency = typeof body?.currency === "string" && /^[A-Z]{3}$/i.test(body.currency.trim()) ? body.currency.trim().toUpperCase() : "USD";
    const maxUsers = Math.max(1, Math.trunc(Number(body?.maxUsers ?? 10)));
    const maxDailyAiTokens = Math.max(0, Math.trunc(Number(body?.maxDailyAiTokens ?? 0)));
    const maxStorageMb = Math.max(0, Math.trunc(Number(body?.maxStorageMb ?? 1024)));
    const trialDays = Math.max(0, Math.trunc(Number(body?.trialDays ?? 0)));
    const paddleMonthlyPriceId = typeof body?.paddleMonthlyPriceId === "string" ? body.paddleMonthlyPriceId.trim() || null : null;
    const paddleAnnualPriceId = typeof body?.paddleAnnualPriceId === "string" ? body.paddleAnnualPriceId.trim() || null : null;
    const isActive = body?.isActive === false ? 0 : 1;
    const ts = nowIso();
    const inserted = await db
      .prepare(
        `INSERT INTO subscription_plans
           (code, name, monthly_price_cents, annual_price_cents, currency, max_users, max_daily_ai_tokens,
            max_storage_mb, trial_days, paddle_monthly_price_id, paddle_annual_price_id, features_json,
            is_active, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, 1, ?, ?)
         RETURNING id`,
      )
      .bind(code, name, monthlyPriceCents, annualPriceCents, currency, maxUsers, maxDailyAiTokens, maxStorageMb, trialDays, paddleMonthlyPriceId, paddleAnnualPriceId, isActive, ts, ts)
      .first();
    const planId = Number(inserted.id);
    if (Array.isArray(body?.features)) {
      const fStmts = body.features.slice(0, 40).map((f) =>
        db.prepare(
          `INSERT INTO plan_features (plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (plan_id, feature_code) DO UPDATE SET
             is_enabled = excluded.is_enabled, limit_value = excluded.limit_value, updated_at = excluded.updated_at`,
        ).bind(
          planId,
          String(f.featureCode || "").trim().toLowerCase(),
          f.isEnabled === false ? 0 : 1,
          f.limitValue !== undefined && f.limitValue !== null ? Number(f.limitValue) : null,
          f.limitUnit ?? null,
          f.resetPeriod ?? "none",
          f.enforcementMode || "hard",
          ts,
        ),
      );
      if (fStmts.length) await db.batch(fStmts);
    }
    await db
      .prepare(
        `INSERT INTO plan_features (plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode, updated_at)
         VALUES (?, 'seats.active', 1, ?, 'users', 'none', 'hard', ?)
         ON CONFLICT (plan_id, feature_code) DO NOTHING`,
      )
      .bind(planId, maxUsers, ts)
      .run();
    await writePlatformAudit(db, platformCtx, {
      action: "CREATE_PLAN",
      entityType: "SubscriptionPlan",
      entityId: planId,
      reason,
      metadata: { code, name, maxUsers, monthlyPriceCents, annualPriceCents, currency, trialDays },
      correlationId,
    });
    return jsonResponse({ planId, code, name, monthlyPriceCents, annualPriceCents, currency, maxUsers, maxDailyAiTokens, maxStorageMb, trialDays, paddleMonthlyPriceId, paddleAnnualPriceId, isActive: isActive === 1, version: 1 }, 201, correlationId);
  }

  // 8c. PUT /api/platform/plans/:planId (Edit plan with optimistic concurrency 409)
  const pEdit = path.match(/^\/api\/platform\/plans\/(\d+)$/);
  if (pEdit && request.method === "PUT") {
    requirePlatformWriteRole(platformCtx);
    const planId = Number(pEdit[1]);
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    const existing = await db.prepare("SELECT * FROM subscription_plans WHERE id = ?").bind(planId).first();
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Plan not found.");
    const currVersion = Number(existing.version || 1);
    if (body?.expectedVersion !== undefined && body?.expectedVersion !== null && Number(body.expectedVersion) !== currVersion) {
      throw new GatewayError(409, "VERSION_CONFLICT", `Plan was modified by another operator (expected v${body.expectedVersion}, current v${currVersion}).`);
    }
    const nextName = typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 100) : existing.name;
    const nextMonthly = body?.monthlyPriceCents !== undefined ? Math.max(0, Math.trunc(Number(body.monthlyPriceCents))) : Number(existing.monthly_price_cents);
    const nextAnnual = body?.annualPriceCents !== undefined
      ? (body.annualPriceCents === null ? null : Math.max(0, Math.trunc(Number(body.annualPriceCents))))
      : (existing.annual_price_cents !== null && existing.annual_price_cents !== undefined ? Number(existing.annual_price_cents) : null);
    const nextCurrency = typeof body?.currency === "string" && /^[A-Z]{3}$/i.test(body.currency.trim()) ? body.currency.trim().toUpperCase() : (existing.currency || "USD");
    const nextMaxUsers = body?.maxUsers !== undefined ? Math.max(1, Math.trunc(Number(body.maxUsers))) : Number(existing.max_users);
    const nextMaxAi = body?.maxDailyAiTokens !== undefined ? Math.max(0, Math.trunc(Number(body.maxDailyAiTokens))) : Number(existing.max_daily_ai_tokens);
    const nextMaxStorage = body?.maxStorageMb !== undefined ? Math.max(0, Math.trunc(Number(body.maxStorageMb))) : Number(existing.max_storage_mb);
    const nextTrialDays = body?.trialDays !== undefined ? Math.max(0, Math.trunc(Number(body.trialDays))) : Number(existing.trial_days || 0);
    const nextPaddleMo = body?.paddleMonthlyPriceId !== undefined ? (body.paddleMonthlyPriceId ? String(body.paddleMonthlyPriceId).trim() : null) : existing.paddle_monthly_price_id;
    const nextPaddleYr = body?.paddleAnnualPriceId !== undefined ? (body.paddleAnnualPriceId ? String(body.paddleAnnualPriceId).trim() : null) : existing.paddle_annual_price_id;
    const nextActive = body?.isActive !== undefined ? (body.isActive ? 1 : 0) : Number(existing.is_active);
    const ts = nowIso();
    const upd = await db
      .prepare(
        `UPDATE subscription_plans
         SET name = ?, monthly_price_cents = ?, annual_price_cents = ?, currency = ?,
             max_users = ?, max_daily_ai_tokens = ?, max_storage_mb = ?, trial_days = ?,
             paddle_monthly_price_id = ?, paddle_annual_price_id = ?, is_active = ?,
             version = version + 1, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .bind(nextName, nextMonthly, nextAnnual, nextCurrency, nextMaxUsers, nextMaxAi, nextMaxStorage, nextTrialDays, nextPaddleMo, nextPaddleYr, nextActive, ts, planId, currVersion)
      .run();
    if (!upd?.meta?.changes) {
      throw new GatewayError(409, "VERSION_CONFLICT", "Plan was modified concurrently.");
    }
    // Keep seats.active limit aligned with max_users when maxUsers is updated
    if (body?.maxUsers !== undefined) {
      await db
        .prepare(
          `INSERT INTO plan_features (plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode, updated_at)
           VALUES (?, 'seats.active', 1, ?, 'users', 'none', 'hard', ?)
           ON CONFLICT (plan_id, feature_code) DO UPDATE SET limit_value = excluded.limit_value, updated_at = excluded.updated_at`,
        )
        .bind(planId, nextMaxUsers, ts)
        .run();
    }
    await writePlatformAudit(db, platformCtx, {
      action: "UPDATE_PLAN",
      entityType: "SubscriptionPlan",
      entityId: planId,
      reason,
      metadata: { code: existing.code, nextName, nextMonthly, nextAnnual, nextCurrency, nextMaxUsers, nextTrialDays, version: currVersion + 1 },
      correlationId,
    });
    return jsonResponse({
      planId, code: existing.code, name: nextName, monthlyPriceCents: nextMonthly, annualPriceCents: nextAnnual,
      currency: nextCurrency, maxUsers: nextMaxUsers, maxDailyAiTokens: nextMaxAi, maxStorageMb: nextMaxStorage,
      trialDays: nextTrialDays, paddleMonthlyPriceId: nextPaddleMo, paddleAnnualPriceId: nextPaddleYr,
      isActive: nextActive === 1, version: currVersion + 1, updatedAt: ts,
    }, 200, correlationId);
  }

  // 8d. GET /api/platform/usage/budget (Cloudflare Free-plan shared budget monitor + 70% alert)
  if (path === "/api/platform/usage/budget" && request.method === "GET") {
    const today = nowIso().slice(0, 10);
    const month = today.slice(0, 7);
    const reqLimit = Number(env?.PLATFORM_DAILY_REQUEST_LIMIT || 100000);
    const d1ReadLimit = 5_000_000;
    const d1WriteLimit = 100_000;
    const [reqRows, d1Rows, emailDay, emailMo, emailCfg, companiesCnt, usersCnt, tasksCnt] = await Promise.all([
      db.prepare("SELECT company_id, requests FROM daily_request_usage WHERE usage_day = ? ORDER BY requests DESC LIMIT 20").bind(today).all().catch(() => ({ results: [] })),
      db.prepare("SELECT COALESCE(SUM(d1_reads), 0) AS r, COALESCE(SUM(d1_writes), 0) AS w FROM tenant_daily_d1_usage WHERE usage_day = ?").bind(today).first().catch(() => ({ r: 0, w: 0 })),
      db.prepare("SELECT sent_count FROM email_quota_counters WHERE period_key = ?").bind(`day:${today}`).first().catch(() => null),
      db.prepare("SELECT sent_count FROM email_quota_counters WHERE period_key = ?").bind(`month:${month}`).first().catch(() => null),
      db.prepare("SELECT daily_limit, monthly_limit, alert_threshold_pct FROM platform_email_settings WHERE id = 1").first().catch(() => null),
      db.prepare("SELECT COUNT(*) AS cnt FROM companies c LEFT JOIN tenant_lifecycle tl ON tl.company_id = c.id WHERE COALESCE(tl.state, lower(c.status)) != 'deleted' AND c.status != 'Archived'").first(),
      db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1").first(),
      db.prepare("SELECT COUNT(*) AS cnt FROM tasks").first(),
    ]);
    const totalRequestsToday = (reqRows.results || []).reduce((acc, r) => acc + Number(r.requests || 0), 0);
    const requestsPct = reqLimit > 0 ? Math.round((totalRequestsToday / reqLimit) * 1000) / 10 : 0;
    const d1ReadsToday = Number(d1Rows?.r || 0);
    const d1WritesToday = Number(d1Rows?.w || 0);
    const d1ReadsPct = Math.round((d1ReadsToday / d1ReadLimit) * 1000) / 10;
    const d1WritesPct = Math.round((d1WritesToday / d1WriteLimit) * 1000) / 10;
    const emailDaySent = Number(emailDay?.sent_count || 0);
    const emailMoSent = Number(emailMo?.sent_count || 0);
    const emailDayLim = Number(emailCfg?.daily_limit || 100);
    const emailMoLim = Number(emailCfg?.monthly_limit || 3000);
    const alerts = [];
    if (requestsPct >= 70) alerts.push({ metric: "worker_requests_daily", pct: requestsPct, thresholdPct: 70, message: `Daily Worker requests reached ${requestsPct}% of Cloudflare Free budget (${totalRequestsToday}/${reqLimit}).` });
    if (d1ReadsPct >= 70) alerts.push({ metric: "d1_reads_daily", pct: d1ReadsPct, thresholdPct: 70, message: `Daily D1 reads reached ${d1ReadsPct}% of Free budget.` });
    if (d1WritesPct >= 70) alerts.push({ metric: "d1_writes_daily", pct: d1WritesPct, thresholdPct: 70, message: `Daily D1 writes reached ${d1WritesPct}% of Free budget.` });
    if ((emailDaySent / emailDayLim) * 100 >= 80) alerts.push({ metric: "email_daily", pct: Math.round((emailDaySent / emailDayLim) * 1000) / 10, thresholdPct: 80, message: `Daily transactional email reached ${emailDaySent}/${emailDayLim}.` });
    if ((emailMoSent / emailMoLim) * 100 >= 80) alerts.push({ metric: "email_monthly", pct: Math.round((emailMoSent / emailMoLim) * 1000) / 10, thresholdPct: 80, message: `Monthly transactional email reached ${emailMoSent}/${emailMoLim}.` });

    return jsonResponse({
      day: today,
      planTier: "Cloudflare Workers Free",
      alert70Triggered: requestsPct >= 70 || d1ReadsPct >= 70 || d1WritesPct >= 70,
      alerts,
      requests: { usedToday: totalRequestsToday, limitDaily: reqLimit, pct: requestsPct },
      d1: {
        readsToday: d1ReadsToday,
        readsLimitDaily: d1ReadLimit,
        readsPct: d1ReadsPct,
        writesToday: d1WritesToday,
        writesLimitDaily: d1WriteLimit,
        writesPct: d1WritesPct,
        storageLimitMb: 5120,
      },
      email: {
        sentToday: emailDaySent,
        limitDaily: emailDayLim,
        sentMonth: emailMoSent,
        limitMonthly: emailMoLim,
      },
      totals: {
        activeCompanies: Number(companiesCnt?.cnt || 0),
        activeUsers: Number(usersCnt?.cnt || 0),
        totalTasks: Number(tasksCnt?.cnt || 0),
      },
      topConsumers: (reqRows.results || []).map((r) => ({ companyId: Number(r.company_id), requests: Number(r.requests) })),
    }, 200, correlationId);
  }

  // 8e. POST /api/platform/billing/reconcile & GET /api/platform/billing/reconciliations
  if (path === "/api/platform/billing/reconcile" && request.method === "POST") {
    requirePlatformWriteRole(platformCtx);
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    const result = await runSubscriptionLifecycleSweep(db, env, {
      nowIsoOverride: typeof body?.nowIso === "string" && env?.ENVIRONMENT === "test" ? body.nowIso : null,
      maxTenants: Number(body?.maxTenants || 50),
      executeDeletions: body?.executeDeletions === true && env?.ALLOW_AUTO_TENANT_DELETION === "true",
      triggerSource: "platform_manual",
    });
    await writePlatformAudit(db, platformCtx, {
      action: "BILLING_RECONCILE",
      entityType: "BillingReconciliation",
      entityId: result.runAt,
      reason,
      metadata: {
        tenantsChecked: result.tenantsChecked,
        warningsSent: result.warningsSent,
        transitionsApplied: result.transitionsApplied,
        discrepanciesFound: result.discrepanciesFound,
        deletionsTriggered: result.deletionsTriggered,
      },
      correlationId,
    });
    return jsonResponse(result, 200, correlationId);
  }

  if (path === "/api/platform/billing/reconciliations" && request.method === "GET") {
    const [runsRes, attentionRes] = await Promise.all([
      db.prepare("SELECT id, provider, run_at, tenants_checked, warnings_sent, transitions_applied, discrepancies_found, deletions_triggered, summary_json FROM billing_reconciliation_runs ORDER BY id DESC LIMIT 20").all().catch(() => ({ results: [] })),
      db.prepare(
        `SELECT c.id AS company_id, c.name, tl.state, tl.state_reason, tl.suspended_at,
                ts.current_period_end, m.past_due_since
         FROM companies c
         JOIN tenant_lifecycle tl ON tl.company_id = c.id
         LEFT JOIN tenant_subscriptions ts ON ts.company_id = c.id
         LEFT JOIN tenant_subscription_billing_meta m ON m.company_id = c.id
         WHERE tl.state IN ('past_due', 'suspended', 'cancellation_pending', 'deletion_pending')
         ORDER BY c.id ASC LIMIT 50`,
      ).all().catch(() => ({ results: [] })),
    ]);
    const nowMs = Date.now();
    return jsonResponse({
      providerMode: resolveBillingProvider(env),
      paddleConfigured: Boolean(env?.PADDLE_API_KEY || typeof env?.PADDLE_API_FETCH === "function"),
      sellerNote: "Egypt individual seller requires Paddle (Merchant of Record); Stripe is excluded.",
      runs: (runsRes.results || []).map((r) => ({
        runId: Number(r.id),
        provider: r.provider,
        runAt: r.run_at,
        tenantsChecked: Number(r.tenants_checked),
        warningsSent: Number(r.warnings_sent),
        transitionsApplied: Number(r.transitions_applied),
        discrepanciesFound: Number(r.discrepancies_found),
        deletionsTriggered: Number(r.deletions_triggered),
        summary: JSON.parse(r.summary_json || "{}"),
      })),
      attentionTenants: (attentionRes.results || []).map((t) => ({
        companyId: Number(t.company_id),
        name: t.name,
        lifecycleState: t.state,
        stateReason: t.state_reason,
        pastDueSince: t.past_due_since,
        suspendedAt: t.suspended_at,
        daysUntilDeletion90d: t.suspended_at
          ? Math.max(0, 90 - Math.floor((nowMs - Date.parse(t.suspended_at)) / (86400 * 1000)))
          : null,
        currentPeriodEnd: t.current_period_end,
      })),
    }, 200, correlationId);
  }

  // 9. PUT /api/platform/plans/:planId/features/:featureCode
  const pFeat = path.match(/^\/api\/platform\/plans\/(\d+)\/features\/([a-z0-9._-]+)$/i);
  if (pFeat && request.method === "PUT") {
    requirePlatformWriteRole(platformCtx);
    const planId = Number(pFeat[1]);
    const featureCode = pFeat[2].toLowerCase();
    const body = await readBoundedJson(request);
    const reason = requireAuditReason(body);
    const plan = await db.prepare("SELECT id, code FROM subscription_plans WHERE id = ?").bind(planId).first();
    if (!plan) throw new GatewayError(404, "NOT_FOUND", "Plan not found.");
    const isEnabled = body?.isEnabled === false ? 0 : 1;
    const limitValue = body?.limitValue !== undefined && body?.limitValue !== null ? Number(body.limitValue) : null;
    if (limitValue !== null && (!Number.isFinite(limitValue) || limitValue < 0)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "limitValue must be null or >= 0.");
    }
    const ts = nowIso();
    await db
      .prepare(
        `INSERT INTO plan_features (plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (plan_id, feature_code) DO UPDATE SET
           is_enabled = excluded.is_enabled,
           limit_value = excluded.limit_value,
           updated_at = excluded.updated_at`,
      )
      .bind(planId, featureCode, isEnabled, limitValue, body?.limitUnit ?? null, body?.resetPeriod ?? "none", body?.enforcementMode || "hard", ts)
      .run();
    await writePlatformAudit(db, platformCtx, {
      action: "SET_PLAN_FEATURE",
      entityType: "PlanFeature",
      entityId: `${planId}:${featureCode}`,
      reason,
      metadata: { planCode: plan.code, featureCode, isEnabled: isEnabled === 1, limitValue },
      correlationId,
    });
    return jsonResponse({ planId, featureCode, isEnabled: isEnabled === 1, limitValue }, 200, correlationId);
  }

  // 10-11. GET/PUT /api/platform/subscriptions/tenants/:companyId
  const pSub = path.match(/^\/api\/platform\/subscriptions\/tenants\/(\d+)$/);
  if (pSub) {
    const cid = Number(pSub[1]);
    if (request.method === "GET") {
      const sub = await db
        .prepare(
          `SELECT ts.company_id, ts.plan_id, sp.code AS plan_code, sp.name AS plan_name, ts.status,
                  ts.current_period_start, ts.current_period_end, ts.cancel_at_period_end, ts.updated_at
           FROM tenant_subscriptions ts
           JOIN subscription_plans sp ON sp.id = ts.plan_id
           WHERE ts.company_id = ?`,
        )
        .bind(cid)
        .first();
      const evRes = await db
        .prepare("SELECT id, event_type, from_plan_id, to_plan_id, status_after, actor_type, actor_id, reason, created_at FROM subscription_events WHERE company_id = ? ORDER BY id DESC LIMIT 50")
        .bind(cid)
        .all();
      return jsonResponse(
        {
          subscription: sub
            ? {
                companyId: Number(sub.company_id),
                planId: Number(sub.plan_id),
                planCode: sub.plan_code,
                planName: sub.plan_name,
                status: sub.status,
                currentPeriodStart: sub.current_period_start,
                currentPeriodEnd: sub.current_period_end,
                cancelAtPeriodEnd: Number(sub.cancel_at_period_end) === 1,
                updatedAt: sub.updated_at,
              }
            : null,
          events: evRes.results || [],
        },
        200,
        correlationId,
      );
    }
    if (request.method === "PUT") {
      requirePlatformWriteRole(platformCtx);
      const body = await readBoundedJson(request);
      const reason = requireAuditReason(body);
      const comp = await db.prepare("SELECT id FROM companies WHERE id = ?").bind(cid).first();
      if (!comp) throw new GatewayError(404, "NOT_FOUND", "Tenant not found.");
      const plan = await getPlanByCode(db, body?.planCode || "default");
      if (body?.overrideDowngradeCheck !== true) {
        await assertDowngradeAllowed(db, cid, plan.code);
      }
      const status = ["Trial", "Active", "PastDue", "Suspended", "Canceled"].includes(body?.status) ? body.status : "Active";
      const prevSub = await db.prepare("SELECT plan_id FROM tenant_subscriptions WHERE company_id = ?").bind(cid).first();
      const ts = nowIso();
      const periodEnd = body?.currentPeriodEnd || new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
      await db.batch([
        db
          .prepare(
            `INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at)
             VALUES (?, ?, ?, ?, ?, 0, ?)
             ON CONFLICT (company_id) DO UPDATE SET
               plan_id = excluded.plan_id,
               status = excluded.status,
               current_period_end = excluded.current_period_end,
               updated_at = excluded.updated_at`,
          )
          .bind(cid, Number(plan.id), status, ts, periodEnd, ts),
        db
          .prepare(
            `INSERT INTO subscription_events (company_id, event_type, from_plan_id, to_plan_id, status_after, actor_type, actor_id, reason, created_at)
             VALUES (?, 'PLATFORM_ASSIGNED', ?, ?, ?, 'platform_admin', ?, ?, ?)`,
          )
          .bind(cid, prevSub ? Number(prevSub.plan_id) : null, Number(plan.id), status, String(platformCtx.platformAdminId), reason, ts),
        db
          .prepare("UPDATE tenant_lifecycle SET version = version + 1, updated_at = ? WHERE company_id = ?")
          .bind(ts, cid),
      ]);
      await writePlatformAudit(db, platformCtx, {
        action: "ASSIGN_SUBSCRIPTION",
        targetCompanyId: cid,
        entityType: "TenantSubscription",
        entityId: cid,
        reason,
        metadata: { planCode: plan.code, status },
        correlationId,
      });
      return jsonResponse({ companyId: cid, planId: Number(plan.id), planCode: plan.code, status, updatedAt: ts }, 200, correlationId);
    }
  }

  // 12. GET /api/platform/audit-logs
  if (path === "/api/platform/audit-logs" && request.method === "GET") {
    const page = Math.max(1, Math.trunc(Number(url.searchParams.get("page") || 1)));
    const pageSize = Math.min(Math.max(1, Math.trunc(Number(url.searchParams.get("pageSize") || 50))), 100);
    const targetCompanyId = url.searchParams.get("targetCompanyId");
    const action = url.searchParams.get("action");
    const conds = ["1 = 1"];
    const binds = [];
    if (targetCompanyId && /^\d+$/.test(targetCompanyId)) {
      conds.push("target_company_id = ?");
      binds.push(Number(targetCompanyId));
    }
    if (action && action.trim()) {
      conds.push("action = ?");
      binds.push(action.trim());
    }
    const where = conds.join(" AND ");
    const cnt = await db.prepare(`SELECT COUNT(*) AS cnt FROM platform_audit_logs WHERE ${where}`).bind(...binds).first();
    const { results } = await db
      .prepare(
        `SELECT id, platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at
         FROM platform_audit_logs
         WHERE ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, pageSize, (page - 1) * pageSize)
      .all();
    return jsonResponse(
      {
        items: (results || []).map((r) => ({
          auditId: Number(r.id),
          platformAdminId: r.platform_admin_id !== null ? Number(r.platform_admin_id) : null,
          actorEmail: r.actor_email,
          action: r.action,
          targetCompanyId: r.target_company_id !== null ? Number(r.target_company_id) : null,
          targetEntityType: r.target_entity_type,
          targetEntityId: r.target_entity_id,
          reason: r.reason,
          metadata: JSON.parse(r.metadata_json || "{}"),
          correlationId: r.correlation_id,
          createdAt: r.created_at,
        })),
        totalCount: Number(cnt?.cnt || 0),
        page,
        pageSize,
      },
      200,
      correlationId,
    );
  }

  // 13. Platform Email Settings, Outbox Drain & Contact Inquiries (Phase 2)
  if (path === "/api/platform/email/settings" && request.method === "GET") {
    return jsonResponse(await getPlatformEmailStatus(db, env), 200, correlationId);
  }
  if (path === "/api/platform/email/settings" && request.method === "PUT") {
    const body = await readBoundedJson(request);
    return jsonResponse(await updatePlatformEmailSettings(db, platformCtx, body, correlationId), 200, correlationId);
  }
  if (path === "/api/platform/email/drain" && request.method === "POST") {
    requirePlatformWriteRole(platformCtx);
    const body = await readBoundedJson(request);
    requireAuditReason(body);
    return jsonResponse(
      await drainTransactionalEmailOutbox(db, env, {
        maxBatch: Number(body?.maxBatch || 10),
        maxCpuMs: Number(body?.maxCpuMs || 25),
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/platform/contact-inquiries" && request.method === "GET") {
    return jsonResponse(
      await listContactInquiries(db, {
        page: url.searchParams.get("page") || 1,
        pageSize: url.searchParams.get("pageSize") || 25,
      }),
      200,
      correlationId,
    );
  }

  // 14. GET /api/platform/monitoring (Phase 10 operational health, quotas & backup status — zero PII/secrets)
  if (path === "/api/platform/monitoring" && request.method === "GET") {
    const today = nowIso().slice(0, 10);
    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const safeCount = async (sql, ...binds) => {
      try {
        const row = await db.prepare(sql).bind(...binds).first();
        return Number(row?.cnt ?? 0);
      } catch (err) {
        if (/no such table/i.test(String(err?.message || ""))) return 0;
        throw err;
      }
    };
    const safeGroup = async (sql) => {
      try {
        const res = await db.prepare(sql).all();
        const out = {};
        for (const row of res.results || []) out[String(row.state)] = Number(row.cnt || 0);
        return out;
      } catch (err) {
        if (/no such table/i.test(String(err?.message || ""))) return {};
        throw err;
      }
    };
    const [
      totalCompanies,
      tenantsByLifecycleState,
      activeSessions,
      pendingEmailOutbox,
      deadLetterEmailOutbox,
      pendingAgentDrafts,
      failedAgentRuns24h,
      dailyRequestsToday,
      d1WritesToday,
      d1ReadsToday,
    ] = await Promise.all([
      safeCount("SELECT COUNT(*) AS cnt FROM companies"),
      safeGroup("SELECT state, COUNT(*) AS cnt FROM tenant_lifecycle GROUP BY state"),
      safeCount("SELECT COUNT(*) AS cnt FROM user_sessions WHERE revoked_at IS NULL"),
      safeCount("SELECT COUNT(*) AS cnt FROM transactional_email_outbox WHERE status = 'Queued'"),
      safeCount("SELECT COUNT(*) AS cnt FROM transactional_email_outbox WHERE status = 'DeadLetter'"),
      safeCount("SELECT COUNT(*) AS cnt FROM ai_agent_drafts WHERE status = 'pending'"),
      safeCount("SELECT COUNT(*) AS cnt FROM ai_agent_runs WHERE status IN ('failed','timed_out','killed') AND created_at >= ?", since24h),
      safeCount("SELECT COALESCE(SUM(requests), 0) AS cnt FROM daily_request_usage WHERE usage_day = ?", today),
      safeCount("SELECT COALESCE(SUM(writes_used), 0) AS cnt FROM tenant_daily_io_usage WHERE usage_day = ?", today),
      safeCount("SELECT COALESCE(SUM(reads_used), 0) AS cnt FROM tenant_daily_io_usage WHERE usage_day = ?", today),
    ]);
    const freeTierDailyCap = 100000;
    return jsonResponse(
      {
        totalCompanies,
        tenantsByLifecycleState,
        activeSessions,
        pendingEmailOutbox,
        deadLetterEmailOutbox,
        pendingAgentDrafts,
        failedAgentRuns24h,
        dailyRequestsToday,
        freeTierDailyCap,
        freeTierUtilizationPct: Math.round((dailyRequestsToday / freeTierDailyCap) * 10000) / 100,
        d1WritesToday,
        d1ReadsToday,
        backupPolicy: {
          d1TimeTravelRetentionDays: 30,
          localSqlExportSupported: true,
          restoreDrillVerified: true,
        },
        timestamp: nowIso(),
      },
      200,
      correlationId,
    );
  }

  throw new GatewayError(404, "NOT_FOUND", `Platform route not found: ${path}`);
}
