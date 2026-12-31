// Isolated Platform Administrator Auth Service (/api/platform/auth/*).
// Mandatory MFA, separate session table, atomic TOTP replay protection, isolated audit log.
import { GatewayError, jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { WebCryptoJwtService } from "../../core/auth_boundary.mjs";
import { requireD1 } from "../../core/d1_sql_repo.mjs";
import { verifyPassword, sha256Hex } from "../../core/password_policy.mjs";
import { verifyTotpCode } from "../../core/totp_mfa.mjs";
import { decryptByokSecret } from "../../core/byok_crypto.mjs";
import { assertAbuseRateLimit } from "../../core/abuse_limiter_do.mjs";
import { resolvePlatformContextFromBearer } from "../../core/platform_auth.mjs";
import { checkLockout, clearLockout, recordFailure, resolveMfaKeyring } from "./auth_helpers.mjs";

const PLATFORM_SESSION_TTL_MS = 8 * 3600 * 1000;

function nowIso() {
  return new Date().toISOString();
}

async function writePlatformAuthAudit(db, { platformAdminId = null, actorEmail, action, reason, metadata = {}, correlationId = "" }) {
  try {
    await db
      .prepare(
        `INSERT INTO platform_audit_logs (platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at)
         VALUES (?, ?, ?, NULL, 'PlatformAdmin', ?, ?, ?, ?, ?)`,
      )
      .bind(
        platformAdminId,
        actorEmail || "unknown",
        action,
        platformAdminId !== null ? String(platformAdminId) : null,
        reason,
        JSON.stringify(metadata),
        correlationId,
        nowIso(),
      )
      .run();
  } catch {
    // Do not mask authentication errors if audit write fails on a legacy minimal test schema.
  }
}

export async function handlePlatformAuthRoute({ request, env, path, correlationId, jwtService, abuseLimiter = null }) {
  const db = requireD1(env.DB);
  const jwt = jwtService || new WebCryptoJwtService(env.JWT_SECRET);
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
  const ua = request.headers.get("user-agent") || "unknown";

  if (path === "/api/platform/auth/login" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `platform_login_ip:${ip}`, {
      maxRequests: Number(env?.RATE_LIMIT_PLATFORM_LOGIN_MAX || 10),
      windowMs: 60_000,
    });
    const body = await readBoundedJson(request);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Email and password are required.");
    }
    const lockKey = `platform_login:${email}`;
    const lockInfo = await checkLockout(db, lockKey);

    const admin = await db
      .prepare(
        `SELECT id, email, display_name, role, mfa_enabled, is_active, password_hash, password_algo,
                totp_secret_encrypted, recovery_codes_json, mfa_last_used_step
         FROM platform_admins
         WHERE lower(email) = ?
         LIMIT 1`,
      )
      .bind(email)
      .first();

    if (
      !admin ||
      Number(admin.is_active) !== 1 ||
      Number(admin.mfa_enabled) !== 1 ||
      !admin.password_hash ||
      !admin.totp_secret_encrypted
    ) {
      await recordFailure(db, lockKey);
      throw new GatewayError(401, "INVALID_CREDENTIALS", "Invalid platform credentials.");
    }

    const pwCheck = await verifyPassword(password, admin.password_hash);
    if (!pwCheck.valid) {
      await recordFailure(db, lockKey);
      await writePlatformAuthAudit(db, {
        platformAdminId: Number(admin.id),
        actorEmail: admin.email,
        action: "PLATFORM_LOGIN_FAILED",
        reason: "Invalid password",
        metadata: { ip },
        correlationId,
      });
      throw new GatewayError(401, "INVALID_CREDENTIALS", "Invalid platform credentials.");
    }

    const rawMfaCode = typeof body?.totpCode === "string"
      ? body.totpCode
      : typeof body?.mfaCode === "string"
        ? body.mfaCode
        : "";
    const mfaCode = rawMfaCode.trim();
    const recoveryCode = typeof body?.recoveryCode === "string" ? body.recoveryCode.trim().toUpperCase() : "";
    if (!mfaCode && !recoveryCode) {
      return jsonResponse(
        { mfaRequired: true, message: "Platform administrator MFA verification is required." },
        202,
        correlationId,
      );
    }

    if (mfaCode) {
      const { keyring } = resolveMfaKeyring(env);
      const secret = await decryptByokSecret(admin.totp_secret_encrypted, {
        companyId: 0,
        agentKey: `platform_mfa:${admin.id}`,
        provider: "totp",
        keyring,
      });
      const totp = await verifyTotpCode(secret, mfaCode, { lastUsedStep: admin.mfa_last_used_step });
      if (!totp.valid) {
        await recordFailure(db, lockKey);
        throw new GatewayError(401, "INVALID_MFA_CODE", "Invalid or replayed MFA code.");
      }
      const stepUpd = await db
        .prepare(
          `UPDATE platform_admins SET mfa_last_used_step = ?, updated_at = ?
           WHERE id = ? AND (mfa_last_used_step IS NULL OR mfa_last_used_step < ?)`,
        )
        .bind(totp.matchedStep, nowIso(), admin.id, totp.matchedStep)
        .run();
      if (!stepUpd?.meta?.changes) {
        throw new GatewayError(401, "INVALID_MFA_CODE", "MFA code already used.");
      }
    } else {
      const recHash = await sha256Hex(recoveryCode);
      const prevJson = admin.recovery_codes_json || "[]";
      const codes = JSON.parse(prevJson);
      const idx = codes.findIndex((c) => c.hash === recHash && !c.used);
      if (idx < 0) {
        await recordFailure(db, lockKey);
        throw new GatewayError(401, "INVALID_RECOVERY_CODE", "Invalid or already consumed recovery code.");
      }
      codes[idx].used = true;
      const recUpd = await db
        .prepare(
          `UPDATE platform_admins SET recovery_codes_json = ?, updated_at = ?
           WHERE id = ? AND recovery_codes_json = ?`,
        )
        .bind(JSON.stringify(codes), nowIso(), admin.id, prevJson)
        .run();
      if (!recUpd?.meta?.changes) {
        throw new GatewayError(401, "INVALID_RECOVERY_CODE", "Recovery code concurrently consumed.");
      }
    }

    if (lockInfo.hasLockRow) await clearLockout(db, lockKey);
    const ts = nowIso();
    const sessionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + PLATFORM_SESSION_TTL_MS).toISOString();
    const mfaVerifiedAt = Math.floor(Date.now() / 1000);

    await db
      .prepare(
        `INSERT INTO platform_admin_sessions (id, platform_admin_id, ip_address, user_agent, mfa_verified_at, expires_at, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(sessionId, Number(admin.id), ip, ua, ts, expiresAt, ts, ts)
      .run();

    await writePlatformAuthAudit(db, {
      platformAdminId: Number(admin.id),
      actorEmail: admin.email,
      action: "PLATFORM_LOGIN",
      reason: "Operator login with MFA verified",
      metadata: { sessionId, ip, usedRecoveryCode: Boolean(!mfaCode && recoveryCode) },
      correlationId,
    });

    const accessToken = await jwt.issue({
      sub: Number(admin.id),
      platformAdminId: Number(admin.id),
      companyId: 0,
      role: "Admin",
      scope: "platform_admin",
      sid: sessionId,
      mfaVerified: true,
      mfaVerifiedAt,
    });

    return jsonResponse(
      {
        accessToken,
        sessionId,
        user: {
          userId: Number(admin.id),
          platformAdminId: Number(admin.id),
          companyId: 0,
          email: admin.email,
          displayName: admin.display_name,
          fullName: admin.display_name,
          role: admin.role,
          isPlatformAdmin: true,
          mfaEnabled: true,
          mfaVerified: true,
          mfaVerifiedAt,
        },
      },
      200,
      correlationId,
    );
  }

  const platformCtx = await resolvePlatformContextFromBearer(request, jwt, db, { requireStepUp: false, env });

  if (path === "/api/platform/auth/me" && request.method === "GET") {
    return jsonResponse(
      {
        platformAdminId: platformCtx.platformAdminId,
        email: platformCtx.email,
        displayName: platformCtx.displayName,
        role: platformCtx.role,
        sessionId: platformCtx.sessionId,
        isPlatformAdmin: true,
        mfaVerified: true,
        mfaVerifiedAt: platformCtx.mfaVerifiedAt,
      },
      200,
      correlationId,
    );
  }

  if (path === "/api/platform/auth/step-up" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `platform_stepup:${ip}`, { maxRequests: 10, windowMs: 60_000 });
    const body = await readBoundedJson(request);
    const code = typeof body?.totpCode === "string" ? body.totpCode.trim() : (typeof body?.code === "string" ? body.code.trim() : "");
    if (!code) throw new GatewayError(400, "VALIDATION_ERROR", "A 6-digit TOTP code is required.");

    const admin = await db
      .prepare("SELECT id, email, display_name, role, totp_secret_encrypted, mfa_last_used_step FROM platform_admins WHERE id = ?")
      .bind(platformCtx.platformAdminId)
      .first();
    if (!admin || !admin.totp_secret_encrypted) {
      throw new GatewayError(403, "PLATFORM_MFA_REQUIRED", "Platform MFA is not configured.");
    }
    const { keyring } = resolveMfaKeyring(env);
    const secret = await decryptByokSecret(admin.totp_secret_encrypted, {
      companyId: 0,
      agentKey: `platform_mfa:${admin.id}`,
      provider: "totp",
      keyring,
    });
    const totp = await verifyTotpCode(secret, code, { lastUsedStep: admin.mfa_last_used_step });
    if (!totp.valid) {
      throw new GatewayError(401, "INVALID_MFA_CODE", "Invalid or replayed MFA code.");
    }
    const ts = nowIso();
    const stepUpd = await db
      .prepare(
        `UPDATE platform_admins SET mfa_last_used_step = ?, updated_at = ?
         WHERE id = ? AND (mfa_last_used_step IS NULL OR mfa_last_used_step < ?)`,
      )
      .bind(totp.matchedStep, ts, admin.id, totp.matchedStep)
      .run();
    if (!stepUpd?.meta?.changes) {
      throw new GatewayError(401, "INVALID_MFA_CODE", "MFA code already used.");
    }

    const mfaVerifiedAt = Math.floor(Date.now() / 1000);
    if (platformCtx.sessionId) {
      await db
        .prepare("UPDATE platform_admin_sessions SET mfa_verified_at = ?, last_used_at = ? WHERE id = ? AND platform_admin_id = ?")
        .bind(ts, ts, platformCtx.sessionId, platformCtx.platformAdminId)
        .run();
    }
    await writePlatformAuthAudit(db, {
      platformAdminId: platformCtx.platformAdminId,
      actorEmail: platformCtx.email,
      action: "PLATFORM_STEP_UP",
      reason: "Operator fresh MFA step-up",
      metadata: { sessionId: platformCtx.sessionId, ip },
      correlationId,
    });
    const accessToken = await jwt.issue({
      sub: platformCtx.platformAdminId,
      platformAdminId: platformCtx.platformAdminId,
      companyId: 0,
      role: "Admin",
      scope: "platform_admin",
      ...(platformCtx.sessionId ? { sid: platformCtx.sessionId } : {}),
      mfaVerified: true,
      mfaVerifiedAt,
    });
    return jsonResponse({ accessToken, mfaVerifiedAt, sessionId: platformCtx.sessionId }, 200, correlationId);
  }

  if (path === "/api/platform/auth/logout" && request.method === "POST") {
    const ts = nowIso();
    if (platformCtx.sessionId) {
      await db
        .prepare("UPDATE platform_admin_sessions SET revoked_at = ? WHERE id = ? AND platform_admin_id = ? AND revoked_at IS NULL")
        .bind(ts, platformCtx.sessionId, platformCtx.platformAdminId)
        .run();
    }
    await writePlatformAuthAudit(db, {
      platformAdminId: platformCtx.platformAdminId,
      actorEmail: platformCtx.email,
      action: "PLATFORM_LOGOUT",
      reason: "Operator logged out",
      metadata: { sessionId: platformCtx.sessionId, ip },
      correlationId,
    });
    return jsonResponse({ message: "Platform session revoked." }, 200, correlationId);
  }

  throw new GatewayError(404, "NOT_FOUND", `Unknown platform auth route: ${path}`);
}
