// Pure-JS OpenBSD Eksblowfish ($2a$ / $2b$ / $2y$) verifier for Cloudflare Workers compatibility evaluation.
// Uses exact mathematical derivation of Blowfish P/S initial boxes from the fractional hex digits of PI
// (avoiding hardcoded constant transcription errors) and constant-time digest comparison.

const BCRYPT_BASE64 = "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const BCRYPT_DECODE = new Int16Array(128).fill(-1);
for (let i = 0; i < BCRYPT_BASE64.length; i++) {
  BCRYPT_DECODE[BCRYPT_BASE64.charCodeAt(i)] = i;
}

// "OrpheanBeholderScryDoubt" as 6 big-endian 32-bit words
const ORPHEAN_WORDS = new Uint32Array([
  0x4f727068, 0x65616e42, 0x65686f6c, 0x64657253, 0x63727944, 0x6f756274,
]);

let cachedP = null;
let cachedS = null;

function arctanInvBigInt(invX, scale) {
  const x2 = invX * invX;
  let term = scale / invX;
  let sum = term;
  let k = 1n;
  while (term !== 0n) {
    term = term / x2;
    const contrib = term / (2n * k + 1n);
    if (contrib === 0n) break;
    if (k % 2n === 1n) sum -= contrib;
    else sum += contrib;
    k += 1n;
  }
  return sum;
}

function initPiBoxes() {
  if (cachedP && cachedS) return;
  // Need 18 + 4*256 = 1042 32-bit words = 4168 bytes = 33344 bits; compute with guard bits
  const totalWords = 18 + 1024;
  const guardBits = 128n;
  const bits = BigInt(totalWords * 32) + guardBits;
  const scale = 1n << bits;
  const piScaled = 16n * arctanInvBigInt(5n, scale) - 4n * arctanInvBigInt(239n, scale);
  const frac = (piScaled - (3n << bits)) >> guardBits;

  const p = new Uint32Array(18);
  const s = new Uint32Array(1024);
  for (let i = 0; i < totalWords; i++) {
    const shift = BigInt((totalWords - 1 - i) * 32);
    const word = Number((frac >> shift) & 0xffffffffn) >>> 0;
    if (i < 18) p[i] = word;
    else s[i - 18] = word;
  }
  cachedP = p;
  cachedS = s;
}

function encipher(P, S, lr, off) {
  let l = lr[off] >>> 0;
  let r = lr[off + 1] >>> 0;
  l = (l ^ P[0]) >>> 0;
  for (let i = 1; i <= 16; i += 2) {
    let n = S[(l >>> 24) & 0xff];
    n = (n + S[256 + ((l >>> 16) & 0xff)]) >>> 0;
    n = (n ^ S[512 + ((l >>> 8) & 0xff)]) >>> 0;
    n = (n + S[768 + (l & 0xff)]) >>> 0;
    r = (r ^ n ^ P[i]) >>> 0;

    n = S[(r >>> 24) & 0xff];
    n = (n + S[256 + ((r >>> 16) & 0xff)]) >>> 0;
    n = (n ^ S[512 + ((r >>> 8) & 0xff)]) >>> 0;
    n = (n + S[768 + (r & 0xff)]) >>> 0;
    l = (l ^ n ^ P[i + 1]) >>> 0;
  }
  lr[off] = (r ^ P[17]) >>> 0;
  lr[off + 1] = l >>> 0;
}

function streamToWord(data, offp) {
  let word = 0;
  let off = offp[0];
  for (let i = 0; i < 4; i++) {
    word = ((word << 8) | (data[off] & 0xff)) >>> 0;
    off = (off + 1) % data.length;
  }
  offp[0] = off;
  return word;
}

function keySchedule(P, S, key) {
  const offp = [0];
  for (let i = 0; i < 18; i++) {
    P[i] = (P[i] ^ streamToWord(key, offp)) >>> 0;
  }
  const lr = new Uint32Array(2);
  for (let i = 0; i < 18; i += 2) {
    encipher(P, S, lr, 0);
    P[i] = lr[0];
    P[i + 1] = lr[1];
  }
  for (let i = 0; i < 1024; i += 2) {
    encipher(P, S, lr, 0);
    S[i] = lr[0];
    S[i + 1] = lr[1];
  }
}

function eksKeySchedule(P, S, salt, key) {
  const koffp = [0];
  const soffp = [0];
  for (let i = 0; i < 18; i++) {
    P[i] = (P[i] ^ streamToWord(key, koffp)) >>> 0;
  }
  const lr = new Uint32Array(2);
  for (let i = 0; i < 18; i += 2) {
    lr[0] = (lr[0] ^ streamToWord(salt, soffp)) >>> 0;
    lr[1] = (lr[1] ^ streamToWord(salt, soffp)) >>> 0;
    encipher(P, S, lr, 0);
    P[i] = lr[0];
    P[i + 1] = lr[1];
  }
  for (let i = 0; i < 1024; i += 2) {
    lr[0] = (lr[0] ^ streamToWord(salt, soffp)) >>> 0;
    lr[1] = (lr[1] ^ streamToWord(salt, soffp)) >>> 0;
    encipher(P, S, lr, 0);
    S[i] = lr[0];
    S[i + 1] = lr[1];
  }
}

