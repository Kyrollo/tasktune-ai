// CF-04 P1 Identity, RBAC & Administration Repository
// Authoritative .NET controllers:
//   - UsersController.cs (10 actions)
//   - UserPermissionsController.cs (3 actions)
//   - CompaniesController.cs (2 actions)
//   - AuditLogsController.cs (2 actions)

import { buildCursorPage, decodeCursor, encodeCursor, parsePageLimit } from "./pagination.mjs";
import { GatewayError } from "./errors.mjs";
import { redactSecrets } from "./provider_egress.mjs";
import { enqueueTransactionalEmail, resolveAppBaseUrl, resolveRequestLocale } from "./email_service.mjs";

const ROLE_NAMES = ["Employee", "Supervisor", "Manager", "HR", "CEO", "Admin"];
const ROLE_CODE_TO_D1_ROLE = ["Member", "Member", "Manager", "Member", "Owner", "Admin"];

const ALLOWED_RESOURCES = new Set([
  "employees", "tasks", "projects", "reports", "attendance", "leave",
  "payroll", "hr_cases", "documents", "org_chart", "permissions", "integrations",
]);
const ALLOWED_ACTIONS = new Set([
  "read", "create", "update", "delete", "approve", "export", "manage",
]);
const ALLOWED_SCOPES = new Set([
  "self", "team", "department", "company", "selected",
]);

function nowIso() {
  return new Date().toISOString();
}

