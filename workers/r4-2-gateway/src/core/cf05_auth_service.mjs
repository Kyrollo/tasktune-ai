// CF-05 Persistent Authentication, Session Rotation, TOTP MFA, Password Recovery & Lockout
// Handles all 13 AuthController actions when env.ENABLE_PERSISTENT_AUTH === "true".

import { GatewayError, jsonResponse, readBoundedJson } from "./errors.mjs";
import { WebCryptoJwtService } from "./auth_boundary.mjs";
import { resolveTenantContextFromBearer } from "./rbac.mjs";
import { D1AuditLogger, requireD1 } from "./d1_sql_repo.mjs";
import { hashPassword, verifyPassword, sha256Hex } from "./password_policy.mjs";
import { generateTotpSecret, verifyTotpCode, generateRecoveryCodes } from "./totp_mfa.mjs";
import { encryptByokSecret, decryptByokSecret, resolveByokKeyring } from "./byok_crypto.mjs";
import { resolveTurnstileMode, verifyTurnstileChallenge } from "./turnstile.mjs";
import { RISK_LOGIN_CHALLENGE_THRESHOLD, assertAbuseRateLimit } from "./abuse_limiter_do.mjs";
import { resolvePlatformContextFromBearer } from "./platform_auth.mjs";
import { classifySuspensionCategory } from "./tenant_lifecycle.mjs";
import { enqueueTransactionalEmail, resolveAppBaseUrl, resolveRequestLocale } from "./email_service.mjs";

const ROLE_NAMES = ["Employee", "Supervisor", "Manager", "HR", "CEO", "Admin"];
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
const PLATFORM_SESSION_TTL_MS = 8 * 3600 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const EMAIL_VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
// Per-request lookup cap ONLY when login omits companyId (unrelated to plan max_users=10 seat limits).
// When companyId is explicitly supplied, SQL filters directly by company_id with LIMIT 1.
const MAX_AMBIGUOUS_LOGIN_COMPANIES = 10;
const REFRESH_COOKIE_NAME = "tt_refresh";
const REFRESH_COOKIE_MAX_AGE_SEC = 7 * 24 * 3600;

function buildRefreshCookieHeader(rawRefresh, request, { clear = false } = {}) {
  let isHttps = false;
  try {
    isHttps = new URL(request.url).protocol === "https:";
  } catch {
    isHttps = false;
  }
  const secure = isHttps ? "; Secure" : "";
  if (clear) {
    return `${REFRESH_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=0${secure}`;
  }
  return `${REFRESH_COOKIE_NAME}=${encodeURIComponent(rawRefresh)}; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=${REFRESH_COOKIE_MAX_AGE_SEC}${secure}`;
}

function readRefreshCookie(request) {
  const cookieHeader = request.headers.get("cookie") || "";
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === REFRESH_COOKIE_NAME) {
      const raw = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return "";
      }
    }
  }
  return "";
}

