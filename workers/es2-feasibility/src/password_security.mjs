// Dual-verifier password security module for TaskTune Cloudflare ES-2 feasibility gate.
// Preserves legacy BCrypt ($2a$/$2b$/$2y$) verification without weakening security,
// and implements progressive migration to WebCrypto PBKDF2-HMAC-SHA256 (100,000 iterations).

import { constantTimeEqualBytes, verifyBcrypt } from "./bcrypt_pure.mjs";

export const PBKDF2_DEFAULT_ITERATIONS = 100_000;
export const PBKDF2_MIN_ITERATIONS = 100_000;
export const PBKDF2_SALT_BYTES = 16;
export const PBKDF2_KEY_BYTES = 32;
const PBKDF2_PREFIX = "pbkdf2$sha256$";

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isBcryptHash(stored) {
  return typeof stored === "string" && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(stored);
}

export function isPbkdf2Hash(stored) {
  return typeof stored === "string" && stored.startsWith(PBKDF2_PREFIX);
}

export async function hashPasswordPbkdf2(password, iterations = PBKDF2_DEFAULT_ITERATIONS) {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Password must be a non-empty string.");
  }
  if (!Number.isInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS) {
    throw new Error(`PBKDF2 iterations must be an integer >= ${PBKDF2_MIN_ITERATIONS}.`);
  }
  const salt = new Uint8Array(PBKDF2_SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    keyMaterial,
    PBKDF2_KEY_BYTES * 8,
  );
  const derived = new Uint8Array(bits);
  return `${PBKDF2_PREFIX}${iterations}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

export async function verifyPasswordPbkdf2(password, storedHash) {
  if (typeof password !== "string" || !isPbkdf2Hash(storedHash)) {
    return false;
  }
  try {
    const parts = storedHash.split("$");
    // ["pbkdf2", "sha256", "<iterations>", "<saltB64>", "<hashB64>"]
    if (parts.length !== 5 || parts[0] !== "pbkdf2" || parts[1] !== "sha256") return false;
    const iterations = Number.parseInt(parts[2], 10);
    if (!Number.isInteger(iterations) || iterations < PBKDF2_MIN_ITERATIONS || iterations > 1_000_000) {
      // Reject downgraded/weak or absurd iteration counts
      return false;
    }
    const salt = base64ToBytes(parts[3]);
    const expected = base64ToBytes(parts[4]);
    if (salt.length < PBKDF2_SALT_BYTES || expected.length !== PBKDF2_KEY_BYTES) return false;

    const keyMaterial = await globalThis.crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await globalThis.crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations },
      keyMaterial,
      PBKDF2_KEY_BYTES * 8,
    );
    return constantTimeEqualBytes(new Uint8Array(bits), expected);
  } catch {
    return false;
  }
}

/**
 * Verify password against either a legacy BCrypt hash or a WebCrypto PBKDF2 envelope.
 * Never removes BCrypt silently and only emits upgradedHash after a VALID verification.
 */
export async function verifyWithProgressiveMigration(password, storedHash, targetIterations = PBKDF2_DEFAULT_ITERATIONS) {
  if (isPbkdf2Hash(storedHash)) {
    const valid = await verifyPasswordPbkdf2(password, storedHash);
    if (!valid) return { valid: false, algorithm: "pbkdf2", needsUpgrade: false, upgradedHash: null };
    const iter = Number.parseInt(storedHash.split("$")[2], 10);
    if (iter < targetIterations) {
      return {
        valid: true,
        algorithm: "pbkdf2",
        needsUpgrade: true,
        upgradedHash: await hashPasswordPbkdf2(password, targetIterations),
      };
    }
    return { valid: true, algorithm: "pbkdf2", needsUpgrade: false, upgradedHash: null };
  }

  if (isBcryptHash(storedHash)) {
    const valid = verifyBcrypt(password, storedHash);
    if (!valid) return { valid: false, algorithm: "bcrypt", needsUpgrade: false, upgradedHash: null };
    return {
      valid: true,
      algorithm: "bcrypt",
      needsUpgrade: true,
      upgradedHash: await hashPasswordPbkdf2(password, targetIterations),
    };
  }

  // Fail closed on unknown or malformed formats
  return { valid: false, algorithm: "unknown", needsUpgrade: false, upgradedHash: null };
}