function splitName(displayName) {
  const parts = String(displayName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function roleCodeOf(row) {
  if (row.role_code !== null && row.role_code !== undefined) return Number(row.role_code);
  const idx = ROLE_NAMES.indexOf(row.role);
  return idx >= 0 ? idx : 0;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPasswordPbkdf2(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  return `pbkdf2_sha256$100000$${b64(salt)}$${b64(bits)}`;
}

async function assertDeptPosInTenant(repo, departmentId, positionId) {
  if (departmentId !== null && departmentId !== undefined) {
    const dep = await repo.db
      .prepare("SELECT id FROM departments WHERE company_id = ? AND id = ?")
      .bind(repo.companyId, Number(departmentId))
      .first();
    if (!dep) return false;
  }
  if (positionId !== null && positionId !== undefined) {
    const pos = await repo.db
      .prepare("SELECT id, department_id FROM positions WHERE company_id = ? AND id = ?")
      .bind(repo.companyId, Number(positionId))
      .first();
    if (!pos) return false;
    if (
      departmentId !== null &&
      departmentId !== undefined &&
      pos.department_id !== null &&
      Number(pos.department_id) !== Number(departmentId)
    ) {
      return false;
    }
  }
  return true;
}

// ── UsersController (10 actions) ─────────────────────────────────────────

export async function listUsers(repo, { page = 1, pageSize = 25, includeInactive = false, cursor = null } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = parsePageLimit(pageSize, 25, 100);
  const decodedCursor = cursor ? decodeCursor(cursor) : null;
  const baseWhere = includeInactive ? "u.company_id = ?" : "u.company_id = ? AND u.is_active = 1";
  const countRow = await repo.db
    .prepare(`SELECT COUNT(*) AS cnt FROM users u WHERE ${baseWhere}`)
    .bind(repo.companyId)
    .first();
  const totalCount = Number(countRow?.cnt || 0);
  const where = decodedCursor?.id !== undefined ? `${baseWhere} AND u.id > ?` : baseWhere;
  const queryBinds = decodedCursor?.id !== undefined
    ? [repo.companyId, Number(decodedCursor.id), ps + 1]
    : [repo.companyId, ps, (p - 1) * ps];
  const tail = decodedCursor?.id !== undefined ? "ORDER BY u.id ASC LIMIT ?" : "ORDER BY u.id ASC LIMIT ? OFFSET ?";
  const { results } = await repo.db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
              oa.department_id, d.department_name, oa.position_id, pos.position_title
       FROM users u
       LEFT JOIN user_org_assignments oa ON oa.company_id = u.company_id AND oa.user_id = u.id
       LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
       LEFT JOIN positions pos ON pos.company_id = oa.company_id AND pos.id = oa.position_id
       WHERE ${where}
       ${tail}`,
    )
    .bind(...queryBinds)
    .all();

  const rawRows = results || [];
  const pageData = decodedCursor?.id !== undefined
    ? buildCursorPage(rawRows, ps, (r) => ({ id: Number(r.id) }))
    : {
        slice: rawRows,
        hasMore: (p - 1) * ps + rawRows.length < totalCount,
        nextCursor: (p - 1) * ps + rawRows.length < totalCount && rawRows.length > 0
          ? encodeCursor({ id: Number(rawRows[rawRows.length - 1].id) })
          : null,
      };

  const items = pageData.slice.map((u) => {
    const { firstName, lastName } = splitName(u.display_name);
    return {
      userId: Number(u.id),
      firstName,
      lastName,
      fullName: u.display_name,
      email: u.email,
      phone: null,
      role: roleCodeOf(u),
      isActive: Number(u.is_active) === 1,
      departmentId: u.department_id !== null ? Number(u.department_id) : null,
      departmentName: u.department_name ?? null,
      positionId: u.position_id !== null ? Number(u.position_id) : null,
      positionTitle: u.position_title ?? null,
    };
  });
  return { items, totalCount, hasMore: pageData.hasMore, nextCursor: pageData.nextCursor };
}

export async function listAssignableUsers(repo) {
  const { results } = await repo.db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, u.role_code,
              oa.department_id, d.department_name, pos.position_title
       FROM users u
       LEFT JOIN user_org_assignments oa ON oa.company_id = u.company_id AND oa.user_id = u.id
       LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
       LEFT JOIN positions pos ON pos.company_id = oa.company_id AND pos.id = oa.position_id
       WHERE u.company_id = ? AND u.is_active = 1
       ORDER BY u.display_name ASC, u.id ASC
       LIMIT 500`,
    )
    .bind(repo.companyId)
    .all();

  return {
    items: (results || []).map((u) => {
      const { firstName, lastName } = splitName(u.display_name);
      return {
        userId: Number(u.id),
        firstName,
        lastName,
        fullName: u.display_name,
        email: u.email,
        role: roleCodeOf(u),
        departmentId: u.department_id !== null ? Number(u.department_id) : null,
        departmentName: u.department_name ?? null,
        positionTitle: u.position_title ?? null,
      };
    }),
  };
}

export async function getUserProfile(repo, userId) {
  const u = await repo.db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
              oa.department_id, d.department_name, oa.position_id, pos.position_title
       FROM users u
       LEFT JOIN user_org_assignments oa ON oa.company_id = u.company_id AND oa.user_id = u.id
       LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
       LEFT JOIN positions pos ON pos.company_id = oa.company_id AND pos.id = oa.position_id
       WHERE u.company_id = ? AND u.id = ?`,
    )
    .bind(repo.companyId, Number(userId))
    .first();
  if (!u) throw new GatewayError(404, "NOT_FOUND", "User not found.");

  const today = nowIso().slice(0, 10);
  const managerRow = await repo.db
    .prepare(
      `SELECT rl.id AS reporting_line_id, p.id AS user_id, p.display_name AS full_name, pos.position_title AS position
       FROM employee_reporting_lines rl
       JOIN users p ON p.company_id = rl.company_id AND p.id = rl.manager_user_id
       LEFT JOIN user_org_assignments oa ON oa.company_id = p.company_id AND oa.user_id = p.id
       LEFT JOIN positions pos ON pos.company_id = oa.company_id AND pos.id = oa.position_id
       WHERE rl.company_id = ? AND rl.employee_user_id = ? AND rl.is_primary = 1
         AND rl.relationship_type = 'line' AND rl.effective_from <= ?
         AND (rl.effective_to IS NULL OR rl.effective_to >= ?) AND p.is_active = 1
       LIMIT 1`,
    )
    .bind(repo.companyId, Number(userId), today, today)
    .first();

  const drRes = await repo.db
    .prepare(
      `SELECT p.id AS user_id, p.display_name AS full_name, pos.position_title AS position, d.department_name AS department
       FROM employee_reporting_lines rl
       JOIN users p ON p.company_id = rl.company_id AND p.id = rl.employee_user_id
       LEFT JOIN user_org_assignments oa ON oa.company_id = p.company_id AND oa.user_id = p.id
       LEFT JOIN positions pos ON pos.company_id = oa.company_id AND pos.id = oa.position_id
       LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
       WHERE rl.company_id = ? AND rl.manager_user_id = ? AND rl.is_primary = 1
         AND rl.relationship_type = 'line' AND rl.effective_from <= ?
         AND (rl.effective_to IS NULL OR rl.effective_to >= ?) AND p.is_active = 1
       ORDER BY p.display_name ASC`,
    )
    .bind(repo.companyId, Number(userId), today, today)
    .all();

  const manager = managerRow
    ? {
        reportingLineId: Number(managerRow.reporting_line_id),
        userId: Number(managerRow.user_id),
        fullName: managerRow.full_name,
        position: managerRow.position ?? null,
      }
    : null;

  const directReports = (drRes.results || []).map((r) => ({
    userId: Number(r.user_id),
    fullName: r.full_name,
    position: r.position ?? null,
    department: r.department ?? null,
  }));

  const { firstName, lastName } = splitName(u.display_name);
  const isSelfOrPrivileged =
    Number(userId) === Number(repo.tenant.userId) ||
    ["Admin", "CEO", "HR"].includes(repo.tenant.role);

  const base = {
    userId: Number(u.id),
    firstName,
    lastName,
    fullName: u.display_name,
    role: roleCodeOf(u),
    isActive: Number(u.is_active) === 1,
    status: Number(u.is_active) === 1 ? "Active" : "Inactive",
    department: u.department_name ?? null,
    position: u.position_title ?? null,
    departmentId: u.department_id !== null ? Number(u.department_id) : null,
    positionId: u.position_id !== null ? Number(u.position_id) : null,
    manager,
    directReports,
    directReportCount: directReports.length,
  };

  if (isSelfOrPrivileged) {
    return { ...base, email: u.email, phone: null };
  }
  return base;
}

export async function createUser(repo, body, correlationId = "") {
  const role = Number(body?.role);
  if (!Number.isInteger(role) || role < 0 || role > 5) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Invalid role.");
  }
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : "";
  const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : "";
  if (!email || !email.includes("@") || password.length < 12 || !firstName || !lastName) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Email, names and a password of at least 12 characters are required.");
  }
  const existingEmail = await repo.db
    .prepare("SELECT id FROM users WHERE lower(email) = ? LIMIT 1")
    .bind(email)
    .first();
  if (existingEmail) {
    throw new GatewayError(409, "EMAIL_EXISTS", "Email already exists.");
  }
  const departmentId = body?.departmentId ?? null;
  const positionId = body?.positionId ?? null;
  if (!(await assertDeptPosInTenant(repo, departmentId, positionId))) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Department and position must belong to your company and match.");
  }

  const userId = await repo.allocateId("users");
  const passwordHash = await hashPasswordPbkdf2(password);
  const ts = nowIso();
  const displayName = `${firstName} ${lastName}`.trim();
  const d1Role = ROLE_CODE_TO_D1_ROLE[role];

  const stmts = [
    repo.db
      .prepare(
        `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'pbkdf2', 0, 1, ?, ?)`,
      )
      .bind(repo.companyId, userId, email, displayName, d1Role, role, passwordHash, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "CREATE",
      entityType: "User",
      entityId: userId,
      correlationId,
      metadata: { userId, email, role, departmentId, positionId },
    }),
  ];
  if (departmentId !== null || positionId !== null) {
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO user_org_assignments (company_id, user_id, department_id, position_id, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(repo.companyId, userId, departmentId, positionId, ts),
    );
  }
  await repo.db.batch(stmts);
  return { userId, email, role };
}

export async function updateUser(repo, userId, body, correlationId = "") {
  const target = await repo.db
    .prepare("SELECT id, role, role_code, display_name FROM users WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(userId))
    .first();
  if (!target) throw new GatewayError(404, "NOT_FOUND", "User not found.");

  const targetRole = roleCodeOf(target);
  if (repo.tenant.role === "HR" && targetRole >= 4) {
    throw new GatewayError(403, "FORBIDDEN", "HR cannot modify CEO or Admin accounts.");
  }
  const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : "";
  const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : "";
  if (!firstName || !lastName) {
    throw new GatewayError(400, "VALIDATION_ERROR", "First name and last name are required.");
  }
  const departmentId = body?.departmentId ?? null;
  const positionId = body?.positionId ?? null;
  if (!(await assertDeptPosInTenant(repo, departmentId, positionId))) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Department and position must belong to your company and match.");
  }

  const ts = nowIso();
  const displayName = `${firstName} ${lastName}`.trim();
  await repo.db.batch([
    repo.db
      .prepare("UPDATE users SET display_name = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(displayName, ts, repo.companyId, Number(userId)),
    repo.db
      .prepare(
        `INSERT INTO user_org_assignments (company_id, user_id, department_id, position_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (company_id, user_id) DO UPDATE SET
           department_id = excluded.department_id,
           position_id = excluded.position_id,
           updated_at = excluded.updated_at`,
      )
      .bind(repo.companyId, Number(userId), departmentId, positionId, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "UPDATE",
      entityType: "User",
      entityId: userId,
      correlationId,
      metadata: { firstName, lastName, departmentId, positionId },
    }),
  ]);
  return { userId: Number(userId), firstName, lastName };
}

export async function deactivateUser(repo, userId, correlationId = "") {
  if (Number(userId) === Number(repo.tenant.userId)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "You cannot deactivate your own account.");
  }
  const target = await repo.db
    .prepare("SELECT id, role, role_code, is_active FROM users WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(userId))
    .first();
  if (!target) throw new GatewayError(404, "NOT_FOUND", "User not found.");

  // D2 last-Owner/Admin protection: never deactivate the last active Owner/Admin in a company
  const isTargetPrivileged = ["Owner", "Admin"].includes(target.role) || Number(target.role_code) === 5;
  if (Number(target.is_active) === 1 && isTargetPrivileged) {
    const remaining = await repo.db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE company_id = ? AND is_active = 1 AND id <> ? AND (role IN ('Owner','Admin') OR role_code = 5)")
      .bind(repo.companyId, Number(userId))
      .first();
    if (Number(remaining?.cnt || 0) === 0) {
      throw new GatewayError(409, "LAST_OWNER_PROTECTED", "Cannot deactivate the last active Owner or Admin in this workspace.");
    }
  }

  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare("UPDATE users SET is_active = 0, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(ts, repo.companyId, Number(userId)),
    repo.db
      .prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL")
      .bind(ts, repo.companyId, Number(userId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "DEACTIVATE",
      entityType: "User",
      entityId: userId,
      correlationId,
      metadata: { isActive: false },
    }),
  ]);
  return null;
}

export async function reactivateUser(repo, userId, correlationId = "") {
  const target = await repo.db
    .prepare("SELECT id, is_active FROM users WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(userId))
    .first();
  if (!target) throw new GatewayError(404, "NOT_FOUND", "User not found.");
  if (Number(target.is_active) === 1) {
    return { userId: Number(userId), isActive: true, message: "User is already active." };
  }
  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare("UPDATE users SET is_active = 1, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(ts, repo.companyId, Number(userId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "REACTIVATE",
      entityType: "User",
      entityId: userId,
      correlationId,
      metadata: { isActive: true },
    }),
  ]);
  return { userId: Number(userId), isActive: true, message: "User reactivated." };
}

export async function listInvitations(repo) {
  const now = nowIso();
  const { results } = await repo.db
    .prepare(
      `SELECT id, email, invited_role, department_id, position_id, created_at, expires_at
       FROM user_invitations
       WHERE company_id = ? AND consumed_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(repo.companyId, now)
    .all();

  return {
    items: (results || []).map((t) => ({
      accountSecurityTokenId: Number(t.id),
      email: t.email,
      invitedRole: Number(t.invited_role),
      departmentId: t.department_id !== null ? Number(t.department_id) : null,
      positionId: t.position_id !== null ? Number(t.position_id) : null,
      createdAt: t.created_at,
      expiresAt: t.expires_at,
    })),
  };
}

export async function createInvitation(repo, body, correlationId = "", { env = null, request = null } = {}) {
  const role = Number(body?.role);
  if (!Number.isInteger(role) || role < 0 || role > 5) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Invalid role.");
  }
  if (repo.tenant.role === "HR" && role > 2) {
    throw new GatewayError(403, "FORBIDDEN", "HR can only invite Employee, Supervisor, or Manager roles.");
  }
  if (repo.tenant.role !== "Admin" && role === 5) {
    throw new GatewayError(403, "FORBIDDEN", "Only Admin may invite another Admin.");
  }
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || !email.includes("@")) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid email address is required.");
  }
  const departmentId = body?.departmentId ?? null;
  const positionId = body?.positionId ?? null;
  if (!(await assertDeptPosInTenant(repo, departmentId, positionId))) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Department and position must belong to your company and match.");
  }

  const id = await repo.allocateId("user_invitations");
  const rawToken = crypto.randomUUID() + "-" + crypto.randomUUID();
  const tokenHash = await sha256Hex(rawToken);
  const ts = nowIso();
  const expiresAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString();

  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO user_invitations (company_id, id, email, invited_role, token_hash, department_id, position_id, invited_by_user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(repo.companyId, id, email, role, tokenHash, departmentId, positionId, repo.tenant.userId, expiresAt, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "INVITE",
      entityType: "AccountInvitation",
      entityId: id,
      correlationId,
      metadata: { email, role, departmentId, positionId },
    }),
  ]);
  let emailDelivery = null;
  if (env) {
    emailDelivery = await enqueueTransactionalEmail(repo.db, env, {
      companyId: repo.companyId,
      templateKey: "invitation",
      recipientEmail: email,
      locale: resolveRequestLocale(request, body),
      vars: { baseUrl: resolveAppBaseUrl(request, env), token: rawToken, roleCode: role, roleName: ROLE_NAMES[role] || "Employee" },
      idempotencyKey: `invite:${repo.companyId}:${id}`,
      correlationId,
      dispatchNow: true,
    });
  }
  const deliveryStatus = emailDelivery?.status || "Queued";
  return {
    message:
      deliveryStatus === "Sent"
        ? "Invitation email sent. The link is valid for 48 hours and can only be used once."
        : "Invitation queued. Live email delivery is pending configuration; the link is valid for 48 hours and can only be used once.",
    deliveryStatus,
    invitationId: id,
    ...(env?.RETURN_TEST_INVITE_TOKEN === "true" ? { _testInvitationToken: rawToken } : {}),
  };
}

