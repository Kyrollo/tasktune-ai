// R4-2 Foundation: Centralized TenantContext & RBAC (single source of truth)
import { GatewayError } from "./errors.mjs";

const ROLE_RANK = {
  Viewer: 0,
  Employee: 1,
  Supervisor: 1,
  Member: 1,
  Manager: 2,
  HR: 2,
  CEO: 2,
  Admin: 3,
  Owner: 4,
  SuperAdmin: 4,
};

function positiveId(value) {
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function allowedRole(role) {
  return typeof role === "string" && Object.hasOwn(ROLE_RANK, role) && ROLE_RANK[role] > 0;
}

export function createTenantContext({ userId, companyId, role, email = "", sessionId = "" }) {
  const uid = positiveId(userId);
  const cid = positiveId(companyId);
  if (!uid || !cid) {
    throw new GatewayError(401, "INVALID_TENANT_CONTEXT", "Valid positive integer userId and companyId required.");
  }
  if (!allowedRole(role)) {
    throw new GatewayError(403, "INVALID_ROLE", `Unrecognized role: ${role}`);
  }
  return Object.freeze({ userId: uid, companyId: cid, role, email, sessionId });
}

export async function resolveTenantContextFromBearer(request, jwtService, sessionManager = null) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) {
    throw new GatewayError(401, "MISSING_BEARER_TOKEN", "Authorization: Bearer <token> is required.");
  }
  const token = auth.slice(7).trim();
  if (!token) throw new GatewayError(401, "MISSING_BEARER_TOKEN", "Bearer token is empty.");
  const claims = await jwtService.verify(token);
  if (claims?.scope === "platform_admin") {
    throw new GatewayError(401, "PLATFORM_TOKEN_FORBIDDEN", "Platform administrator tokens cannot access tenant data-plane routes.");
  }
  const tenant = createTenantContext({
    userId: claims.sub,
    companyId: claims.companyId,
    role: claims.role,
    email: claims.email || "",
    sessionId: claims.sid || "",
  });
  if (sessionManager && claims.sid !== undefined) {
    if (typeof claims.sid !== "string" || !claims.sid || !(await sessionManager.isActive(claims.sid, tenant))) {
      throw new GatewayError(401, "SESSION_REVOKED", "Session is revoked or expired.");
    }
  }
  return tenant;
}

export function requireRole(tenantContext, minRole) {
  if (!tenantContext || !allowedRole(tenantContext.role)) {
    throw new GatewayError(401, "UNAUTHORIZED", "Missing tenant context.");
  }
  if (!allowedRole(minRole) || ROLE_RANK[tenantContext.role] < ROLE_RANK[minRole]) {
    throw new GatewayError(403, "FORBIDDEN", `Role '${tenantContext.role}' lacks required '${minRole}' privilege.`);
  }
}

export function assertBodyTenantMatches(tenantContext, bodyCompanyId) {
  if (bodyCompanyId !== undefined && bodyCompanyId !== null) {
    const cid = Number(bodyCompanyId);
    if (!Number.isInteger(cid) || cid !== tenantContext.companyId) {
      throw new GatewayError(403, "TENANT_MISMATCH", "Client-supplied company_id does not match verified token.");
    }
  }
}
