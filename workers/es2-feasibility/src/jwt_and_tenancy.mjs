// WebCrypto HS256 JWT + Fail-Closed TenantContext + TenantScopedD1Repository for ES-2 feasibility gate.

function base64UrlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9\-_]+$/.test(str)) {
    throw new Error("Invalid base64url segment.");
  }
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importHmacKey(secret, usage) {
  const raw = new TextEncoder().encode(secret);
  if (raw.length < 32) throw new Error("JWT secret must contain at least 32 UTF-8 bytes.");
  return globalThis.crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signJwtHs256(claims, secret, { issuer, audience, ttlSeconds = 900, nowSec = Math.floor(Date.now() / 1000) }) {
  const header = { alg: "HS256", typ: "JWT" };
  const payload = { ...claims, iss: issuer, aud: audience, iat: nowSec, exp: nowSec + ttlSeconds };
  const enc = new TextEncoder();
  const body = `${base64UrlEncode(enc.encode(JSON.stringify(header)))}.${base64UrlEncode(enc.encode(JSON.stringify(payload)))}`;
  const key = await importHmacKey(secret, "sign");
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return `${body}.${base64UrlEncode(sig)}`;
}

export async function verifyJwtHs256(token, secret, { issuer, audience, nowSec = Math.floor(Date.now() / 1000) }) {
  if (typeof token !== "string") throw new Error("Missing JWT.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT.");
  const [hB64, pB64, sB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(hB64)));
  if (header.alg !== "HS256" || header.typ !== "JWT") throw new Error("Unsupported JWT algorithm.");
  const key = await importHmacKey(secret, "verify");
  const valid = await globalThis.crypto.subtle.verify(
    "HMAC",
    key,
    base64UrlDecode(sB64),
    new TextEncoder().encode(`${hB64}.${pB64}`),
  );
  if (!valid) throw new Error("Invalid JWT signature.");
  const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(pB64)));
  if (payload.iss !== issuer || payload.aud !== audience) throw new Error("Invalid JWT issuer or audience.");
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) throw new Error("JWT expired.");
  return payload;
}

export function createTenantContextFromClaims(claims) {
  const companyId = Number(claims?.companyId);
  const userId = Number(claims?.sub);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    throw new Error("Tenant isolation failure: missing or invalid companyId claim.");
  }
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("Auth failure: missing or invalid sub claim.");
  }
  return Object.freeze({ companyId, userId, role: String(claims?.role ?? "Member") });
}

export class TenantScopedD1Repository {
  constructor(db, tenantContext) {
    if (!db) throw new Error("D1 binding is required.");
    if (!tenantContext || !Number.isInteger(tenantContext.companyId) || tenantContext.companyId <= 0) {
      throw new Error("TenantContext with positive integer companyId is required (fail closed).");
    }
    this.db = db;
    this.companyId = tenantContext.companyId;
    this.userId = tenantContext.userId;
  }

  async getTaskById(taskId) {
    return this.db
      .prepare("SELECT company_id, id, project_id, title, status, version FROM tasks WHERE company_id = ? AND id = ?")
      .bind(this.companyId, taskId)
      .first();
  }

  async listTasks(limit = 20, afterId = 0) {
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    return this.db
      .prepare("SELECT company_id, id, project_id, title, status, version FROM tasks WHERE company_id = ? AND id > ? ORDER BY id ASC LIMIT ?")
      .bind(this.companyId, afterId, safeLimit)
      .all();
  }

  async createTask({ projectId, title, status = "Open" }) {
    return this.db
      .prepare("INSERT INTO tasks (company_id, project_id, title, status, version) VALUES (?, ?, ?, ?, 1) RETURNING id, company_id, project_id, title, status, version")
      .bind(this.companyId, projectId, title, status)
      .first();
  }
}

/**
 * Pure-JS fixed-window / token-bucket limiter mirroring a single SQLite Durable Object per tenant.
 */
export class TenantRateLimiterBucket {
  constructor({ limitPerWindow, windowMs }) {
    this.limitPerWindow = limitPerWindow;
    this.windowMs = windowMs;
    this.stateByTenant = new Map();
  }

  checkAndConsume(companyId, nowMs = Date.now()) {
    if (!Number.isInteger(companyId) || companyId <= 0) {
      throw new Error("companyId required for tenant rate limiting.");
    }
    let entry = this.stateByTenant.get(companyId);
    if (!entry || nowMs >= entry.resetAtMs) {
      entry = { count: 0, resetAtMs: nowMs + this.windowMs };
      this.stateByTenant.set(companyId, entry);
    }
    if (entry.count >= this.limitPerWindow) {
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAtMs - nowMs) / 1000)) };
    }
    entry.count += 1;
    return { allowed: true, remaining: this.limitPerWindow - entry.count, retryAfterSeconds: 0 };
  }
}
