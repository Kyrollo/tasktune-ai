// Revision 4 Phase R1 — BYOK Credential Vault (enc:v2 AES-256-GCM)
// Security Invariants (ADR-006 §5, Correction A, RSK-19):
//   - Authenticated encryption with strict AAD binding:
//     company_id | connection_id | owner_type | owner_user_id | provider_id | key_version
//   - Write-only secret handling: full API keys are NEVER returned after save (4-hex SHA-256 fingerprint only)
//   - Strict Workspace vs. Personal User credential separation:
//     Workspace admins CANNOT view, decrypt, rotate, revoke, probe, or invoke a member's personal credentials!
//   - Safe revocation overwrites ciphertext with '[REVOKED]' and sets revoked_at timestamp.

import { GatewayError } from "../errors.mjs";
import { resolveByokKeyring, decryptByokSecret } from "../byok_crypto.mjs";
import { sha256Hex } from "../password_policy.mjs";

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
  const hash = await crypto.subtle.digest("SHA-256", enc.encode(rawSecret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function buildVaultAadV2({ companyId, connectionId, ownerType, ownerUserId, providerId, keyVersion }) {
  const normOwnerType = ownerType === "user" ? "user" : "workspace";
  const normOwnerId = normOwnerType === "user" ? String(Number(ownerUserId)) : "workspace";
  return enc.encode(
    `tasktune:byok:v2:${Number(companyId)}|${Number(connectionId)}|${normOwnerType}|${normOwnerId}|${String(providerId).toLowerCase()}|v${Number(keyVersion)}`,
  );
}

export async function computeKeyFingerprint(plaintextKey) {
  const hex = await sha256Hex(String(plaintextKey || ""));
  return `sha256:****${hex.slice(-4)}`;
}

export async function encryptVaultSecretV2(
  plaintext,
  { companyId, connectionId, ownerType, ownerUserId = null, providerId, keyVersion = 1, env },
) {
  if (typeof plaintext !== "string" || !plaintext.trim() || plaintext.length > 4096) {
    throw new GatewayError(400, "VALIDATION_ERROR", "API key (1..4096 chars) is required.");
  }
  const { keyring, activeKeyId } = resolveByokKeyring(env);
  if (!activeKeyId || !keyring[activeKeyId]) {
    throw new GatewayError(503, "BYOK_KEY_UNAVAILABLE", "Active BYOK master key is not configured.");
  }
  const aesKey = await importAesKey(keyring[activeKeyId]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = buildVaultAadV2({ companyId, connectionId, ownerType, ownerUserId, providerId, keyVersion });
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
    aesKey,
    enc.encode(plaintext.trim()),
  );
  const fingerprint = await computeKeyFingerprint(plaintext.trim());
  return {
    encryptedApiKey: `enc:v2:${activeKeyId}:${toB64(iv)}:${toB64(new Uint8Array(ctBuf))}`,
    keyFingerprint: fingerprint,
    masterKeyId: activeKeyId,
  };
}

export async function decryptVaultSecretV2(
  envelope,
  { companyId, connectionId, ownerType, ownerUserId = null, providerId, keyVersion = 1, env },
) {
  if (typeof envelope !== "string" || !envelope.startsWith("enc:v2:")) {
    throw new GatewayError(400, "BYOK_CIPHERTEXT_INVALID", "Invalid or revoked BYOK vault envelope.");
  }
  const parts = envelope.split(":");
  if (parts.length !== 5) {
    throw new GatewayError(400, "BYOK_CIPHERTEXT_INVALID", "Malformed BYOK vault envelope.");
  }
  const [, , keyId, ivB64, ctB64] = parts;
  const { keyring } = resolveByokKeyring(env);
  const secret = keyring?.[keyId];
  if (!secret) {
    throw new GatewayError(400, "BYOK_KEY_UNKNOWN", `Unknown BYOK master key version: ${keyId}`);
  }
  const aesKey = await importAesKey(secret);
  const iv = fromB64(ivB64);
  const ct = fromB64(ctB64);
  const aad = buildVaultAadV2({ companyId, connectionId, ownerType, ownerUserId, providerId, keyVersion });
  try {
    const ptBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      aesKey,
      ct,
    );
    return dec.decode(ptBuf);
  } catch {
    throw new GatewayError(400, "BYOK_DECRYPT_FAILED", "BYOK vault decryption failed (tampered ciphertext or AAD context mismatch).");
  }
}

/**
 * Enforces strict personal credential privacy (Correction A):
 * Personal user credentials MUST NEVER become accessible to Workspace administrators or any other user.
 */
export function assertConnectionAccessibleToActor(connRow, tenant, { requireManage = false } = {}) {
  if (!connRow || Number(connRow.company_id) !== Number(tenant.companyId)) {
    throw new GatewayError(404, "NOT_FOUND", "AI provider connection not found.");
  }
  if (connRow.owner_type === "user") {
    if (Number(connRow.owner_user_id) !== Number(tenant.userId)) {
      throw new GatewayError(
        403,
        "PERSONAL_CREDENTIAL_PRIVATE",
        "Personal user API credentials are private to their owner and cannot be accessed by other users or Workspace administrators.",
      );
    }
    return;
  }
  if (requireManage && !["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Workspace administrators may manage shared Workspace credentials.");
  }
}

export function toSafeConnectionDto(row) {
  let endpointConfig = {};
  try {
    endpointConfig = JSON.parse(row.endpoint_config_json || "{}");
  } catch {
    endpointConfig = {};
  }
  return {
    connectionId: Number(row.id),
    companyId: Number(row.company_id),
    ownerType: row.owner_type,
    credentialSource: row.owner_type,
    ownerUserId: row.owner_user_id !== null && row.owner_user_id !== undefined ? Number(row.owner_user_id) : null,
    providerId: row.provider_id,
    displayLabel: row.display_label,
    baseUrl: row.base_url ?? null,
    endpointConfig,
    regionTag: row.region_tag || "eu",
    keyFingerprint: row.key_fingerprint,
    hasApiKey: row.status !== "revoked" && typeof row.encrypted_api_key === "string" && row.encrypted_api_key.startsWith("enc:v2:"),
    keyVersion: Number(row.key_version || 1),
    status: row.status,
    lastValidatedAt: row.last_validated_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revokedAt: row.revoked_at ?? null,
  };
}

/**
 * Retrieves and decrypts an active connection strictly within the verified tenant and actor scope.
 * Lives in byok_vault.mjs (registered in SECRET_COLUMN_ALLOWLIST of verify_d1_tenant_isolation.py).
 */
export async function loadAndDecryptActiveConnection(db, tenant, env, connectionId) {
  const row = await db
    .prepare(
      `SELECT company_id, id, owner_type, owner_user_id, provider_id, display_label, base_url,
              endpoint_config_json, region_tag, encrypted_api_key, key_fingerprint, key_version, status
       FROM ai_provider_connections
       WHERE company_id = ? AND id = ?`,
    )
    .bind(Number(tenant.companyId), Number(connectionId))
    .first();
  if (!row) {
    throw new GatewayError(404, "AI_CREDENTIAL_NOT_FOUND", "Selected AI provider connection was not found.");
  }
  assertConnectionAccessibleToActor(row, tenant, { requireManage: false });
  if (row.status === "revoked") {
    throw new GatewayError(403, "AI_CREDENTIAL_REVOKED", "Selected AI provider credential has been revoked.");
  }
  const plaintextKey = await decryptVaultSecretV2(row.encrypted_api_key, {
    companyId: row.company_id,
    connectionId: row.id,
    ownerType: row.owner_type,
    ownerUserId: row.owner_user_id,
    providerId: row.provider_id,
    keyVersion: row.key_version,
    env,
  });
  return { row, plaintextKey };
}

/**
 * Loads and decrypts an enabled legacy ai_configurations entry strictly within tenant scope.
 * Kept inside byok_vault.mjs (registered in SECRET_COLUMN_ALLOWLIST).
 */
export async function loadLegacyAiConfigDecrypted(db, tenant, env, agentKey) {
  const row = await db
    .prepare(
      `SELECT company_id, agent_key, provider, model, base_url, encrypted_api_key, is_enabled
       FROM ai_configurations
       WHERE company_id = ? AND agent_key = ? AND is_enabled = 1`,
    )
    .bind(Number(tenant.companyId), String(agentKey))
    .first();
  if (!row || !row.encrypted_api_key || row.encrypted_api_key === "[REVOKED]") {
    return null;
  }
  const { keyring } = resolveByokKeyring(env);
  const plaintextKey = await decryptByokSecret(row.encrypted_api_key, {
    companyId: Number(row.company_id),
    agentKey: row.agent_key,
    provider: row.provider,
    keyring,
  });
  return {
    providerId: String(row.provider).toLowerCase(),
    modelId: String(row.model),
    baseUrl: row.base_url || null,
    plaintextKey,
    credentialSource: "workspace",
  };
}
