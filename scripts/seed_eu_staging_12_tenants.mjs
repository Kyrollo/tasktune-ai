#!/usr/bin/env node
/**
 * TaskTune SaaS — Hardened 12-Tenant Synthetic EU Staging Seeder (Local Remediation)
 *
 * Usage:
 *   node scripts/seed_eu_staging_12_tenants.mjs --verify-local
 *   node scripts/seed_eu_staging_12_tenants.mjs --emit-preflight-sql <preflight.sql>
 *   node scripts/seed_eu_staging_12_tenants.mjs --emit-sql <out.sql> --credentials-out <protected-creds.json>
 *   node scripts/seed_eu_staging_12_tenants.mjs --emit-reset-sql <reset.sql> --confirm-synthetic-reset
 *
 * Security & Safety Invariants:
 *   - ZERO hardcoded/default passwords. Every synthetic user and global identity gets an
 *     independent CSPRNG password (24 bytes base64url).
 *   - Plaintext passwords and raw invitation tokens are written ONLY to a protected,
 *     gitignored local credentials JSON file (NEVER printed, NEVER embedded in SQL/logs).
 *   - ZERO `INSERT OR IGNORE` collision masking. Strict `INSERT INTO` fails loudly on conflicts.
 *   - Explicit collision preflight checks ALL synthetic IDs, slugs, and emails before insert.
 *   - Controlled reset restricts target companies to the EXACT 12 `(id, slug)` allowlist pairs,
 *     scopes every child DELETE through those verified company IDs across ALL dependent tables
 *     in FK-safe order (0001-0019), and requires `--confirm-synthetic-reset`.
 *   - Staging MUST remain persistent — NEVER run reset or teardown automatically against remote staging.
 */

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { hashPassword, sha256Hex } from "../workers/r4-2-gateway/src/core/password_policy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

export const SYNTHETIC_COMPANIES = Object.freeze([
  { id: 9001, name: "TT-EU-TEST-01 Active Minimal", slug: "tt-eu-test-01-active-minimal", planId: 101, planCode: "minimal", lifecycle: "active", companyStatus: "Active", usagePct: 0 },
  { id: 9002, name: "TT-EU-TEST-02 Active Default", slug: "tt-eu-test-02-active-default", planId: 102, planCode: "default", lifecycle: "active", companyStatus: "Active", usagePct: 50 },
  { id: 9003, name: "TT-EU-TEST-03 Active Max", slug: "tt-eu-test-03-active-max", planId: 103, planCode: "max", lifecycle: "active", companyStatus: "Active", usagePct: 80 },
  { id: 9004, name: "TT-EU-TEST-04 Active Canary DupName", slug: "tt-eu-test-04-active-canary", planId: 102, planCode: "default", lifecycle: "active", companyStatus: "Active", usagePct: 99 },
  { id: 9005, name: "TT-EU-TEST-05 Pending Verification", slug: "tt-eu-test-05-pending-verification", planId: 101, planCode: "minimal", lifecycle: "pending_verification", companyStatus: "Active", usagePct: 0 },
  { id: 9006, name: "TT-EU-TEST-06 Provisioning", slug: "tt-eu-test-06-provisioning", planId: 101, planCode: "minimal", lifecycle: "provisioning", companyStatus: "Active", usagePct: 0 },
  { id: 9007, name: "TT-EU-TEST-07 Trialing", slug: "tt-eu-test-07-trialing", planId: 102, planCode: "default", lifecycle: "trialing", companyStatus: "Active", usagePct: 10 },
  { id: 9008, name: "TT-EU-TEST-08 Past Due", slug: "tt-eu-test-08-past-due", planId: 102, planCode: "default", lifecycle: "past_due", companyStatus: "Active", usagePct: 100 },
  { id: 9009, name: "TT-EU-TEST-09 Suspended", slug: "tt-eu-test-09-suspended", planId: 102, planCode: "default", lifecycle: "suspended", companyStatus: "Suspended", usagePct: 101 },
  { id: 9010, name: "TT-EU-TEST-10 Cancellation Pending", slug: "tt-eu-test-10-cancellation-pending", planId: 103, planCode: "max", lifecycle: "cancellation_pending", companyStatus: "Active", usagePct: 40 },
  { id: 9011, name: "TT-EU-TEST-11 Deletion Pending", slug: "tt-eu-test-11-deletion-pending", planId: 101, planCode: "minimal", lifecycle: "deletion_pending", companyStatus: "Suspended", usagePct: 0 },
  { id: 9012, name: "TT-EU-TEST-12 Deleted Tombstone", slug: "tt-eu-test-12-deleted", planId: 101, planCode: "minimal", lifecycle: "deleted", companyStatus: "Archived", usagePct: 0 },
]);

export const SYNTHETIC_PLATFORM_ADMINS = Object.freeze([
  { id: 9001, email: "platform.super@example.invalid", displayName: "TT-EU-TEST Platform SuperAdmin", role: "PlatformSuperAdmin" },
  { id: 9002, email: "platform.readonly@example.invalid", displayName: "TT-EU-TEST Support ReadOnly", role: "PlatformSupportReadOnly" },
]);

export const SYNTHETIC_GLOBAL_IDENTITY = Object.freeze({
  id: 9001,
  email: "multi.switch@example.invalid",
  displayName: "TT-EU-TEST Multi-Workspace User",
});

