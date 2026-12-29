// R4-2 Foundation: Hardened HMAC Envelope with agentKey + nonce replay protection
// Canonical payload: "{tenantId}:{agentKey}:{timestampSec}:{nonce}:{rawBody}"
import { GatewayError } from "./errors.mjs";

const ENC = new TextEncoder();
export const REPLAY_WINDOW_SEC = 300;

export function fixedTimeEqualHex(a, b) {
  const sa = String(a || "").toLowerCase();
  const sb = String(b || "").toLowerCase();
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

export async function signHmacEnvelopeV4({ secret, tenantId, agentKey, timestampSec, nonce, rawBodyBytes }) {
  const prefix = ENC.encode(`${tenantId}:${agentKey}:${timestampSec}:${nonce}:`);
  const body = rawBodyBytes instanceof Uint8Array ? rawBodyBytes : ENC.encode(String(rawBodyBytes || ""));
  const combined = new Uint8Array(prefix.length + body.length);
  combined.set(prefix, 0);
  combined.set(body, prefix.length);
  const key = await crypto.subtle.importKey("raw", ENC.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, combined));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class InMemoryReplayGuard {
  constructor() {
    this.seen = new Map(); // key -> expiresAtSec
  }
  async checkAndStore(key, expiresAtSec, nowSec) {
    // Lazy bounded pruning
    if (this.seen.size > 5000) {
      for (const [k, exp] of this.seen.entries()) {
        if (exp <= nowSec) this.seen.delete(k);
      }
    }
    const existing = this.seen.get(key);
    if (existing && existing > nowSec) return false;
    this.seen.set(key, expiresAtSec);
    return true;
  }
}

export async function verifyHmacEnvelopeV4({
  keyring,
  activeKeyId = "k2",
  tenantId,
  agentKey,
  timestampSec,
  nonce,
  keyId,
  signature,
  rawBodyBytes,
  replayGuard,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!keyring || Object.keys(keyring).length === 0) {
    throw new GatewayError(503, "HMAC_KEYRING_NOT_CONFIGURED", "HMAC keyring is not configured.");
  }
  if (!tenantId || !agentKey || !timestampSec || !nonce || !signature) {
    throw new GatewayError(401, "MISSING_HMAC_HEADERS", "Required HMAC envelope headers missing.");
  }
  if (!/^\d+$/.test(String(tenantId)) || Number(tenantId) <= 0) {
    throw new GatewayError(403, "INVALID_TENANT_ID", "Tenant ID must be a positive integer.");
  }
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(String(nonce))) {
    throw new GatewayError(403, "INVALID_NONCE", "Nonce must be 8-128 safe characters.");
  }
  const ts = Number(timestampSec);
  if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > REPLAY_WINDOW_SEC) {
    throw new GatewayError(403, "TIMESTAMP_EXPIRED", "HMAC timestamp expired or skewed.");
  }
  const lookupKid = keyId || activeKeyId;
  const secret = keyring[lookupKid];
  if (!secret) throw new GatewayError(403, "UNKNOWN_KEY_ID", `Unknown HMAC key id: ${lookupKid}`);

  const expected = await signHmacEnvelopeV4({
    secret,
    tenantId,
    agentKey,
    timestampSec: ts,
    nonce,
    rawBodyBytes,
  });
  if (!fixedTimeEqualHex(expected, signature)) {
    throw new GatewayError(403, "INVALID_HMAC_SIGNATURE", "Invalid HMAC signature.");
  }

  if (replayGuard) {
    const replayKey = `${tenantId}:${agentKey}:${nonce}`;
    const ok = await replayGuard.checkAndStore(replayKey, nowSec + REPLAY_WINDOW_SEC, nowSec);
    if (!ok) throw new GatewayError(403, "REPLAY_DETECTED", "Duplicate nonce detected within replay window.");
  }
  return { tenantId: Number(tenantId), keyId: lookupKid, agentKey, nonce };
}
