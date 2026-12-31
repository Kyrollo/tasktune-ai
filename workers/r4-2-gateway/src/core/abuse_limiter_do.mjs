// Revision 4 Phase R3 — Minimal SQLite-Backed EU Durable Object (`AbuseLimiterDO`) + Local Store
// Free-tier design (ADR-005 / ADR-008):
//   - Used ONLY for auth/signup/reset/Turnstile abuse counters & 5-min Turnstile token-hash replay cache
//   - Never called per routine API request (stays well below 100,000 DO req/day Free cap)
//   - Uses `.jurisdiction("eu")` when invoked via Cloudflare DurableObjectNamespace

import { GatewayError } from "./errors.mjs";

export const RISK_LOGIN_CHALLENGE_THRESHOLD = 3;

export class LocalAbuseLimiterStore {
  constructor() {
    this.buckets = new Map();
    this.replay = new Map();
    this.loginFailures = new Map();
  }

  async consumeRateLimit(key, { maxRequests = 10, windowMs = 60_000, nowMs = Date.now() } = {}) {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      const next = { count: 1, resetAt: nowMs + windowMs };
      this.buckets.set(key, next);
      return { allowed: true, count: 1, remaining: Math.max(0, maxRequests - 1), resetAt: next.resetAt };
    }
    if (existing.count >= maxRequests) {
      return { allowed: false, count: existing.count, remaining: 0, resetAt: existing.resetAt };
    }
    existing.count += 1;
    return { allowed: true, count: existing.count, remaining: Math.max(0, maxRequests - existing.count), resetAt: existing.resetAt };
  }

  async consumeOnce(tokenHash, ttlMs = 300_000, nowMs = Date.now()) {
    for (const [k, exp] of this.replay.entries()) {
      if (exp <= nowMs) this.replay.delete(k);
    }
    if (this.replay.has(tokenHash)) return { fresh: false };
    this.replay.set(tokenHash, nowMs + ttlMs);
    return { fresh: true };
  }

  async getLoginFailureCount(scopeKey, nowMs = Date.now()) {
    const rec = this.loginFailures.get(scopeKey);
    if (!rec || rec.expiresAt <= nowMs) {
      this.loginFailures.delete(scopeKey);
      return 0;
    }
    return rec.count;
  }

  async recordLoginFailure(scopeKey, { windowMs = 15 * 60_000, nowMs = Date.now() } = {}) {
    const rec = this.loginFailures.get(scopeKey);
    if (!rec || rec.expiresAt <= nowMs) {
      this.loginFailures.set(scopeKey, { count: 1, expiresAt: nowMs + windowMs });
      return 1;
    }
    rec.count += 1;
    return rec.count;
  }

  async clearLoginFailures(scopeKey) {
    this.loginFailures.delete(scopeKey);
  }
}

/**
 * Cloudflare Workers SQLite-backed Durable Object class (exported from src/index.mjs).
 * Deployed with `new_sqlite_classes = ["AbuseLimiterDO"]` on Cloudflare Free!
 */