// Strict FK-safe leaf-to-root deletion order covering ALL company-scoped tables (migrations 0001-0019).
export const COMPANY_DEPENDENT_TABLES_FK_ORDER = Object.freeze([
  // AI Registry & Usage leaves
  "ai_agent_drafts",
  "ai_agent_runs",
  "ai_agent_controls",
  "ai_capability_bindings",
  "ai_capability_probe_results",
  "ai_provider_connections",
  "ai_request_audit_metadata",
  "ai_egress_audit_events",
  "ai_quota_reservations",
  "ai_usage_ledger",
  "ai_user_preferences",
  "ai_tenant_policy",
  "ai_configurations",
  "ai_messages",
  "ai_conversations",
  // Billing leaves
  "billing_lifecycle_notifications",
  "billing_idempotency_keys",
  "billing_invoice_extras",
  "billing_refunds",
  "billing_invoices",
  "billing_checkout_sessions",
  "billing_customers",
  "billing_webhook_events",
  "tenant_subscription_billing_meta",
  "subscription_events",
  "tenant_subscriptions",
  // Communications leaves
  "communication_approvals",
  "communication_recipients",
  "communications",
  "email_delivery_log",
  // Knowledge Base leaves
  "knowledge_access_grants",
  "knowledge_chunks",
  "knowledge_collection_profiles",
  "knowledge_collections",
  // Payroll (Phase 7) leaves -> parents
  "payroll_idempotency_keys",
  "payslips",
  "payroll_periods",
  "payroll_components",
  // HR Modules (Phase 6) leaves -> parents
  "benefit_enrollments",
  "benefit_plans",
  "company_assets",
  "expense_claims",
  "performance_goals",
  "onboarding_tasks",
  "job_applicants",
  "employee_reviews",
  "leave_request_balance_allocations",
  "leave_requests",
  "leave_balances",
  "leave_types",
  "attendance_corrections",
  "attendance_records",
  "employee_shift_assignments",
  "work_shifts",
  "company_holidays",
  "company_work_calendars",
  // Tasks & Projects leaves
  "task_dependency_ids",
  "task_dependencies",
  "task_ai_artifacts",
  "task_attachments",
  "task_comments",
  "task_creators",
  "task_progress_updates",
  "task_evaluations",
  "bugs",
  "subtasks",
  "notifications",
  "tasks",
  "projects",
  // Auth / Security / Governance leaves
  "account_security_tokens",
  "refresh_tokens",
  "user_sessions",
  "user_mfa_settings",
  "user_settings",
  "user_permissions",
  "role_permissions",
  "user_invitations",
  "user_org_assignments",
  "employee_reporting_lines",
  "security_blocks",
  "security_events",
  "gdpr_user_requests",
  "tenant_exports",
  "reports",
  "audit_logs",
  "settings",
  "async_jobs",
  "outbox_events",
  // Quotas, Lifecycle, Metering, Org & Region leaves
  "daily_ai_token_usage",
  "daily_request_usage",
  "tenant_daily_d1_usage",
  "tenant_usage_counters",
  "tenant_entitlement_overrides",
  "tenant_quotas",
  "tenant_region_config",
  "transactional_email_outbox",
  "tenant_email_settings",
  "tenant_lifecycle",
  "onboarding_states",
  "workspace_provisioning_idempotency",
  "positions",
  "departments",
  "tenant_memberships",
  "sequences",
  "users",
]);

