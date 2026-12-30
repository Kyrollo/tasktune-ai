// Revision 4 Phase R3 — Cloudflare Turnstile Server-Side Siteverify & Offline Test Verifier (ADR-008)
// Security Invariants:
//   - Frontend widget alone is NEVER security; mandatory server-side Siteverify on protected endpoints
//   - Enforces token expiry (<=300s challenge_ts), single-use SHA-256 replay protection (5-min TTL),
//     exact action match, and hostname validation
//   - Strict 3s timeout + max 1 retry with same idempotency_key
//   - Fail-closed 503 CHALLENGE_UNAVAILABLE on signup, onboarding, invitation accept, password reset, public forms
//   - Risk-based login challenge after >=3 failed attempts (escalates to DO lockout if Turnstile unavailable)
//   - Zero live Siteverify calls in local/CI tests (uses LocalTurnstileVerifier or injected TURNSTILE_FETCH)

import { GatewayError } from "./errors.mjs";
import { sha256Hex } from "./password_policy.mjs";

export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_MAX_TOKEN_AGE_MS = 300_000; // 300s Cloudflare validity window
export const TURNSTILE_REPLAY_TTL_MS = 300_000; // 5-minute replay cache
export const TURNSTILE_TIMEOUT_MS = 3_000;

// Official Cloudflare Turnstile dummy test keys (verified 2026-12-30)
export const TURNSTILE_DUMMY_KEYS = Object.freeze({
  SITE_ALWAYS_PASS: "1x00000000000000000000AA",
  SITE_ALWAYS_FAIL: "2x00000000000000000000AB",
  SITE_FORCE_INTERACTIVE: "3x00000000000000000000FF",
  SECRET_ALWAYS_PASS: "1x0000000000000000000000000000000AA",
  SECRET_ALWAYS_FAIL: "2x0000000000000000000000000000000AA",
  SECRET_TOKEN_SPENT: "3x0000000000000000000000000000000AA",
});

export function resolveTurnstileMode(env = {}) {
  const configured = typeof env?.TURNSTILE_MODE === "string" ? env.TURNSTILE_MODE.trim().toLowerCase() : "";
  const environment = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
  // Staging & production ALWAYS enforce Turnstile fail-closed!
  if (environment === "staging" || environment === "production") {
    return "enforce";
  }
  if (configured === "enforce" || configured === "local_test") {
    return configured;
  }
  if (configured === "disabled") {
    return "disabled";
  }
  if (env?.TURNSTILE_SECRET_KEY) {
    return "enforce";
  }
  // Legacy local unit tests that don't configure Turnstile remain backwards-compatible
  return "disabled";
}

export class InMemoryTurnstileReplayCache {
  constructor() {
    this.seen = new Map();
  }

  async consumeOnce(tokenHash, ttlMs = TURNSTILE_REPLAY_TTL_MS, nowMs = Date.now()) {
    // Prune expired entries opportunistically
    for (const [k, exp] of this.seen.entries()) {
      if (exp <= nowMs) this.seen.delete(k);
    }
    if (this.seen.has(tokenHash)) {
      return { fresh: false };
    }
    this.seen.set(tokenHash, nowMs + ttlMs);
    return { fresh: true };
  }
}

/**
 * Deterministic Local Turnstile Verifier (zero live network calls).
 * Token conventions for offline automated testing:
 *   - `cf-test-pass:<action>:<hostname>` (or `XXXX.DUMMY.TOKEN.XXXX`) -> valid fresh pass
 *   - `cf-test-expired:<action>:<hostname>` -> challenge_ts 10 min old -> 403 EXPIRED
 *   - `cf-test-fail` -> Siteverify success:false -> 403 INVALID
 *   - `cf-test-timeout` -> simulated timeout -> 503 CHALLENGE_UNAVAILABLE
 *   - `cf-test-wrong-action` -> returns action="other_action" -> 403 ACTION_MISMATCH
 *   - `cf-test-wrong-host` -> returns hostname="evil.example" -> 403 HOSTNAME_MISMATCH
 */
export async function verifyWithLocalTestAdapter({ token, expectedAction = null, expectedHostname = null, nowMs = Date.now(), secret = "" }) {
  if (secret === TURNSTILE_DUMMY_KEYS.SECRET_ALWAYS_FAIL || token === "cf-test-fail" || token.startsWith("cf-test-fail:")) {
    return { success: false, "error-codes": ["invalid-input-response"] };
  }
  if (secret === TURNSTILE_DUMMY_KEYS.SECRET_TOKEN_SPENT || token === "cf-test-spent") {
    return { success: false, "error-codes": ["timeout-or-duplicate"] };
  }
  if (token === "cf-test-timeout") {
    const err = new Error("Simulated Turnstile Siteverify timeout");
    err.name = "AbortError";
    throw err;
  }
  if (token.startsWith("cf-test-expired")) {
    return {
      success: true,
      challenge_ts: new Date(nowMs - TURNSTILE_MAX_TOKEN_AGE_MS - 60_000).toISOString(),
      hostname: expectedHostname || "localhost",
      action: expectedAction || "signup",
    };
  }
  if (token === "cf-test-wrong-action") {
    return {
      success: true,
      challenge_ts: new Date(nowMs - 5_000).toISOString(),
      hostname: expectedHostname || "localhost",
      action: "mismatched_action",
    };
  }
  if (token === "cf-test-wrong-host") {
    return {
      success: true,
      challenge_ts: new Date(nowMs - 5_000).toISOString(),
      hostname: "spoofed.evil.invalid",
      action: expectedAction || "signup",
    };
  }
  if (token === "XXXX.DUMMY.TOKEN.XXXX" || token.startsWith("cf-test-pass")) {
    const parts = token.split(":");
    return {
      success: true,
      challenge_ts: new Date(nowMs - 2_000).toISOString(),
      hostname: parts[2] || expectedHostname || "localhost",
      action: parts[1] || expectedAction || "signup",
    };
  }
  return { success: false, "error-codes": ["invalid-input-response"] };
}

