// CF-04 P3 BYOK Authenticated Encryption (Web Crypto AES-256-GCM)
// Invariants:
//   - Unique 96-bit cryptographically random IV per encryption
//   - Authenticated Associated Data (AAD) binds ciphertext to (companyId, agentKey, provider)
//   - Key versioning (`enc:v1:<keyId>:<ivB64>:<ctB64>`) with rotation/re-encryption support
//   - Zero hardcoded master keys; keys must be injected via env bindings

import { GatewayError } from "./errors.mjs";

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function importAesKey(rawSecret) {
  if (typeof rawSecret !== "string" || rawSecret.length < 16) {
    throw new GatewayError(503, "BYOK_KEY_UNAVAILABLE", "BYOK encryption master key is not configured.");
  }
  // Derive a 256-bit AES key via SHA-256 of the injected master secret
  const hash = await crypto.subtle.digest("SHA-256", enc.encode(rawSecret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function resolveByokKeyring(env) {
  const keyring = {};
  if (env?.BYOK_KEYRING_JSON) {
    try {
      const parsed = JSON.parse(env.BYOK_KEYRING_JSON);
      if (parsed && typeof parsed === "object") {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string" && v.length >= 16) keyring[k] = v;
        }
      }
    } catch {
      throw new GatewayError(503, "BYOK_KEY_INVALID", "Invalid BYOK_KEYRING_JSON configuration.");
    }
  }
  if (env?.BYOK_MASTER_KEY && typeof env.BYOK_MASTER_KEY === "string" && env.BYOK_MASTER_KEY.length >= 16) {
    keyring[env.BYOK_ACTIVE_KEY_ID || "k1"] = env.BYOK_MASTER_KEY;
  }
  const activeKeyId = env?.BYOK_ACTIVE_KEY_ID || Object.keys(keyring)[0] || null;
  return { keyring, activeKeyId };
}

function buildAad({ companyId, agentKey, provider }) {
  return enc.encode(`tasktune:byok:v1:${Number(companyId)}:${String(agentKey).toLowerCase()}:${String(provider).toLowerCase()}`);
}

export async function encryptByokSecret(plaintext, { companyId, agentKey, provider, keyring, keyId }) {
  if (typeof plaintext !== "string" || !plaintext.trim()) {
    throw new GatewayError(400, "VALIDATION_ERROR", "API key cannot be empty.");
  }
  const secret = keyring?.[keyId];
  if (!secret) {
    throw new GatewayError(503, "BYOK_KEY_UNAVAILABLE", "Active BYOK encryption key is not configured.");
  }
  const aesKey = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = buildAad({ companyId, agentKey, provider });
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
    aesKey,
    enc.encode(plaintext),
  );
  return `enc:v1:${keyId}:${toB64(iv)}:${toB64(new Uint8Array(ctBuf))}`;
}

export async function decryptByokSecret(envelope, { companyId, agentKey, provider, keyring }) {
  if (typeof envelope !== "string" || !envelope.startsWith("enc:v1:")) {
    throw new GatewayError(400, "BYOK_CIPHERTEXT_INVALID", "Invalid BYOK ciphertext envelope.");
  }
  const parts = envelope.split(":");
  if (parts.length !== 5) {
    throw new GatewayError(400, "BYOK_CIPHERTEXT_INVALID", "Malformed BYOK ciphertext envelope.");
  }
  const [, , keyId, ivB64, ctB64] = parts;
  const secret = keyring?.[keyId];
  if (!secret) {
    throw new GatewayError(400, "BYOK_KEY_UNKNOWN", `Unknown BYOK key version: ${keyId}`);
  }
  const aesKey = await importAesKey(secret);
  const iv = fromB64(ivB64);
  const ct = fromB64(ctB64);
  const aad = buildAad({ companyId, agentKey, provider });
  try {
    const ptBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      aesKey,
      ct,
    );
    return dec.decode(ptBuf);
  } catch {
    throw new GatewayError(400, "BYOK_DECRYPT_FAILED", "BYOK decryption failed (tampered ciphertext, wrong key, or AAD mismatch).");
  }
}

export async function rotateByokCiphertext(envelope, { companyId, agentKey, provider, keyring, targetKeyId }) {
  const plaintext = await decryptByokSecret(envelope, { companyId, agentKey, provider, keyring });
  return encryptByokSecret(plaintext, { companyId, agentKey, provider, keyring, keyId: targetKeyId });
}