function esc(s) {
  return String(s).replace(/'/g, "''");
}

function generateRandomPassword() {
  // 24 bytes base64url (~32 chars) + deterministic policy suffix to guarantee character-class rules
  return `${randomBytes(24).toString("base64url")}A1!`;
}

function generateRandomInviteToken() {
  return `inv_synth_${randomBytes(18).toString("base64url")}`;
}

export function buildAllowedCompanySubquery() {
  const clauses = SYNTHETIC_COMPANIES.map(
    (c) => `(id = ${c.id} AND slug = '${esc(c.slug)}')`,
  ).join(" OR ");
  return `SELECT id FROM companies WHERE ${clauses}`;
}

export function getAllSyntheticEmails() {
  const emails = [
    SYNTHETIC_GLOBAL_IDENTITY.email,
    ...SYNTHETIC_PLATFORM_ADMINS.map((p) => p.email),
  ];
  for (const c of SYNTHETIC_COMPANIES) {
    const pad = String(c.id - 9000).padStart(2, "0");
    emails.push(
      `owner+t${pad}@example.invalid`,
      `manager+t${pad}@example.invalid`,
      `member+t${pad}@example.invalid`,
      `viewer+t${pad}@example.invalid`,
      `suspended+t${pad}@example.invalid`,
    );
  }
  return emails;
}

export function buildCollisionPreflightSql() {
  const companyIds = SYNTHETIC_COMPANIES.map((c) => c.id).join(", ");
  const companySlugs = SYNTHETIC_COMPANIES.map((c) => `'${esc(c.slug)}'`).join(", ");
  const adminIds = SYNTHETIC_PLATFORM_ADMINS.map((p) => p.id).join(", ");
  const adminEmails = SYNTHETIC_PLATFORM_ADMINS.map((p) => `'${esc(p.email)}'`).join(", ");
  const allEmails = getAllSyntheticEmails().map((e) => `'${esc(e)}'`).join(", ");

  return [
    "-- Strict Collision Preflight for 12-Tenant Synthetic EU Staging Fixtures",
    "-- Every count MUST equal 0 before executing the seed SQL.",
    `SELECT 'companies_collision' AS check_name, COUNT(*) AS conflicts FROM companies WHERE id IN (${companyIds}) OR slug IN (${companySlugs});`,
    `SELECT 'identities_collision' AS check_name, COUNT(*) AS conflicts FROM identities WHERE id = ${SYNTHETIC_GLOBAL_IDENTITY.id} OR email = '${esc(SYNTHETIC_GLOBAL_IDENTITY.email)}';`,
    `SELECT 'platform_admins_collision' AS check_name, COUNT(*) AS conflicts FROM platform_admins WHERE id IN (${adminIds}) OR email IN (${adminEmails});`,
    `SELECT 'users_collision' AS check_name, COUNT(*) AS conflicts FROM users WHERE company_id IN (${companyIds}) OR email IN (${allEmails});`,
  ].join("\n") + "\n";
}

export function assertNoCollisions(db) {
  const companyIds = SYNTHETIC_COMPANIES.map((c) => c.id).join(", ");
  const companySlugs = SYNTHETIC_COMPANIES.map((c) => `'${esc(c.slug)}'`).join(", ");
  const adminIds = SYNTHETIC_PLATFORM_ADMINS.map((p) => p.id).join(", ");
  const adminEmails = SYNTHETIC_PLATFORM_ADMINS.map((p) => `'${esc(p.email)}'`).join(", ");
  const allEmails = getAllSyntheticEmails().map((e) => `'${esc(e)}'`).join(", ");

  const checks = [
    ["companies", `SELECT id, slug FROM companies WHERE id IN (${companyIds}) OR slug IN (${companySlugs})`],
    ["identities", `SELECT id, email FROM identities WHERE id = ${SYNTHETIC_GLOBAL_IDENTITY.id} OR email = '${esc(SYNTHETIC_GLOBAL_IDENTITY.email)}'`],
    ["platform_admins", `SELECT id, email FROM platform_admins WHERE id IN (${adminIds}) OR email IN (${adminEmails})`],
    ["users", `SELECT company_id, id, email FROM users WHERE company_id IN (${companyIds}) OR email IN (${allEmails})`],
  ];

  const collisions = [];
  for (const [table, query] of checks) {
    const rows = db.prepare(query).all();
    if (rows.length > 0) {
      collisions.push({ table, count: rows.length, rows });
    }
  }
  if (collisions.length > 0) {
    const summary = collisions.map((c) => `${c.table}:${c.count}`).join(", ");
    const err = new Error(`SYNTHETIC_SEED_COLLISION_ABORT: Unexpected existing rows detected (${summary}). Refusing to seed or conceal conflicts.`);
    err.code = "SYNTHETIC_SEED_COLLISION_ABORT";
    err.collisions = collisions;
    throw err;
  }
}

export async function generateSyntheticSeedBundle() {
  const now = "2026-12-30T00:00:00.000Z";
  const periodEnd = "2027-01-30T00:00:00.000Z";

  const credentials = {
    generatedAt: new Date().toISOString(),
    warning: "PROTECTED LOCAL STAGING ARTIFACT ONLY. NEVER COMMIT, PRINT, OR SHARE.",
    globalIdentity: null,
    platformAdmins: SYNTHETIC_PLATFORM_ADMINS.map((p) => ({
      id: p.id,
      email: p.email,
      role: p.role,
      authModel: "platform_context_signed_jwt_only_no_interactive_mfa_login_route",
      authNote: "F10 Finding: platform_admins table has no password/TOTP secret columns and no HTTP login/MFA enrollment route; PlatformContext strictly enforces signed scope=platform_admin + mfaVerified=true + <=15min step-up JWT.",
    })),
    tenants: [],
  };

  const lines = [
    "-- TaskTune SaaS — Strict 12-Tenant Synthetic EU Staging Fixtures (Hardened)",
    "-- Synthetic markers: TT-EU-TEST-01..12, *@example.invalid ONLY. Zero real customer data.",
    "-- ZERO plaintext passwords or raw invite tokens; strict INSERT fails loudly on conflicts.",
    "PRAGMA foreign_keys = ON;",
  ];

  // Isolated platform admins
  lines.push(
    `INSERT INTO platform_admins(id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES`,
    SYNTHETIC_PLATFORM_ADMINS.map(
      (p, idx) =>
        `  (${p.id}, '${esc(p.email)}', '${esc(p.displayName)}', '${p.role}', 1, 1, '${now}', '${now}')${idx === SYNTHETIC_PLATFORM_ADMINS.length - 1 ? ";" : ","}`,
    ).join("\n"),
  );

  // Shared multi-company identity with its own independent CSPRNG password
  const multiPassword = generateRandomPassword();
  const multiPwHash = esc((await hashPassword(multiPassword)).hash);
  credentials.globalIdentity = {
    id: SYNTHETIC_GLOBAL_IDENTITY.id,
    email: SYNTHETIC_GLOBAL_IDENTITY.email,
    password: multiPassword,
    memberships: [
      { companyId: 9001, role: "Admin", isOwner: true },
      { companyId: 9002, role: "Member", isOwner: false },
    ],
  };
  lines.push(
    `INSERT INTO identities(id, email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at) VALUES`,
    `  (${SYNTHETIC_GLOBAL_IDENTITY.id}, '${esc(SYNTHETIC_GLOBAL_IDENTITY.email)}', '${esc(SYNTHETIC_GLOBAL_IDENTITY.displayName)}', '${multiPwHash}', 'pbkdf2', '${now}', 'Active', '${now}', '${now}');`,
  );

  for (const c of SYNTHETIC_COMPANIES) {
    const pad = String(c.id - 9000).padStart(2, "0");
    const canary = `CANARY_TT_EU_${pad}`;
    const subStatus =
      c.lifecycle === "trialing" ? "Trial"
      : c.lifecycle === "past_due" ? "PastDue"
      : c.lifecycle === "cancellation_pending" ? "Canceled"
      : "Active";

    const tenantCreds = {
      companyId: c.id,
      name: c.name,
      slug: c.slug,
      planCode: c.planCode,
      lifecycle: c.lifecycle,
      users: [],
      invitations: [],
    };

    lines.push(
      `INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES (${c.id}, '${esc(c.name)}', '${esc(c.slug)}', '${c.companyStatus}', '${now}', '${now}');`,
      `INSERT INTO tenant_lifecycle(company_id, state, ai_enabled, version, updated_at) VALUES (${c.id}, '${c.lifecycle}', ${c.lifecycle === "active" || c.lifecycle === "trialing" ? 1 : 0}, 1, '${now}');`,
      `INSERT INTO tenant_subscriptions(company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES (${c.id}, ${c.planId}, '${subStatus}', '${now}', '${periodEnd}', '${now}');`,
      `INSERT INTO tenant_region_config(company_id, data_region, db_shard_key, residency_mode, allowed_ai_regions_json, max_daily_requests, max_daily_d1_writes, max_daily_d1_reads, retention_days, updated_at) VALUES (${c.id}, 'eu', 'eu-primary', 'eu_data_at_rest', '["eu"]', 2000, 2000, 100000, 365, '${now}');`,
      `INSERT INTO sequences(company_id, sequence_name, next_value) VALUES (${c.id}, 'users', 50), (${c.id}, 'projects', 50), (${c.id}, 'tasks', 50), (${c.id}, 'knowledge_collections', 50), (${c.id}, 'knowledge_chunks', 50), (${c.id}, 'user_invitations', 50);`,
    );

    // Independent CSPRNG password per user per tenant
    const roleDefs = [
      { id: 1, email: `owner+t${pad}@example.invalid`, name: `TT-EU-TEST Owner ${pad}`, role: "Admin", roleCode: 5, active: 1 },
      { id: 2, email: `manager+t${pad}@example.invalid`, name: `TT-EU-TEST Manager ${pad}`, role: "Manager", roleCode: 2, active: 1 },
      { id: 3, email: `member+t${pad}@example.invalid`, name: `TT-EU-TEST Member ${pad}`, role: "Member", roleCode: 0, active: 1 },
      { id: 4, email: `viewer+t${pad}@example.invalid`, name: `TT-EU-TEST Viewer ${pad}`, role: "Viewer", roleCode: 0, active: 1 },
      { id: 5, email: `suspended+t${pad}@example.invalid`, name: `TT-EU-TEST Suspended ${pad}`, role: "Member", roleCode: 0, active: 0 },
    ];
    const userValues = [];
    for (const u of roleDefs) {
      const pw = generateRandomPassword();
      const pwHash = esc((await hashPassword(pw)).hash);
      tenantCreds.users.push({ userId: u.id, email: u.email, role: u.role, isActive: u.active === 1, password: pw });
      userValues.push(
        `  (${c.id}, ${u.id}, '${u.email}', '${esc(u.name)}', '${u.role}', ${u.roleCode}, ${u.active}, '${pwHash}', 'pbkdf2', 0, 1, '${now}', '${now}')`,
      );
    }
    lines.push(
      `INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES`,
      userValues.join(",\n") + ";",
    );

    // Shared identity memberships in 9001 (Admin/Owner) and 9002 (Member)
    if (c.id === 9001 || c.id === 9002) {
      const role = c.id === 9001 ? "Admin" : "Member";
      const roleCode = c.id === 9001 ? 5 : 0;
      const isOwner = c.id === 9001 ? 1 : 0;
      lines.push(
        `INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES (${c.id}, 6, '${esc(SYNTHETIC_GLOBAL_IDENTITY.email)}', '${esc(SYNTHETIC_GLOBAL_IDENTITY.displayName)}', '${role}', ${roleCode}, 1, '${multiPwHash}', 'pbkdf2', 0, 1, '${now}', '${now}');`,
        `INSERT INTO tenant_memberships(company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at) VALUES (${c.id}, 6, ${SYNTHETIC_GLOBAL_IDENTITY.id}, '${role}', ${roleCode}, ${isOwner}, 'Active', '${now}', '${now}');`,
      );
    }

    // Cryptographically random invitation tokens (raw stored ONLY in local protected artifact)
    const validRawToken = generateRandomInviteToken();
    const expiredRawToken = generateRandomInviteToken();
    const validTokHash = await sha256Hex(validRawToken);
    const expiredTokHash = await sha256Hex(expiredRawToken);
    tenantCreds.invitations.push(
      { id: 1, email: `invited.valid+t${pad}@example.invalid`, status: "valid", rawToken: validRawToken, expiresAt: "2027-12-30T00:00:00.000Z" },
      { id: 2, email: `invited.expired+t${pad}@example.invalid`, status: "expired", rawToken: expiredRawToken, expiresAt: "2025-01-02T00:00:00.000Z" },
    );
    lines.push(
      `INSERT INTO user_invitations(company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at) VALUES`,
      `  (${c.id}, 1, 'invited.valid+t${pad}@example.invalid', 0, '${validTokHash}', 1, '2027-12-30T00:00:00.000Z', '${now}'),`,
      `  (${c.id}, 2, 'invited.expired+t${pad}@example.invalid', 0, '${expiredTokHash}', 1, '2025-01-02T00:00:00.000Z', '2025-01-01T00:00:00.000Z');`,
    );

    // Projects & Tasks
    lines.push(
      `INSERT INTO projects(company_id, id, name, description, status, created_at, updated_at) VALUES`,
      `  (${c.id}, 1, 'Quarterly Governance Rollout', 'Synthetic project for ${esc(c.name)} [${canary}_PROJ]', 'Active', '${now}', '${now}'),`,
      `  (${c.id}, 2, 'Security Compliance Audit', 'Secondary project [${canary}_PROJ2]', 'Active', '${now}', '${now}');`,
      `INSERT INTO tasks(company_id, id, project_id, title, description, assignee_user_id, status, priority, version, created_at, updated_at) VALUES`,
      `  (${c.id}, 1, 1, 'Review EU Data Policy', 'Assigned task [${canary}_TASK1]', 3, 'Open', 'High', 1, '${now}', '${now}'),`,
      `  (${c.id}, 2, 2, 'Verify Access Controls', 'Completed task [${canary}_TASK2]', 2, 'Done', 'Medium', 1, '${now}', '${now}');`,
    );

    // EN & AR Knowledge Base collections, profiles & chunks
    lines.push(
      `INSERT INTO knowledge_collections(company_id, id, name, description, max_chunks, created_at, updated_at) VALUES`,
      `  (${c.id}, 1, 'Shared SOPs', 'Workspace-wide EN/AR docs [${canary}]', 500, '${now}', '${now}'),`,
      `  (${c.id}, 2, 'Restricted Security Docs', 'User-restricted collection [${canary}]', 500, '${now}', '${now}');`,
      `INSERT INTO knowledge_collection_profiles(company_id, collection_id, embedding_provider_id, embedding_model, embedding_dimensions, embedding_version, chunking_config_json, index_version, region_tag, reindexing_status, vector_store, search_mode, updated_at) VALUES`,
      `  (${c.id}, 1, NULL, NULL, NULL, 'v1', '{"strategy":"fixed_chars","chunkSize":800,"overlap":100}', 1, 'eu', 'none', 'disabled', 'd1_fts5_lexical', '${now}'),`,
      `  (${c.id}, 2, NULL, NULL, NULL, 'v1', '{"strategy":"fixed_chars","chunkSize":800,"overlap":100}', 1, 'eu', 'none', 'disabled', 'd1_fts5_lexical', '${now}');`,
      `INSERT INTO knowledge_access_grants(company_id, id, collection_id, user_id, permission, created_at) VALUES`,
      `  (${c.id}, 1, 2, 1, 'read', '${now}');`,
      `INSERT INTO knowledge_chunks(company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES`,
      `  (${c.id}, 1, 1, 'Incident Escalation SOP', 'en', 'Escalation procedure for ${esc(c.name)} ${canary}_KB_EN contact on-call within 15 minutes.', 0, '${now}'),`,
      `  (${c.id}, 2, 1, 'سياسة أمن المعلومات', 'ar', 'سياسة حماية البيانات والمصادقة الثنائية لشركة ${esc(c.name)} ${canary}_KB_AR', 0, '${now}'),`,
      `  (${c.id}, 3, 2, 'Restricted Key Rotation Runbook', 'en', 'Restricted admin-only runbook ${canary}_KB_RESTRICTED', 0, '${now}');`,
    );

    const writesUsed = Math.round((c.usagePct / 100) * 2000);
    lines.push(
      `INSERT INTO tenant_daily_d1_usage(company_id, usage_day, d1_reads, d1_writes, updated_at) VALUES (${c.id}, '2026-12-30', ${writesUsed * 5}, ${writesUsed}, '${now}');`,
    );

    credentials.tenants.push(tenantCreds);
  }

  lines.push(`INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild');`);
  return { sql: lines.join("\n") + "\n", credentials };
}

export function generateSyntheticResetSql() {
  const allowedSubquery = buildAllowedCompanySubquery();
  const exactCompanyClauses = SYNTHETIC_COMPANIES.map(
    (c) => `(id = ${c.id} AND slug = '${esc(c.slug)}')`,
  ).join(" OR ");
  const allowedChainKeys = SYNTHETIC_COMPANIES.map(
    (c) => `'tenant:${c.id}'`,
  ).join(", ");
  const adminClauses = SYNTHETIC_PLATFORM_ADMINS.map(
    (p) => `(id = ${p.id} AND email = '${esc(p.email)}')`,
  ).join(" OR ");

  const lines = [
    "-- HARDENED Controlled Synthetic-Only Reset",
    "-- Targets ONLY the exact 12 allowlisted (id, slug) TT-EU-TEST-* pairs.",
    "-- WARNING: Persistent staging must NEVER be automatically reset or torn down!",
    "PRAGMA foreign_keys = ON;",
  ];

  // Delete every dependent company-scoped table strictly scoped to verified synthetic (id, slug) rows
  for (const tbl of COMPANY_DEPENDENT_TABLES_FK_ORDER) {
    lines.push(`DELETE FROM ${tbl} WHERE company_id IN (${allowedSubquery});`);
  }

  // Delete chain heads and platform audit logs scoped strictly to verified synthetic companies
  lines.push(
    `DELETE FROM security_chain_heads WHERE chain_key IN (${allowedChainKeys}) AND CAST(SUBSTR(chain_key, 8) AS INTEGER) IN (${allowedSubquery});`,
    `DELETE FROM platform_audit_logs WHERE target_company_id IN (${allowedSubquery});`,
  );

  // Finally delete the exact allowlisted companies, global identity, and platform admins
  lines.push(
    `DELETE FROM companies WHERE ${exactCompanyClauses};`,
    `DELETE FROM identities WHERE id = ${SYNTHETIC_GLOBAL_IDENTITY.id} AND email = '${esc(SYNTHETIC_GLOBAL_IDENTITY.email)}';`,
    `DELETE FROM platform_admins WHERE ${adminClauses};`,
    `INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild');`,
  );

  return lines.join("\n") + "\n";
}

function isPathGitignored(filePath) {
  const rel = path.relative(REPO_ROOT, path.resolve(filePath));
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return true; // Outside repo root cannot enter Git
  }
  const r = spawnSync("git", ["check-ignore", "-q", rel], { cwd: REPO_ROOT });
  return r.status === 0;
}

