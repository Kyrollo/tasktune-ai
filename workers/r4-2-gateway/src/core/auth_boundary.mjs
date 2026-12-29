// R4-2 Foundation: Authentication Boundary Interfaces & Test Doubles
// IMPORTANT:
//   - NO production password hashing algorithm (Option A, C, or D) is selected here.
//   - Production login/registration MUST remain BLOCKED (503) until owner approves a design.
//   - All test doubles below are for LOCAL/PREVIEW testing ONLY — never production auth.

import { GatewayError } from "./errors.mjs";

const ENC = new TextEncoder();

function toB64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromB64Url(str) {
  const norm = str.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(str.length / 4) * 4, "=");
  const bin = atob(norm);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 1. PasswordHasher interface — FAIL-CLOSED production guard (no algorithm selected!)
export class BlockedPasswordHasher {
  status = "BLOCKED_PENDING_OWNER_CHOICE";
  async verify() {
    throw new GatewayError(
      503,
      "AUTH_PASSWORD_POLICY_PENDING",
      "Password verification is blocked until owner approves Option A, C, or D for Cloudflare Workers Free.",
    );
  }
  async hash() {
    throw new GatewayError(
      503,
      "AUTH_PASSWORD_POLICY_PENDING",
      "Password hashing is blocked until owner approves Option A, C, or D for Cloudflare Workers Free.",
    );
  }
}

// 2. JWT Service (HS256 WebCrypto — isolate-cached CryptoKey with secret-change invalidation)
let _cachedJwtSecret = null;
let _cachedJwtKey = null;

export class WebCryptoJwtService {
  constructor(secret) {
    this.secret = secret;
  }

  async _key() {
    if (!this.secret || this.secret.length < 32) {
      throw new GatewayError(503, "JWT_SECRET_NOT_CONFIGURED", "JWT_SECRET (>=32 bytes) is required.");
    }
    if (_cachedJwtSecret === this.secret && _cachedJwtKey) return _cachedJwtKey;
    const key = await crypto.subtle.importKey("raw", ENC.encode(this.secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]);
    _cachedJwtSecret = this.secret;
    _cachedJwtKey = key;
    return key;
  }

  async issue(claims, ttlSec = 900) {
    const now = Math.floor(Date.now() / 1000);
    const header = toB64Url(ENC.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
    const payload = toB64Url(ENC.encode(JSON.stringify({ ...claims, iat: now, exp: now + ttlSec })));
    const data = `${header}.${payload}`;
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await this._key(), ENC.encode(data)));
    return `${data}.${toB64Url(sig)}`;
  }

  async verify(token) {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) throw new GatewayError(401, "INVALID_JWT", "Malformed JWT.");
    const [h, p, s] = parts;
    const key = await this._key();
    let payload;
    try {
      if (!parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
      const valid = await crypto.subtle.verify("HMAC", key, fromB64Url(s), ENC.encode(`${h}.${p}`));
      if (!valid) throw new Error();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const header = JSON.parse(decoder.decode(fromB64Url(h)));
      if (header?.alg !== "HS256") throw new Error();
      payload = JSON.parse(decoder.decode(fromB64Url(p)));
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error();
    } catch {
      throw new GatewayError(401, "INVALID_JWT", "Invalid JWT.");
    }
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(payload.exp) || payload.exp <= now) {
      throw new GatewayError(401, "JWT_EXPIRED", "JWT expired.");
    }
    return payload;
  }
}

// 3. SessionManager interface + local in-memory test double
export class InMemorySessionManager {
  constructor() {
    this.sessions = new Map();
  }
  async create({ sessionId, userId, companyId, ttlSec = 3600 }) {
    this.sessions.set(sessionId, {
      sessionId,
      userId,
      companyId,
      revoked: false,
      expiresAt: Date.now() + ttlSec * 1000,
    });
    return this.sessions.get(sessionId);
  }
  async isActive(sessionId, tenant) {
    const s = this.sessions.get(sessionId);
    return Boolean(s && !s.revoked && s.expiresAt > Date.now() &&
      Number(s.userId) === tenant.userId && Number(s.companyId) === tenant.companyId);
  }
  async revoke(sessionId) {
    const s = this.sessions.get(sessionId);
    if (s) s.revoked = true;
    return Boolean(s);
  }
}

// 4. RefreshTokenRotator interface + reuse-detection test double
export class InMemoryRefreshTokenRotator {
  constructor() {
    this.tokens = new Map(); // tokenId -> { familyId, userId, companyId, used, revoked }
  }
  async issue({ tokenId, familyId, userId, companyId }) {
    this.tokens.set(tokenId, { familyId, userId, companyId, used: false, revoked: false });
    return { tokenId, familyId };
  }
  async rotate(oldTokenId, newTokenId) {
    const rec = this.tokens.get(oldTokenId);
    if (!rec || rec.revoked) throw new GatewayError(401, "REFRESH_REVOKED", "Refresh token revoked or unknown.");
    if (rec.used) {
      // Reuse detected -> revoke entire token family!
      for (const t of this.tokens.values()) {
        if (t.familyId === rec.familyId) t.revoked = true;
      }
      throw new GatewayError(401, "REFRESH_REUSE_DETECTED", "Refresh token reuse detected; family revoked.");
    }
    rec.used = true;
    this.tokens.set(newTokenId, {
      familyId: rec.familyId,
      userId: rec.userId,
      companyId: rec.companyId,
      used: false,
      revoked: false,
    });
    return { tokenId: newTokenId, familyId: rec.familyId, userId: rec.userId, companyId: rec.companyId };
  }
}

// 5. LoginLockout interface + test double
export class InMemoryLoginLockout {
  constructor({ maxAttempts = 5, lockMs = 15 * 60 * 1000 } = {}) {
    this.maxAttempts = maxAttempts;
    this.lockMs = lockMs;
    this.state = new Map();
  }
  async check(key) {
    const rec = this.state.get(key);
    if (rec && rec.lockedUntil > Date.now()) {
      throw new GatewayError(429, "ACCOUNT_LOCKED", "Too many failed login attempts.", {
        "retry-after": String(Math.ceil((rec.lockedUntil - Date.now()) / 1000)),
      });
    }
  }
  async recordFailure(key) {
    const rec = this.state.get(key) || { count: 0, lockedUntil: 0 };
    rec.count += 1;
    if (rec.count >= this.maxAttempts) rec.lockedUntil = Date.now() + this.lockMs;
    this.state.set(key, rec);
    return rec;
  }
  async reset(key) {
    this.state.delete(key);
  }
}

// 6. MfaVerifier interface (stub — NOT production TOTP)
export class UnconfiguredMfaVerifier {
  status = "INTERFACE_ONLY_NOT_PRODUCTION";
  async verify() {
    throw new GatewayError(503, "MFA_NOT_CONFIGURED", "MFA verifier awaits production secret/enrollment phase.");
  }
}

// 7. SessionRevoker adapter
export class SessionRevoker {
  constructor(sessionManager) {
    this.sessionManager = sessionManager;
  }
  async revokeSession(sessionId) {
    return this.sessionManager.revoke(sessionId);
  }
}
