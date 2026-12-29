// CF-05 RFC 6238 TOTP MFA (Web Crypto HMAC-SHA1) + Recovery Codes
// Secrets are encrypted at rest via AES-256-GCM (byok_crypto) and never returned after setup.

import { sha256Hex } from "./password_policy.mjs";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(numBytes = 20) {
  const bytes = crypto.getRandomValues(new Uint8Array(numBytes));
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function decodeBase32(input) {
  const clean = String(input || "").toUpperCase().replace(/=+$/, "").replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export async function generateTotpCode(secretBase32, step) {
  const keyBytes = decodeBase32(secretBase32);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = new Uint8Array(8);
  let s = BigInt(step);
  for (let i = 7; i >= 0; i -= 1) {
    counter[i] = Number(s & 0xffn);
    s >>= 8n;
  }
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binCode % 1_000_000).padStart(6, "0");
}

export async function verifyTotpCode(secretBase32, code, { nowMs = Date.now(), windowSteps = 1, lastUsedStep = null } = {}) {
  const clean = String(code || "").trim();
  if (!/^\d{6}$/.test(clean)) return { valid: false, matchedStep: null };
  const currentStep = Math.floor(nowMs / 30000);
  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const step = currentStep + delta;
    if (lastUsedStep !== null && lastUsedStep !== undefined && step <= Number(lastUsedStep)) {
      continue; // Replay protection!
    }
    const expected = await generateTotpCode(secretBase32, step);
    let diff = 0;
    for (let i = 0; i < 6; i += 1) diff |= clean.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff === 0) return { valid: true, matchedStep: step };
  }
  return { valid: false, matchedStep: null };
}

export async function generateRecoveryCodes(count = 8) {
  const plain = [];
  const hashed = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5)}`;
    plain.push(formatted);
    hashed.push({ hash: await sha256Hex(formatted), used: false });
  }
  return { plain, hashed };
}
