// Byte-compatible WebCrypto AES-GCM keyring matching TaskTune's AIConfigurationStore.cs.
// .NET layout:     enc:v1:<base64([12B nonce][16B tag][ciphertext])>
//                  enc:v2:<keyId>:<base64([12B nonce][16B tag][ciphertext])>
// WebCrypto input: iv = nonce(12B), data = [ciphertext][16B tag], tagLength = 128.

const V1_PREFIX = "enc:v1:";
const V2_PREFIX = "enc:v2:";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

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

async function importAesKey(keyB64, usage) {
  const raw = base64ToBytes(keyB64);
  if (raw.length !== 32) {
    throw new Error("AES-GCM keyring key must decode to exactly 32 bytes.");
  }
  return globalThis.crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [usage]);
}

function getActiveKeyEntry(env) {
  let ring = {};
  if (env.AI_SECRETS_KEYRING_JSON) {
    ring = typeof env.AI_SECRETS_KEYRING_JSON === "string"
      ? JSON.parse(env.AI_SECRETS_KEYRING_JSON)
      : env.AI_SECRETS_KEYRING_JSON;
  }
  const activeId = env.AI_SECRETS_ACTIVE_KEY_ID;
  if (activeId && ring[activeId]) return { keyId: activeId, keyB64: ring[activeId] };
  if (env.AI_SECRETS_ENCRYPTION_KEY) return { keyId: "default", keyB64: env.AI_SECRETS_ENCRYPTION_KEY };
  const firstKey = Object.keys(ring)[0];
  if (firstKey) return { keyId: firstKey, keyB64: ring[firstKey] };
  throw new Error("AI_SECRETS_ENCRYPTION_KEY or AI_SECRETS_KEYRING_JSON is required.");
}

function resolveKeyById(env, keyId) {
  if (env.AI_SECRETS_KEYRING_JSON) {
    const ring = typeof env.AI_SECRETS_KEYRING_JSON === "string"
      ? JSON.parse(env.AI_SECRETS_KEYRING_JSON)
      : env.AI_SECRETS_KEYRING_JSON;
    if (ring[keyId]) return ring[keyId];
  }
  if (keyId === "default" && env.AI_SECRETS_ENCRYPTION_KEY) return env.AI_SECRETS_ENCRYPTION_KEY;
  throw new Error(`Encryption keyId '${keyId}' was not found in keyring.`);
}

export async function protectSecretV2(plaintext, env) {
  if (!plaintext) return plaintext;
  const { keyId, keyB64 } = getActiveKeyEntry(env);
  const key = await importAesKey(keyB64, "encrypt");
  const nonce = new Uint8Array(NONCE_BYTES);
  globalThis.crypto.getRandomValues(nonce);

  const webCryptoBuf = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 },
      key,
      new TextEncoder().encode(plaintext),
    ),
  );
  // WebCrypto returns [ciphertext][16B tag]; reorder to .NET [12B nonce][16B tag][ciphertext]
  const ctLen = webCryptoBuf.length - TAG_BYTES;
  const ciphertext = webCryptoBuf.subarray(0, ctLen);
  const tag = webCryptoBuf.subarray(ctLen);
  const payload = new Uint8Array(NONCE_BYTES + TAG_BYTES + ctLen);
  payload.set(nonce, 0);
  payload.set(tag, NONCE_BYTES);
  payload.set(ciphertext, NONCE_BYTES + TAG_BYTES);
  return `${V2_PREFIX}${keyId}:${bytesToBase64(payload)}`;
}

export async function unprotectSecret(stored, env) {
  if (!stored) return stored;
  let keyB64;
  let payloadB64;

  if (stored.startsWith(V2_PREFIX)) {
    const rest = stored.slice(V2_PREFIX.length);
    const sep = rest.indexOf(":");
    if (sep <= 0) throw new Error("Invalid encrypted v2 secret header.");
    const keyId = rest.slice(0, sep);
    payloadB64 = rest.slice(sep + 1);
    keyB64 = resolveKeyById(env, keyId);
  } else if (stored.startsWith(V1_PREFIX)) {
    payloadB64 = stored.slice(V1_PREFIX.length);
    keyB64 = env.AI_SECRETS_ENCRYPTION_KEY;
    if (!keyB64) throw new Error("AI_SECRETS_ENCRYPTION_KEY is required to decrypt v1 secrets.");
  } else {
    throw new Error("Refusing to treat unencrypted value as protected BYOK secret.");
  }

  const payload = base64ToBytes(payloadB64);
  if (payload.length < NONCE_BYTES + TAG_BYTES) {
    throw new Error("Invalid encrypted provider secret length.");
  }
  const nonce = payload.subarray(0, NONCE_BYTES);
  const tag = payload.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(NONCE_BYTES + TAG_BYTES);

  // Reorder .NET [nonce][tag][ct] -> WebCrypto [ct][tag]
  const webCryptoInput = new Uint8Array(ciphertext.length + TAG_BYTES);
  webCryptoInput.set(ciphertext, 0);
  webCryptoInput.set(tag, ciphertext.length);

  const key = await importAesKey(keyB64, "decrypt");
  const plaintextBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce, tagLength: 128 },
    key,
    webCryptoInput,
  );
  return new TextDecoder().decode(plaintextBuf);
}
