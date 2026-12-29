// CF-05 Pluggable Password Policy & Constant-Time Verifier
// Supports:
//   - Primary modern Cloudflare Workers native Web Crypto PBKDF2-HMAC-SHA256 (100,000 iterations — Cloudflare Workers Web Crypto max)
//   - Legacy BCrypt ($2a$/$2b$) verification with progressive rehash-on-login flag
//   - Never logs passwords or hashes; uses constant-time byte comparison

import { verifyBcrypt } from "../../../es2-feasibility/src/bcrypt_pure.mjs";

const enc = new TextEncoder();
export const CURRENT_PBKDF2_ITERATIONS = 100000;
export const MAX_PASSWORD_LENGTH = 1024; // DoS guard against multi-MB password inputs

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

export function constantTimeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function derivePbkdf2Sha256(passwordBytes, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", passwordBytes, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password, iterations = CURRENT_PBKDF2_ITERATIONS) {
  if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must be between 1 and ${MAX_PASSWORD_LENGTH} characters.`);
  }
  const normalized = password.normalize("NFC");
  const iters = Math.max(100000, Math.trunc(Number(iterations) || CURRENT_PBKDF2_ITERATIONS));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2Sha256(enc.encode(normalized), salt, iters);
  return {
    hash: `pbkdf2_sha256$${iters}$${toB64(salt)}$${toB64(derived)}`,
    algo: "pbkdf2",
  };
}

export async function verifyPassword(password, storedHash, { targetIterations = CURRENT_PBKDF2_ITERATIONS } = {}) {
  if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH || typeof storedHash !== "string" || !storedHash) {
    return { valid: false, needsRehash: false };
  }
  const normalized = password.normalize("NFC");
  if (storedHash.startsWith("pbkdf2_sha256$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return { valid: false, needsRehash: false };
    const iters = Number(parts[1]);
    if (!Number.isInteger(iters) || iters < 100000) return { valid: false, needsRehash: false };
    try {
      const salt = fromB64(parts[2]);
      const expected = fromB64(parts[3]);
      if (salt.length < 16 || expected.length !== 32) return { valid: false, needsRehash: false };
      const derived = await derivePbkdf2Sha256(enc.encode(normalized), salt, iters);
      const valid = constantTimeEqualBytes(derived, expected);
      return { valid, needsRehash: valid && iters < targetIterations };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }
  if (storedHash.startsWith("$2a$") || storedHash.startsWith("$2b$") || storedHash.startsWith("$2y$")) {
    try {
      const valid = await verifyBcrypt(normalized, storedHash);
      return { valid: Boolean(valid), needsRehash: Boolean(valid) };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }
  return { valid: false, needsRehash: false };
}

export async function sha256Hex(value) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(value)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
