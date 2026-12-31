// Shared authentication helpers (MFA keyring resolution & durable D1 lockout state).
// Used by both tenant auth (`cf05_auth_service.mjs`) and platform admin auth (`platform_auth_service.mjs`).
import { GatewayError } from "../../core/errors.mjs";
import { resolveByokKeyring } from "../../core/byok_crypto.mjs";

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
}

export function resolveMfaKeyring(env) {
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

export async function checkLockout(db, scopeKey) {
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

export async function recordFailure(db, scopeKey) {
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

export async function clearLockout(db, scopeKey) {
  await db.prepare("DELETE FROM auth_lockout_state WHERE scope_key = ?").bind(scopeKey).run();
}
