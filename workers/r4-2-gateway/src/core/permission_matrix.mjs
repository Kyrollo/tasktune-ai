// Phase 3 — Unified Server-Side Permission Matrix (Single Source of Truth)
// Pure authorization policy engine (ZERO SQL, ZERO side effects).
// Covers every active route across public, self-auth, tenant data-plane,
// platform-auth, and platform control-plane surfaces, plus the payroll/salary rule.

import { GatewayError } from "./errors.mjs";

export const TENANT_ROLES = Object.freeze(["Employee", "Supervisor", "Manager", "HR", "CEO", "Admin"]);
export const PLATFORM_ROLES = Object.freeze(["PlatformSuperAdmin", "PlatformAdmin", "PlatformSupportReadOnly"]);
export const PERMISSION_SCOPES = Object.freeze(["public", "self", "team", "department", "company", "platform"]);

export const ALL_TENANT_ROLES = Object.freeze([...TENANT_ROLES]);
export const TASK_EDITOR_ROLES = Object.freeze(["Supervisor", "Manager", "CEO", "Admin"]);
export const REPORT_READER_ROLES = Object.freeze(["Supervisor", "Manager", "HR", "CEO", "Admin"]);
export const ORG_WRITER_ROLES = Object.freeze(["Manager", "HR", "CEO", "Admin"]);
export const HR_ADMIN_ROLES = Object.freeze(["HR", "CEO", "Admin"]);
export const COMPANY_ADMIN_ROLES = Object.freeze(["CEO", "Admin"]);
export const ADMIN_ONLY = Object.freeze(["Admin"]);
export const PAYROLL_ADMIN_ROLES = Object.freeze(["HR", "Admin"]);

export const PLATFORM_READ_ROLES = Object.freeze(["PlatformSuperAdmin", "PlatformAdmin", "PlatformSupportReadOnly"]);
export const PLATFORM_WRITE_ROLES = Object.freeze(["PlatformSuperAdmin", "PlatformAdmin"]);

const ROLE_ALIASES = Object.freeze({
  Employee: "Employee",
  Member: "Employee",
  Supervisor: "Supervisor",
  Manager: "Manager",
  HR: "HR",
  CEO: "CEO",
  Owner: "CEO",
  Admin: "Admin",
  SuperAdmin: "Admin",
});

export function normalizeTenantRole(role) {
  if (typeof role !== "string") return null;
  return Object.hasOwn(ROLE_ALIASES, role) ? ROLE_ALIASES[role] : null;
}

function r(id, surface, method, pathTemplate, pattern, resource, action, scope, allowedRoles) {
  return Object.freeze({
    id,
    surface,
    method,
    pathTemplate,
    pattern,
    resource,
    action,
    scope,
    allowedRoles: Object.freeze([...allowedRoles]),
  });
}

const PUBLIC = Object.freeze(["Anonymous"]);