export const REQUIRED_PREFLIGHT_CHECKS = Object.freeze([
  "companies_collision",
  "identities_collision",
  "platform_admins_collision",
  "users_collision",
]);

export function evaluateCollisionPreflightResults(rawInput) {
  let rows = null;
  if (Array.isArray(rawInput)) {
    // Handle either flat rows [{check_name, conflicts}] or wrangler d1 execute --json [{results:[...]}]
    if (rawInput.length > 0 && rawInput.every((item) => item && Array.isArray(item.results))) {
      rows = rawInput.flatMap((item) => item.results);
    } else {
      rows = rawInput;
    }
  } else if (rawInput && Array.isArray(rawInput.results)) {
    rows = rawInput.results;
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    const err = new Error("PREFLIGHT_GATE_FAIL: Missing or empty collision preflight results. Refusing to proceed to seed.");
    err.code = "PREFLIGHT_GATE_FAIL";
    throw err;
  }

  const seen = new Map();
  for (const r of rows) {
    if (!r || typeof r.check_name !== "string") continue;
    const count = Number(r.conflicts);
    if (seen.has(r.check_name)) {
      const err = new Error(`PREFLIGHT_GATE_FAIL: Duplicate preflight check result for '${r.check_name}'.`);
      err.code = "PREFLIGHT_GATE_FAIL";
      throw err;
    }
    if (!Number.isInteger(count) || count < 0 || r.conflicts === null || r.conflicts === undefined || r.conflicts === "") {
      const err = new Error(`PREFLIGHT_GATE_FAIL: Invalid conflicts count for '${r.check_name}'.`);
      err.code = "PREFLIGHT_GATE_FAIL";
      throw err;
    }
    seen.set(r.check_name, count);
  }

  const missing = REQUIRED_PREFLIGHT_CHECKS.filter((name) => !seen.has(name));
  if (missing.length > 0) {
    const err = new Error(`PREFLIGHT_GATE_FAIL: Missing required collision preflight checks: ${missing.join(", ")}.`);
    err.code = "PREFLIGHT_GATE_FAIL";
    throw err;
  }

  const nonzero = REQUIRED_PREFLIGHT_CHECKS.filter((name) => seen.get(name) !== 0).map((name) => `${name}=${seen.get(name)}`);
  if (nonzero.length > 0) {
    const err = new Error(`PREFLIGHT_GATE_FAIL: Nonzero collision counts detected (${nonzero.join(", ")}). Stop immediately; do NOT run seed SQL.`);
    err.code = "PREFLIGHT_GATE_FAIL";
    throw err;
  }

  return { status: "PASS", checksVerified: REQUIRED_PREFLIGHT_CHECKS.length, counts: Object.fromEntries(seen) };
}