function decodeBcryptBase64(str, maxBytes) {
  const out = new Uint8Array(maxBytes);
  let off = 0;
  let olen = 0;
  const len = str.length;
  while (off < len - 1 && olen < maxBytes) {
    const c1 = BCRYPT_DECODE[str.charCodeAt(off++)];
    const c2 = BCRYPT_DECODE[str.charCodeAt(off++)];
    if (c1 === -1 || c2 === -1) break;
    out[olen++] = ((c1 << 2) | ((c2 & 0x30) >> 4)) & 0xff;
    if (olen >= maxBytes || off >= len) break;
    const c3 = BCRYPT_DECODE[str.charCodeAt(off++)];
    if (c3 === -1) break;
    out[olen++] = (((c2 & 0x0f) << 4) | ((c3 & 0x3c) >> 2)) & 0xff;
    if (olen >= maxBytes || off >= len) break;
    const c4 = BCRYPT_DECODE[str.charCodeAt(off++)];
    if (c4 === -1) break;
    out[olen++] = (((c3 & 0x03) << 6) | c4) & 0xff;
  }
  if (olen !== maxBytes) {
    throw new Error("Invalid bcrypt base64 length.");
  }
  return out;
}

function encodeBcryptBase64(bytes, len) {
  let out = "";
  let off = 0;
  while (off < len) {
    let c1 = bytes[off++] & 0xff;
    out += BCRYPT_BASE64[(c1 >> 2) & 0x3f];
    c1 = (c1 & 0x03) << 4;
    if (off >= len) {
      out += BCRYPT_BASE64[c1 & 0x3f];
      break;
    }
    let c2 = bytes[off++] & 0xff;
    c1 |= (c2 >> 4) & 0x0f;
    out += BCRYPT_BASE64[c1 & 0x3f];
    c1 = (c2 & 0x0f) << 2;
    if (off >= len) {
      out += BCRYPT_BASE64[c1 & 0x3f];
      break;
    }
    c2 = bytes[off++] & 0xff;
    c1 |= (c2 >> 6) & 0x03;
    out += BCRYPT_BASE64[c1 & 0x3f];
    out += BCRYPT_BASE64[c2 & 0x3f];
  }
  return out;
}

export function constantTimeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function computeBcryptHash(password, fullSaltOrPrefix) {
  if (typeof password !== "string" || typeof fullSaltOrPrefix !== "string") {
    throw new Error("Invalid bcrypt arguments.");
  }
  const match = /^\$(2[aby])\$(\d{2})\$([./A-Za-z0-9]{22})/.exec(fullSaltOrPrefix);
  if (!match) throw new Error("Unsupported or malformed bcrypt hash prefix.");
  const [, minor, costStr, saltB64] = match;
  const cost = Number.parseInt(costStr, 10);
  if (cost < 4 || cost > 31) throw new Error("Invalid bcrypt cost factor.");

  const salt = decodeBcryptBase64(saltB64, 16);
  const enc = new TextEncoder();
  const pwRaw = enc.encode(password);
  // OpenBSD $2a$/$2b$/$2y$ null-terminates password; $2b$ truncates at 72 bytes + NUL
  const maxLen = minor === "2b" || minor === "2y" || minor === "2a" ? 72 : 72;
  const pwSlice = pwRaw.subarray(0, maxLen);
  const key = new Uint8Array(pwSlice.length + 1);
  key.set(pwSlice, 0);
  key[pwSlice.length] = 0;

  initPiBoxes();
  const P = new Uint32Array(cachedP);
  const S = new Uint32Array(cachedS);

  eksKeySchedule(P, S, salt, key);
  const rounds = 1 << cost;
  for (let i = 0; i < rounds; i++) {
    keySchedule(P, S, key);
    keySchedule(P, S, salt);
  }

  const cdata = new Uint32Array(ORPHEAN_WORDS);
  for (let i = 0; i < 64; i++) {
    encipher(P, S, cdata, 0);
    encipher(P, S, cdata, 2);
    encipher(P, S, cdata, 4);
  }

  const ret = new Uint8Array(24);
  for (let i = 0; i < 6; i++) {
    ret[i * 4] = (cdata[i] >>> 24) & 0xff;
    ret[i * 4 + 1] = (cdata[i] >>> 16) & 0xff;
    ret[i * 4 + 2] = (cdata[i] >>> 8) & 0xff;
    ret[i * 4 + 3] = cdata[i] & 0xff;
  }

  return `$${minor}$${costStr}$${saltB64}${encodeBcryptBase64(ret, 23)}`;
}

export function verifyBcrypt(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string" || storedHash.length !== 60) {
    return false;
  }
  try {
    const computed = computeBcryptHash(password, storedHash);
    const enc = new TextEncoder();
    return constantTimeEqualBytes(enc.encode(computed), enc.encode(storedHash));
  } catch {
    return false;
  }
}
