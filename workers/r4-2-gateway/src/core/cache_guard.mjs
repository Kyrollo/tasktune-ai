// Tenant-Isolated Cache Guard (strict tenant prefix + forbidden sensitive namespace enforcement).
// Prevents accidental cross-tenant cache reads and forbids caching auth/session/PII/payroll/secrets.
import { GatewayError } from "./errors.mjs";

export const FORBIDDEN_CACHE_NAMESPACES = Object.freeze(
  new Set(["auth", "session", "sessions", "mfa", "payroll", "salary", "secrets", "byok", "tokens", "refresh"]),
);

export function buildTenantCacheKey(companyId, namespace, key) {
  const cid = Number(companyId);
  if (!Number.isInteger(cid) || cid <= 0) {
    throw new GatewayError(400, "INVALID_TENANT_CONTEXT", "Positive integer companyId is required for cache keys.");
  }
  const ns = String(namespace || "").trim().toLowerCase();
  if (!ns || !/^[a-z0-9_-]{2,40}$/.test(ns)) {
    throw new GatewayError(400, "INVALID_CACHE_NAMESPACE", "Invalid cache namespace.");
  }
  if (FORBIDDEN_CACHE_NAMESPACES.has(ns)) {
    throw new GatewayError(403, "CACHE_FORBIDDEN_NAMESPACE", `Namespace '${ns}' may never be cached.`);
  }
  const cleanKey = String(key || "").trim();
  if (!cleanKey || cleanKey.length > 200 || /[\s\r\n:]/.test(cleanKey)) {
    throw new GatewayError(400, "INVALID_CACHE_KEY", "Invalid cache key segment.");
  }
  return `t:${cid}:${ns}:${cleanKey}`;
}

export class TenantScopedMemoryCache {
  constructor({ maxEntries = 1000, defaultTtlMs = 30_000 } = {}) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
    this.entries = new Map();
  }

  get(companyId, namespace, key, nowMs = Date.now()) {
    const fullKey = buildTenantCacheKey(companyId, namespace, key);
    const hit = this.entries.get(fullKey);
    if (!hit) return null;
    if (hit.expiresAt <= nowMs) {
      this.entries.delete(fullKey);
      return null;
    }
    return hit.value;
  }

  set(companyId, namespace, key, value, { ttlMs = this.defaultTtlMs, nowMs = Date.now() } = {}) {
    const fullKey = buildTenantCacheKey(companyId, namespace, key);
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) this.entries.delete(oldestKey);
    }
    this.entries.set(fullKey, { value, expiresAt: nowMs + Math.max(100, ttlMs) });
    return fullKey;
  }

  invalidateTenant(companyId) {
    const prefix = `t:${Number(companyId)}:`;
    for (const k of this.entries.keys()) {
      if (k.startsWith(prefix)) this.entries.delete(k);
    }
  }
}
