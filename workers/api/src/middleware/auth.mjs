// Fail-closed Auth & RBAC middleware helpers for ES-3 Core API (prep only).
// Keeps password hashing completely decoupled behind PasswordHasherPort.
import { verifyJwtHs256, createTenantContextFromClaims } from "../../../es2-feasibility/src/jwt_and_tenancy.mjs";

const ROLE_ORDER = Object.freeze({
  Viewer: 1,
  Member: 2,
  Manager: 3,
  Admin: 4,
  Owner: 5,
});

export function createJwtTenantResolver({ getJwtSecret, issuer = "TaskTune", audience = "TaskTuneClient" }) {
  return async function resolveTenantContext(request, env) {
    const auth = request.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ")) {
      throw new Error("Missing Bearer token.");
    }
    const token = auth.slice(7).trim();
    if (!token) throw new Error("Empty Bearer token.");
    const secret = getJwtSecret(env);
    const claims = await verifyJwtHs256(token, secret, { issuer, audience });
    return createTenantContextFromClaims(claims);
  };
}

export function requireRole(tenantContext, minRole) {
  const actual = ROLE_ORDER[tenantContext?.role] ?? 0;
  const required = ROLE_ORDER[minRole] ?? 99;
  if (actual < required) {
    const err = new Error(`Forbidden: requires role >= ${minRole}.`);
    err.status = 403;
    throw err;
  }
}
