// Track X1 — Isolated Platform Admin authorization boundary.
// Platform admins are strictly separated from ordinary tenant users (never magic company_id).
import { GatewayError } from "./errors.mjs";

const MAX_STEP_UP_AGE_SEC = 15 * 60; // 15 minutes

export async function resolvePlatformContextFromBearer(request, jwtService, db, { requireStepUp = false, env = {} } = {}) {
  const auth = request.headers.get("authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new GatewayError(401, "UNAUTHORIZED", "Platform authentication token required.");
  }
  let claims;
  try {
    claims = await jwtService.verify(match[1].trim());
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    throw new GatewayError(401, "INVALID_TOKEN", "Invalid or expired platform token.");
  }

  if (claims?.scope !== "platform_admin") {
    throw new GatewayError(403, "PLATFORM_ADMIN_REQUIRED", "Tenant tokens cannot access platform control-plane operations.");
  }
  if (claims?.mfaVerified !== true) {
    throw new GatewayError(403, "PLATFORM_MFA_REQUIRED", "Verified MFA is required for platform administration.");
  }
  if (requireStepUp) {
    const nowSec = Math.floor(Date.now() / 1000);
    const verifiedAt = Number(claims?.mfaVerifiedAt || 0);
    if (!Number.isFinite(verifiedAt) || verifiedAt <= 0 || nowSec - verifiedAt > MAX_STEP_UP_AGE_SEC) {
      throw new GatewayError(403, "PLATFORM_STEP_UP_REQUIRED", "Fresh MFA step-up (<=15 min) is required for this platform operation.");
    }
  }

  const adminId = Number(claims?.platformAdminId ?? claims?.sub);
  if (!Number.isSafeInteger(adminId) || adminId <= 0) {
    throw new GatewayError(403, "PLATFORM_ADMIN_REQUIRED", "Invalid platform administrator claim.");
  }

  const sessionId = typeof claims?.sid === "string" && claims.sid.trim() ? claims.sid.trim() : null;
  if (!sessionId && env?.ENVIRONMENT && env.ENVIRONMENT !== "local") {
    throw new GatewayError(401, "SESSION_REQUIRED", "A durable platform session is required.");
  }
  if (sessionId) {
    const sessRow = await db
      .prepare("SELECT id, revoked_at, expires_at FROM platform_admin_sessions WHERE id = ? AND platform_admin_id = ?")
      .bind(sessionId, adminId)
      .first();
    if (!sessRow || sessRow.revoked_at !== null || sessRow.expires_at <= new Date().toISOString()) {
      throw new GatewayError(401, "SESSION_REVOKED", "Platform session has been revoked or expired.");
    }
  }

  const adminRow = await db
    .prepare("SELECT id, email, display_name, role, mfa_enabled, is_active FROM platform_admins WHERE id = ?")
    .bind(adminId)
    .first();
  if (!adminRow || Number(adminRow.is_active) !== 1 || Number(adminRow.mfa_enabled) !== 1) {
    throw new GatewayError(403, "PLATFORM_ADMIN_REQUIRED", "Platform administrator account is inactive or lacks MFA.");
  }

  return Object.freeze({
    platformAdminId: Number(adminRow.id),
    email: adminRow.email,
    displayName: adminRow.display_name,
    role: adminRow.role,
    sessionId,
    mfaVerified: true,
    mfaVerifiedAt: Number(claims?.mfaVerifiedAt || 0),
  });
}

export function requirePlatformWriteRole(platformCtx) {
  if (!["PlatformSuperAdmin", "PlatformAdmin"].includes(platformCtx.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Read-only platform support accounts cannot perform mutations.");
  }
}

export function requireAuditReason(body) {
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    throw new GatewayError(400, "VALIDATION_ERROR", "An explicit audit reason (3..500 chars) is required.");
  }
  return reason;
}