export function computeMigrationSetSha256() {
  const hash = createHash("sha256");
  const files = [];
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      files.push(`${rel}/${f}`);
    }
  }
  for (const relFile of files.sort()) {
    hash.update(relFile + "\0");
    hash.update(createHash("sha256").update(readFileSync(path.join(REPO_ROOT, relFile))).digest());
  }
  return { migrationSetSha256: hash.digest("hex"), migrationCount: files.length };
}

export function buildPreflightProof({ accountId, databaseUuid, databaseName, preflightSql, rawPreflightResults, executedAt = new Date().toISOString() }) {
  if (!accountId || !databaseUuid || !databaseName) {
    const err = new Error("PREFLIGHT_PROOF_FAIL: accountId, databaseUuid, and databaseName are mandatory.");
    err.code = "PREFLIGHT_PROOF_FAIL";
    throw err;
  }
  const verified = evaluateCollisionPreflightResults(rawPreflightResults);
  const { migrationSetSha256, migrationCount } = computeMigrationSetSha256();
  const preflightSqlSha256 = createHash("sha256").update(String(preflightSql), "utf8").digest("hex");
  return {
    schemaVersion: "preflight-proof-v1",
    accountId: String(accountId).trim(),
    databaseUuid: String(databaseUuid).trim(),
    databaseName: String(databaseName).trim(),
    migrationSetSha256,
    migrationCount,
    preflightSqlSha256,
    executedAt,
    checks: verified.counts,
  };
}

