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

const ROLE_NAMES = ["Employee", "Supervisor", "Manager", "HR", "CEO", "Admin"];
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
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

export async function handlePersistentAuthRoute({ request, env, path, correlationId, jwtService, sessionManager, abuseLimiter = null }) {
  const db = requireD1(env.DB);
  const jwt = jwtService || new WebCryptoJwtService(env.JWT_SECRET);
  const audit = new D1AuditLogger(db);
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
  const ua = request.headers.get("user-agent") || "unknown";
  const turnstileMode = resolveTurnstileMode(env);

  // ── 1. POST /api/auth/register ────────────────────────────────────────
  if (path === "/api/auth/register" && request.method === "POST") {
    const body = await readBoundedJson(request);
    if (turnstileMode !== "disabled") {
      await assertAbuseRateLimit(abuseLimiter, `register:${ip}`, { maxRequests: 10, windowMs: 60_000 });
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

    await db.batch([
      db.prepare("INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'users', 1)").bind(companyId),
      db
        .prepare(
          `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'Admin', 5, 1, ?, ?, 0, 1, ?, ?)`,
        )
        .bind(companyId, userId, email, `${firstName} ${lastName}`, hash, algo, ts, ts),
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
    ]);

    if (sessionManager) {
      await sessionManager.create({ sessionId, userId, companyId });
    }
    const accessToken = await jwt.issue({ sub: userId, companyId, role: "Admin", sid: sessionId });
    return jsonResponse(
      {
        accessToken,
        refreshToken: rawRefresh,
        sessionId,
        user: { userId, companyId, email, fullName: `${firstName} ${lastName}`, role: "Admin" },
      },
      201,
      correlationId,
    );
  }

  // ── 2. POST /api/auth/login ───────────────────────────────────────────
  if (path === "/api/auth/login" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Email and password are required.");
    }
    const lockKey = `login:${email}`;
    await checkLockout(db, lockKey);

    // Risk-based Turnstile challenge after >=3 failed login attempts (ADR-008)
    if (turnstileMode !== "disabled") {
      const lockRow = await db
        .prepare("SELECT failed_attempts FROM auth_lockout_state WHERE scope_key = ?")
        .bind(lockKey)
        .first();
      const memFails = abuseLimiter && typeof abuseLimiter.getLoginFailureCount === "function"
        ? await abuseLimiter.getLoginFailureCount(lockKey)
        : 0;
      const failCount = Math.max(Number(lockRow?.failed_attempts || 0), memFails);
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

    const user = await db
      .prepare(
        `SELECT u.company_id, u.id, u.email, u.display_name, u.role, u.role_code, u.is_active,
                u.password_hash, u.password_algo, u.mfa_enabled, c.status AS company_status
         FROM users u
         JOIN companies c ON c.id = u.company_id
         WHERE lower(u.email) = ?
         LIMIT 1`,
      )
      .bind(email)
      .first();

    if (!user || Number(user.is_active) !== 1 || user.company_status !== "Active") {
      await recordFailure(db, lockKey);
      throw new GatewayError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    const pwResult = await verifyPassword(password, user.password_hash);
    if (!pwResult.valid) {
      await recordFailure(db, lockKey);
      throw new GatewayError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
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

    await clearLockout(db, lockKey);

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
        },
      },
      200,
      correlationId,
    );
  }

  // ── 3. POST /api/auth/refresh-token (CAS rotation + reuse detection) ──
  if (path === "/api/auth/refresh-token" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const rawRefresh = typeof body?.refreshToken === "string" ? body.refreshToken.trim() : "";
    if (!rawRefresh) throw new GatewayError(400, "VALIDATION_ERROR", "refreshToken is required.");
    const tokenHash = await sha256Hex(rawRefresh);
    const nextRaw = `${crypto.randomUUID()}.${crypto.randomUUID()}`;
    const nextHash = await sha256Hex(nextRaw);
    const now = nowIso();
    const nextExpires = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const rt = await db
      .prepare(
        `SELECT r.id, r.company_id, r.user_id, r.family_id, r.expires_at, r.revoked_at,
                u.role, u.role_code, u.is_active,
                s.id AS session_id
         FROM refresh_tokens r
         JOIN users u ON u.company_id = r.company_id AND u.id = r.user_id
         LEFT JOIN user_sessions s ON s.company_id = r.company_id AND s.refresh_family_id = r.family_id AND s.revoked_at IS NULL
         WHERE r.token_hash = ?
         LIMIT 1`,
      )
      .bind(tokenHash)
      .first();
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
    const accessToken = await jwt.issue({ sub: Number(rt.user_id), companyId: Number(rt.company_id), role: roleName, sid: rt.session_id });
    return jsonResponse({ accessToken, refreshToken: nextRaw, sessionId: rt.session_id }, 200, correlationId);
  }

  // ── 4. POST /api/auth/forgot-password (user-enumeration resistant) ────
  if (path === "/api/auth/forgot-password" && request.method === "POST") {
    const body = await readBoundedJson(request);
    if (turnstileMode !== "disabled") {
      await assertAbuseRateLimit(abuseLimiter, `forgot:${ip}`, { maxRequests: 8, windowMs: 60_000 });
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
    const body = await readBoundedJson(request);
    if (turnstileMode !== "disabled") {
      await assertAbuseRateLimit(abuseLimiter, `reset:${ip}`, { maxRequests: 8, windowMs: 60_000 });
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
    await db.batch([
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
    ]);
    return jsonResponse({ message: "Password has been reset and all active sessions revoked." }, 200, correlationId);
  }

  // ── Authenticated Auth Endpoints (sessions, logout, MFA) ──────────────
  const tenant = await resolveTenantContextFromBearer(request, jwt, sessionManager);
  // Also enforce persistent session non-revocation in D1
  if (tenant.sessionId) {
    const sess = await db
      .prepare("SELECT revoked_at, expires_at FROM user_sessions WHERE company_id = ? AND id = ? AND user_id = ?")
      .bind(tenant.companyId, tenant.sessionId, tenant.userId)
      .first();
    if (sess && (sess.revoked_at !== null || sess.expires_at <= nowIso())) {
      throw new GatewayError(401, "SESSION_REVOKED", "Session has been revoked or expired.");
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
    return jsonResponse({ message: "Logged out." }, 200, correlationId);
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