export async function issueEmailVerificationToken(db, { companyId, userId, email, correlationId = "", env = null, request = null, locale = "en", companyName = "" }) {
  const rawToken = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const tokenHash = await sha256Hex(rawToken);
  const ts = nowIso();
  const expiresAt = new Date(Date.now() + EMAIL_VERIFY_TOKEN_TTL_MS).toISOString();
  const seq = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'account_security_tokens', 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(Number(companyId))
    .first();
  const normEmail = email.trim().toLowerCase();
  await db.batch([
    db
      .prepare(
        `INSERT INTO account_security_tokens (company_id, id, user_id, email, purpose, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, 'EmailVerification', ?, ?, ?)`,
      )
      .bind(Number(companyId), Number(seq.next_value), Number(userId), normEmail, tokenHash, expiresAt, ts),
    db
      .prepare(
        `INSERT INTO outbox_events (company_id, event_type, aggregate_type, aggregate_id, payload_json, status, created_at)
         VALUES (?, 'EMAIL_VERIFICATION', 'user', ?, ?, 'Pending', ?)`,
      )
      .bind(Number(companyId), Number(userId), JSON.stringify({ email: normEmail, purpose: "EmailVerification", correlationId }), ts),
  ]);
  let emailDelivery = null;
  if (env) {
    emailDelivery = await enqueueTransactionalEmail(db, env, {
      companyId: Number(companyId),
      templateKey: "email_verification",
      recipientEmail: normEmail,
      locale,
      companyName,
      vars: { baseUrl: resolveAppBaseUrl(request, env), token: rawToken },
      idempotencyKey: `email-verify:${companyId}:${seq.next_value}`,
      correlationId,
      dispatchNow: true,
    });
  }
  return { rawToken, expiresAt, emailDelivery };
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

  // POST /api/platform/auth/login — separate operator login with mandatory MFA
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

  // Authenticated platform auth routes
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

function nowIso() {
  return new Date().toISOString();
}

async function loadTenantLifecycleSummary(db, companyId, roleName) {
  let companyName = null;
  let companyStatus = "Active";
  let lifecycleState = null;
  let lifecycleReason = null;
  let suspendedAt = null;
  let subscriptionStatus = null;

  try {
    const row = await db
      .prepare(
        `SELECT c.name AS company_name, c.status AS company_status,
                tl.state AS lifecycle_state, tl.state_reason AS lifecycle_reason, tl.suspended_at,
                ts.status AS subscription_status
         FROM companies c
         LEFT JOIN tenant_lifecycle tl ON tl.company_id = c.id
         LEFT JOIN tenant_subscriptions ts ON ts.company_id = c.id
         WHERE c.id = ?
         LIMIT 1`,
      )
      .bind(Number(companyId))
      .first();
    if (row) {
      companyName = row.company_name ?? null;
      companyStatus = row.company_status ?? "Active";
      lifecycleState = row.lifecycle_state ?? null;
      lifecycleReason = row.lifecycle_reason ?? null;
      suspendedAt = row.suspended_at ?? null;
      subscriptionStatus = row.subscription_status ?? null;
    }
  } catch (err) {
    if (!/no such table:\s*(tenant_lifecycle|tenant_subscriptions)/i.test(String(err?.message || ""))) throw err;
    const comp = await db
      .prepare("SELECT name, status FROM companies WHERE id = ? LIMIT 1")
      .bind(Number(companyId))
      .first();
    if (comp) {
      companyName = comp.name ?? null;
      companyStatus = comp.status ?? "Active";
    }
  }

  const normalizedState = String(
    lifecycleState || (String(companyStatus).toLowerCase() === "suspended" ? "suspended" : "active"),
  ).toLowerCase();
  const suspensionCategory = classifySuspensionCategory({
    lifecycleState: normalizedState,
    stateReason: lifecycleReason,
    subscriptionStatus,
  });

  return {
    companyName,
    lifecycleState: normalizedState,
    lifecycleReason,
    suspensionCategory,
    subscriptionStatus,
    suspendedAt,
    canExport: ["CEO", "Admin"].includes(roleName),
  };
}

function resolveMfaKeyring(env) {
  if (env?.MFA_ENC_KEY && env.MFA_ENC_KEY.length >= 16) {
    return { keyring: { mfa1: env.MFA_ENC_KEY }, activeKeyId: "mfa1" };
  }
  const byok = resolveByokKeyring(env);
  if (byok.activeKeyId) return byok;
  if (env?.JWT_SECRET && env.JWT_SECRET.length >= 32) {
    return { keyring: { mfa_jwt: env.JWT_SECRET }, activeKeyId: "mfa_jwt" };
  }
  throw new GatewayError(503, "MFA_KEY_UNAVAILABLE", "MFA encryption key is not configured.");
}

async function checkLockout(db, scopeKey) {
  const row = await db
    .prepare("SELECT failed_attempts, locked_until FROM auth_lockout_state WHERE scope_key = ?")
    .bind(scopeKey)
    .first();
  if (row?.locked_until && row.locked_until > nowIso()) {
    throw new GatewayError(429, "ACCOUNT_LOCKED", "Too many authentication attempts. Please try again later.", {
      "retry-after": "900",
    });
  }
  return { failedAttempts: Number(row?.failed_attempts || 0), hasLockRow: Boolean(row) };
}

async function recordFailure(db, scopeKey) {
  const now = nowIso();
  const row = await db
    .prepare(
      `INSERT INTO auth_lockout_state (scope_key, failed_attempts, locked_until, window_start, updated_at)
       VALUES (?, 1, NULL, ?, ?)
       ON CONFLICT (scope_key) DO UPDATE SET
         failed_attempts = failed_attempts + 1,
         updated_at = excluded.updated_at
       RETURNING failed_attempts`,
    )
    .bind(scopeKey, now, now)
    .first();
  if (Number(row?.failed_attempts || 0) >= MAX_FAILED_LOGINS) {
    const lockedUntil = new Date(Date.now() + LOCKOUT_MS).toISOString();
    await db
      .prepare("UPDATE auth_lockout_state SET locked_until = ?, updated_at = ? WHERE scope_key = ?")
      .bind(lockedUntil, now, scopeKey)
      .run();
  }
}

async function clearLockout(db, scopeKey) {
  await db.prepare("DELETE FROM auth_lockout_state WHERE scope_key = ?").bind(scopeKey).run();
}

export async function handlePersistentAuthRoute({ request, env, path, correlationId, jwtService, sessionManager, abuseLimiter = null, durableSessions = false }) {
  const db = requireD1(env.DB);
  const jwt = jwtService || new WebCryptoJwtService(env.JWT_SECRET);
  const audit = new D1AuditLogger(db);
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
  const ua = request.headers.get("user-agent") || "unknown";
  const turnstileMode = resolveTurnstileMode(env);

  // ── 1. POST /api/auth/register ────────────────────────────────────────
  if (path === "/api/auth/register" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `register:${ip}`, { maxRequests: Number(env?.RATE_LIMIT_REGISTER_MAX || 10), windowMs: 60_000 });
    const body = await readBoundedJson(request);
    if (turnstileMode !== "disabled") {
      await verifyTurnstileChallenge({
        token: body?.turnstileToken || request.headers.get("cf-turnstile-response") || "",
        remoteIp: ip,
        expectedAction: "signup",
        env,
        replayStore: abuseLimiter,
        failClosed: true,
      });
    }
    const companyName = typeof body?.companyName === "string" ? body.companyName.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : "";
    const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : "";
    if (!companyName || !email || !email.includes("@") || password.length < 12 || !firstName || !lastName) {
      throw new GatewayError(400, "VALIDATION_ERROR", "companyName, email, firstName, lastName, and password (>=12 chars) are required.");
    }
    const existing = await db.prepare("SELECT id FROM users WHERE lower(email) = ? LIMIT 1").bind(email).first();
    if (existing) {
      throw new GatewayError(409, "EMAIL_EXISTS", "An account with this email already exists.");
    }
    let hasIdentityTable = true;
    try {
      const existingIdent = await db.prepare("SELECT id FROM identities WHERE lower(email) = ? LIMIT 1").bind(email).first();
      if (existingIdent) {
        throw new GatewayError(409, "IDENTITY_PROOF_REQUIRED", "This email cannot be used with these credentials.");
      }
    } catch (err) {
      if (err instanceof GatewayError) throw err;
      if (/no such table:\s*identities/i.test(String(err?.message || ""))) hasIdentityTable = false;
      else throw err;
    }

    const ts = nowIso();
    const slug = `${companyName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${crypto.randomUUID().slice(0, 6)}`;
    const comp = await db
      .prepare("INSERT INTO companies (name, slug, status, created_at, updated_at) VALUES (?, ?, 'Active', ?, ?) RETURNING id")
      .bind(companyName, slug, ts, ts)
      .first();
    const companyId = Number(comp.id);
    const userId = 1;
    const { hash, algo } = await hashPassword(password);
    const sessionId = crypto.randomUUID();
    const familyId = crypto.randomUUID();
    const rawRefresh = `${crypto.randomUUID()}.${crypto.randomUUID()}`;
    const refreshHash = await sha256Hex(rawRefresh);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const displayName = `${firstName} ${lastName}`.trim();

    let identityId = null;
    if (hasIdentityTable) {
      const identRow = await db
        .prepare(
          `INSERT INTO identities (email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, 'Active', ?, ?)
           RETURNING id`,
        )
        .bind(email, displayName, hash, algo, ts, ts)
        .first();
      identityId = Number(identRow.id);
    }

    const batchStmts = [
      db.prepare("INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'users', 1)").bind(companyId),
      db
        .prepare(
          `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'Admin', 5, 1, ?, ?, 0, 1, ?, ?)`,
        )
        .bind(companyId, userId, email, displayName, hash, algo, ts, ts),
      ...(identityId !== null
        ? [
            db
              .prepare(
                `INSERT INTO tenant_memberships (company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at)
                 VALUES (?, ?, ?, 'Admin', 5, 1, 'Active', ?, ?)`,
              )
              .bind(companyId, userId, identityId, ts, ts),
            db
              .prepare(
                `INSERT OR IGNORE INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, updated_at)
                 VALUES (?, 'active', 'Registered', 1, 1, ?)`,
              )
              .bind(companyId, ts),
          ]
        : []),
      db
        .prepare(
          `INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, ip_address, user_agent, expires_at, created_at, last_used_at, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        )
        .bind(companyId, sessionId, userId, familyId, refreshHash, ip, ua, expiresAt, ts, ts),
      db
        .prepare(
          `INSERT INTO refresh_tokens (company_id, user_id, family_id, token_hash, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(companyId, userId, familyId, refreshHash, expiresAt, ts),
      audit.prepareInsert({
        companyId,
        actorUserId: userId,
        action: "REGISTER",
        entityType: "User",
        entityId: userId,
        correlationId,
      }),
    ];
    await db.batch(batchStmts);

    let testVerificationToken = undefined;
    if (hasIdentityTable) {
      const issued = await issueEmailVerificationToken(db, {
        companyId,
        userId,
        email,
        correlationId,
        env,
        request,
        locale: resolveRequestLocale(request, body),
        companyName,
      });
      if (env?.RETURN_TEST_VERIFICATION_TOKEN === "true") {
        testVerificationToken = issued.rawToken;
      }
    }

    if (sessionManager) {
      await sessionManager.create({ sessionId, userId, companyId });
    }
    const accessToken = await jwt.issue({ sub: userId, companyId, role: "Admin", sid: sessionId, ...(identityId ? { identityId } : {}) });
    return jsonResponse(
      {
        accessToken,
        refreshToken: rawRefresh,
        sessionId,
        emailVerified: false,
        ...(testVerificationToken ? { _testVerificationToken: testVerificationToken } : {}),
        user: { userId, companyId, email, fullName: displayName, role: "Admin", emailVerified: false },
      },
      201,
      correlationId,
      { "set-cookie": buildRefreshCookieHeader(rawRefresh, request) },
    );
  }

  // ── 1b. POST /api/auth/verify-email (single-use atomic CAS) ───────────
  if (path === "/api/auth/verify-email" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `verify_email:${ip}`, { maxRequests: 15, windowMs: 60_000 });
    const body = await readBoundedJson(request);
    const rawToken = typeof body?.token === "string" ? body.token.trim() : "";
    if (!rawToken) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Verification token is required.");
    }
    const tokenHash = await sha256Hex(rawToken);
    const now = nowIso();
    const tok = await db
      .prepare("SELECT company_id, id, user_id, email, expires_at, consumed_at FROM account_security_tokens WHERE token_hash = ? AND purpose = 'EmailVerification'")
      .bind(tokenHash)
      .first();
    if (!tok || tok.consumed_at !== null || tok.expires_at <= now) {
      throw new GatewayError(400, "INVALID_VERIFICATION_TOKEN", "Verification token is invalid, expired, or already used.");
    }
    const cas = await db
      .prepare("UPDATE account_security_tokens SET consumed_at = ? WHERE company_id = ? AND id = ? AND consumed_at IS NULL")
      .bind(now, tok.company_id, tok.id)
      .run();
    if (!cas?.meta?.changes) {
      throw new GatewayError(400, "INVALID_VERIFICATION_TOKEN", "Verification token already consumed.");
    }

    await db.prepare("UPDATE identities SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE lower(email) = ?")
      .bind(now, now, String(tok.email).toLowerCase())
      .run();
    await db.batch([
      audit.prepareInsert({
        companyId: tok.company_id,
        actorUserId: tok.user_id,
        action: "EMAIL_VERIFIED",
        entityType: "User",
        entityId: tok.user_id ?? 0,
        correlationId,
      }),
    ]);
    return jsonResponse({ verified: true, email: tok.email, emailVerifiedAt: now }, 200, correlationId);
  }

  // ── 1c. POST /api/auth/resend-verification (user-enumeration resistant)
  if (path === "/api/auth/resend-verification" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `resend_verify:${ip}`, { maxRequests: 5, windowMs: 60_000 });
    const body = await readBoundedJson(request);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) {
      throw new GatewayError(400, "VALIDATION_ERROR", "A valid email address is required.");
    }
    let testVerificationToken = undefined;
    const row = await db
      .prepare(
        `SELECT m.company_id, m.user_id, i.email, i.email_verified_at
         FROM identities i
         JOIN tenant_memberships m ON m.identity_id = i.id AND m.status = 'Active'
         WHERE lower(i.email) = ? AND i.status = 'Active'
         ORDER BY m.company_id ASC
         LIMIT 1`,
      )
      .bind(email)
      .first();
    if (row && !row.email_verified_at) {
      const issued = await issueEmailVerificationToken(db, {
        companyId: row.company_id,
        userId: row.user_id,
        email: row.email,
        correlationId,
        env,
        request,
        locale: resolveRequestLocale(request, body),
      });
      if (env?.RETURN_TEST_VERIFICATION_TOKEN === "true") {
        testVerificationToken = issued.rawToken;
      }
    }
    return jsonResponse(
      {
        message: "If an unverified account exists for that email, a verification link has been queued.",
        ...(testVerificationToken ? { _testVerificationToken: testVerificationToken } : {}),
      },
      202,
      correlationId,
    );
  }

  // ── 2. POST /api/auth/login ───────────────────────────────────────────
  if (path === "/api/auth/login" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `login_ip:${ip}`, {
      maxRequests: Number(env?.RATE_LIMIT_LOGIN_MAX || 25),
      windowMs: 60_000,
    });
    const body = await readBoundedJson(request);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Email and password are required.");
    }
    let wantedCompany = null;
    if (body?.companyId !== undefined && body?.companyId !== null && body?.companyId !== "") {
      const parsedCid = Number(body.companyId);
      if (!Number.isSafeInteger(parsedCid) || parsedCid <= 0) {
        throw new GatewayError(400, "VALIDATION_ERROR", "companyId must be a positive integer.");
      }
      wantedCompany = parsedCid;
    }
    const lockKey = `login:${email}`;
    const lockInfo = await checkLockout(db, lockKey);

    // Risk-based Turnstile challenge after >=3 failed login attempts (ADR-008)
    if (turnstileMode !== "disabled") {
      const memFails = abuseLimiter && typeof abuseLimiter.getLoginFailureCount === "function"
        ? await abuseLimiter.getLoginFailureCount(lockKey)
        : 0;
      const failCount = Math.max(lockInfo.failedAttempts, memFails);
      if (failCount >= RISK_LOGIN_CHALLENGE_THRESHOLD) {
        const tsToken = body?.turnstileToken || request.headers.get("cf-turnstile-response") || "";
        if (!tsToken) {
          return jsonResponse(
            {
              ok: false,
              error: "TURNSTILE_REQUIRED",
              message: "Additional verification is required after repeated failed sign-in attempts.",
              challengeRequired: true,
              action: "login_risk",
              correlationId,
            },
            403,
            correlationId,
          );
        }
        const tsCheck = await verifyTurnstileChallenge({
          token: tsToken,
          remoteIp: ip,
          expectedAction: "login_risk",
          env,
          replayStore: abuseLimiter,
          failClosed: false,
        });
        if (tsCheck.degradedFallback) {
          // Turnstile outage fallback on login_risk: enforce stricter DO rate limit!
          await assertAbuseRateLimit(abuseLimiter, `login-degraded:${ip}:${email}`, { maxRequests: 2, windowMs: 300_000 });
        }
      }
    }

    // Explicit companyId queries that company directly (works even for >10 memberships, <=1 PBKDF2 check).
    // Ambiguous email-only login checks up to MAX_AMBIGUOUS_LOGIN_COMPANIES active memberships.
    // Suspended companies may still sign in (writes/AI/jobs stay blocked by tenant_lifecycle); deleted cannot.
    let candidates = [];
    const hasExplicitCompany = wantedCompany !== null;
    try {
      const sql = hasExplicitCompany
        ? `SELECT u.company_id, u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
                  u.password_hash, u.password_algo, u.mfa_enabled, c.status AS company_status,
                  m.status AS membership_status, i.id AS identity_id, i.status AS identity_status,
                  i.email_verified_at, tl.state AS lifecycle_state
           FROM users u
           JOIN companies c ON c.id = u.company_id
           LEFT JOIN tenant_memberships m ON m.company_id = u.company_id AND m.user_id = u.id
           LEFT JOIN identities i ON i.id = m.identity_id
           LEFT JOIN tenant_lifecycle tl ON tl.company_id = u.company_id
           WHERE lower(u.email) = ?
             AND u.company_id = ?
             AND u.is_active = 1
             AND c.status IN ('Active', 'Suspended')
             AND (m.status IS NULL OR m.status = 'Active')
             AND (i.status IS NULL OR i.status = 'Active')
             AND (tl.state IS NULL OR tl.state <> 'deleted')
           LIMIT 1`
        : `SELECT u.company_id, u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
                  u.password_hash, u.password_algo, u.mfa_enabled, c.status AS company_status,
                  m.status AS membership_status, i.id AS identity_id, i.status AS identity_status,
                  i.email_verified_at, tl.state AS lifecycle_state
           FROM users u
           JOIN companies c ON c.id = u.company_id
           LEFT JOIN tenant_memberships m ON m.company_id = u.company_id AND m.user_id = u.id
           LEFT JOIN identities i ON i.id = m.identity_id
           LEFT JOIN tenant_lifecycle tl ON tl.company_id = u.company_id
           WHERE lower(u.email) = ?
             AND u.is_active = 1
             AND c.status IN ('Active', 'Suspended')
             AND (m.status IS NULL OR m.status = 'Active')
             AND (i.status IS NULL OR i.status = 'Active')
             AND (tl.state IS NULL OR tl.state <> 'deleted')
           ORDER BY u.company_id
           LIMIT ?`;
      const res = hasExplicitCompany
        ? await db.prepare(sql).bind(email, wantedCompany).all()
        : await db.prepare(sql).bind(email, MAX_AMBIGUOUS_LOGIN_COMPANIES).all();
      candidates = res?.results || [];
    } catch (err) {
      if (!/no such table:\s*(tenant_memberships|identities|tenant_lifecycle)/i.test(String(err?.message || ""))) throw err;
      const sql = hasExplicitCompany
        ? `SELECT u.company_id, u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
                  u.password_hash, u.password_algo, u.mfa_enabled, c.status AS company_status
           FROM users u
           JOIN companies c ON c.id = u.company_id
           WHERE lower(u.email) = ? AND u.company_id = ? AND u.is_active = 1 AND c.status IN ('Active', 'Suspended')
           LIMIT 1`
        : `SELECT u.company_id, u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
                  u.password_hash, u.password_algo, u.mfa_enabled, c.status AS company_status
           FROM users u
           JOIN companies c ON c.id = u.company_id
           WHERE lower(u.email) = ? AND u.is_active = 1 AND c.status IN ('Active', 'Suspended')
           ORDER BY u.company_id
           LIMIT ?`;
      const res = hasExplicitCompany
        ? await db.prepare(sql).bind(email, wantedCompany).all()
        : await db.prepare(sql).bind(email, MAX_AMBIGUOUS_LOGIN_COMPANIES).all();
      candidates = res?.results || [];
    }

    // Deduplicate PBKDF2-100k verification per distinct hash to protect Free-plan CPU budget.
    const verifyCache = new Map();
    let user = null;
    let pwResult = null;
    for (const row of candidates) {
      let check = verifyCache.get(row.password_hash);
      if (!check) {
        check = await verifyPassword(password, row.password_hash);
        verifyCache.set(row.password_hash, check);
      }
      if (check.valid) {
        user = row;
        pwResult = check;
        break;
      }
    }
    if (!user) {
      await recordFailure(db, lockKey);
      throw new GatewayError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }
    if (env?.REQUIRE_EMAIL_VERIFICATION === "true" && user.identity_id && !user.email_verified_at) {
      throw new GatewayError(403, "EMAIL_NOT_VERIFIED", "Please verify your email address before signing in.");
    }

    let workspacesCount = candidates.length;
    if (hasExplicitCompany && user.identity_id) {
      try {
        const cntRow = await db
          .prepare("SELECT COUNT(*) AS cnt FROM tenant_memberships WHERE identity_id = ? AND status = 'Active'")
          .bind(user.identity_id)
          .first();
        if (cntRow && Number(cntRow.cnt) > 0) workspacesCount = Number(cntRow.cnt);
      } catch (err) {
        if (!/no such table:\s*tenant_memberships/i.test(String(err?.message || ""))) throw err;
      }
    }

    // Progressive rehash for legacy BCrypt or older iteration counts
    if (pwResult.needsRehash) {
      const upgraded = await hashPassword(password);
      await db
        .prepare("UPDATE users SET password_hash = ?, password_algo = ?, updated_at = ? WHERE company_id = ? AND id = ?")
        .bind(upgraded.hash, upgraded.algo, nowIso(), user.company_id, user.id)
        .run();
    }

    // MFA check when enabled
    let mfaVerified = false;
    if (Number(user.mfa_enabled) === 1) {
      const mfaRow = await db
        .prepare("SELECT secret_encrypted, recovery_codes_json, last_used_step FROM user_mfa_settings WHERE company_id = ? AND user_id = ? AND is_enabled = 1")
        .bind(user.company_id, user.id)
        .first();
      if (mfaRow) {
        const rawMfaCode = typeof body?.mfaCode === "string"
          ? body.mfaCode
          : typeof body?.totpCode === "string"
            ? body.totpCode
            : "";
        const mfaCode = rawMfaCode.trim();
        const recoveryCode = typeof body?.recoveryCode === "string" ? body.recoveryCode.trim().toUpperCase() : "";
        if (!mfaCode && !recoveryCode) {
          return jsonResponse({ mfaRequired: true, message: "MFA verification code required." }, 202, correlationId);
        }
        if (mfaCode) {
          const { keyring } = resolveMfaKeyring(env);
          const secret = await decryptByokSecret(mfaRow.secret_encrypted, {
            companyId: user.company_id,
            agentKey: `mfa:${user.id}`,
            provider: "totp",
            keyring,
          });
          const totp = await verifyTotpCode(secret, mfaCode, { lastUsedStep: mfaRow.last_used_step });
          if (!totp.valid) {
            await recordFailure(db, lockKey);
            throw new GatewayError(401, "INVALID_MFA_CODE", "Invalid or replayed MFA code.");
          }
          const stepUpd = await db
            .prepare(
              `UPDATE user_mfa_settings SET last_used_step = ?, updated_at = ?
               WHERE company_id = ? AND user_id = ? AND (last_used_step IS NULL OR last_used_step < ?)`,
            )
            .bind(totp.matchedStep, nowIso(), user.company_id, user.id, totp.matchedStep)
            .run();
          if (!stepUpd?.meta?.changes) {
            throw new GatewayError(401, "INVALID_MFA_CODE", "MFA code already used.");
          }
          mfaVerified = true;
        } else {
          const recHash = await sha256Hex(recoveryCode);
          const codes = JSON.parse(mfaRow.recovery_codes_json || "[]");
          const idx = codes.findIndex((c) => c.hash === recHash && !c.used);
          if (idx < 0) {
            await recordFailure(db, lockKey);
            throw new GatewayError(401, "INVALID_RECOVERY_CODE", "Invalid or already consumed recovery code.");
          }
          const prevJson = mfaRow.recovery_codes_json;
          codes[idx].used = true;
          const nextJson = JSON.stringify(codes);
          const recUpd = await db
            .prepare(
              `UPDATE user_mfa_settings SET recovery_codes_json = ?, updated_at = ?
               WHERE company_id = ? AND user_id = ? AND recovery_codes_json = ?`,
            )
            .bind(nextJson, nowIso(), user.company_id, user.id, prevJson)
            .run();
          if (!recUpd?.meta?.changes) {
            throw new GatewayError(401, "INVALID_RECOVERY_CODE", "Recovery code concurrently consumed.");
          }
          mfaVerified = true;
        }
      }
    }

    if (lockInfo.hasLockRow) await clearLockout(db, lockKey);

    const ts = nowIso();
    const sessionId = crypto.randomUUID();
    const familyId = crypto.randomUUID();
    const rawRefresh = `${crypto.randomUUID()}.${crypto.randomUUID()}`;
    const refreshHash = await sha256Hex(rawRefresh);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const roleName = user.role_code !== null && user.role_code !== undefined ? ROLE_NAMES[Number(user.role_code)] : user.role;

    await db.batch([
      db
        .prepare(
          `INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, ip_address, user_agent, expires_at, created_at, last_used_at, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        )
        .bind(user.company_id, sessionId, user.id, familyId, refreshHash, ip, ua, expiresAt, ts, ts),
      db
        .prepare(
          `INSERT INTO refresh_tokens (company_id, user_id, family_id, token_hash, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(user.company_id, user.id, familyId, refreshHash, expiresAt, ts),
      audit.prepareInsert({
        companyId: user.company_id,
        actorUserId: user.id,
        action: "LOGIN",
        entityType: "UserSession",
        entityId: sessionId,
        correlationId,
      }),
    ]);

    if (sessionManager) {
      await sessionManager.create({ sessionId, userId: Number(user.id), companyId: Number(user.company_id) });
    }
    const mfaVerifiedAt = mfaVerified ? Math.floor(Date.now() / 1000) : null;
    const lifecycleSummary = await loadTenantLifecycleSummary(db, user.company_id, roleName);
    const accessToken = await jwt.issue({
      sub: Number(user.id),
      companyId: Number(user.company_id),
      role: roleName,
      sid: sessionId,
      ...(mfaVerified ? { mfaVerified: true, mfaVerifiedAt } : {}),
    });
    return jsonResponse(
      {
        accessToken,
        refreshToken: rawRefresh,
        sessionId,
        rehashed: pwResult.needsRehash,
        user: {
          userId: Number(user.id),
          companyId: Number(user.company_id),
          email: user.email,
          fullName: user.display_name,
          role: roleName,
          mfaEnabled: Number(user.mfa_enabled) === 1,
          mfaVerified,
          emailVerified: user.identity_id ? Boolean(user.email_verified_at) : true,
          workspacesCount,
          ...lifecycleSummary,
        },
      },
      200,
      correlationId,
      { "set-cookie": buildRefreshCookieHeader(rawRefresh, request) },
    );
  }

  // ── 3. POST /api/auth/refresh-token (CAS rotation + reuse detection) ──
  if (path === "/api/auth/refresh-token" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const bodyToken = typeof body?.refreshToken === "string" ? body.refreshToken.trim() : "";
    let cookieToken = "";
    if (!bodyToken) {
      cookieToken = readRefreshCookie(request);
      if (cookieToken && request.headers.get("x-tasktune-csrf") !== "1") {
        throw new GatewayError(403, "CSRF_REQUIRED", "Missing CSRF header for cookie-authenticated refresh.");
      }
    }
    const rawRefresh = bodyToken || cookieToken;
    if (!rawRefresh) throw new GatewayError(400, "VALIDATION_ERROR", "refreshToken is required.");
    const tokenHash = await sha256Hex(rawRefresh);
    const nextRaw = `${crypto.randomUUID()}.${crypto.randomUUID()}`;
    const nextHash = await sha256Hex(nextRaw);
    const now = nowIso();
    const nextExpires = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    let rt = null;
    try {
      rt = await db
        .prepare(
          `SELECT r.id, r.company_id, r.user_id, r.family_id, r.expires_at, r.revoked_at,
                  u.email, u.display_name, u.mfa_enabled, u.role, u.role_code, u.is_active,
                  s.id AS session_id, c.status AS company_status,
                  m.status AS membership_status, i.status AS identity_status,
                  tl.state AS lifecycle_state
           FROM refresh_tokens r
           JOIN users u ON u.company_id = r.company_id AND u.id = r.user_id
           JOIN companies c ON c.id = r.company_id
           LEFT JOIN tenant_memberships m ON m.company_id = u.company_id AND m.user_id = u.id
           LEFT JOIN identities i ON i.id = m.identity_id
           LEFT JOIN tenant_lifecycle tl ON tl.company_id = u.company_id
           LEFT JOIN user_sessions s ON s.company_id = r.company_id AND s.refresh_family_id = r.family_id AND s.revoked_at IS NULL
           WHERE r.token_hash = ?
           LIMIT 1`,
        )
        .bind(tokenHash)
        .first();
    } catch (err) {
      if (!/no such table:\s*(tenant_memberships|identities|tenant_lifecycle)/i.test(String(err?.message || ""))) throw err;
      rt = await db
        .prepare(
          `SELECT r.id, r.company_id, r.user_id, r.family_id, r.expires_at, r.revoked_at,
                  u.email, u.display_name, u.mfa_enabled, u.role, u.role_code, u.is_active,
                  s.id AS session_id, c.status AS company_status
           FROM refresh_tokens r
           JOIN users u ON u.company_id = r.company_id AND u.id = r.user_id
           JOIN companies c ON c.id = r.company_id
           LEFT JOIN user_sessions s ON s.company_id = r.company_id AND s.refresh_family_id = r.family_id AND s.revoked_at IS NULL
           WHERE r.token_hash = ?
           LIMIT 1`,
        )
        .bind(tokenHash)
        .first();
    }
    if (!rt) throw new GatewayError(401, "INVALID_REFRESH_TOKEN", "Invalid refresh token.");

    // Refresh token REUSE DETECTION: if already revoked, revoke entire family + all sessions in family!
    if (rt.revoked_at !== null) {
      await db.batch([
        db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND family_id = ? AND revoked_at IS NULL").bind(now, rt.company_id, rt.family_id),
        db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND refresh_family_id = ? AND revoked_at IS NULL").bind(now, rt.company_id, rt.family_id),
        audit.prepareInsert({
          companyId: rt.company_id,
          actorUserId: rt.user_id,
          action: "REFRESH_REUSE_DETECTED",
          entityType: "RefreshTokenFamily",
          entityId: rt.family_id,
          correlationId,
        }),
      ]);
      throw new GatewayError(401, "REFRESH_TOKEN_REUSE_DETECTED", "Refresh token reuse detected; session family revoked.");
    }
    if (rt.expires_at <= now) {
      throw new GatewayError(401, "REFRESH_TOKEN_EXPIRED", "Refresh token expired.");
    }
    if (Number(rt.is_active) !== 1) throw new GatewayError(401, "USER_INACTIVE", "User is inactive.");
    if (!["Active", "Suspended"].includes(String(rt.company_status || "")) || String(rt.lifecycle_state || "").toLowerCase() === "deleted") {
      throw new GatewayError(401, "TENANT_DELETED", "Workspace is no longer accessible.");
    }
    if (rt.membership_status && rt.membership_status !== "Active") {
      throw new GatewayError(401, "MEMBERSHIP_INACTIVE", "Workspace membership is not active.");
    }
    if (rt.identity_status && rt.identity_status !== "Active") {
      throw new GatewayError(401, "IDENTITY_INACTIVE", "Identity is not active.");
    }
    if (!rt.session_id) throw new GatewayError(401, "SESSION_REVOKED", "Session revoked.");

    // Atomic CAS: only ONE concurrent refresh wins; no awaits between CAS and batch commit
    const cas = await db
      .prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .bind(now, rt.id)
      .run();
    if (!cas?.meta?.changes) {
      throw new GatewayError(401, "REFRESH_CONFLICT", "Refresh token was concurrently rotated.");
    }

    await db.batch([
      db
        .prepare("INSERT INTO refresh_tokens (company_id, user_id, family_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(rt.company_id, rt.user_id, rt.family_id, nextHash, nextExpires, now),
      db
        .prepare("UPDATE user_sessions SET refresh_token_hash = ?, last_used_at = ?, expires_at = ?, version = version + 1 WHERE company_id = ? AND id = ?")
        .bind(nextHash, now, nextExpires, rt.company_id, rt.session_id),
    ]);

    const roleName = rt.role_code !== null && rt.role_code !== undefined ? ROLE_NAMES[Number(rt.role_code)] : rt.role;
    const mfaEnabled = Number(rt.mfa_enabled) === 1;
    const lifecycleSummary = await loadTenantLifecycleSummary(db, rt.company_id, roleName);
    const accessToken = await jwt.issue({
      sub: Number(rt.user_id),
      companyId: Number(rt.company_id),
      role: roleName,
      sid: rt.session_id,
      ...(mfaEnabled ? { mfaVerified: true, mfaVerifiedAt: Math.floor(Date.now() / 1000) } : {}),
    });
    return jsonResponse(
      {
        accessToken,
        refreshToken: nextRaw,
        sessionId: rt.session_id,
        user: {
          userId: Number(rt.user_id),
          companyId: Number(rt.company_id),
          email: rt.email,
          fullName: rt.display_name,
          role: roleName,
          mfaEnabled,
          mfaVerified: mfaEnabled,
          ...lifecycleSummary,
        },
      },
      200,
      correlationId,
      { "set-cookie": buildRefreshCookieHeader(nextRaw, request) },
    );
  }

  // ── 4. POST /api/auth/forgot-password (user-enumeration resistant) ────
  if (path === "/api/auth/forgot-password" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `forgot:${ip}`, { maxRequests: 8, windowMs: 60_000 });
    const body = await readBoundedJson(request);
    if (turnstileMode !== "disabled") {
      await verifyTurnstileChallenge({
        token: body?.turnstileToken || request.headers.get("cf-turnstile-response") || "",
        remoteIp: ip,
        expectedAction: "password_reset",
        env,
        replayStore: abuseLimiter,
        failClosed: true,
      });
    }
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) {
      throw new GatewayError(400, "VALIDATION_ERROR", "A valid email address is required.");
    }
    const user = await db
      .prepare("SELECT company_id, id, email FROM users WHERE lower(email) = ? AND is_active = 1 LIMIT 1")
      .bind(email)
      .first();

    let debugToken = undefined;
    if (user) {
      const rawToken = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
      const tokenHash = await sha256Hex(rawToken);
      const ts = nowIso();
      const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString();
      const seq = await db
        .prepare(
          `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'account_security_tokens', 1)
           ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
           RETURNING next_value`,
        )
        .bind(user.company_id)
        .first();
      await db.batch([
        db
          .prepare(
            `INSERT INTO account_security_tokens (company_id, id, user_id, email, purpose, token_hash, expires_at, created_at)
             VALUES (?, ?, ?, ?, 'PasswordReset', ?, ?, ?)`,
          )
          .bind(user.company_id, Number(seq.next_value), user.id, user.email, tokenHash, expiresAt, ts),
        db
          .prepare(
            `INSERT INTO outbox_events (company_id, event_type, aggregate_type, aggregate_id, payload_json, status, created_at)
             VALUES (?, 'PASSWORD_RESET_EMAIL', 'user', ?, ?, 'Pending', ?)`,
          )
          .bind(user.company_id, user.id, JSON.stringify({ email: user.email, purpose: "PasswordReset" }), ts),
      ]);
      await enqueueTransactionalEmail(db, env, {
        companyId: Number(user.company_id),
        templateKey: "password_reset",
        recipientEmail: user.email,
        locale: resolveRequestLocale(request, body),
        vars: { baseUrl: resolveAppBaseUrl(request, env), token: rawToken },
        idempotencyKey: `pw-reset:${user.company_id}:${seq.next_value}`,
        correlationId,
        dispatchNow: true,
      });
      if (env.RETURN_TEST_RESET_TOKEN === "true") debugToken = rawToken;
    }
    // Identical 202 response shape whether email exists or not!
    return jsonResponse(
      {
        message: "If an account with that email exists, a password reset link has been queued.",
        ...(debugToken ? { _testResetToken: debugToken } : {}),
      },
      202,
      correlationId,
    );
  }

  // ── 5. POST /api/auth/reset-password (single-use + revokes all sessions)
  if (path === "/api/auth/reset-password" && request.method === "POST") {
    await assertAbuseRateLimit(abuseLimiter, `reset:${ip}`, { maxRequests: 8, windowMs: 60_000 });
    const body = await readBoundedJson(request);
    if (turnstileMode !== "disabled") {
      await verifyTurnstileChallenge({
        token: body?.turnstileToken || request.headers.get("cf-turnstile-response") || "",
        remoteIp: ip,
        expectedAction: "password_reset",
        env,
        replayStore: abuseLimiter,
        failClosed: true,
      });
    }
    const rawToken = typeof body?.token === "string" ? body.token.trim() : "";
    const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
    if (!rawToken || newPassword.length < 12) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Valid reset token and newPassword (>=12 chars) are required.");
    }
    const tokenHash = await sha256Hex(rawToken);
    const now = nowIso();
    const tok = await db
      .prepare("SELECT company_id, id, user_id, expires_at, consumed_at FROM account_security_tokens WHERE token_hash = ? AND purpose = 'PasswordReset'")
      .bind(tokenHash)
      .first();
    if (!tok || tok.consumed_at !== null || tok.expires_at <= now) {
      throw new GatewayError(400, "INVALID_RESET_TOKEN", "Reset token is invalid, expired, or already used.");
    }
    const cas = await db
      .prepare("UPDATE account_security_tokens SET consumed_at = ? WHERE company_id = ? AND id = ? AND consumed_at IS NULL")
      .bind(now, tok.company_id, tok.id)
      .run();
    if (!cas?.meta?.changes) {
      throw new GatewayError(400, "INVALID_RESET_TOKEN", "Reset token already consumed.");
    }

    const { hash, algo } = await hashPassword(newPassword);
    const resetStmts = [
      db.prepare("UPDATE users SET password_hash = ?, password_algo = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?").bind(hash, algo, now, tok.company_id, tok.user_id),
      db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL").bind(now, tok.company_id, tok.user_id),
      db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL").bind(now, tok.company_id, tok.user_id),
      audit.prepareInsert({
        companyId: tok.company_id,
        actorUserId: tok.user_id,
        action: "PASSWORD_RESET",
        entityType: "User",
        entityId: tok.user_id,
        correlationId,
      }),
    ];
    try {
      const mem = await db
        .prepare("SELECT identity_id FROM tenant_memberships WHERE company_id = ? AND user_id = ?")
        .bind(tok.company_id, tok.user_id)
        .first();
      if (mem?.identity_id) {
        resetStmts.push(
          db.prepare("UPDATE identities SET password_hash = ?, password_algo = ?, updated_at = ? WHERE id = ?")
            .bind(hash, algo, now, mem.identity_id),
        );
      }
    } catch (err) {
      if (!/no such table:\s*(tenant_memberships|identities)/i.test(String(err?.message || ""))) throw err;
    }
    await db.batch(resetStmts);
    return jsonResponse({ message: "Password has been reset and all active sessions revoked." }, 200, correlationId);
  }

  // ── Authenticated Auth Endpoints (sessions, logout, MFA, verification-status) ──
  const tenant = await resolveTenantContextFromBearer(request, jwt, durableSessions ? null : sessionManager);
  // Enforce persistent session non-revocation in D1 (fail closed!)
  if (tenant.sessionId) {
    const sess = await db
      .prepare("SELECT revoked_at, expires_at FROM user_sessions WHERE company_id = ? AND id = ? AND user_id = ?")
      .bind(tenant.companyId, tenant.sessionId, tenant.userId)
      .first();
    if (!sess || sess.revoked_at !== null || sess.expires_at <= nowIso()) {
      throw new GatewayError(401, "SESSION_REVOKED", "Session has been revoked or expired.");
    }
  } else if (durableSessions) {
    throw new GatewayError(401, "SESSION_REVOKED", "Durable session identifier required.");
  }

  // ── 5a. GET /api/auth/session-status (minimal auth/frozen-workspace state) ─
  if (path === "/api/auth/session-status" && request.method === "GET") {
    let u = null;
    try {
      u = await db
        .prepare(
          `SELECT u.id, u.company_id, u.email, u.display_name, u.role, u.role_code, u.is_active, u.mfa_enabled,
                  c.status AS company_status, m.status AS membership_status, i.status AS identity_status,
                  tl.state AS lifecycle_state
           FROM users u
           JOIN companies c ON c.id = u.company_id
           LEFT JOIN tenant_memberships m ON m.company_id = u.company_id AND m.user_id = u.id
           LEFT JOIN identities i ON i.id = m.identity_id
           LEFT JOIN tenant_lifecycle tl ON tl.company_id = u.company_id
           WHERE u.company_id = ? AND u.id = ?
           LIMIT 1`,
        )
        .bind(tenant.companyId, tenant.userId)
        .first();
    } catch (err) {
      if (!/no such table:\s*(tenant_memberships|identities|tenant_lifecycle)/i.test(String(err?.message || ""))) throw err;
      u = await db
        .prepare(
          `SELECT u.id, u.company_id, u.email, u.display_name, u.role, u.role_code, u.is_active, u.mfa_enabled,
                  c.status AS company_status
           FROM users u
           JOIN companies c ON c.id = u.company_id
           WHERE u.company_id = ? AND u.id = ?
           LIMIT 1`,
        )
        .bind(tenant.companyId, tenant.userId)
        .first();
    }
    if (!u || Number(u.is_active) !== 1) {
      throw new GatewayError(401, "USER_INACTIVE", "User is inactive.");
    }
    if (!["Active", "Suspended"].includes(String(u.company_status || "")) || String(u.lifecycle_state || "").toLowerCase() === "deleted") {
      throw new GatewayError(401, "TENANT_DELETED", "Workspace is no longer accessible.");
    }
    if (u.membership_status && u.membership_status !== "Active") {
      throw new GatewayError(403, "MEMBERSHIP_DENIED", "Workspace membership is not active.");
    }
    if (u.identity_status && u.identity_status !== "Active") {
      throw new GatewayError(403, "IDENTITY_INACTIVE", "Identity is not active.");
    }
    const roleName = u.role_code !== null && u.role_code !== undefined ? ROLE_NAMES[Number(u.role_code)] : u.role;
    const lifecycleSummary = await loadTenantLifecycleSummary(db, u.company_id, roleName);
    return jsonResponse(
      {
        userId: Number(u.id),
        companyId: Number(u.company_id),
        email: u.email,
        fullName: u.display_name,
        role: roleName,
        mfaEnabled: Number(u.mfa_enabled) === 1,
        mfaVerified: Boolean(tenant.claims?.mfaVerified),
        ...lifecycleSummary,
      },
      200,
      correlationId,
    );
  }

  // ── 5b. GET /api/auth/verification-status ─────────────────────────────
  if (path === "/api/auth/verification-status" && request.method === "GET") {
    const userRow = await db
      .prepare("SELECT email FROM users WHERE company_id = ? AND id = ?")
      .bind(tenant.companyId, tenant.userId)
      .first();
    if (!userRow) throw new GatewayError(404, "NOT_FOUND", "User not found.");
    try {
      const ident = await db
        .prepare(
          `SELECT i.email_verified_at
           FROM tenant_memberships m
           JOIN identities i ON i.id = m.identity_id
           WHERE m.company_id = ? AND m.user_id = ?`,
        )
        .bind(tenant.companyId, tenant.userId)
        .first();
      if (!ident) {
        return jsonResponse({ email: userRow.email, emailVerified: true, emailVerifiedAt: null }, 200, correlationId);
      }
      return jsonResponse(
        { email: userRow.email, emailVerified: Boolean(ident.email_verified_at), emailVerifiedAt: ident.email_verified_at ?? null },
        200,
        correlationId,
      );
    } catch (err) {
      if (!/no such table:\s*(tenant_memberships|identities)/i.test(String(err?.message || ""))) throw err;
      return jsonResponse({ email: userRow.email, emailVerified: true, emailVerifiedAt: null }, 200, correlationId);
    }
  }

  // ── 6. POST /api/auth/logout ──────────────────────────────────────────
  if (path === "/api/auth/logout" && request.method === "POST") {
    const now = nowIso();
    const sess = await db
      .prepare("SELECT refresh_family_id FROM user_sessions WHERE company_id = ? AND id = ? AND user_id = ?")
      .bind(tenant.companyId, tenant.sessionId, tenant.userId)
      .first();
    if (sess) {
      await db.batch([
        db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND id = ?").bind(now, tenant.companyId, tenant.sessionId),
        db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND family_id = ? AND revoked_at IS NULL").bind(now, tenant.companyId, sess.refresh_family_id),
      ]);
    }
    if (sessionManager && tenant.sessionId) {
      await sessionManager.revoke(tenant.sessionId);
    }
    return jsonResponse({ message: "Logged out." }, 200, correlationId, {
      "set-cookie": buildRefreshCookieHeader("", request, { clear: true }),
    });
  }

  // Enforce suspended-workspace freeze on non-minimal /api/auth/* routes (sessions/MFA mutations & reads).
  const authLifecycle = await loadTenantLifecycleSummary(db, tenant.companyId, tenant.role);
  if (authLifecycle.lifecycleState === "deleted") {
    throw new GatewayError(401, "TENANT_DELETED", "Workspace is no longer accessible.");
  }
  if (authLifecycle.lifecycleState === "suspended") {
    throw new GatewayError(403, "TENANT_SUSPENDED", "Action is not permitted while workspace is 'suspended'.");
  }

  // ── 7-9. Sessions: GET / DELETE all / DELETE one ──────────────────────
  if (path === "/api/auth/sessions" && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at
         FROM user_sessions
         WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_used_at DESC`,
      )
      .bind(tenant.companyId, tenant.userId, nowIso())
      .all();
    return jsonResponse(
      {
        items: (results || []).map((s) => ({
          sessionId: s.id,
          ipAddress: s.ip_address,
          userAgent: s.user_agent,
          createdAt: s.created_at,
          lastUsedAt: s.last_used_at,
          expiresAt: s.expires_at,
          isCurrent: s.id === tenant.sessionId,
        })),
      },
      200,
      correlationId,
    );
  }
  if (path === "/api/auth/sessions" && request.method === "DELETE") {
    const now = nowIso();
    let currentFamilyId = null;
    if (tenant.sessionId) {
      const current = await db
        .prepare("SELECT refresh_family_id FROM user_sessions WHERE company_id = ? AND user_id = ? AND id = ?")
        .bind(tenant.companyId, tenant.userId, tenant.sessionId)
        .first();
      currentFamilyId = current?.refresh_family_id ?? null;
    }
    let revokedCount = 0;
    if (currentFamilyId) {
      const res = await db
        .prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL AND refresh_family_id <> ?")
        .bind(now, tenant.companyId, tenant.userId, currentFamilyId)
        .run();
      revokedCount = Number(res?.meta?.changes || 0);
      await db
        .prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL AND family_id <> ?")
        .bind(now, tenant.companyId, tenant.userId, currentFamilyId)
        .run();
    } else {
      const res = await db
        .prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL")
        .bind(now, tenant.companyId, tenant.userId)
        .run();
      revokedCount = Number(res?.meta?.changes || 0);
      await db
        .prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND revoked_at IS NULL")
        .bind(now, tenant.companyId, tenant.userId)
        .run();
    }
    return jsonResponse({ revokedCount, message: "Other active devices have been signed out." }, 200, correlationId);
  }
  const delSess = path.match(/^\/api\/auth\/sessions\/([a-f0-9-]+)$/i);
  if (delSess && request.method === "DELETE") {
    const now = nowIso();
    const target = await db
      .prepare("SELECT refresh_family_id FROM user_sessions WHERE company_id = ? AND user_id = ? AND id = ?")
      .bind(tenant.companyId, tenant.userId, delSess[1])
      .first();
    if (!target) throw new GatewayError(404, "NOT_FOUND", "Session not found.");
    await db.batch([
      db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND refresh_family_id = ? AND revoked_at IS NULL").bind(now, tenant.companyId, tenant.userId, target.refresh_family_id),
      db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND user_id = ? AND family_id = ? AND revoked_at IS NULL").bind(now, tenant.companyId, tenant.userId, target.refresh_family_id),
    ]);
    if (sessionManager) {
      await sessionManager.revoke(delSess[1]);
    }
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  // ── 10-13. MFA: status, setup, enable, disable ────────────────────────
  if (path === "/api/auth/mfa/status" && request.method === "GET") {
    const row = await db
      .prepare("SELECT is_enabled, recovery_codes_json, updated_at FROM user_mfa_settings WHERE company_id = ? AND user_id = ?")
      .bind(tenant.companyId, tenant.userId)
      .first();
    const codes = row ? JSON.parse(row.recovery_codes_json || "[]") : [];
    return jsonResponse(
      {
        enabled: Boolean(row && Number(row.is_enabled) === 1),
        recoveryCodesRemaining: codes.filter((c) => !c.used).length,
        updatedAt: row?.updated_at ?? null,
      },
      200,
      correlationId,
    );
  }
  if (path === "/api/auth/mfa/setup" && request.method === "POST") {
    const secret = generateTotpSecret();
    const { keyring, activeKeyId } = resolveMfaKeyring(env);
    const encrypted = await encryptByokSecret(secret, {
      companyId: tenant.companyId,
      agentKey: `mfa:${tenant.userId}`,
      provider: "totp",
      keyring,
      keyId: activeKeyId,
    });
    const { plain, hashed } = await generateRecoveryCodes(8);
    const ts = nowIso();
    await db
      .prepare(
        `INSERT INTO user_mfa_settings (company_id, user_id, secret_encrypted, is_enabled, recovery_codes_json, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?)
         ON CONFLICT (company_id, user_id) DO UPDATE SET
           secret_encrypted = excluded.secret_encrypted,
           is_enabled = 0,
           recovery_codes_json = excluded.recovery_codes_json,
           last_used_step = NULL,
           updated_at = excluded.updated_at`,
      )
      .bind(tenant.companyId, tenant.userId, encrypted, JSON.stringify(hashed), ts, ts)
      .run();
    return jsonResponse(
      {
        secret,
        otpauthUri: `otpauth://totp/TaskTune:user-${tenant.userId}?secret=${secret}&issuer=TaskTune`,
        recoveryCodes: plain,
      },
      200,
      correlationId,
    );
  }
  if (path === "/api/auth/mfa/enable" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    const row = await db
      .prepare("SELECT secret_encrypted, last_used_step FROM user_mfa_settings WHERE company_id = ? AND user_id = ?")
      .bind(tenant.companyId, tenant.userId)
      .first();
    if (!row) throw new GatewayError(400, "MFA_NOT_SETUP", "Call /api/auth/mfa/setup first.");
    const { keyring } = resolveMfaKeyring(env);
    const secret = await decryptByokSecret(row.secret_encrypted, {
      companyId: tenant.companyId,
      agentKey: `mfa:${tenant.userId}`,
      provider: "totp",
      keyring,
    });
    const check = await verifyTotpCode(secret, code, { lastUsedStep: row.last_used_step });
    if (!check.valid) throw new GatewayError(400, "INVALID_MFA_CODE", "Invalid TOTP verification code.");
    const ts = nowIso();
    await db.batch([
      db.prepare("UPDATE user_mfa_settings SET is_enabled = 1, last_used_step = ?, updated_at = ? WHERE company_id = ? AND user_id = ?").bind(check.matchedStep, ts, tenant.companyId, tenant.userId),
      db.prepare("UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE company_id = ? AND id = ?").bind(ts, tenant.companyId, tenant.userId),
      audit.prepareInsert({ companyId: tenant.companyId, actorUserId: tenant.userId, action: "MFA_ENABLED", entityType: "User", entityId: tenant.userId, correlationId }),
    ]);
    return jsonResponse({ enabled: true }, 200, correlationId);
  }
  if (path === "/api/auth/mfa/disable" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
    const codeInput = typeof body?.code === "string" ? body.code.trim() : (typeof body?.recoveryCode === "string" ? body.recoveryCode.trim() : "");
    const userRow = await db
      .prepare("SELECT password_hash, is_active FROM users WHERE company_id = ? AND id = ?")
      .bind(tenant.companyId, tenant.userId)
      .first();
    if (!userRow || Number(userRow.is_active) !== 1) {
      throw new GatewayError(401, "UNAUTHORIZED", "Account not found or inactive.");
    }
    const pwCheck = currentPassword ? await verifyPassword(currentPassword, userRow.password_hash) : { valid: false };
    if (!pwCheck.valid) {
      throw new GatewayError(400, "INVALID_PASSWORD", "Current password verification failed.");
    }
    const setting = await db
      .prepare("SELECT secret_encrypted, is_enabled, recovery_codes_json, last_used_step FROM user_mfa_settings WHERE company_id = ? AND user_id = ?")
      .bind(tenant.companyId, tenant.userId)
      .first();
    if (!setting || Number(setting.is_enabled) !== 1) {
      return jsonResponse({ enabled: false }, 200, correlationId);
    }
    let validSecondFactor = false;
    let matchedStep = null;
    if (codeInput) {
      const { keyring } = resolveMfaKeyring(env);
      const secret = await decryptByokSecret(setting.secret_encrypted, {
        companyId: tenant.companyId,
        agentKey: `mfa:${tenant.userId}`,
        provider: "totp",
        keyring,
      });
      const totpCheck = await verifyTotpCode(secret, codeInput, { lastUsedStep: setting.last_used_step });
      if (totpCheck.valid) {
        validSecondFactor = true;
        matchedStep = totpCheck.matchedStep;
      } else {
        const recHash = await sha256Hex(codeInput.toUpperCase());
        const codes = JSON.parse(setting.recovery_codes_json || "[]");
        if (codes.some((c) => c.hash === recHash && !c.used)) {
          validSecondFactor = true;
        }
      }
    }
    if (!validSecondFactor) {
      throw new GatewayError(400, "INVALID_MFA_CODE", "Provide a valid 6-digit authenticator code or recovery code to disable 2FA.");
    }
    const ts = nowIso();
    await db.batch([
      db.prepare("UPDATE user_mfa_settings SET is_enabled = 0, recovery_codes_json = '[]', last_used_step = COALESCE(?, last_used_step), updated_at = ? WHERE company_id = ? AND user_id = ?").bind(matchedStep, ts, tenant.companyId, tenant.userId),
      db.prepare("UPDATE users SET mfa_enabled = 0, updated_at = ? WHERE company_id = ? AND id = ?").bind(ts, tenant.companyId, tenant.userId),
      audit.prepareInsert({ companyId: tenant.companyId, actorUserId: tenant.userId, action: "MFA_DISABLED", entityType: "User", entityId: tenant.userId, correlationId }),
    ]);
    return jsonResponse({ enabled: false, message: "Two-factor authentication disabled." }, 200, correlationId);
  }

  return null;
}
