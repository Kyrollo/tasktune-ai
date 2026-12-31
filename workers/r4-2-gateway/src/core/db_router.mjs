// Tenant Database Router & D1 Sessions API Abstraction (zero dual-writing).
// Default: single `env.DB` binding (EU D1 on $0 Workers Free).
// Scale-out path (requires owner approval): deterministic horizontal D1 shard lookup via
// `TENANT_SHARD_MAP_JSON` mapping companyId -> binding name (e.g. `DB_SHARD_1`).
import { GatewayError } from "./errors.mjs";

export function resolveControlPlaneDb(env = {}) {
  if (!env?.DB) {
    throw new GatewayError(503, "DB_UNAVAILABLE", "Control-plane D1 binding (DB) is unavailable.");
  }
  return env.DB;
}

export function resolveTenantShardBindingName(env = {}, companyId) {
  const cid = Number(companyId);
  if (!Number.isInteger(cid) || cid <= 0) {
    throw new GatewayError(400, "INVALID_TENANT_CONTEXT", "Valid positive integer companyId is required for DB routing.");
  }
  const rawMap = typeof env?.TENANT_SHARD_MAP_JSON === "string" ? env.TENANT_SHARD_MAP_JSON.trim() : "";
  if (!rawMap) return "DB";
  try {
    const parsed = JSON.parse(rawMap);
    const binding = parsed?.[String(cid)] || parsed?.default || "DB";
    if (typeof binding !== "string" || !/^DB(?:_SHARD_\d{1,3})?$/.test(binding)) {
      throw new GatewayError(503, "DB_ROUTER_MISCONFIGURED", "Invalid shard binding name.");
    }
    return binding;
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    throw new GatewayError(503, "DB_ROUTER_MISCONFIGURED", "Malformed TENANT_SHARD_MAP_JSON.");
  }
}

export function resolveTenantDb(env = {}, companyId) {
  const bindingName = resolveTenantShardBindingName(env, companyId);
  const db = env?.[bindingName];
  if (!db) {
    throw new GatewayError(503, "DB_SHARD_UNAVAILABLE", `Configured database binding '${bindingName}' is unavailable.`);
  }
  return db;
}

/**
 * Wraps Cloudflare D1 Sessions API when available (supports read replication bookmarks).
 * Falls back cleanly to the direct DB binding on single-node D1 / local SQLite harness.
 */
export function withReadSession(db, bookmark = "first-unconstrained") {
  if (db && typeof db.withSession === "function") {
    return db.withSession(bookmark || "first-unconstrained");
  }
  return db;
}