export const PERMISSION_MATRIX = Object.freeze([
  // ── 1. Public & Pre-Bearer Callback Routes (21) ────────────────────────
  r("pub.health", "public", "GET", "/api/health", /^\/api\/health$/, "health", "read", "public", PUBLIC),
  r("pub.health.live", "public", "GET", "/api/health/live", /^\/api\/health\/live$/, "health", "read", "public", PUBLIC),
  r("pub.health.ready", "public", "GET", "/api/health/ready", /^\/api\/health\/ready$/, "health", "read", "public", PUBLIC),
  r("pub.auth.policy", "public", "GET", "/api/auth/policy-status", /^\/api\/auth\/policy-status$/, "auth", "read", "public", PUBLIC),
  r("pub.runtime.caps", "public", "GET", "/api/runtime/capabilities", /^\/api\/runtime\/capabilities$/, "runtime", "read", "public", PUBLIC),
  r("pub.contact", "public", "POST", "/api/public/contact", /^\/api\/public\/contact$/, "contact", "create", "public", PUBLIC),
  r("pub.onb.plans", "public", "GET", "/api/onboarding/plans", /^\/api\/onboarding\/plans$/, "onboarding", "read", "public", PUBLIC),
  r("pub.onb.create", "public", "POST", "/api/onboarding/workspaces", /^\/api\/onboarding\/workspaces$/, "onboarding", "create", "public", PUBLIC),
  r("pub.inv.accept", "public", "POST", "/api/users/invitations/accept", /^\/api\/users\/invitations\/accept$/, "invitations", "accept", "public", PUBLIC),
  r("pub.billing.wh", "public", "POST", "/api/billing/webhooks", /^\/api\/billing\/webhooks$/, "billing_webhooks", "receive", "public", PUBLIC),
  r("pub.billing.webhook.paddle", "public", "POST", "/api/billing/webhooks/paddle", /^\/api\/billing\/webhooks\/paddle$/, "billing_webhooks", "receive_paddle", "public", PUBLIC),
  r("pub.scan.cb", "public", "POST", "/api/internal/scan-callback", /^\/api\/internal\/scan-callback$/, "attachments", "scan_callback", "public", PUBLIC),
  r("pub.email.wh", "public", "POST", "/api/internal/email-webhook", /^\/api\/internal\/email-webhook$/, "email", "webhook", "public", PUBLIC),
  r("pub.hmac.verify", "public", "POST", "/api/security/hmac-verify", /^\/api\/security\/hmac-verify$/, "security", "hmac_verify", "public", PUBLIC),
  r("pub.auth.register", "public", "POST", "/api/auth/register", /^\/api\/auth\/register$/, "auth", "register", "public", PUBLIC),
  r("pub.auth.login", "public", "POST", "/api/auth/login", /^\/api\/auth\/login$/, "auth", "login", "public", PUBLIC),
  r("pub.auth.refresh", "public", "POST", "/api/auth/refresh-token", /^\/api\/auth\/refresh-token$/, "auth", "refresh", "public", PUBLIC),
  r("pub.auth.verify", "public", "POST", "/api/auth/verify-email", /^\/api\/auth\/verify-email$/, "auth", "verify_email", "public", PUBLIC),
  r("pub.auth.resend", "public", "POST", "/api/auth/resend-verification", /^\/api\/auth\/resend-verification$/, "auth", "resend_verification", "public", PUBLIC),
  r("pub.auth.forgot", "public", "POST", "/api/auth/forgot-password", /^\/api\/auth\/forgot-password$/, "auth", "forgot_password", "public", PUBLIC),
  r("pub.auth.reset", "public", "POST", "/api/auth/reset-password", /^\/api\/auth\/reset-password$/, "auth", "reset_password", "public", PUBLIC),
  r("pub.plat.login", "public", "POST", "/api/platform/auth/login", /^\/api\/platform\/auth\/login$/, "platform_auth", "login", "public", PUBLIC),

  // ── 2. Authenticated Self-Auth Routes (10) ─────────────────────────────
  r("auth.logout", "auth_self", "POST", "/api/auth/logout", /^\/api\/auth\/logout$/, "auth", "logout", "self", ALL_TENANT_ROLES),
  r("auth.session.status", "auth_self", "GET", "/api/auth/session-status", /^\/api\/auth\/session-status$/, "auth", "read_session", "self", ALL_TENANT_ROLES),
  r("auth.verify.status", "auth_self", "GET", "/api/auth/verification-status", /^\/api\/auth\/verification-status$/, "auth", "read_verification", "self", ALL_TENANT_ROLES),
  r("auth.sessions.list", "auth_self", "GET", "/api/auth/sessions", /^\/api\/auth\/sessions$/, "sessions", "read", "self", ALL_TENANT_ROLES),
  r("auth.sessions.revoke_all", "auth_self", "DELETE", "/api/auth/sessions", /^\/api\/auth\/sessions$/, "sessions", "delete", "self", ALL_TENANT_ROLES),
  r("auth.sessions.revoke", "auth_self", "DELETE", "/api/auth/sessions/:id", /^\/api\/auth\/sessions\/[a-f0-9-]+$/i, "sessions", "delete", "self", ALL_TENANT_ROLES),
  r("auth.mfa.status", "auth_self", "GET", "/api/auth/mfa/status", /^\/api\/auth\/mfa\/status$/, "mfa", "read", "self", ALL_TENANT_ROLES),
  r("auth.mfa.setup", "auth_self", "POST", "/api/auth/mfa/setup", /^\/api\/auth\/mfa\/setup$/, "mfa", "setup", "self", ALL_TENANT_ROLES),
  r("auth.mfa.enable", "auth_self", "POST", "/api/auth/mfa/enable", /^\/api\/auth\/mfa\/enable$/, "mfa", "enable", "self", ALL_TENANT_ROLES),
  r("auth.mfa.disable", "auth_self", "POST", "/api/auth/mfa/disable", /^\/api\/auth\/mfa\/disable$/, "mfa", "disable", "self", ALL_TENANT_ROLES),

  // ── 3. Platform Operator Auth Routes (3) ───────────────────────────────
  r("plat.auth.me", "platform_auth", "GET", "/api/platform/auth/me", /^\/api\/platform\/auth\/me$/, "platform_auth", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.auth.stepup", "platform_auth", "POST", "/api/platform/auth/step-up", /^\/api\/platform\/auth\/step-up$/, "platform_auth", "step_up", "platform", PLATFORM_READ_ROLES),
  r("plat.auth.logout", "platform_auth", "POST", "/api/platform/auth/logout", /^\/api\/platform\/auth\/logout$/, "platform_auth", "logout", "platform", PLATFORM_READ_ROLES),

  // ── 4. Platform Control Plane Routes (16) ──────────────────────────────
  r("plat.tenants.list", "platform", "GET", "/api/platform/tenants", /^\/api\/platform\/tenants$/, "platform_tenants", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.tenants.create", "platform", "POST", "/api/platform/tenants", /^\/api\/platform\/tenants$/, "platform_tenants", "create", "platform", PLATFORM_WRITE_ROLES),
  r("plat.tenants.get", "platform", "GET", "/api/platform/tenants/:id", /^\/api\/platform\/tenants\/\d+$/, "platform_tenants", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.tenants.usage", "platform", "GET", "/api/platform/tenants/:id/usage", /^\/api\/platform\/tenants\/\d+\/usage$/, "platform_tenants", "read_usage", "platform", PLATFORM_READ_ROLES),
  r("plat.monitoring", "platform", "GET", "/api/platform/monitoring", /^\/api\/platform\/monitoring$/, "platform_monitoring", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.tenants.suspend", "platform", "POST", "/api/platform/tenants/:id/suspend", /^\/api\/platform\/tenants\/\d+\/suspend$/, "platform_tenants", "suspend", "platform", PLATFORM_WRITE_ROLES),
  r("plat.tenants.reactivate", "platform", "POST", "/api/platform/tenants/:id/reactivate", /^\/api\/platform\/tenants\/\d+\/reactivate$/, "platform_tenants", "reactivate", "platform", PLATFORM_WRITE_ROLES),
  r("plat.tenants.ai", "platform", "POST", "/api/platform/tenants/:id/ai-access", /^\/api\/platform\/tenants\/\d+\/ai-access$/, "platform_tenants", "ai_access", "platform", PLATFORM_WRITE_ROLES),
  r("plat.plans.list", "platform", "GET", "/api/platform/plans", /^\/api\/platform\/plans$/, "platform_plans", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.plans.create", "platform", "POST", "/api/platform/plans", /^\/api\/platform\/plans$/, "platform_plans", "create", "platform", PLATFORM_WRITE_ROLES),
  r("plat.plans.update", "platform", "PUT", "/api/platform/plans/:planId", /^\/api\/platform\/plans\/\d+$/, "platform_plans", "update", "platform", PLATFORM_WRITE_ROLES),
  r("plat.plans.feature", "platform", "PUT", "/api/platform/plans/:planId/features/:featureCode", /^\/api\/platform\/plans\/\d+\/features\/[a-z0-9._-]+$/i, "platform_plans", "update_feature", "platform", PLATFORM_WRITE_ROLES),
  r("plat.usage.budget", "platform", "GET", "/api/platform/usage/budget", /^\/api\/platform\/usage\/budget$/, "platform_usage", "read_budget", "platform", PLATFORM_READ_ROLES),
  r("plat.billing.reconcile", "platform", "POST", "/api/platform/billing/reconcile", /^\/api\/platform\/billing\/reconcile$/, "platform_billing", "reconcile", "platform", PLATFORM_WRITE_ROLES),
  r("plat.billing.reconciliations", "platform", "GET", "/api/platform/billing/reconciliations", /^\/api\/platform\/billing\/reconciliations$/, "platform_billing", "read_reconciliations", "platform", PLATFORM_READ_ROLES),
  r("plat.subs.get", "platform", "GET", "/api/platform/subscriptions/tenants/:id", /^\/api\/platform\/subscriptions\/tenants\/\d+$/, "platform_subscriptions", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.subs.put", "platform", "PUT", "/api/platform/subscriptions/tenants/:id", /^\/api\/platform\/subscriptions\/tenants\/\d+$/, "platform_subscriptions", "update", "platform", PLATFORM_WRITE_ROLES),
  r("plat.audit.list", "platform", "GET", "/api/platform/audit-logs", /^\/api\/platform\/audit-logs$/, "platform_audit", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.email.get", "platform", "GET", "/api/platform/email/settings", /^\/api\/platform\/email\/settings$/, "platform_email", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.email.put", "platform", "PUT", "/api/platform/email/settings", /^\/api\/platform\/email\/settings$/, "platform_email", "update", "platform", PLATFORM_WRITE_ROLES),
  r("plat.email.drain", "platform", "POST", "/api/platform/email/drain", /^\/api\/platform\/email\/drain$/, "platform_email", "drain", "platform", PLATFORM_WRITE_ROLES),
  r("plat.inquiries.list", "platform", "GET", "/api/platform/contact-inquiries", /^\/api\/platform\/contact-inquiries$/, "platform_inquiries", "read", "platform", PLATFORM_READ_ROLES),
  r("plat.jobs.dlq", "platform", "GET", "/api/platform/jobs/dlq", /^\/api\/platform\/jobs\/dlq$/, "platform_jobs", "read_dlq", "platform", PLATFORM_READ_ROLES),
  r("plat.jobs.retry", "platform", "POST", "/api/platform/jobs/:id/retry", /^\/api\/platform\/jobs\/\d+\/retry$/, "platform_jobs", "retry", "platform", PLATFORM_WRITE_ROLES),

  // ── 5. Tenant Data Plane — Identity & Organization ─────────────────────
  r("t.settings.get", "tenant", "GET", "/api/settings", /^\/api\/settings$/, "settings", "read", "self", ALL_TENANT_ROLES),
  r("t.settings.put", "tenant", "PUT", "/api/settings", /^\/api\/settings$/, "settings", "update", "self", ALL_TENANT_ROLES),
  r("t.dept.list", "tenant", "GET", "/api/departments", /^\/api\/departments$/, "departments", "read", "company", ALL_TENANT_ROLES),
  r("t.dept.create", "tenant", "POST", "/api/departments", /^\/api\/departments$/, "departments", "create", "company", ORG_WRITER_ROLES),
  r("t.dept.get", "tenant", "GET", "/api/departments/:id", /^\/api\/departments\/\d+$/, "departments", "read", "company", ALL_TENANT_ROLES),
  r("t.dept.update", "tenant", "PUT", "/api/departments/:id", /^\/api\/departments\/\d+$/, "departments", "update", "company", ORG_WRITER_ROLES),
  r("t.dept.delete", "tenant", "DELETE", "/api/departments/:id", /^\/api\/departments\/\d+$/, "departments", "delete", "company", ADMIN_ONLY),
  r("t.pos.list", "tenant", "GET", "/api/positions", /^\/api\/positions$/, "positions", "read", "company", ALL_TENANT_ROLES),
  r("t.pos.create", "tenant", "POST", "/api/positions", /^\/api\/positions$/, "positions", "create", "company", ORG_WRITER_ROLES),
  r("t.pos.get", "tenant", "GET", "/api/positions/:id", /^\/api\/positions\/\d+$/, "positions", "read", "company", ALL_TENANT_ROLES),
  r("t.pos.update", "tenant", "PUT", "/api/positions/:id", /^\/api\/positions\/\d+$/, "positions", "update", "company", ORG_WRITER_ROLES),
  r("t.pos.delete", "tenant", "DELETE", "/api/positions/:id", /^\/api\/positions\/\d+$/, "positions", "delete", "company", ADMIN_ONLY),
  r("t.orgchart.get", "tenant", "GET", "/api/org-chart", /^\/api\/org-chart$/, "org_chart", "read", "company", ALL_TENANT_ROLES),
  r("t.users.list", "tenant", "GET", "/api/users", /^\/api\/users$/, "users", "read", "company", HR_ADMIN_ROLES),
  r("t.users.create", "tenant", "POST", "/api/users", /^\/api\/users$/, "users", "create", "company", ADMIN_ONLY),
  r("t.users.assignable", "tenant", "GET", "/api/users/assignable", /^\/api\/users\/assignable$/, "users", "assignable", "team", TASK_EDITOR_ROLES),
  r("t.users.inv.list", "tenant", "GET", "/api/users/invitations", /^\/api\/users\/invitations$/, "invitations", "read", "company", HR_ADMIN_ROLES),
  r("t.users.inv.create", "tenant", "POST", "/api/users/invitations", /^\/api\/users\/invitations$/, "invitations", "create", "company", HR_ADMIN_ROLES),
  r("t.users.inv.revoke", "tenant", "DELETE", "/api/users/invitations/:id", /^\/api\/users\/invitations\/\d+$/, "invitations", "delete", "company", HR_ADMIN_ROLES),
  r("t.users.reactivate", "tenant", "POST", "/api/users/:id/reactivate", /^\/api\/users\/\d+\/reactivate$/, "users", "reactivate", "company", ADMIN_ONLY),
  r("t.users.get", "tenant", "GET", "/api/users/:id", /^\/api\/users\/\d+$/, "users", "read_profile", "self", ALL_TENANT_ROLES),
  r("t.users.update", "tenant", "PUT", "/api/users/:id", /^\/api\/users\/\d+$/, "users", "update", "company", HR_ADMIN_ROLES),
  r("t.users.delete", "tenant", "DELETE", "/api/users/:id", /^\/api\/users\/\d+$/, "users", "delete", "company", ADMIN_ONLY),
  r("t.userperm.get", "tenant", "GET", "/api/user-permissions/users/:id", /^\/api\/user-permissions\/users\/\d+$/, "user_permissions", "read", "company", COMPANY_ADMIN_ROLES),
  r("t.userperm.put", "tenant", "PUT", "/api/user-permissions/users/:id", /^\/api\/user-permissions\/users\/\d+$/, "user_permissions", "update", "company", COMPANY_ADMIN_ROLES),
  r("t.userperm.del", "tenant", "DELETE", "/api/user-permissions/users/:id/:oid", /^\/api\/user-permissions\/users\/\d+\/\d+$/, "user_permissions", "delete", "company", COMPANY_ADMIN_ROLES),
  r("t.roleperm.me", "tenant", "GET", "/api/role-permissions/me", /^\/api\/role-permissions\/me$/, "role_permissions", "read_self", "self", ALL_TENANT_ROLES),
  r("t.roleperm.get", "tenant", "GET", "/api/role-permissions", /^\/api\/role-permissions$/, "role_permissions", "read", "company", COMPANY_ADMIN_ROLES),
  r("t.roleperm.put", "tenant", "PUT", "/api/role-permissions", /^\/api\/role-permissions$/, "role_permissions", "update", "company", COMPANY_ADMIN_ROLES),
  r("t.replines.me", "tenant", "GET", "/api/reporting-lines/me/direct-reports", /^\/api\/reporting-lines\/me\/direct-reports$/, "reporting_lines", "read_team", "team", ALL_TENANT_ROLES),
  r("t.replines.emp", "tenant", "GET", "/api/reporting-lines/employee/:id", /^\/api\/reporting-lines\/employee\/\d+$/, "reporting_lines", "read", "company", ALL_TENANT_ROLES),
  r("t.replines.list", "tenant", "GET", "/api/reporting-lines", /^\/api\/reporting-lines$/, "reporting_lines", "read", "company", ALL_TENANT_ROLES),
  r("t.replines.user", "tenant", "GET", "/api/reporting-lines/users/:id", /^\/api\/reporting-lines\/users\/\d+$/, "reporting_lines", "read", "company", ALL_TENANT_ROLES),
  r("t.replines.create", "tenant", "POST", "/api/reporting-lines", /^\/api\/reporting-lines$/, "reporting_lines", "create", "company", HR_ADMIN_ROLES),
  r("t.replines.close", "tenant", "POST", "/api/reporting-lines/:id/close", /^\/api\/reporting-lines\/\d+\/close$/, "reporting_lines", "close", "company", HR_ADMIN_ROLES),
  r("t.email.get", "tenant", "GET", "/api/tenant/email-settings", /^\/api\/tenant\/email-settings$/, "tenant_email", "read", "company", COMPANY_ADMIN_ROLES),
  r("t.email.put", "tenant", "PUT", "/api/tenant/email-settings", /^\/api\/tenant\/email-settings$/, "tenant_email", "update", "company", COMPANY_ADMIN_ROLES),
  r("t.email.verify", "tenant", "POST", "/api/tenant/email-settings/verify-dns", /^\/api\/tenant\/email-settings\/verify-dns$/, "tenant_email", "verify_dns", "company", COMPANY_ADMIN_ROLES),
  r("t.email.outbox", "tenant", "GET", "/api/tenant/email-outbox", /^\/api\/tenant\/email-outbox$/, "tenant_email", "read_outbox", "company", COMPANY_ADMIN_ROLES),
  r("t.onb.state.get", "tenant", "GET", "/api/onboarding/state", /^\/api\/onboarding\/state$/, "onboarding", "read_state", "company", ALL_TENANT_ROLES),
  r("t.onb.state.put", "tenant", "PUT", "/api/onboarding/state", /^\/api\/onboarding\/state$/, "onboarding", "update_state", "company", COMPANY_ADMIN_ROLES),
  r("t.workspaces.list", "tenant", "GET", "/api/auth/workspaces", /^\/api\/auth\/workspaces$/, "workspaces", "read", "self", ALL_TENANT_ROLES),
  r("t.workspaces.switch", "tenant", "POST", "/api/auth/switch-workspace", /^\/api\/auth\/switch-workspace$/, "workspaces", "switch", "self", ALL_TENANT_ROLES),

  // ── 6. Tenant Data Plane — Work Management & Notifications ─────────────
  r("t.company.get", "tenant", "GET", "/api/companies/current", /^\/api\/companies\/current$/, "company", "read", "company", ALL_TENANT_ROLES),
  r("t.company.put", "tenant", "PUT", "/api/companies/current", /^\/api\/companies\/current$/, "company", "update", "company", COMPANY_ADMIN_ROLES),
  r("t.projects.list", "tenant", "GET", "/api/projects", /^\/api\/projects$/, "projects", "read", "team", ALL_TENANT_ROLES),
  r("t.projects.create", "tenant", "POST", "/api/projects", /^\/api\/projects$/, "projects", "create", "company", TASK_EDITOR_ROLES),
  r("t.projects.get", "tenant", "GET", "/api/projects/:id", /^\/api\/projects\/\d+$/, "projects", "read", "team", ALL_TENANT_ROLES),
  r("t.projects.update", "tenant", "PUT", "/api/projects/:id", /^\/api\/projects\/\d+$/, "projects", "update", "team", TASK_EDITOR_ROLES),
  r("t.projects.delete", "tenant", "DELETE", "/api/projects/:id", /^\/api\/projects\/\d+$/, "projects", "delete", "team", TASK_EDITOR_ROLES),
  r("t.tasks.list", "tenant", "GET", "/api/tasks", /^\/api\/tasks$/, "tasks", "read", "team", ALL_TENANT_ROLES),
  r("t.tasks.create", "tenant", "POST", "/api/tasks", /^\/api\/tasks$/, "tasks", "create", "team", TASK_EDITOR_ROLES),
  r("t.tasks.get", "tenant", "GET", "/api/tasks/:id", /^\/api\/tasks\/\d+$/, "tasks", "read", "team", ALL_TENANT_ROLES),
  r("t.tasks.put", "tenant", "PUT", "/api/tasks/:id", /^\/api\/tasks\/\d+$/, "tasks", "update", "team", TASK_EDITOR_ROLES),
  r("t.tasks.patch", "tenant", "PATCH", "/api/tasks/:id", /^\/api\/tasks\/\d+$/, "tasks", "update", "team", TASK_EDITOR_ROLES),
  r("t.tasks.delete", "tenant", "DELETE", "/api/tasks/:id", /^\/api\/tasks\/\d+$/, "tasks", "delete", "team", TASK_EDITOR_ROLES),
  r("t.tasks.airec", "tenant", "POST", "/api/tasks/ai-recommendation", /^\/api\/tasks\/ai-recommendation$/, "tasks_ai", "recommend", "team", ALL_TENANT_ROLES),
  r("t.tasks.prog.get", "tenant", "GET", "/api/tasks/:id/progress", /^\/api\/tasks\/\d+\/progress$/, "tasks", "read_progress", "team", ALL_TENANT_ROLES),
  r("t.tasks.prog.post", "tenant", "POST", "/api/tasks/:id/progress", /^\/api\/tasks\/\d+\/progress$/, "tasks", "submit_progress", "self", ALL_TENANT_ROLES),
  r("t.tasks.prog.ai.get", "tenant", "GET", "/api/tasks/:id/progress/ai-analysis", /^\/api\/tasks\/\d+\/progress\/ai-analysis$/, "tasks_ai", "read_analysis", "team", ALL_TENANT_ROLES),
  r("t.tasks.prog.ai.post", "tenant", "POST", "/api/tasks/:id/progress/ai-analyze", /^\/api\/tasks\/\d+\/progress\/ai-analyze$/, "tasks_ai", "analyze", "team", ALL_TENANT_ROLES),
  r("t.tasks.guid.get", "tenant", "GET", "/api/tasks/:id/guidance", /^\/api\/tasks\/\d+\/guidance$/, "tasks", "read_guidance", "team", ALL_TENANT_ROLES),
  r("t.tasks.guid.put", "tenant", "PUT", "/api/tasks/:id/guidance", /^\/api\/tasks\/\d+\/guidance$/, "tasks", "update_guidance", "team", ALL_TENANT_ROLES),
  r("t.tasks.guid.gen", "tenant", "POST", "/api/tasks/:id/guidance/generate", /^\/api\/tasks\/\d+\/guidance\/generate$/, "tasks_ai", "generate_guidance", "team", ALL_TENANT_ROLES),
  r("t.tasks.guid.apply", "tenant", "POST", "/api/tasks/:id/guidance/apply-subtasks", /^\/api\/tasks\/\d+\/guidance\/apply-subtasks$/, "tasks", "create_subtasks", "team", TASK_EDITOR_ROLES),
  r("t.eval.rev.list", "tenant", "GET", "/api/evaluations/employee-reviews", /^\/api\/evaluations\/employee-reviews$/, "employee_reviews", "read", "team", ALL_TENANT_ROLES),
  r("t.eval.rev.create", "tenant", "POST", "/api/evaluations/employee-reviews", /^\/api\/evaluations\/employee-reviews$/, "employee_reviews", "create", "team", REPORT_READER_ROLES),
  r("t.eval.rev.ack", "tenant", "POST", "/api/evaluations/employee-reviews/:id/acknowledge", /^\/api\/evaluations\/employee-reviews\/\d+\/acknowledge$/, "employee_reviews", "acknowledge", "self", ALL_TENANT_ROLES),
  r("t.eval.rev.put", "tenant", "PUT", "/api/evaluations/employee-reviews/:id", /^\/api\/evaluations\/employee-reviews\/\d+$/, "employee_reviews", "update", "team", REPORT_READER_ROLES),
  r("t.eval.create", "tenant", "POST", "/api/evaluations", /^\/api\/evaluations$/, "evaluations", "create", "team", TASK_EDITOR_ROLES),
  r("t.eval.my", "tenant", "GET", "/api/evaluations/my", /^\/api\/evaluations\/my$/, "evaluations", "read_my", "self", ALL_TENANT_ROLES),
  r("t.eval.task", "tenant", "GET", "/api/evaluations/task/:id", /^\/api\/evaluations\/task\/\d+$/, "evaluations", "read_task", "team", ALL_TENANT_ROLES),
  r("t.eval.user", "tenant", "GET", "/api/evaluations/user/:id", /^\/api\/evaluations\/user\/\d+$/, "evaluations", "read_user", "team", ALL_TENANT_ROLES),
  r("t.eval.get", "tenant", "GET", "/api/evaluations/:id", /^\/api\/evaluations\/\d+$/, "evaluations", "read", "team", ALL_TENANT_ROLES),
  r("t.tasks.deps.list", "tenant", "GET", "/api/tasks/:id/dependencies", /^\/api\/tasks\/\d+\/dependencies$/, "tasks", "read", "team", ALL_TENANT_ROLES),
  r("t.tasks.deps.add", "tenant", "POST", "/api/tasks/:id/dependencies", /^\/api\/tasks\/\d+\/dependencies$/, "tasks", "update", "team", TASK_EDITOR_ROLES),
  r("t.tasks.deps.del", "tenant", "DELETE", "/api/tasks/:id/dependencies/:depId", /^\/api\/tasks\/\d+\/dependencies\/\d+$/, "tasks", "update", "team", TASK_EDITOR_ROLES),
  r("t.comments.list", "tenant", "GET", "/api/tasks/:id/comments", /^\/api\/tasks\/\d+\/comments$/, "comments", "read", "team", ALL_TENANT_ROLES),
  r("t.comments.create", "tenant", "POST", "/api/tasks/:id/comments", /^\/api\/tasks\/\d+\/comments$/, "comments", "create", "team", ALL_TENANT_ROLES),
  r("t.comments.del", "tenant", "DELETE", "/api/tasks/:id/comments/:cid", /^\/api\/tasks\/\d+\/comments\/\d+$/, "comments", "delete", "self", ALL_TENANT_ROLES),
  r("t.subtasks.list", "tenant", "GET", "/api/tasks/:id/subtasks", /^\/api\/tasks\/\d+\/subtasks$/, "subtasks", "read", "team", ALL_TENANT_ROLES),
  r("t.subtasks.create", "tenant", "POST", "/api/tasks/:id/subtasks", /^\/api\/tasks\/\d+\/subtasks$/, "subtasks", "create", "team", TASK_EDITOR_ROLES),
  r("t.subtasks.toggle", "tenant", "PATCH", "/api/tasks/:id/subtasks/:sid/toggle", /^\/api\/tasks\/\d+\/subtasks\/\d+\/toggle$/, "subtasks", "toggle", "self", ALL_TENANT_ROLES),
  r("t.subtasks.patch", "tenant", "PATCH", "/api/subtasks/:id", /^\/api\/subtasks\/\d+$/, "subtasks", "toggle", "self", ALL_TENANT_ROLES),
  r("t.subtasks.put", "tenant", "PUT", "/api/tasks/:id/subtasks/:sid", /^\/api\/tasks\/\d+\/subtasks\/\d+$/, "subtasks", "update", "team", TASK_EDITOR_ROLES),
  r("t.subtasks.del", "tenant", "DELETE", "/api/tasks/:id/subtasks/:sid", /^\/api\/tasks\/\d+\/subtasks\/\d+$/, "subtasks", "delete", "team", TASK_EDITOR_ROLES),
  r("t.att.list", "tenant", "GET", "/api/tasks/:id/attachments", /^\/api\/tasks\/\d+\/attachments$/, "attachments", "read", "team", ALL_TENANT_ROLES),
  r("t.att.upload", "tenant", "POST", "/api/tasks/:id/attachments", /^\/api\/tasks\/\d+\/attachments$/, "attachments", "create", "team", ALL_TENANT_ROLES),
  r("t.att.get", "tenant", "GET", "/api/tasks/:id/attachments/:aid", /^\/api\/tasks\/\d+\/attachments\/\d+$/, "attachments", "read", "team", ALL_TENANT_ROLES),
  r("t.att.del", "tenant", "DELETE", "/api/tasks/:id/attachments/:aid", /^\/api\/tasks\/\d+\/attachments\/\d+$/, "attachments", "delete", "team", ALL_TENANT_ROLES),
  r("t.bugs.list", "tenant", "GET", "/api/bugs", /^\/api\/bugs$/, "bugs", "read", "team", ALL_TENANT_ROLES),
  r("t.bugs.create", "tenant", "POST", "/api/bugs", /^\/api\/bugs$/, "bugs", "create", "team", ALL_TENANT_ROLES),
  r("t.bugs.update", "tenant", "PUT", "/api/bugs/:id", /^\/api\/bugs\/\d+$/, "bugs", "update", "team", TASK_EDITOR_ROLES),
  r("t.bugs.delete", "tenant", "DELETE", "/api/bugs/:id", /^\/api\/bugs\/\d+$/, "bugs", "delete", "team", TASK_EDITOR_ROLES),
  r("t.notif.list", "tenant", "GET", "/api/notifications", /^\/api\/notifications$/, "notifications", "read", "self", ALL_TENANT_ROLES),
  r("t.notif.readall", "tenant", "POST", "/api/notifications/mark-all-read", /^\/api\/notifications\/mark-all-read$/, "notifications", "update", "self", ALL_TENANT_ROLES),
  r("t.notif.read", "tenant", "PUT", "/api/notifications/:id/mark-read", /^\/api\/notifications\/\d+\/mark-read$/, "notifications", "update", "self", ALL_TENANT_ROLES),
  r("t.notif.del", "tenant", "DELETE", "/api/notifications/:id", /^\/api\/notifications\/\d+$/, "notifications", "delete", "self", ALL_TENANT_ROLES),

  // ── 7. Tenant Data Plane — Collaboration, Reports, Knowledge, Chatbot ──
  r("t.comm.list", "tenant", "GET", "/api/communications", /^\/api\/communications$/, "communications", "read", "company", HR_ADMIN_ROLES),
  r("t.comm.create", "tenant", "POST", "/api/communications", /^\/api\/communications$/, "communications", "create", "company", HR_ADMIN_ROLES),
  r("t.comm.overview", "tenant", "GET", "/api/communications/overview", /^\/api\/communications\/overview$/, "communications", "read", "company", HR_ADMIN_ROLES),
  r("t.comm.airec", "tenant", "POST", "/api/communications/recommendation", /^\/api\/communications\/recommendation$/, "communications", "ai_recommend", "company", HR_ADMIN_ROLES),
  r("t.comm.appr.list", "tenant", "GET", "/api/communications/approvals", /^\/api\/communications\/approvals$/, "communications", "read_approvals", "company", HR_ADMIN_ROLES),
  r("t.comm.appr.approve", "tenant", "POST", "/api/communications/approvals/:id/approve", /^\/api\/communications\/approvals\/\d+\/approve$/, "communications", "approve", "company", COMPANY_ADMIN_ROLES),
  r("t.comm.appr.reject", "tenant", "POST", "/api/communications/approvals/:id/reject", /^\/api\/communications\/approvals\/\d+\/reject$/, "communications", "reject", "company", COMPANY_ADMIN_ROLES),
  r("t.comm.outbox.metrics", "tenant", "GET", "/api/communications/outbox/metrics", /^\/api\/communications\/outbox\/metrics$/, "communications", "read_outbox", "company", HR_ADMIN_ROLES),
  r("t.comm.outbox.dlq", "tenant", "GET", "/api/communications/outbox/dead-letter", /^\/api\/communications\/outbox\/dead-letter$/, "communications", "read_outbox", "company", HR_ADMIN_ROLES),
  r("t.comm.outbox.replay", "tenant", "POST", "/api/communications/outbox/:id/replay", /^\/api\/communications\/outbox\/\d+\/replay$/, "communications", "replay_outbox", "company", COMPANY_ADMIN_ROLES),
  r("t.rep.ai.health", "tenant", "GET", "/api/reports/ai-health", /^\/api\/reports\/ai-health$/, "reports", "read_health", "department", REPORT_READER_ROLES),
  r("t.rep.ai.gen", "tenant", "POST", "/api/reports/ai-generate", /^\/api\/reports\/ai-generate$/, "reports", "ai_generate", "department", REPORT_READER_ROLES),
  r("t.rep.generate", "tenant", "POST", "/api/reports/generate", /^\/api\/reports\/generate$/, "reports", "generate", "company", REPORT_READER_ROLES),
  r("t.rep.list", "tenant", "GET", "/api/reports", /^\/api\/reports$/, "reports", "read", "department", REPORT_READER_ROLES),
  r("t.rep.create", "tenant", "POST", "/api/reports", /^\/api\/reports$/, "reports", "create", "department", REPORT_READER_ROLES),
  r("t.rep.get", "tenant", "GET", "/api/reports/:id", /^\/api\/reports\/\d+$/, "reports", "read", "department", REPORT_READER_ROLES),
  r("t.kb.assignees", "tenant", "GET", "/api/knowledge/assignees", /^\/api\/knowledge\/assignees$/, "knowledge", "read_assignees", "company", HR_ADMIN_ROLES),
  r("t.kb.col.list", "tenant", "GET", "/api/knowledge/collections", /^\/api\/knowledge\/collections$/, "knowledge", "read", "department", ALL_TENANT_ROLES),
  r("t.kb.col.create", "tenant", "POST", "/api/knowledge/collections", /^\/api\/knowledge\/collections$/, "knowledge", "create", "company", HR_ADMIN_ROLES),
  r("t.kb.col.update", "tenant", "PUT", "/api/knowledge/collections/:id", /^\/api\/knowledge\/collections\/\d+$/, "knowledge", "update", "company", HR_ADMIN_ROLES),
  r("t.kb.col.delete", "tenant", "DELETE", "/api/knowledge/collections/:id", /^\/api\/knowledge\/collections\/\d+$/, "knowledge", "delete", "company", HR_ADMIN_ROLES),
  r("t.kb.docs.list", "tenant", "GET", "/api/knowledge/collections/:id/documents", /^\/api\/knowledge\/collections\/\d+\/documents$/, "knowledge", "read_docs", "department", ALL_TENANT_ROLES),
  r("t.kb.docs.upload", "tenant", "POST", "/api/knowledge/collections/:id/documents", /^\/api\/knowledge\/collections\/\d+\/documents$/, "knowledge", "upload_doc", "company", HR_ADMIN_ROLES),
  r("t.kb.docs.delete", "tenant", "DELETE", "/api/knowledge/documents/:id", /^\/api\/knowledge\/documents\/\d+$/, "knowledge", "delete_doc", "company", HR_ADMIN_ROLES),
  r("t.kb.query", "tenant", "POST", "/api/knowledge/query", /^\/api\/knowledge\/query$/, "knowledge", "query", "department", ALL_TENANT_ROLES),
  r("t.kb.prof.get", "tenant", "GET", "/api/knowledge/collections/:id/profile", /^\/api\/knowledge\/collections\/\d+\/profile$/, "knowledge", "read_profile", "company", ALL_TENANT_ROLES),
  r("t.kb.prof.put", "tenant", "PUT", "/api/knowledge/collections/:id/profile", /^\/api\/knowledge\/collections\/\d+\/profile$/, "knowledge", "update_profile", "company", HR_ADMIN_ROLES),
  r("t.kb.reindex", "tenant", "POST", "/api/knowledge/collections/:id/reindex", /^\/api\/knowledge\/collections\/\d+\/reindex$/, "knowledge", "reindex", "company", HR_ADMIN_ROLES),
  r("t.kb.fts.rebuild", "tenant", "POST", "/api/knowledge/fts5/rebuild", /^\/api\/knowledge\/fts5\/rebuild$/, "knowledge", "rebuild_index", "company", COMPANY_ADMIN_ROLES),
  r("t.dash.employee", "tenant", "GET", "/api/dashboards/employee", /^\/api\/dashboards\/employee$/, "dashboards", "read", "self", ALL_TENANT_ROLES),
  r("t.dash.supervisor", "tenant", "GET", "/api/dashboards/supervisor", /^\/api\/dashboards\/supervisor$/, "dashboards", "read", "team", TASK_EDITOR_ROLES),
  r("t.dash.hr", "tenant", "GET", "/api/dashboards/hr", /^\/api\/dashboards\/hr$/, "dashboards", "read", "company", HR_ADMIN_ROLES),
  r("t.dash.executive", "tenant", "GET", "/api/dashboards/executive", /^\/api\/dashboards\/executive$/, "dashboards", "read", "company", ["Manager", "CEO", "Admin"]),
  r("t.dash.admin", "tenant", "GET", "/api/dashboards/admin", /^\/api\/dashboards\/admin$/, "dashboards", "read", "company", ADMIN_ONLY),
  r("t.search", "tenant", "GET", "/api/search", /^\/api\/search$/, "search", "read", "team", ALL_TENANT_ROLES),
  r("t.chat.list", "tenant", "GET", "/api/chatbot/threads", /^\/api\/chatbot\/threads$/, "chatbot", "read", "self", ALL_TENANT_ROLES),
  r("t.chat.create", "tenant", "POST", "/api/chatbot/threads", /^\/api\/chatbot\/threads$/, "chatbot", "create", "self", ALL_TENANT_ROLES),
  r("t.chat.get", "tenant", "GET", "/api/chatbot/threads/:id", /^\/api\/chatbot\/threads\/\d+$/, "chatbot", "read", "self", ALL_TENANT_ROLES),
  r("t.chat.msg", "tenant", "POST", "/api/chatbot/threads/:id/messages", /^\/api\/chatbot\/threads\/\d+\/messages$/, "chatbot", "send_message", "self", ALL_TENANT_ROLES),

  // ── 8. Tenant Data Plane — Governance, AI, Security, Billing & GDPR ────
  r("t.ai.models", "tenant", "GET", "/api/ai/models", /^\/api\/ai\/models$/, "ai", "read_models", "company", ALL_TENANT_ROLES),
  r("t.ai.discover", "tenant", "POST", "/api/ai/models/discover", /^\/api\/ai\/models\/discover$/, "ai", "discover_models", "company", COMPANY_ADMIN_ROLES),
  r("t.ai.cfg.get", "tenant", "GET", "/api/ai/config", /^\/api\/ai\/config$/, "ai", "read_config", "company", COMPANY_ADMIN_ROLES),
  r("t.ai.cfg.put", "tenant", "PUT", "/api/ai/config", /^\/api\/ai\/config$/, "ai", "update_config", "company", COMPANY_ADMIN_ROLES),
  r("t.ai.logs", "tenant", "GET", "/api/ai/logs", /^\/api\/ai\/logs$/, "ai", "read_logs", "company", COMPANY_ADMIN_ROLES),
  r("t.ai.usage", "tenant", "GET", "/api/ai/usage-by-key", /^\/api\/ai\/usage-by-key$/, "ai", "read_usage", "company", COMPANY_ADMIN_ROLES),
  r("t.aicfg.list", "tenant", "GET", "/api/ai-configs", /^\/api\/ai-configs$/, "ai_configs", "read", "company", ADMIN_ONLY),
  r("t.aicfg.put", "tenant", "PUT", "/api/ai-configs/:key", /^\/api\/ai-configs\/[a-z0-9_-]{2,64}$/i, "ai_configs", "update", "company", ADMIN_ONLY),
  r("t.aireg.catalog", "tenant", "GET", "/api/ai/registry/catalog", /^\/api\/ai\/registry\/catalog$/, "ai_registry", "read_catalog", "company", ALL_TENANT_ROLES),
  r("t.aireg.pol.get", "tenant", "GET", "/api/ai/registry/policy", /^\/api\/ai\/registry\/policy$/, "ai_registry", "read_policy", "company", ALL_TENANT_ROLES),
  r("t.aireg.pol.put", "tenant", "PUT", "/api/ai/registry/policy", /^\/api\/ai\/registry\/policy$/, "ai_registry", "update_policy", "company", COMPANY_ADMIN_ROLES),
  r("t.aireg.pref.get", "tenant", "GET", "/api/ai/registry/preferences/me", /^\/api\/ai\/registry\/preferences\/me$/, "ai_registry", "read_pref", "self", ALL_TENANT_ROLES),
  r("t.aireg.pref.put", "tenant", "PUT", "/api/ai/registry/preferences/me", /^\/api\/ai\/registry\/preferences\/me$/, "ai_registry", "update_pref", "self", ALL_TENANT_ROLES),
  r("t.aireg.conn.list", "tenant", "GET", "/api/ai/registry/connections", /^\/api\/ai\/registry\/connections$/, "ai_registry", "read_connections", "self", ALL_TENANT_ROLES),
  r("t.aireg.ws.get", "tenant", "GET", "/api/ai/registry/connections/workspace", /^\/api\/ai\/registry\/connections\/workspace$/, "ai_registry", "read_ws_connections", "company", ALL_TENANT_ROLES),
  r("t.aireg.ws.post", "tenant", "POST", "/api/ai/registry/connections/workspace", /^\/api\/ai\/registry\/connections\/workspace$/, "ai_registry", "create_ws_connection", "company", COMPANY_ADMIN_ROLES),
  r("t.aireg.pers.get", "tenant", "GET", "/api/ai/registry/connections/personal", /^\/api\/ai\/registry\/connections\/personal$/, "ai_registry", "read_personal_connections", "self", ALL_TENANT_ROLES),
  r("t.aireg.pers.post", "tenant", "POST", "/api/ai/registry/connections/personal", /^\/api\/ai\/registry\/connections\/personal$/, "ai_registry", "create_personal_connection", "self", ALL_TENANT_ROLES),
  r("t.aireg.conn.rotate", "tenant", "POST", "/api/ai/registry/connections/:id/rotate", /^\/api\/ai\/registry\/connections\/\d+\/rotate$/, "ai_registry", "rotate_connection", "self", ALL_TENANT_ROLES),
  r("t.aireg.conn.revoke", "tenant", "POST", "/api/ai/registry/connections/:id/revoke", /^\/api\/ai\/registry\/connections\/\d+\/revoke$/, "ai_registry", "revoke_connection", "self", ALL_TENANT_ROLES),
  r("t.aireg.conn.probe", "tenant", "POST", "/api/ai/registry/connections/:id/probe", /^\/api\/ai\/registry\/connections\/\d+\/probe$/, "ai_registry", "probe_connection", "self", ALL_TENANT_ROLES),
  r("t.aireg.conn.del", "tenant", "DELETE", "/api/ai/registry/connections/:id", /^\/api\/ai\/registry\/connections\/\d+$/, "ai_registry", "delete_connection", "self", ALL_TENANT_ROLES),
  r("t.aireg.invoke", "tenant", "POST", "/api/ai/registry/invoke", /^\/api\/ai\/registry\/invoke$/, "ai_registry", "invoke", "self", ALL_TENANT_ROLES),
  r("t.aireg.attr", "tenant", "GET", "/api/ai/registry/usage-attribution", /^\/api\/ai\/registry\/usage-attribution$/, "ai_registry", "read_usage", "self", ALL_TENANT_ROLES),
  r("t.agents.catalog", "tenant", "GET", "/api/agents/catalog", /^\/api\/agents\/catalog$/, "agents", "read_catalog", "company", ALL_TENANT_ROLES),
  r("t.agents.controls", "tenant", "GET", "/api/agents/controls", /^\/api\/agents\/controls$/, "agents", "read_controls", "company", COMPANY_ADMIN_ROLES),
  r("t.agents.kill", "tenant", "PUT", "/api/agents/:key/kill-switch", /^\/api\/agents\/[a-z0-9_]+\/kill-switch$/i, "agents", "kill_switch", "company", COMPANY_ADMIN_ROLES),
  r("t.agents.runs.list", "tenant", "GET", "/api/agents/runs", /^\/api\/agents\/runs$/, "agents", "read_runs", "self", ALL_TENANT_ROLES),
  r("t.agents.runs.get", "tenant", "GET", "/api/agents/runs/:id", /^\/api\/agents\/runs\/\d+$/, "agents", "read_runs", "self", ALL_TENANT_ROLES),
  r("t.agents.drafts.list", "tenant", "GET", "/api/agents/drafts", /^\/api\/agents\/drafts$/, "agents", "read_drafts", "self", ALL_TENANT_ROLES),
  r("t.agents.drafts.get", "tenant", "GET", "/api/agents/drafts/:id", /^\/api\/agents\/drafts\/\d+$/, "agents", "read_drafts", "self", ALL_TENANT_ROLES),
  r("t.agents.drafts.put", "tenant", "PUT", "/api/agents/drafts/:id", /^\/api\/agents\/drafts\/\d+$/, "agents", "edit_draft", "self", ALL_TENANT_ROLES),
  r("t.agents.drafts.approve", "tenant", "POST", "/api/agents/drafts/:id/approve", /^\/api\/agents\/drafts\/\d+\/approve$/, "agents", "approve_draft", "team", ALL_TENANT_ROLES),
  r("t.agents.drafts.reject", "tenant", "POST", "/api/agents/drafts/:id/reject", /^\/api\/agents\/drafts\/\d+\/reject$/, "agents", "reject_draft", "self", ALL_TENANT_ROLES),
  r("t.agents.invoke", "tenant", "POST", "/api/agents/:key/invoke", /^\/api\/agents\/[a-z0-9_]+\/invoke$/i, "agents", "invoke", "team", ALL_TENANT_ROLES),
  r("t.audit.list", "tenant", "GET", "/api/audit-logs", /^\/api\/audit-logs$/, "audit", "read", "company", COMPANY_ADMIN_ROLES),
  r("t.audit.export", "tenant", "GET", "/api/audit-logs/export", /^\/api\/audit-logs\/export$/, "audit", "export", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.roles", "tenant", "GET", "/api/security/roles", /^\/api\/security\/roles$/, "security", "read_self_role", "self", ALL_TENANT_ROLES),
  r("t.sec.matrix", "tenant", "GET", "/api/security/permission-matrix", /^\/api\/security\/permission-matrix$/, "security", "read_matrix", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.overview", "tenant", "GET", "/api/security/overview", /^\/api\/security\/overview$/, "security", "read", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.events", "tenant", "GET", "/api/security/events", /^\/api\/security\/events$/, "security", "read_events", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.blocks.create", "tenant", "POST", "/api/security/blocks", /^\/api\/security\/blocks$/, "security", "block", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.blocks.del", "tenant", "DELETE", "/api/security/blocks/:id", /^\/api\/security\/blocks\/\d+$/, "security", "unblock", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.verify", "tenant", "POST", "/api/security/verify-chain", /^\/api\/security\/verify-chain$/, "security", "verify_chain", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.sess.list", "tenant", "GET", "/api/security/tenant-sessions", /^\/api\/security\/tenant-sessions$/, "security", "read_sessions", "company", COMPANY_ADMIN_ROLES),
  r("t.sec.sess.del", "tenant", "DELETE", "/api/security/tenant-sessions/:id", /^\/api\/security\/tenant-sessions\/[a-f0-9-]+$/i, "security", "revoke_session", "company", COMPANY_ADMIN_ROLES),
  r("t.jobs.dlq", "tenant", "GET", "/api/jobs/dead-letter", /^\/api\/jobs\/dead-letter$/, "jobs", "read_dlq", "company", COMPANY_ADMIN_ROLES),
  r("t.jobs.replay", "tenant", "POST", "/api/jobs/:id/replay", /^\/api\/jobs\/\d+\/replay$/, "jobs", "replay", "company", COMPANY_ADMIN_ROLES),
  r("t.tenant.usage", "tenant", "GET", "/api/tenant/usage", /^\/api\/tenant\/usage$/, "tenant", "read_usage", "company", ALL_TENANT_ROLES),
  r("t.tenant.entitlements", "tenant", "GET", "/api/tenant/entitlements", /^\/api\/tenant\/entitlements$/, "tenant", "read_entitlements", "company", ALL_TENANT_ROLES),
  r("t.tenant.region.get", "tenant", "GET", "/api/tenant/region", /^\/api\/tenant\/region$/, "tenant_region", "read", "company", ALL_TENANT_ROLES),
  r("t.tenant.region.put", "tenant", "PUT", "/api/tenant/region", /^\/api\/tenant\/region$/, "tenant_region", "update", "company", COMPANY_ADMIN_ROLES),
  r("t.tenant.freetier", "tenant", "GET", "/api/tenant/free-tier-status", /^\/api\/tenant\/free-tier-status$/, "tenant", "read_free_tier", "company", ALL_TENANT_ROLES),
  r("t.export.history", "tenant", "GET", "/api/tenant-export/history", /^\/api\/tenant-export\/history$/, "tenant_export", "read_history", "company", COMPANY_ADMIN_ROLES),
  r("t.export.download", "tenant", "POST", "/api/tenant-export/download", /^\/api\/tenant-export\/download$/, "tenant_export", "download", "company", COMPANY_ADMIN_ROLES),
  r("t.gdpr.export", "tenant", "GET", "/api/gdpr/me/export", /^\/api\/gdpr\/me\/export$/, "gdpr", "export_self", "self", ALL_TENANT_ROLES),
  r("t.gdpr.erase", "tenant", "POST", "/api/gdpr/me/erase", /^\/api\/gdpr\/me\/erase$/, "gdpr", "erase_self", "self", ALL_TENANT_ROLES),
  r("t.billing.plans", "tenant", "GET", "/api/billing/plans", /^\/api\/billing\/plans$/, "billing", "read_plans", "company", ALL_TENANT_ROLES),
  r("t.billing.summary", "tenant", "GET", "/api/billing/summary", /^\/api\/billing\/summary$/, "billing", "read_summary", "company", COMPANY_ADMIN_ROLES),
  r("t.billing.customer", "tenant", "PUT", "/api/billing/customer", /^\/api\/billing\/customer$/, "billing", "update_customer", "company", COMPANY_ADMIN_ROLES),
  r("t.billing.checkout", "tenant", "POST", "/api/billing/checkout-session", /^\/api\/billing\/checkout-session$/, "billing", "checkout", "company", COMPANY_ADMIN_ROLES),
  r("t.billing.complete", "tenant", "POST", "/api/billing/checkout-session/:token/complete", /^\/api\/billing\/checkout-session\/[A-Za-z0-9_-]+\/complete$/, "billing", "complete_checkout", "company", COMPANY_ADMIN_ROLES),
  r("t.billing.cancel", "tenant", "POST", "/api/billing/cancel", /^\/api\/billing\/cancel$/, "billing", "cancel", "company", COMPANY_ADMIN_ROLES),
  r("t.billing.reactivate", "tenant", "POST", "/api/billing/reactivate", /^\/api\/billing\/reactivate$/, "billing", "reactivate", "company", COMPANY_ADMIN_ROLES),
  r("t.billing.refund", "tenant", "POST", "/api/billing/invoices/:id/refund", /^\/api\/billing\/invoices\/\d+\/refund$/, "billing", "refund", "company", COMPANY_ADMIN_ROLES),

  // ── 8. Phase 6 Tenant Data Plane — HR Modules (Attendance, Leave, Workforce) ──
  r("t.att.today", "tenant", "GET", "/api/attendance/me/today", /^\/api\/attendance\/me\/today$/, "attendance", "read_self", "self", ALL_TENANT_ROLES),
  r("t.att.in", "tenant", "POST", "/api/attendance/clock-in", /^\/api\/attendance\/clock-in$/, "attendance", "clock_in", "self", ALL_TENANT_ROLES),
  r("t.att.out", "tenant", "POST", "/api/attendance/clock-out", /^\/api\/attendance\/clock-out$/, "attendance", "clock_out", "self", ALL_TENANT_ROLES),
  r("t.att.ts", "tenant", "GET", "/api/attendance/me/timesheet", /^\/api\/attendance\/me\/timesheet$/, "attendance", "read_self", "self", ALL_TENANT_ROLES),
  r("t.att.team", "tenant", "GET", "/api/attendance/team", /^\/api\/attendance\/team$/, "attendance", "read_team", "team", REPORT_READER_ROLES),
  r("t.att.sched.gen", "tenant", "POST", "/api/attendance/schedule/generate", /^\/api\/attendance\/schedule\/generate$/, "attendance", "generate_schedule", "company", HR_ADMIN_ROLES),
  r("t.att.sched.rec", "tenant", "POST", "/api/attendance/schedule/reconcile-missed", /^\/api\/attendance\/schedule\/reconcile-missed$/, "attendance", "reconcile_missed", "company", HR_ADMIN_ROLES),
  r("t.att.shifts.list", "tenant", "GET", "/api/attendance/shifts", /^\/api\/attendance\/shifts$/, "attendance", "read_shifts", "company", ALL_TENANT_ROLES),
  r("t.att.shifts.create", "tenant", "POST", "/api/attendance/shifts", /^\/api\/attendance\/shifts$/, "attendance", "create_shift", "company", HR_ADMIN_ROLES),
  r("t.att.shifts.put", "tenant", "PUT", "/api/attendance/shifts/:id", /^\/api\/attendance\/shifts\/\d+$/, "attendance", "update_shift", "company", HR_ADMIN_ROLES),
  r("t.att.assign.me", "tenant", "GET", "/api/attendance/assignments/me", /^\/api\/attendance\/assignments\/me$/, "attendance", "read_self", "self", ALL_TENANT_ROLES),
  r("t.att.assign.emp", "tenant", "GET", "/api/attendance/assignments/:userId", /^\/api\/attendance\/assignments\/\d+$/, "attendance", "read_team", "team", REPORT_READER_ROLES),
  r("t.att.assign.create", "tenant", "POST", "/api/attendance/assignments", /^\/api\/attendance\/assignments$/, "attendance", "assign_shift", "company", HR_ADMIN_ROLES),
  r("t.att.assign.close", "tenant", "POST", "/api/attendance/assignments/:id/close", /^\/api\/attendance\/assignments\/\d+\/close$/, "attendance", "close_shift", "company", HR_ADMIN_ROLES),
  r("t.att.adjust", "tenant", "POST", "/api/attendance/records/:id/adjust", /^\/api\/attendance\/records\/\d+\/adjust$/, "attendance", "adjust", "team", REPORT_READER_ROLES),
  r("t.att.corr.list", "tenant", "GET", "/api/attendance/corrections", /^\/api\/attendance\/corrections$/, "attendance", "read_corrections", "team", ALL_TENANT_ROLES),
  r("t.att.corr.create", "tenant", "POST", "/api/attendance/corrections", /^\/api\/attendance\/corrections$/, "attendance", "create_correction", "self", ALL_TENANT_ROLES),
  r("t.att.corr.decide", "tenant", "POST", "/api/attendance/corrections/:id/decision", /^\/api\/attendance\/corrections\/\d+\/decision$/, "attendance", "decide_correction", "team", REPORT_READER_ROLES),

  r("t.leave.types.list", "tenant", "GET", "/api/leave/types", /^\/api\/leave\/types$/, "leave", "read_types", "company", ALL_TENANT_ROLES),
  r("t.leave.types.create", "tenant", "POST", "/api/leave/types", /^\/api\/leave\/types$/, "leave", "create_type", "company", HR_ADMIN_ROLES),
  r("t.leave.types.put", "tenant", "PUT", "/api/leave/types/:id", /^\/api\/leave\/types\/\d+$/, "leave", "update_type", "company", HR_ADMIN_ROLES),
  r("t.leave.bal.me", "tenant", "GET", "/api/leave/balances/me", /^\/api\/leave\/balances\/me$/, "leave", "read_self", "self", ALL_TENANT_ROLES),
  r("t.leave.bal.emp", "tenant", "GET", "/api/leave/balances/:userId", /^\/api\/leave\/balances\/\d+$/, "leave", "read_team", "team", REPORT_READER_ROLES),
  r("t.leave.bal.set", "tenant", "PUT", "/api/leave/balances/:userId/:typeId/:year", /^\/api\/leave\/balances\/\d+\/\d+\/\d+$/, "leave", "set_balance", "company", HR_ADMIN_ROLES),
  r("t.leave.req.me", "tenant", "GET", "/api/leave/requests/me", /^\/api\/leave\/requests\/me$/, "leave", "read_self", "self", ALL_TENANT_ROLES),
  r("t.leave.req.inbox", "tenant", "GET", "/api/leave/requests/inbox", /^\/api\/leave\/requests\/inbox$/, "leave", "read_inbox", "team", REPORT_READER_ROLES),
  r("t.leave.req.create", "tenant", "POST", "/api/leave/requests", /^\/api\/leave\/requests$/, "leave", "create_request", "self", ALL_TENANT_ROLES),
  r("t.leave.req.decide", "tenant", "POST", "/api/leave/requests/:id/decision", /^\/api\/leave\/requests\/\d+\/decision$/, "leave", "decide_request", "team", REPORT_READER_ROLES),
  r("t.leave.req.cancel", "tenant", "POST", "/api/leave/requests/:id/cancel", /^\/api\/leave\/requests\/\d+\/cancel$/, "leave", "cancel_request", "self", ALL_TENANT_ROLES),
  r("t.leave.cal.get", "tenant", "GET", "/api/leave/calendar-settings", /^\/api\/leave\/calendar-settings$/, "leave", "read_calendar", "company", ALL_TENANT_ROLES),
  r("t.leave.cal.put", "tenant", "PUT", "/api/leave/calendar-settings", /^\/api\/leave\/calendar-settings$/, "leave", "update_calendar", "company", HR_ADMIN_ROLES),
  r("t.leave.hol.list", "tenant", "GET", "/api/leave/holidays", /^\/api\/leave\/holidays$/, "leave", "read_holidays", "company", ALL_TENANT_ROLES),
  r("t.leave.hol.create", "tenant", "POST", "/api/leave/holidays", /^\/api\/leave\/holidays$/, "leave", "create_holiday", "company", HR_ADMIN_ROLES),

  r("t.wf.summary", "tenant", "GET", "/api/hr-workforce/summary", /^\/api\/hr-workforce\/summary$/, "hr_workforce", "read_summary", "team", ALL_TENANT_ROLES),
  r("t.wf.app.list", "tenant", "GET", "/api/hr-workforce/applicants", /^\/api\/hr-workforce\/applicants$/, "hr_workforce", "read_applicants", "company", HR_ADMIN_ROLES),
  r("t.wf.app.create", "tenant", "POST", "/api/hr-workforce/applicants", /^\/api\/hr-workforce\/applicants$/, "hr_workforce", "create_applicant", "company", HR_ADMIN_ROLES),
  r("t.wf.app.stage", "tenant", "PUT", "/api/hr-workforce/applicants/:id/stage", /^\/api\/hr-workforce\/applicants\/\d+\/stage$/, "hr_workforce", "update_applicant", "company", HR_ADMIN_ROLES),
  r("t.wf.onb.list", "tenant", "GET", "/api/hr-workforce/onboarding", /^\/api\/hr-workforce\/onboarding$/, "hr_workforce", "read_onboarding", "team", ALL_TENANT_ROLES),
  r("t.wf.onb.create", "tenant", "POST", "/api/hr-workforce/onboarding", /^\/api\/hr-workforce\/onboarding$/, "hr_workforce", "create_onboarding", "company", HR_ADMIN_ROLES),
  r("t.wf.onb.done", "tenant", "PUT", "/api/hr-workforce/onboarding/:id/complete", /^\/api\/hr-workforce\/onboarding\/\d+\/complete$/, "hr_workforce", "complete_onboarding", "team", ALL_TENANT_ROLES),
  r("t.wf.goals.list", "tenant", "GET", "/api/hr-workforce/goals", /^\/api\/hr-workforce\/goals$/, "hr_workforce", "read_goals", "team", ALL_TENANT_ROLES),
  r("t.wf.goals.create", "tenant", "POST", "/api/hr-workforce/goals", /^\/api\/hr-workforce\/goals$/, "hr_workforce", "create_goal", "team", ALL_TENANT_ROLES),
  r("t.wf.goals.prog", "tenant", "PUT", "/api/hr-workforce/goals/:id/progress", /^\/api\/hr-workforce\/goals\/\d+\/progress$/, "hr_workforce", "update_goal", "team", ALL_TENANT_ROLES),
  r("t.wf.exp.list", "tenant", "GET", "/api/hr-workforce/expenses", /^\/api\/hr-workforce\/expenses$/, "hr_workforce", "read_expenses", "team", ALL_TENANT_ROLES),
  r("t.wf.exp.create", "tenant", "POST", "/api/hr-workforce/expenses", /^\/api\/hr-workforce\/expenses$/, "hr_workforce", "create_expense", "self", ALL_TENANT_ROLES),
  r("t.wf.exp.decide", "tenant", "POST", "/api/hr-workforce/expenses/:id/decision", /^\/api\/hr-workforce\/expenses\/\d+\/decision$/, "hr_workforce", "decide_expense", "team", REPORT_READER_ROLES),
  r("t.wf.assets.list", "tenant", "GET", "/api/hr-workforce/assets", /^\/api\/hr-workforce\/assets$/, "hr_workforce", "read_assets", "self", ALL_TENANT_ROLES),
  r("t.wf.assets.create", "tenant", "POST", "/api/hr-workforce/assets", /^\/api\/hr-workforce\/assets$/, "hr_workforce", "create_asset", "company", HR_ADMIN_ROLES),
  r("t.wf.assets.assign", "tenant", "POST", "/api/hr-workforce/assets/:id/assign", /^\/api\/hr-workforce\/assets\/\d+\/assign$/, "hr_workforce", "assign_asset", "company", HR_ADMIN_ROLES),
  r("t.wf.assets.return", "tenant", "POST", "/api/hr-workforce/assets/:id/return", /^\/api\/hr-workforce\/assets\/\d+\/return$/, "hr_workforce", "return_asset", "company", HR_ADMIN_ROLES),
  r("t.wf.ben.plans.list", "tenant", "GET", "/api/hr-workforce/benefits/plans", /^\/api\/hr-workforce\/benefits\/plans$/, "hr_workforce", "read_benefits", "company", ALL_TENANT_ROLES),
  r("t.wf.ben.plans.create", "tenant", "POST", "/api/hr-workforce/benefits/plans", /^\/api\/hr-workforce\/benefits\/plans$/, "hr_workforce", "create_benefit", "company", HR_ADMIN_ROLES),
  r("t.wf.ben.enr.list", "tenant", "GET", "/api/hr-workforce/benefits/enrollments", /^\/api\/hr-workforce\/benefits\/enrollments$/, "hr_workforce", "read_enrollments", "team", ALL_TENANT_ROLES),
  r("t.wf.ben.enr.create", "tenant", "POST", "/api/hr-workforce/benefits/enrollments", /^\/api\/hr-workforce\/benefits\/enrollments$/, "hr_workforce", "enroll_benefit", "self", ALL_TENANT_ROLES),
  r("t.wf.ben.enr.decide", "tenant", "POST", "/api/hr-workforce/benefits/enrollments/:id/decision", /^\/api\/hr-workforce\/benefits\/enrollments\/\d+\/decision$/, "hr_workforce", "decide_enrollment", "company", HR_ADMIN_ROLES),

  // ── 9. Phase 7 Tenant Data Plane — Payroll (strictly HR & Admin; CEO self-only) ──
  r("t.pay.me", "tenant", "GET", "/api/payroll/me/payslips", /^\/api\/payroll\/me\/payslips$/, "payroll", "read_self", "self", ALL_TENANT_ROLES),
  r("t.pay.slip.get", "tenant", "GET", "/api/payroll/payslips/:id", /^\/api\/payroll\/payslips\/\d+$/, "payroll", "read_payslip", "self", ALL_TENANT_ROLES),
  r("t.pay.slip.put", "tenant", "PUT", "/api/payroll/payslips/:id", /^\/api\/payroll\/payslips\/\d+$/, "payroll", "update_payslip", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.slip.paid", "tenant", "POST", "/api/payroll/payslips/:id/mark-paid", /^\/api\/payroll\/payslips\/\d+\/mark-paid$/, "payroll", "mark_paid", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.comp.list", "tenant", "GET", "/api/payroll/components", /^\/api\/payroll\/components$/, "payroll", "read_components", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.comp.create", "tenant", "POST", "/api/payroll/components", /^\/api\/payroll\/components$/, "payroll", "create_component", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.comp.put", "tenant", "PUT", "/api/payroll/components/:id", /^\/api\/payroll\/components\/\d+$/, "payroll", "update_component", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.per.list", "tenant", "GET", "/api/payroll/periods", /^\/api\/payroll\/periods$/, "payroll", "read_periods", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.per.create", "tenant", "POST", "/api/payroll/periods", /^\/api\/payroll\/periods$/, "payroll", "create_period", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.per.slips.list", "tenant", "GET", "/api/payroll/periods/:id/payslips", /^\/api\/payroll\/periods\/\d+\/payslips$/, "payroll", "read_period_payslips", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.per.slips.create", "tenant", "POST", "/api/payroll/periods/:id/payslips", /^\/api\/payroll\/periods\/\d+\/payslips$/, "payroll", "create_payslip", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.per.approve", "tenant", "POST", "/api/payroll/periods/:id/approve", /^\/api\/payroll\/periods\/\d+\/approve$/, "payroll", "approve_period", "company", PAYROLL_ADMIN_ROLES),
  r("t.pay.per.export", "tenant", "GET", "/api/payroll/periods/:id/export", /^\/api\/payroll\/periods\/\d+\/export$/, "payroll", "export_period", "company", PAYROLL_ADMIN_ROLES),
]);

export function resolveRoutePolicy(method, path, surfaceFilter = null) {
  const m = String(method || "").toUpperCase();
  const p = String(path || "");
  for (const entry of PERMISSION_MATRIX) {
    if (surfaceFilter && entry.surface !== surfaceFilter) continue;
    if (entry.method === m && entry.pattern.test(p)) return entry;
  }
  return null;
}

export function enforceTenantRoutePermission(method, path, tenant) {
  const policy = resolveRoutePolicy(method, path, "tenant");
  if (!policy) return null; // Let router return 404 NOT_FOUND for unknown routes
  const role = normalizeTenantRole(tenant?.role);
  if (!role || !policy.allowedRoles.includes(role)) {
    throw new GatewayError(
      403,
      "FORBIDDEN",
      `Role '${tenant?.role ?? "unknown"}' is not permitted to perform '${policy.action}' on '${policy.resource}'.`,
    );
  }
  return policy;
}

export function enforcePlatformRoutePermission(method, path, platformCtx) {
  const policy = resolveRoutePolicy(method, path, "platform");
  if (!policy) return null; // Let router return 404 NOT_FOUND
  const role = platformCtx?.role;
  if (!role || !policy.allowedRoles.includes(role)) {
    throw new GatewayError(
      403,
      "FORBIDDEN",
      `Platform role '${role ?? "unknown"}' is not permitted to perform '${policy.action}' on '${policy.resource}'.`,
    );
  }
  return policy;
}

// Payroll & Salary Access Policy (TASKTUNE_AGENT_PLAN.md §5):
// Only HR, Company Admin, and the employee's own payslips are allowed.
export function assertPayrollSalaryAccess(tenant, targetEmployeeUserId, { targetCompanyId = null } = {}) {
  if (!tenant) {
    throw new GatewayError(401, "UNAUTHORIZED", "Authentication required.");
  }
  if (targetCompanyId !== null && targetCompanyId !== undefined && Number(targetCompanyId) !== Number(tenant.companyId)) {
    throw new GatewayError(403, "TENANT_MISMATCH", "Cross-company payroll access is strictly forbidden.");
  }
  const role = normalizeTenantRole(tenant.role);
  if (role && PAYROLL_ADMIN_ROLES.includes(role)) {
    return { allowed: true, scope: "company" };
  }
  const targetId = Number(targetEmployeeUserId);
  if (Number.isSafeInteger(targetId) && targetId > 0 && targetId === Number(tenant.userId)) {
    return { allowed: true, scope: "self" };
  }
  throw new GatewayError(
    403,
    "PAYROLL_ACCESS_DENIED",
    "Payroll and salary records are restricted to HR, Company Admin, and the employee's own payslips.",
  );
}

export function serializePermissionMatrix() {
  return {
    version: "phase3-v1",
    roles: TENANT_ROLES,
    platformRoles: PLATFORM_ROLES,
    scopes: PERMISSION_SCOPES,
    payrollSalaryPolicy: {
      companyWideRoles: PAYROLL_ADMIN_ROLES,
      selfOnlyRoles: TENANT_ROLES.filter((role) => !PAYROLL_ADMIN_ROLES.includes(role)),
      crossCompanyAllowed: false,
    },
    routes: PERMISSION_MATRIX.map(({ pattern: _omit, ...rest }) => rest),
  };
}
