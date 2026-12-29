// Isolated R4-1 Password Hashing Benchmark Module
// Compares:
//   Option A: Legacy BCrypt ($2a$11$) via existing pure-JS verifier (no modification to prod)
//   Option C: HMAC-SHA256(pepper, password) + WebCrypto PBKDF2-HMAC-SHA256 (100,000 iter)
//   Option D: HMAC-SHA256(pepper, password) + 6x sequential WebCrypto PBKDF2 (600,000 effective iter)
// NOTE: Uses synthetic test passwords/peppers ONLY. Never touches real user hashes.

import { constantTimeEqualBytes, verifyBcrypt } from "../../es2-feasibility/src/bcrypt_pure.mjs";

const ENC = new TextEncoder();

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

export async function hmacPepper(pepper, password) {
  const key = await crypto.subtle.importKey(
    "raw",
    ENC.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, ENC.encode(password));
  return new Uint8Array(sig);
}

async function pbkdf2Step(inputBytes, saltBytes, iterations = 100_000) {
  const km = await crypto.subtle.importKey("raw", inputBytes, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations },
    km,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashOptionC(password, pepper, saltBytes = null) {
  const salt = saltBytes || crypto.getRandomValues(new Uint8Array(16));
  const peppered = await hmacPepper(pepper, password);
  const derived = await pbkdf2Step(peppered, salt, 100_000);
  return `pbkdf2p1$sha256$100000$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

export async function verifyOptionC(password, pepper, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 5 || parts[0] !== "pbkdf2p1" || parts[1] !== "sha256") return false;
  const iterations = Number.parseInt(parts[2], 10);
  if (iterations !== 100_000) return false;
  const salt = base64ToBytes(parts[3]);
  const expected = base64ToBytes(parts[4]);
  const peppered = await hmacPepper(pepper, password);
  const derived = await pbkdf2Step(peppered, salt, iterations);
  return constantTimeEqualBytes(derived, expected);
}

export async function hashOptionD(password, pepper, saltBytes = null) {
  const salt = saltBytes || crypto.getRandomValues(new Uint8Array(16));
  let cur = await hmacPepper(pepper, password);
  for (let round = 0; round < 6; round++) {
    const roundSalt = new Uint8Array(salt.length + 1);
    roundSalt.set(salt, 0);
    roundSalt[salt.length] = round;
    cur = await pbkdf2Step(cur, roundSalt, 100_000);
  }
  return `pbkdf2p6$sha256$600000$${bytesToBase64(salt)}$${bytesToBase64(cur)}`;
}

export async function verifyOptionD(password, pepper, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 5 || parts[0] !== "pbkdf2p6" || parts[1] !== "sha256") return false;
  const salt = base64ToBytes(parts[3]);
  const expected = base64ToBytes(parts[4]);
  let cur = await hmacPepper(pepper, password);
  for (let round = 0; round < 6; round++) {
    const roundSalt = new Uint8Array(salt.length + 1);
    roundSalt.set(salt, 0);
    roundSalt[salt.length] = round;
    cur = await pbkdf2Step(cur, roundSalt, 100_000);
  }
  return constantTimeEqualBytes(cur, expected);
}

export function verifyOptionA(password, bcryptHash) {
  return verifyBcrypt(password, bcryptHash);
}

export async function probePbkdf2Cap(iterations = 100_001) {
  try {
    await pbkdf2Step(ENC.encode("synthetic-probe"), new Uint8Array(16), iterations);
    return { supported: true, iterations, error: null };
  } catch (err) {
    return { supported: false, iterations, error: `${err?.name || "Error"}: ${err?.message || String(err)}` };
  }
}