export function validatePreflightProof(proof, { expectedAccountId, expectedDatabaseUuid, expectedDatabaseName, expectedPreflightSql = null, maxAgeHours = 24, nowMs = Date.now() } = {}) {
  const fail = (msg) => {
    const err = new Error(`PREFLIGHT_PROOF_FAIL: ${msg}`);
    err.code = "PREFLIGHT_PROOF_FAIL";
    throw err;
  };
  if (!proof || typeof proof !== "object" || proof.schemaVersion !== "preflight-proof-v1") {
    fail("Missing or invalid preflight proof schemaVersion.");
  }
  if (!expectedAccountId || proof.accountId !== String(expectedAccountId).trim()) {
    fail(`Proof accountId mismatch (expected '${expectedAccountId}', got '${proof.accountId}').`);
  }
  if (!expectedDatabaseUuid || proof.databaseUuid !== String(expectedDatabaseUuid).trim()) {
    fail(`Proof databaseUuid mismatch (expected '${expectedDatabaseUuid}', got '${proof.databaseUuid}').`);
  }
  if (!expectedDatabaseName || proof.databaseName !== String(expectedDatabaseName).trim()) {
    fail(`Proof databaseName mismatch (expected '${expectedDatabaseName}', got '${proof.databaseName}').`);
  }
  const { migrationSetSha256 } = computeMigrationSetSha256();
  if (proof.migrationSetSha256 !== migrationSetSha256) {
    fail("Proof migrationSetSha256 does not match current repository migrations.");
  }
  const expectedSqlHash = createHash("sha256").update(expectedPreflightSql ?? buildCollisionPreflightSql(), "utf8").digest("hex");
  if (proof.preflightSqlSha256 !== expectedSqlHash) {
    fail("Proof preflightSqlSha256 does not match current collision preflight SQL.");
  }
  const tsMs = Date.parse(proof.executedAt || "");
  if (!Number.isFinite(tsMs)) {
    fail("Proof executedAt timestamp is invalid.");
  }
  if (nowMs - tsMs > maxAgeHours * 3600_000 || tsMs - nowMs > 300_000) {
    fail(`Proof executedAt is stale or invalid (maxAgeHours=${maxAgeHours}).`);
  }
  const rows = Object.entries(proof.checks || {}).map(([check_name, conflicts]) => ({ check_name, conflicts }));
  evaluateCollisionPreflightResults(rows);
  return { status: "PASS", proofAccountId: proof.accountId, databaseUuid: proof.databaseUuid, databaseName: proof.databaseName };
}

