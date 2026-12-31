// Phase 3 Domain Module: Identity, Organization, RBAC, Reporting Lines, Tenant Email & Workspaces
// Zero direct SQL — delegates strictly to allowlisted repositories.

import { organizationQuery } from "../../core/organization_repo.mjs";
import { getOrgChart } from "../../core/core_domain_repo.mjs";
import {
  listUsers,
  listAssignableUsers,
  getUserProfile,
  createUser,
  updateUser,
  deactivateUser,
  reactivateUser,
  listInvitations,
  createInvitation,
  revokeInvitation,
  getUserPermissionOverrides,
  upsertUserPermissionOverrides,
  deleteUserPermissionOverride,
} from "../../core/p1_identity_repo.mjs";
import {
  getRolePermissions,
  upsertRolePermissions,
  listReportingLines,
  getEmployeeReportingLines,
  getMyDirectReports,
  createReportingLine,
  closeReportingLine,
} from "../../core/p3_ai_kb_core_repo.mjs";
import {
  getOnboardingState,
  listUserWorkspaces,
  switchUserWorkspace,
  updateOnboardingState,
} from "../../core/control_plane_repo.mjs";
import { assertFeatureEnabled, assertSeatQuota } from "../../core/entitlement_engine.mjs";
import {
  getTenantEmailSettings,
  listTenantEmailOutbox,
  updateTenantEmailSettings,
  verifyTenantEmailDomain,
} from "../../core/email_service.mjs";
import { WebCryptoJwtService } from "../../core/auth_boundary.mjs";
import { GatewayError, jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { assertBodyTenantMatches } from "../../core/rbac.mjs";

const taskEditors = new Set(["Supervisor", "Manager", "CEO", "Admin"]);

function requireCompanyAdmin(tenant, allowHR = false) {
  if (!["CEO", "Admin"].includes(tenant.role) && !(allowHR && tenant.role === "HR")) {
    throw new GatewayError(403, "FORBIDDEN", "Company administration permission required.");
  }
}

function requireTaskEditor(tenant) {
  if (!taskEditors.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Task editor permission required.");
}

export async function handleIdentityRoutes({ request, env, path, url, tenant, repo, correlationId, sessionManager = null }) {
  if (path === "/api/settings" && request.method === "GET") {
    return jsonResponse(await repo.userSettings(), 200, correlationId);
  }
  if (path === "/api/settings" && request.method === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId);
    assertBodyTenantMatches(tenant, body?.company_id);
    const value = body?.settingsJson;
    try {
      if (typeof value !== "string" || value.length > 20000) throw new Error();
      const parsed = JSON.parse(value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    } catch {
      throw new GatewayError(400, "VALIDATION_ERROR", "Settings must be a JSON object up to 20000 characters.");
    }
    return jsonResponse(await repo.userSettings(value), 200, correlationId);
  }

  const org = path.match(/^\/api\/(departments|positions)(?:\/(\d+))?$/);
  if (org) {
    const id = org[2] ? Number(org[2]) : null;
    const methods = id === null ? ["GET", "POST"] : ["GET", "PUT", "DELETE"];
    if (!methods.includes(request.method) || id > 2147483647) return null;
    const write = request.method === "POST" || request.method === "PUT";
    if ((write && !["Admin", "CEO", "HR", "Manager"].includes(tenant.role)) ||
        (request.method === "DELETE" && tenant.role !== "Admin")) {
      throw new GatewayError(403, "FORBIDDEN", "Organization permission required.");
    }
    const body = write ? await readBoundedJson(request) : null;
    assertBodyTenantMatches(tenant, body?.companyId);
    assertBodyTenantMatches(tenant, body?.company_id);
    const result = await organizationQuery(repo, org[1] === "positions", request.method, id, body);
    if (request.method === "DELETE") return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    if (request.method === "POST") {
      return jsonResponse(result, 201, correlationId, { location: path + "/" + (result.positionId ?? result.departmentId) });
    }
    return jsonResponse(result, 200, correlationId);
  }

  if (path === "/api/org-chart" && request.method === "GET") {
    return jsonResponse(await getOrgChart(repo), 200, correlationId);
  }

  // ── Users & Invitations ────────────────────────────────────────────────
  if (path === "/api/users" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listUsers(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 25,
        includeInactive: url.searchParams.get("includeInactive") === "true",
        cursor: url.searchParams.get("cursor"),
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/users" && request.method === "POST") {
    if (tenant.role !== "Admin") {
      throw new GatewayError(403, "FORBIDDEN", "Admin role is required to create users.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertSeatQuota(env.DB, tenant);
    const created = await createUser(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/users/${created.userId}` });
  }
  if (path === "/api/users/assignable" && request.method === "GET") {
    requireTaskEditor(tenant);
    return jsonResponse(await listAssignableUsers(repo), 200, correlationId);
  }
  if (path === "/api/users/invitations" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await listInvitations(repo), 200, correlationId);
  }
  if (path === "/api/users/invitations" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertSeatQuota(env.DB, tenant);
    return jsonResponse(await createInvitation(repo, body, correlationId, { env, request }), 202, correlationId);
  }
  const invDel = path.match(/^\/api\/users\/invitations\/(\d+)$/);
  if (invDel && request.method === "DELETE") {
    requireCompanyAdmin(tenant, true);
    await revokeInvitation(repo, Number(invDel[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }
  const userReactivate = path.match(/^\/api\/users\/(\d+)\/reactivate$/);
  if (userReactivate && request.method === "POST") {
    if (tenant.role !== "Admin") {
      throw new GatewayError(403, "FORBIDDEN", "Admin role is required to reactivate users.");
    }
    return jsonResponse(await reactivateUser(repo, Number(userReactivate[1]), correlationId), 200, correlationId);
  }
  const userItem = path.match(/^\/api\/users\/(\d+)$/);
  if (userItem) {
    const uid = Number(userItem[1]);
    if (!Number.isSafeInteger(uid) || uid < 1 || uid > 2147483647) {
      throw new GatewayError(404, "NOT_FOUND", "User not found.");
    }
    if (request.method === "GET") {
      return jsonResponse(await getUserProfile(repo, uid), 200, correlationId);
    }
    if (request.method === "PUT") {
      requireCompanyAdmin(tenant, true);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      return jsonResponse(await updateUser(repo, uid, body, correlationId), 200, correlationId);
    }
    if (request.method === "DELETE") {
      if (tenant.role !== "Admin") {
        throw new GatewayError(403, "FORBIDDEN", "Admin role is required to deactivate users.");
      }
      await deactivateUser(repo, uid, correlationId);
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  // ── Tenant Email Domain Settings & Metadata-Only Outbox ────────────────
  if (path === "/api/tenant/email-settings" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getTenantEmailSettings(env.DB, tenant.companyId), 200, correlationId);
  }
  if (path === "/api/tenant/email-settings" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateTenantEmailSettings(env.DB, tenant, body, correlationId), 200, correlationId);
  }
  if (path === "/api/tenant/email-settings/verify-dns" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await verifyTenantEmailDomain(env.DB, tenant, env, correlationId), 200, correlationId);
  }
  if (path === "/api/tenant/email-outbox" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(
      await listTenantEmailOutbox(env.DB, tenant, {
        page: url.searchParams.get("page") || 1,
        pageSize: url.searchParams.get("pageSize") || 25,
      }),
      200,
      correlationId,
    );
  }

  // ── User Permission Overrides ──────────────────────────────────────────
  const upList = path.match(/^\/api\/user-permissions\/users\/(\d+)$/);
  if (upList) {
    requireCompanyAdmin(tenant);
    const uid = Number(upList[1]);
    if (request.method === "GET") {
      return jsonResponse(await getUserPermissionOverrides(repo, uid), 200, correlationId);
    }
    if (request.method === "PUT") {
      await assertFeatureEnabled(env.DB, tenant, "rbac.overrides");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      return jsonResponse(await upsertUserPermissionOverrides(repo, uid, body, correlationId), 200, correlationId);
    }
  }
  const upDel = path.match(/^\/api\/user-permissions\/users\/(\d+)\/(\d+)$/);
  if (upDel && request.method === "DELETE") {
    requireCompanyAdmin(tenant);
    await deleteUserPermissionOverride(repo, Number(upDel[1]), Number(upDel[2]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  // ── Role Permissions ───────────────────────────────────────────────────
  if (path === "/api/role-permissions/me" && request.method === "GET") {
    const roleIdx = ["Employee", "Supervisor", "Manager", "HR", "CEO", "Admin"].indexOf(tenant.role);
    return jsonResponse(await getRolePermissions(repo, roleIdx >= 0 ? roleIdx : 0), 200, correlationId);
  }
  if (path === "/api/role-permissions" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getRolePermissions(repo, null), 200, correlationId);
  }
  if (path === "/api/role-permissions" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    await assertFeatureEnabled(env.DB, tenant, "rbac.overrides");
    const body = await readBoundedJson(request);
    return jsonResponse(await upsertRolePermissions(repo, body, correlationId), 200, correlationId);
  }

  // ── Reporting Lines ────────────────────────────────────────────────────
  if (path === "/api/reporting-lines/me/direct-reports" && request.method === "GET") {
    return jsonResponse(await getMyDirectReports(repo), 200, correlationId);
  }
  const rlEmp = path.match(/^\/api\/reporting-lines\/employee\/(\d+)$/);
  if (rlEmp && request.method === "GET") {
    return jsonResponse(await getEmployeeReportingLines(repo, Number(rlEmp[1])), 200, correlationId);
  }
  if (path === "/api/reporting-lines" && request.method === "GET") {
    return jsonResponse(await listReportingLines(repo, null), 200, correlationId);
  }
  const rlUser = path.match(/^\/api\/reporting-lines\/users\/(\d+)$/);
  if (rlUser && request.method === "GET") {
    return jsonResponse(await listReportingLines(repo, Number(rlUser[1])), 200, correlationId);
  }
  if (path === "/api/reporting-lines" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    return jsonResponse(await createReportingLine(repo, body, correlationId), 201, correlationId);
  }
  const rlClose = path.match(/^\/api\/reporting-lines\/(\d+)\/close$/);
  if (rlClose && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    return jsonResponse(await closeReportingLine(repo, Number(rlClose[1]), body, correlationId), 200, correlationId);
  }

  // ── Onboarding State & Multi-Workspace Switching ───────────────────────
  if (path === "/api/onboarding/state" && request.method === "GET") {
    return jsonResponse(await getOnboardingState(env.DB, tenant), 200, correlationId);
  }
  if (path === "/api/onboarding/state" && request.method === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateOnboardingState(env.DB, tenant, body), 200, correlationId);
  }
  if (path === "/api/auth/workspaces" && request.method === "GET") {
    return jsonResponse(await listUserWorkspaces(env.DB, tenant), 200, correlationId);
  }
  if (path === "/api/auth/switch-workspace" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const jwt = new WebCryptoJwtService(env.JWT_SECRET);
    return jsonResponse(await switchUserWorkspace(env.DB, jwt, tenant, body, sessionManager), 200, correlationId);
  }

  return null;
}

