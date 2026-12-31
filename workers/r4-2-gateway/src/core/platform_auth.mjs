// Track X1 — Isolated Platform Admin authorization boundary.
// Platform admins are strictly separated from ordinary tenant users (never magic company_id).
import { GatewayError } from "./errors.mjs";

const MAX_STEP_UP_AGE_SEC = 15 * 60; // 15 minutes
const JWKS_CACHE = new Map(); // teamDomain -> { keys, expiresAt }

function base64UrlToUint8Array(input) {
  const padded = String(input || "").replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(input || "").length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJwtPart(part) {
  return JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(part)));
}

/**
 * Defense-in-depth Cloudflare Access JWT assertion verifier (`Cf-Access-Jwt-Assertion`).
 * Enforced on `/api/platform/*` and `/api/platform/auth/*` when `REQUIRE_CF_ACCESS_FOR_PLATFORM === "true"`.
 */
export async function verifyCloudflareAccessAssertion(request, env = {}) {
  if (String(env?.REQUIRE_CF_ACCESS_FOR_PLATFORM || "").trim().toLowerCase() !== "true") {
    return { enforced: false, ok: true };
  }
  const token = (request?.headers?.get?.("cf-access-jwt-assertion") || "").trim();
  if (!token) {
    throw new GatewayError(403, "CF_ACCESS_REQUIRED", "Cloudflare Access assertion header is required for platform administration.");
  }
  if (typeof env?.CF_ACCESS_VERIFY_FN === "function") {
    const result = await env.CF_ACCESS_VERIFY_FN(token, request, env);
    if (!result || result.ok !== true) {
      throw new GatewayError(403, "CF_ACCESS_INVALID", "Invalid Cloudflare Access assertion.");
    }
    return { enforced: true, ok: true, email: result.email || null };
  }
  const teamDomain = String(env?.CF_ACCESS_TEAM_DOMAIN || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const expectedAud = String(env?.CF_ACCESS_AUD || "").trim();
  if (!teamDomain || !expectedAud) {
    throw new GatewayError(503, "CF_ACCESS_MISCONFIGURED", "Cloudflare Access team domain and AUD tag must be configured.");
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Malformed Cloudflare Access JWT.");
  }
  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Unreadable Cloudflare Access JWT.");
  }
  if (header?.alg !== "RS256" || typeof header?.kid !== "string" || !header.kid) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Unsupported Cloudflare Access JWT algorithm or missing kid.");
  }
  const expectedIss = `https://${teamDomain}`;
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload?.iss !== expectedIss) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Cloudflare Access issuer mismatch.");
  }
  const audList = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud];
  if (!audList.includes(expectedAud)) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Cloudflare Access audience mismatch.");
  }
  if (typeof payload?.exp !== "number" || payload.exp <= nowSec) {
    throw new GatewayError(403, "CF_ACCESS_EXPIRED", "Cloudflare Access assertion has expired.");
  }
  if (typeof payload?.nbf === "number" && payload.nbf > nowSec + 30) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Cloudflare Access assertion is not yet valid.");
  }

  let keys = null;
  if (typeof env?.CF_ACCESS_JWKS_JSON === "string" && env.CF_ACCESS_JWKS_JSON.trim()) {
    try {
      keys = JSON.parse(env.CF_ACCESS_JWKS_JSON)?.keys || [];
    } catch {
      throw new GatewayError(503, "CF_ACCESS_MISCONFIGURED", "Invalid CF_ACCESS_JWKS_JSON.");
    }
  } else {
    const cached = JWKS_CACHE.get(teamDomain);
    if (cached && cached.expiresAt > Date.now()) {
      keys = cached.keys;
    } else {
      const resp = await fetch(`${expectedIss}/cdn-cgi/access/certs`, { method: "GET" });
      if (!resp.ok) {
        throw new GatewayError(503, "CF_ACCESS_UNAVAILABLE", "Unable to fetch Cloudflare Access JWKS.");
      }
      const json = await resp.json();
      keys = Array.isArray(json?.keys) ? json.keys : [];
      JWKS_CACHE.set(teamDomain, { keys, expiresAt: Date.now() + 5 * 60_000 });
    }
  }

  const jwk = (keys || []).find((k) => k?.kid === header.kid && k?.kty === "RSA");
  if (!jwk) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Cloudflare Access signing key not found.");
  }
  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const sigBytes = base64UrlToUint8Array(parts[2]);
  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, sigBytes, signingInput);
  if (!valid) {
    throw new GatewayError(403, "CF_ACCESS_INVALID", "Cloudflare Access signature verification failed.");
  }
  return { enforced: true, ok: true, email: typeof payload?.email === "string" ? payload.email : null };
}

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