async function callRemoteSiteverify({ secret, token, remoteIp, idempotencyKey, fetchImpl, timeoutMs = TURNSTILE_TIMEOUT_MS }) {
  if (typeof fetchImpl !== "function") {
    throw new GatewayError(503, "CHALLENGE_UNAVAILABLE", "Turnstile verification fetch adapter is unavailable.");
  }
  let lastErr = null;
  // Max 1 retry using same idempotency_key (ADR-008)
  for (let attempt = 0; attempt <= 1; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          secret,
          response: token,
          remoteip: remoteIp || undefined,
          idempotency_key: idempotencyKey,
        }),
        redirect: "manual",
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        lastErr = new Error(`Siteverify HTTP ${resp.status}`);
        if (attempt === 1) throw lastErr;
        continue;
      }
      return await resp.json();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt === 1) throw err;
    }
  }
  throw lastErr || new Error("Siteverify failed");
}

export async function verifyTurnstileChallenge({
  token,
  remoteIp = "local",
  expectedAction = null,
  expectedHostname = null,
  env = {},
  replayStore = null,
  failClosed = true,
  nowMs = Date.now(),
}) {
  const mode = resolveTurnstileMode(env);
  if (mode === "disabled") {
    return { verified: true, bypassedLegacyLocal: true, mode };
  }

  const cleanToken = typeof token === "string" ? token.trim() : "";
  if (!cleanToken) {
    throw new GatewayError(403, "TURNSTILE_TOKEN_MISSING", "Anti-bot verification token is required.");
  }
  if (cleanToken.length > 2048) {
    throw new GatewayError(403, "TURNSTILE_INVALID", "Anti-bot verification token exceeds maximum length.");
  }

  // Single-use replay check BEFORE/ALONGSIDE Siteverify (SHA-256 hash only; 5-min TTL)
  const tokenHash = await sha256Hex(cleanToken);
  if (replayStore && typeof replayStore.consumeOnce === "function") {
    const replayRes = await replayStore.consumeOnce(tokenHash, TURNSTILE_REPLAY_TTL_MS, nowMs);
    if (!replayRes?.fresh) {
      throw new GatewayError(403, "TURNSTILE_TOKEN_REPLAYED", "Verification token has already been used.");
    }
  }

  let verdict;
  const idempotencyKey = crypto.randomUUID();
  try {
    if (mode === "local_test") {
      verdict = await verifyWithLocalTestAdapter({
        token: cleanToken,
        expectedAction,
        expectedHostname,
        nowMs,
        secret: env?.TURNSTILE_SECRET_KEY || "",
      });
    } else {
      const secret = env?.TURNSTILE_SECRET_KEY || "";
      if (!secret) {
        throw new GatewayError(503, "CHALLENGE_UNAVAILABLE", "Turnstile secret key is not configured.");
      }
      const fetchImpl = env?.TURNSTILE_FETCH || (typeof fetch === "function" ? fetch : null);
      verdict = await callRemoteSiteverify({
        secret,
        token: cleanToken,
        remoteIp,
        idempotencyKey,
        fetchImpl,
        timeoutMs: Number(env?.TURNSTILE_TIMEOUT_MS || TURNSTILE_TIMEOUT_MS),
      });
    }
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    if (!failClosed) {
      return { verified: false, degradedFallback: true, reason: err?.name === "AbortError" ? "timeout" : "siteverify_error" };
    }
    throw new GatewayError(503, "CHALLENGE_UNAVAILABLE", "Anti-bot verification service is temporarily unavailable; please retry.");
  }

  if (!verdict || verdict.success !== true) {
    const codes = Array.isArray(verdict?.["error-codes"]) ? verdict["error-codes"] : [];
    if (codes.includes("timeout-or-duplicate")) {
      throw new GatewayError(403, "TURNSTILE_TOKEN_REPLAYED", "Verification token expired or already spent.");
    }
    throw new GatewayError(403, "TURNSTILE_INVALID", "Anti-bot verification failed.");
  }

  // Enforce 300-second token expiry window
  if (verdict.challenge_ts) {
    const issuedMs = Date.parse(verdict.challenge_ts);
    if (!Number.isFinite(issuedMs) || nowMs - issuedMs > TURNSTILE_MAX_TOKEN_AGE_MS || issuedMs > nowMs + 60_000) {
      throw new GatewayError(403, "TURNSTILE_TOKEN_EXPIRED", "Verification token has expired; please complete the challenge again.");
    }
  }

  // Enforce exact action match when expected
  if (expectedAction && verdict.action && String(verdict.action).trim().toLowerCase() !== String(expectedAction).trim().toLowerCase()) {
    throw new GatewayError(403, "TURNSTILE_ACTION_MISMATCH", `Verification token action '${verdict.action}' does not match '${expectedAction}'.`);
  }

  // Enforce hostname match when configured
  const allowedHost = expectedHostname || env?.TURNSTILE_EXPECTED_HOSTNAME || null;
  if (allowedHost && verdict.hostname && String(verdict.hostname).trim().toLowerCase() !== String(allowedHost).trim().toLowerCase()) {
    throw new GatewayError(403, "TURNSTILE_HOSTNAME_MISMATCH", "Verification token hostname mismatch.");
  }

  return {
    verified: true,
    mode,
    action: verdict.action || expectedAction,
    hostname: verdict.hostname || null,
    challengeTs: verdict.challenge_ts || null,
  };
}