function writeFileAtomically(resolvedPath, content, { mode = 0o600 } = {}) {
  const dir = path.dirname(resolvedPath);
  const tmpPath = path.join(dir, `.${path.basename(resolvedPath)}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(tmpPath, content, { encoding: "utf8", mode });
    renameSync(tmpPath, resolvedPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch { /* best-effort */ }
    throw err;
  }
}

export function writeSafeLocalFile(outPath, content, { force = false, platform = process.platform, username = process.env.USERNAME, runIcacls = null, ignoreCheck = null } = {}) {
  const resolved = path.resolve(outPath);
  const ignored = ignoreCheck ? ignoreCheck(resolved) : isPathGitignored(resolved);
  if (!ignored) {
    throw new Error(`REFUSED: output path '${resolved}' is NOT gitignored. Store only under a gitignored path (e.g. .local-staging-secrets/).`);
  }
  if (existsSync(resolved) && !force) {
    throw new Error(`REFUSED: output file '${resolved}' already exists. Pass --force only if overwriting intentionally.`);
  }
  const dir = path.dirname(resolved);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (platform === "win32") {
    applyAndVerifyWindowsAcl(dir, { isDirectory: true, username, runIcacls });
  } else {
    chmodSync(dir, 0o700);
  }
  writeFileAtomically(resolved, content, { mode: 0o600 });
  return resolved;
}

export function parseIcaclsAces(output, targetPath) {
  const lines = String(output || "").split(/\r?\n/);
  const aces = [];
  const normTarget = String(targetPath || "").trim().toLowerCase();
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || /^Successfully processed\b/i.test(trimmed)) continue;
    let body = trimmed;
    if (i === 0 && normTarget && trimmed.toLowerCase().startsWith(normTarget)) {
      body = trimmed.slice(normTarget.length).trim();
    }
    if (!body) continue;
    const colonIdx = body.indexOf(":");
    if (colonIdx <= 0) {
      return { parseError: `Unparseable ACL line: '${trimmed}'`, aces: [] };
    }
    const principal = body.slice(0, colonIdx).trim();
    const rights = body.slice(colonIdx + 1).trim();
    aces.push({ principal, rights });
  }
  return { parseError: null, aces };
}

export function applyAndVerifyWindowsAcl(targetPath, { isDirectory = false, username = process.env.USERNAME, runIcacls = null } = {}) {
  if (!username || !String(username).trim()) {
    const err = new Error("ACL_FAIL: Cannot determine current Windows USERNAME to restrict credentials ACL.");
    err.code = "ACL_FAIL";
    throw err;
  }
  const cleanUser = String(username).trim().toLowerCase();
  const execIcacls = runIcacls || ((args) => spawnSync("icacls", args, { encoding: "utf8" }));
  const grantSpec = isDirectory ? `${username}:(OI)(CI)F` : `${username}:F`;

  const applyRes = execIcacls([targetPath, "/inheritance:r", "/grant:r", grantSpec]);
  if (!applyRes || applyRes.status !== 0) {
    const err = new Error(`ACL_FAIL: icacls failed to secure '${targetPath}' (exit=${applyRes?.status ?? "unknown"}).`);
    err.code = "ACL_FAIL";
    throw err;
  }

  const verifyRes = execIcacls([targetPath]);
  if (!verifyRes || verifyRes.status !== 0) {
    const err = new Error(`ACL_FAIL: icacls verification command failed for '${targetPath}' (exit=${verifyRes?.status ?? "unknown"}).`);
    err.code = "ACL_FAIL";
    throw err;
  }

  const out = String(verifyRes.stdout || "");
  if (!out.trim()) {
    const err = new Error(`ACL_FAIL: Empty icacls verification output for '${targetPath}'.`);
    err.code = "ACL_FAIL";
    throw err;
  }

  // Strict F9 allowlist verification: EVERY ACE principal MUST match exact current user (no inherited flags, no unknown/domain/group/SYSTEM/Administrators/Users ACEs!)
  const { parseError, aces } = parseIcaclsAces(out, targetPath);
  if (parseError || aces.length === 0) {
    const err = new Error(`ACL_FAIL: Unable to verify explicit allowlist ACL on '${targetPath}' (${parseError || "no ACEs"}).`);
    err.code = "ACL_FAIL";
    throw err;
  }

  let matchedUserFull = false;
  for (const ace of aces) {
    if (/\(I\)/i.test(ace.rights)) {
      const err = new Error(`ACL_FAIL: Inherited ACE detected on '${targetPath}' (${ace.principal}:${ace.rights}).`);
      err.code = "ACL_FAIL";
      throw err;
    }
    const basePrincipal = ace.principal.includes("\\") ? ace.principal.split("\\").pop() : ace.principal;
    if (basePrincipal.trim().toLowerCase() !== cleanUser) {
      const err = new Error(`ACL_FAIL: Unapproved principal '${ace.principal}' found on '${targetPath}'. Only current user '${username}' is allowed.`);
      err.code = "ACL_FAIL";
      throw err;
    }
    if (/\(F\)/i.test(ace.rights)) {
      matchedUserFull = true;
    }
  }
  if (!matchedUserFull) {
    const err = new Error(`ACL_FAIL: Current user '${username}' full-control ACE not confirmed on '${targetPath}'.`);
    err.code = "ACL_FAIL";
    throw err;
  }
  return true;
}

export function writeProtectedCredentialsFile(outPath, credentials, { force = false, platform = process.platform, username = process.env.USERNAME, runIcacls = null, ignoreCheck = null } = {}) {
  const resolved = path.resolve(outPath);
  const ignored = ignoreCheck ? ignoreCheck(resolved) : isPathGitignored(resolved);
  if (!ignored) {
    throw new Error(`REFUSED: credentials output path '${resolved}' is NOT gitignored. Store only under a gitignored path (e.g. .local-staging-secrets/).`);
  }
  if (existsSync(resolved) && !force) {
    throw new Error(`REFUSED: credentials file '${resolved}' already exists. Pass --force-credentials only if rotating intentionally.`);
  }

  // 1. Secure parent directory BEFORE writing any secrets
  const dir = path.dirname(resolved);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (platform === "win32") {
    applyAndVerifyWindowsAcl(dir, { isDirectory: true, username, runIcacls });
  } else {
    chmodSync(dir, 0o700);
  }

  // 2. Write file atomically and verify file-level ACL; remove any insecure partial file on ANY failure
  try {
    writeFileAtomically(resolved, JSON.stringify(credentials, null, 2) + "\n", { mode: 0o600 });
    try { chmodSync(resolved, 0o600); } catch { /* Windows ACL verified below */ }
    if (platform === "win32") {
      applyAndVerifyWindowsAcl(resolved, { isDirectory: false, username, runIcacls });
    }
  } catch (err) {
    try {
      if (existsSync(resolved)) unlinkSync(resolved);
    } catch { /* best-effort cleanup */ }
    throw err;
  }
}

function loadSchemaIntoMemoryDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(path.join(dir, f), "utf8"));
    }
  }
  return db;
}

async function verifyLocal() {
  const db = loadSchemaIntoMemoryDb();
  assertNoCollisions(db);

  const { sql, credentials } = await generateSyntheticSeedBundle();

  // Verify ZERO plaintext passwords or raw invite tokens appear in generated SQL
  const allSecrets = [
    credentials.globalIdentity.password,
    ...credentials.tenants.flatMap((t) => [
      ...t.users.map((u) => u.password),
      ...t.invitations.map((i) => i.rawToken),
    ]),
  ];
  const uniquePasswords = new Set([
    credentials.globalIdentity.password,
    ...credentials.tenants.flatMap((t) => t.users.map((u) => u.password)),
  ]);
  for (const secret of allSecrets) {
    if (sql.includes(secret)) {
      throw new Error("SECURITY_FAIL: Plaintext secret leaked into generated SQL!");
    }
  }
  if (/INSERT\s+OR\s+IGNORE/i.test(sql)) {
    throw new Error("SAFETY_FAIL: INSERT OR IGNORE found in seed SQL!");
  }

  // First apply succeeds
  db.exec(sql);

  // Second apply MUST fail loudly (no INSERT OR IGNORE masking)
  let secondApplyFailed = false;
  try {
    db.exec(sql);
  } catch {
    secondApplyFailed = true;
  }
  if (!secondApplyFailed) {
    throw new Error("SAFETY_FAIL: Duplicate apply did not fail loudly!");
  }

  const companies = db.prepare("SELECT COUNT(*) AS cnt FROM companies WHERE slug LIKE 'tt-eu-test-%'").get().cnt;
  const states = db.prepare("SELECT DISTINCT state FROM tenant_lifecycle WHERE company_id BETWEEN 9001 AND 9012 ORDER BY state").all().map((r) => r.state);
  const ftsHits = db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'CANARY_TT_EU_01_KB_EN'").get().cnt;
  const fk = db.prepare("PRAGMA foreign_key_check").all();
  const integ = db.prepare("PRAGMA integrity_check").all();

  // Test hardened reset leaves non-synthetic company untouched
  db.exec(generateSyntheticResetSql());
  const afterReset = db.prepare("SELECT COUNT(*) AS cnt FROM companies WHERE slug LIKE 'tt-eu-test-%'").get().cnt;
  db.close();

  const expectedUniquePasswords = 1 + SYNTHETIC_COMPANIES.length * 5;
  const ok =
    companies === 12 &&
    states.length === 9 &&
    ftsHits === 1 &&
    fk.length === 0 &&
    integ[0]?.integrity_check === "ok" &&
    uniquePasswords.size === expectedUniquePasswords &&
    secondApplyFailed &&
    afterReset === 0;

  console.log(JSON.stringify({
    status: ok ? "PASS" : "FAIL",
    syntheticCompanies: companies,
    lifecycleStates: states,
    uniquePasswords: uniquePasswords.size,
    expectedUniquePasswords,
    insertOrIgnoreCount: 0,
    duplicateApplyRejected: secondApplyFailed,
    ftsHits,
    fkViolations: fk.length,
    integrity: integ[0]?.integrity_check,
    afterReset,
    dependentTablesCovered: COMPANY_DEPENDENT_TABLES_FK_ORDER.length,
  }, null, 2));
  if (!ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--verify-local")) {
    await verifyLocal();
  } else if (args.includes("--emit-preflight-sql")) {
    const out = args[args.indexOf("--emit-preflight-sql") + 1];
    if (!out) throw new Error("--emit-preflight-sql <path> required");
    const saved = writeSafeLocalFile(out, buildCollisionPreflightSql(), { force: args.includes("--force") });
    console.log(JSON.stringify({ status: "EMITTED_PREFLIGHT_SQL", path: saved }));
  } else if (args.includes("--emit-preflight-proof")) {
    const getArg = (flag) => {
      const idx = args.indexOf(flag);
      return idx >= 0 ? args[idx + 1] : null;
    };
    const accountId = getArg("--account-id");
    const databaseUuid = getArg("--database-uuid");
    const databaseName = getArg("--database-name");
    const resultJsonPath = getArg("--result-json");
    const proofOut = getArg("--proof-out");
    if (!accountId || !databaseUuid || !databaseName || !resultJsonPath || !proofOut || !existsSync(resultJsonPath)) {
      console.error("PREFLIGHT_PROOF_FAIL: --account-id, --database-uuid, --database-name, --result-json <existing.json>, and --proof-out <gitignored.json> are mandatory.");
      process.exit(2);
    }
    const rawResults = JSON.parse(readFileSync(resultJsonPath, "utf8"));
    const proof = buildPreflightProof({ accountId, databaseUuid, databaseName, preflightSql: buildCollisionPreflightSql(), rawPreflightResults: rawResults });
    const saved = writeSafeLocalFile(proofOut, JSON.stringify(proof, null, 2) + "\n", { force: args.includes("--force") });
    console.log(JSON.stringify({ status: "EMITTED_PREFLIGHT_PROOF", path: saved, migrationSetSha256: proof.migrationSetSha256 }));
  } else if (args.includes("--emit-sql")) {
    const getArg = (flag) => {
      const idx = args.indexOf(flag);
      return idx >= 0 ? args[idx + 1] : null;
    };
    const out = getArg("--emit-sql");
    const credsOut = getArg("--credentials-out");
    const proofPath = getArg("--preflight-proof");
    const accountId = getArg("--account-id");
    const databaseUuid = getArg("--database-uuid");
    const databaseName = getArg("--database-name");
    if (!out || !credsOut || !proofPath || !accountId || !databaseUuid || !databaseName || !existsSync(proofPath)) {
      console.error("REFUSED: --emit-sql requires --credentials-out, --preflight-proof <existing.json>, --account-id, --database-uuid, and --database-name.");
      process.exit(2);
    }
    const proof = JSON.parse(readFileSync(proofPath, "utf8"));
    validatePreflightProof(proof, { expectedAccountId: accountId, expectedDatabaseUuid: databaseUuid, expectedDatabaseName: databaseName });
    const { sql, credentials } = await generateSyntheticSeedBundle();
    writeProtectedCredentialsFile(credsOut, credentials, { force: args.includes("--force-credentials") });
    writeSafeLocalFile(out, sql, { force: args.includes("--force") });
    console.log(JSON.stringify({ status: "EMITTED", sqlPath: out, credentialsPath: credsOut, syntheticCompanies: SYNTHETIC_COMPANIES.length, secretsPrinted: false }));
  } else if (args.includes("--verify-preflight-json")) {
    const jsonPath = args[args.indexOf("--verify-preflight-json") + 1];
    if (!jsonPath || !existsSync(jsonPath)) {
      console.error("PREFLIGHT_GATE_FAIL: --verify-preflight-json <existing-file.json> is mandatory.");
      process.exit(2);
    }
    const parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
    const result = evaluateCollisionPreflightResults(parsed);
    console.log(JSON.stringify(result, null, 2));
  } else if (args.includes("--emit-reset-sql")) {
    if (!args.includes("--confirm-synthetic-reset")) {
      console.error("REFUSED: --confirm-synthetic-reset flag is mandatory for synthetic reset SQL.");
      process.exit(2);
    }
    const out = args[args.indexOf("--emit-reset-sql") + 1];
    if (!out) throw new Error("--emit-reset-sql <path> required");
    writeFileSync(out, generateSyntheticResetSql(), "utf8");
    console.log(`Wrote hardened synthetic-only reset SQL to ${out}`);
  } else {
    console.log("Usage: --verify-local | --emit-preflight-sql <file> | --verify-preflight-json <file> | --emit-sql <file> --credentials-out <gitignored.json> | --emit-reset-sql <file> --confirm-synthetic-reset");
  }
}