export class AbuseLimiterDO {
  constructor(state) {
    this.state = state;
    this.sql = state?.storage?.sql || null;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS rate_buckets (
          bucket_key TEXT PRIMARY KEY,
          hit_count INTEGER NOT NULL,
          reset_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS turnstile_replay (
          token_hash TEXT PRIMARY KEY,
          expires_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS login_risk (
          scope_key TEXT PRIMARY KEY,
          failures INTEGER NOT NULL,
          expires_at_ms INTEGER NOT NULL
        );
      `);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const body = request.method === "POST" ? await request.json() : {};
    const nowMs = Date.now();

    if (url.pathname === "/replay") {
      const tokenHash = String(body.tokenHash || "");
      const ttlMs = Number(body.ttlMs || 300_000);
      this.sql.exec("DELETE FROM turnstile_replay WHERE expires_at_ms <= ?", nowMs);
      const existing = [...this.sql.exec("SELECT token_hash FROM turnstile_replay WHERE token_hash = ?", tokenHash)];
      if (existing.length > 0) {
        return Response.json({ fresh: false });
      }
      this.sql.exec("INSERT INTO turnstile_replay (token_hash, expires_at_ms) VALUES (?, ?)", tokenHash, nowMs + ttlMs);
      return Response.json({ fresh: true });
    }

    if (url.pathname === "/ratelimit") {
      const key = String(body.key || "default");
      const maxRequests = Number(body.maxRequests || 10);
      const windowMs = Number(body.windowMs || 60_000);
      const rows = [...this.sql.exec("SELECT hit_count, reset_at_ms FROM rate_buckets WHERE bucket_key = ?", key)];
      if (rows.length === 0 || Number(rows[0].reset_at_ms) <= nowMs) {
        const resetAt = nowMs + windowMs;
        this.sql.exec(
          "INSERT INTO rate_buckets (bucket_key, hit_count, reset_at_ms) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET hit_count = 1, reset_at_ms = excluded.reset_at_ms",
          key,
          resetAt,
        );
        return Response.json({ allowed: true, count: 1, remaining: Math.max(0, maxRequests - 1), resetAt });
      }
      const cur = Number(rows[0].hit_count);
      const resetAt = Number(rows[0].reset_at_ms);
      if (cur >= maxRequests) {
        return Response.json({ allowed: false, count: cur, remaining: 0, resetAt });
      }
      this.sql.exec("UPDATE rate_buckets SET hit_count = hit_count + 1 WHERE bucket_key = ?", key);
      return Response.json({ allowed: true, count: cur + 1, remaining: Math.max(0, maxRequests - cur - 1), resetAt });
    }

    return Response.json({ error: "unknown_do_path" }, { status: 404 });
  }
}

export const DEFAULT_ABUSE_SHARDS = 16;

export function shardForAbuseKey(key, shardCount = DEFAULT_ABUSE_SHARDS) {
  const s = String(key || "default");
  // Deterministic FNV-1a 32-bit hash for even spread across EU SQLite DO shards
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const m = /^tenant:(\d+)/.exec(s);
  if (m) return `tenant-rl:${m[1]}`;
  return `abuse-shard-${h % Math.max(1, shardCount)}`;
}

export function getEuAbuseLimiterStub(env, shardKey = "global-abuse") {
  const ns = env?.ABUSE_LIMITER_DO;
  if (!ns || typeof ns.idFromName !== "function") return null;
  // Local workerd does not implement jurisdictions. Deployed environments stay pinned to the EU.
  const scoped = env.ENVIRONMENT !== "local" && typeof ns.jurisdiction === "function" ? ns.jurisdiction("eu") : ns;
  const id = scoped.idFromName(shardKey);
  return scoped.get(id);
}

// Shared limiter backed by the Durable Object. Errors propagate, so protected routes fail closed.
export function createDurableAbuseStore(env, fallback = new LocalAbuseLimiterStore()) {
  if (!env?.ABUSE_LIMITER_DO?.idFromName) return null;
  const call = async (path, body, shardKey = "global-abuse") => {
    let res;
    try {
      res = await getEuAbuseLimiterStub(env, shardKey).fetch(`https://abuse.internal${path}`, { method: "POST", body: JSON.stringify(body) });
    } catch {
      throw new GatewayError(503, "ABUSE_LIMITER_UNAVAILABLE", "Please try again shortly.");
    }
    if (!res.ok) throw new GatewayError(503, "ABUSE_LIMITER_UNAVAILABLE", "Please try again shortly.");
    return res.json();
  };
  return {
    consumeRateLimit: (key, { maxRequests, windowMs }) => call("/ratelimit", { key, maxRequests, windowMs }, shardForAbuseKey(key)),
    consumeOnce: (tokenHash, ttlMs) => call("/replay", { tokenHash, ttlMs }, shardForAbuseKey(`replay:${tokenHash}`)),
    getLoginFailureCount: (k) => fallback.getLoginFailureCount(k),
    recordLoginFailure: (k, o) => fallback.recordLoginFailure(k, o),
    clearLoginFailures: (k) => fallback.clearLoginFailures(k),
  };
}

export async function assertAbuseRateLimit(abuseStore, key, { maxRequests = 10, windowMs = 60_000 } = {}) {
  if (!abuseStore || typeof abuseStore.consumeRateLimit !== "function") return;
  const res = await abuseStore.consumeRateLimit(key, { maxRequests, windowMs });
  if (!res.allowed) {
    throw new GatewayError(429, "RATE_LIMITED", "Too many requests; please try again later.", {
      "retry-after": String(Math.max(1, Math.ceil((res.resetAt - Date.now()) / 1000))),
    });
  }
}