export async function revokeInvitation(repo, tokenId, correlationId = "") {
  const existing = await repo.db
    .prepare(
      `SELECT id, email, invited_role FROM user_invitations
       WHERE company_id = ? AND id = ? AND consumed_at IS NULL`,
    )
    .bind(repo.companyId, Number(tokenId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Invitation not found.");

  await repo.db.batch([
    repo.db
      .prepare("UPDATE user_invitations SET consumed_at = ? WHERE company_id = ? AND id = ?")
      .bind(nowIso(), repo.companyId, Number(tokenId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "REVOKE_INVITATION",
      entityType: "AccountInvitation",
      entityId: tokenId,
      correlationId,
      metadata: { email: existing.email, invitedRole: existing.invited_role },
    }),
  ]);
  return null;
}

// ── UserPermissionsController (3 actions) ────────────────────────────────

export async function getUserPermissionOverrides(repo, userId) {
  const exists = await repo.db
    .prepare("SELECT id FROM users WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(userId))
    .first();
  if (!exists) throw new GatewayError(404, "NOT_FOUND", "User not found.");

  const now = nowIso();
  const { results } = await repo.db
    .prepare(
      `SELECT id, user_id, resource, action, can_perform, scope, scope_resource_id, expires_at, created_by, created_at
       FROM user_permissions
       WHERE company_id = ? AND user_id = ?
       ORDER BY resource ASC, action ASC, scope_resource_id ASC`,
    )
    .bind(repo.companyId, Number(userId))
    .all();

  return {
    items: (results || []).map((p) => ({
      permissionOverrideId: Number(p.id),
      userId: Number(p.user_id),
      resource: p.resource,
      action: p.action,
      canPerform: Number(p.can_perform) === 1,
      scope: p.scope,
      scopeResourceId: p.scope_resource_id !== null ? Number(p.scope_resource_id) : null,
      expiresAt: p.expires_at ?? null,
      reason: null,
      grantedBy: p.created_by !== null ? Number(p.created_by) : null,
      createdAt: p.created_at,
      isExpired: Boolean(p.expires_at && p.expires_at <= now),
    })),
  };
}

export async function upsertUserPermissionOverrides(repo, userId, body, correlationId = "") {
  const perms = body?.permissions;
  if (!Array.isArray(perms) || perms.length === 0 || perms.length > 100) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Provide between 1 and 100 permission overrides.");
  }
  const targetUser = await repo.db
    .prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1")
    .bind(repo.companyId, Number(userId))
    .first();
  if (!targetUser) throw new GatewayError(404, "NOT_FOUND", "Active target user not found.");

  const now = nowIso();
  const seenKeys = new Set();
  const normalized = [];

  for (const item of perms) {
    const resource = typeof item?.resource === "string" ? item.resource.trim().toLowerCase() : "";
    const action = typeof item?.action === "string" ? item.action.trim().toLowerCase() : "";
    const scope = typeof item?.scope === "string" ? item.scope.trim().toLowerCase() : "";
    if (!ALLOWED_RESOURCES.has(resource) || !ALLOWED_ACTIONS.has(action) || !ALLOWED_SCOPES.has(scope)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "A permission contains an unsupported resource, action, or scope.");
    }
    const hasScopeTarget = item?.scopeResourceId !== null && item?.scopeResourceId !== undefined;
    if ((scope === "selected") !== hasScopeTarget) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Selected scope requires exactly one target employee; other scopes must not specify a target employee.");
    }
    const scopeResourceId = hasScopeTarget ? Number(item.scopeResourceId) : null;
    if (hasScopeTarget) {
      const targetEmp = await repo.db
        .prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1")
        .bind(repo.companyId, scopeResourceId)
        .first();
      if (!targetEmp) {
        throw new GatewayError(400, "VALIDATION_ERROR", "The selected scope resource does not belong to this company.");
      }
    }
    let expiresAt = null;
    if (item?.expiresAt !== null && item?.expiresAt !== undefined) {
      const tsParsed = Date.parse(item.expiresAt);
      if (Number.isNaN(tsParsed) || new Date(tsParsed).toISOString() <= now) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Expiry must be in the future.");
      }
      expiresAt = new Date(tsParsed).toISOString();
    }
    const key = `${resource}|${action}|${scopeResourceId ?? "all"}`;
    if (seenKeys.has(key)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Duplicate resource/action/scope overrides were supplied.");
    }
    seenKeys.add(key);
    normalized.push({
      resource,
      action,
      canPerform: Boolean(item.canPerform) ? 1 : 0,
      scope,
      scopeResourceId,
      expiresAt,
    });
  }

  const stmts = [];
  for (const item of normalized) {
    const existing = await repo.db
      .prepare(
        `SELECT id FROM user_permissions
         WHERE company_id = ? AND user_id = ? AND resource = ? AND action = ?
           AND ((? IS NULL AND scope_resource_id IS NULL) OR scope_resource_id = ?)`,
      )
      .bind(repo.companyId, Number(userId), item.resource, item.action, item.scopeResourceId, item.scopeResourceId)
      .first();
    if (existing) {
      stmts.push(
        repo.db
          .prepare(
            `UPDATE user_permissions
             SET can_perform = ?, scope = ?, scope_resource_id = ?, expires_at = ?, created_by = ?, updated_at = ?
             WHERE company_id = ? AND id = ?`,
          )
          .bind(item.canPerform, item.scope, item.scopeResourceId, item.expiresAt, repo.tenant.userId, now, repo.companyId, existing.id),
      );
    } else {
      const ovId = await repo.allocateId("user_permissions");
      stmts.push(
        repo.db
          .prepare(
            `INSERT INTO user_permissions (company_id, id, user_id, resource, action, scope, scope_resource_id, can_perform, expires_at, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(repo.companyId, ovId, Number(userId), item.resource, item.action, item.scope, item.scopeResourceId, item.canPerform, item.expiresAt, repo.tenant.userId, now, now),
      );
    }
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "UPSERT",
      entityType: "UserPermissionOverride",
      entityId: userId,
      correlationId,
      metadata: { count: normalized.length },
    }),
  );
  await repo.db.batch(stmts);
  return { message: "Individual permissions saved.", userId: Number(userId) };
}

export async function deleteUserPermissionOverride(repo, userId, overrideId, correlationId = "") {
  const existing = await repo.db
    .prepare("SELECT id, resource, action FROM user_permissions WHERE company_id = ? AND user_id = ? AND id = ?")
    .bind(repo.companyId, Number(userId), Number(overrideId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Permission override not found.");

  await repo.db.batch([
    repo.db
      .prepare("DELETE FROM user_permissions WHERE company_id = ? AND user_id = ? AND id = ?")
      .bind(repo.companyId, Number(userId), Number(overrideId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "REVOKE",
      entityType: "UserPermissionOverride",
      entityId: overrideId,
      correlationId,
      metadata: { resource: existing.resource, action: existing.action },
    }),
  ]);
  return null;
}

// ── CompaniesController (2 actions — exact .NET DTO) ─────────────────────

export async function getCurrentCompanyDto(repo) {
  const row = await repo.getCurrentCompany();
  return {
    companyId: Number(row.id),
    companyName: row.name,
    settingsJson: redactSecrets(row.settings_json || "{}"),
    status: row.status,
    aiSuspended: Number(row.ai_suspended) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function updateCurrentCompanyDto(repo, body, correlationId = "") {
  const companyName = body?.companyName ?? body?.name;
  if (typeof companyName !== "string" || !companyName.trim() || companyName.trim().length > 150) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Company name or settings payload is invalid.");
  }
  const settingsJson = body?.settingsJson ?? body?.settings_json;
  if (settingsJson !== undefined && settingsJson !== null) {
    if (typeof settingsJson !== "string" || settingsJson.length > 20000) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Company name or settings payload is invalid.");
    }
    try {
      JSON.parse(settingsJson);
    } catch {
      throw new GatewayError(400, "VALIDATION_ERROR", "Company name or settings payload is invalid.");
    }
  }
  const updated = await repo.updateCurrentCompany({
    name: companyName.trim(),
    settingsJson: settingsJson !== undefined && settingsJson !== null ? settingsJson : undefined,
    aiSuspended: body?.aiSuspended ?? body?.ai_suspended,
    correlationId,
  });
  return {
    companyId: Number(updated.id),
    companyName: updated.name,
    settingsJson: redactSecrets(updated.settings_json || "{}"),
  };
}

// ── AuditLogsController (2 actions — exact .NET DTO + CSV export) ────────

export async function listAuditLogsDto(repo, { resourceType = null, action = null, page = 1, pageSize = 50, cursor = null } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = parsePageLimit(pageSize, 50, 100);
  const decodedCursor = cursor ? decodeCursor(cursor) : null;
  const conds = ["a.company_id = ?"];
  const binds = [repo.companyId];
  if (resourceType && String(resourceType).trim()) {
    conds.push("a.entity_type = ?");
    binds.push(String(resourceType).trim());
  }
  if (action && String(action).trim()) {
    conds.push("a.action = ?");
    binds.push(String(action).trim());
  }
  const baseWhere = conds.join(" AND ");
  const countRow = await repo.db
    .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs a WHERE ${baseWhere}`)
    .bind(...binds)
    .first();
  const totalCount = Number(countRow?.cnt || 0);

  const pageConds = [...conds];
  const pageBinds = [...binds];
  if (decodedCursor?.id !== undefined) {
    pageConds.push("a.id < ?");
    pageBinds.push(Number(decodedCursor.id));
  }
  const tail = decodedCursor?.id !== undefined ? "ORDER BY a.id DESC LIMIT ?" : "ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?";
  const queryBinds = decodedCursor?.id !== undefined ? [...pageBinds, ps + 1] : [...pageBinds, ps, (p - 1) * ps];

  const { results } = await repo.db
    .prepare(
      `SELECT a.id, a.actor_user_id, u.display_name AS user_name, a.action, a.entity_type, a.entity_id,
              a.metadata_json, a.correlation_id, a.created_at
       FROM audit_logs a
       LEFT JOIN users u ON u.company_id = a.company_id AND u.id = a.actor_user_id
       WHERE ${pageConds.join(" AND ")}
       ${tail}`,
    )
    .bind(...queryBinds)
    .all();

  const rawRows = results || [];
  const pageData = decodedCursor?.id !== undefined
    ? buildCursorPage(rawRows, ps, (r) => ({ id: Number(r.id) }))
    : {
        slice: rawRows,
        hasMore: (p - 1) * ps + rawRows.length < totalCount,
        nextCursor: (p - 1) * ps + rawRows.length < totalCount && rawRows.length > 0
          ? encodeCursor({ id: Number(rawRows[rawRows.length - 1].id) })
          : null,
      };

  return {
    items: pageData.slice.map((l) => ({
      logId: Number(l.id),
      userId: l.actor_user_id !== null ? Number(l.actor_user_id) : null,
      userName: l.user_name ?? null,
      action: l.action,
      resourceType: l.entity_type,
      resourceId: l.entity_id,
      changesJson: redactSecrets(l.metadata_json || "{}"),
      ipAddress: null,
      userAgent: null,
      timestamp: l.created_at,
    })),
    totalCount,
    hasMore: pageData.hasMore,
    nextCursor: pageData.nextCursor,
  };
}

function escapeCsvCell(value) {
  let raw = value === null || value === undefined ? "" : String(value);
  if (raw.length > 0 && ["=", "+", "-", "@", "\t", "\r"].includes(raw[0])) {
    raw = "'" + raw;
  }
  return raw.replace(/"/g, '""');
}

export async function exportAuditLogsCsv(repo, { resourceType = null, action = null, correlationId = "" } = {}) {
  const conds = ["a.company_id = ?"];
  const binds = [repo.companyId];
  if (resourceType && String(resourceType).trim()) {
    conds.push("a.entity_type = ?");
    binds.push(String(resourceType).trim());
  }
  if (action && String(action).trim()) {
    conds.push("a.action = ?");
    binds.push(String(action).trim());
  }
  const { results } = await repo.db
    .prepare(
      `SELECT a.id, u.display_name AS user_name, a.action, a.entity_type, a.entity_id, a.created_at, a.metadata_json
       FROM audit_logs a
       LEFT JOIN users u ON u.company_id = a.company_id AND u.id = a.actor_user_id
       WHERE ${conds.join(" AND ")}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 5000`,
    )
    .bind(...binds)
    .all();

  const items = results || [];
  const lines = ["LogId,User,Action,ResourceType,ResourceId,IpAddress,Timestamp,ChangesJson"];
  for (const item of items) {
    lines.push(
      `${item.id},"${escapeCsvCell(item.user_name)}","${escapeCsvCell(item.action)}","${escapeCsvCell(item.entity_type)}",${escapeCsvCell(item.entity_id)},"","${escapeCsvCell(item.created_at)}","${escapeCsvCell(redactSecrets(item.metadata_json || "{}"))}"`,
    );
  }

  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "EXPORT",
    entityType: "Audit_Log",
    entityId: 0,
    correlationId,
    metadata: { resourceType, action, count: items.length },
  });

  const stamp = nowIso().replace(/[-:T]/g, "").slice(0, 15);
  return {
    csv: lines.join("\n") + "\n",
    filename: `audit-logs-${stamp}.csv`,
  };
}
