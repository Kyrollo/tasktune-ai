// Revision 4 Phase R1 — Provider-Agnostic AI Registry, Tenant Policy & Explicit BYOK Credential Resolver
// Implements Correction A (Explicit API Credential Selection & Billing Ownership):
//   1. Workspace policy determines which credential sources are permitted.
//   2. User chooses provider and model (filtered by independent capability).
//   3. Active credential source ('workspace' | 'user') is explicit and displayed in responses/UI.
//   4. When both sources exist, applies explicit request selection, saved user preference, or explicit policy.
//   5. NEVER silently selects a credential that changes who pays.
//   6. NEVER silently falls back from one credential source to another (or to platform keys).
//   7. Personal user credentials are NEVER accessible to Workspace administrators or other users.
//   8. Request audit metadata & usage attribution record tenant, user, provider, model, and credential_source
//      WITHOUT exposing any key material, prompt, or document content.

import { GatewayError, jsonResponse, readBoundedJson } from "../errors.mjs";
import { assertBodyTenantMatches } from "../rbac.mjs";
import {
  AI_CAPABILITIES,
  AI_CAPABILITY_SET,
  ALLOWED_REGION_SET,
  BILLING_DISCLOSURE_TEXT,
  CREDENTIAL_SELECTION_POLICY_SET,
  CREDENTIAL_SOURCE_SET,
  assertModelSupportsCapability,
  assertValidCapability,
} from "./capabilities.mjs";
import { validateProviderBaseUrl } from "./egress_guard.mjs";
import {
  assertConnectionAccessibleToActor,
  encryptVaultSecretV2,
  loadAndDecryptActiveConnection,
  toSafeConnectionDto,
} from "./byok_vault.mjs";
import { invokeProtocolAdapter } from "./provider_adapters.mjs";

function nowIso() {
  return new Date().toISOString();
}

function parseJsonArray(raw, fallback = []) {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function requireWorkspaceAdmin(tenant) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Workspace administrator role (Admin or CEO) is required.");
  }
}

async function allocateSeq(db, companyId, seqName) {
  const row = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, ?, 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(Number(companyId), seqName)
    .first();
  return Number(row.next_value);
}

async function writeAudit(db, companyId, actorUserId, action, entityType, entityId, metadata = {}, correlationId = "") {
  await db
    .prepare(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(Number(companyId), actorUserId !== null ? Number(actorUserId) : null, action, entityType, String(entityId), correlationId, JSON.stringify(metadata), nowIso())
    .run();
}

// ── 1. Platform Catalog & Capabilities ───────────────────────────────────

export async function listProviderCatalog(db, { capability = null } = {}) {
  const capFilter = capability ? assertValidCapability(capability) : null;
  const [provRes, modRes] = await Promise.all([
    db
      .prepare(
        `SELECT provider_id, display_name, protocol, default_base_url, default_region,
                supports_custom_base_url, is_platform_enabled, capabilities_json
         FROM ai_provider_catalog
         WHERE is_platform_enabled = 1
         ORDER BY provider_id ASC`,
      )
      .all(),
    db
      .prepare(
        `SELECT provider_id, model_id, display_name, capabilities_json, context_window,
                default_dimensions, region_tag, is_enabled
         FROM ai_model_catalog
         WHERE is_enabled = 1
         ORDER BY provider_id ASC, model_id ASC`,
      )
      .all(),
  ]);

  const modelsByProvider = new Map();
  for (const m of modRes.results || []) {
    const caps = parseJsonArray(m.capabilities_json);
    if (capFilter && !caps.includes(capFilter)) continue;
    const item = {
      providerId: m.provider_id,
      modelId: m.model_id,
      displayName: m.display_name,
      capabilities: caps,
      contextWindow: Number(m.context_window),
      defaultDimensions: m.default_dimensions !== null ? Number(m.default_dimensions) : null,
      regionTag: m.region_tag || "global",
    };
    if (!modelsByProvider.has(m.provider_id)) modelsByProvider.set(m.provider_id, []);
    modelsByProvider.get(m.provider_id).push(item);
  }

  const providers = (provRes.results || [])
    .map((p) => {
      const caps = parseJsonArray(p.capabilities_json);
      const models = modelsByProvider.get(p.provider_id) || [];
      return {
        providerId: p.provider_id,
        displayName: p.display_name,
        protocol: p.protocol,
        defaultBaseUrl: p.default_base_url ?? null,
        defaultRegion: p.default_region || "global",
        supportsCustomBaseUrl: Number(p.supports_custom_base_url) === 1,
        capabilities: caps,
        models,
      };
    })
    .filter((p) => !capFilter || p.capabilities.includes(capFilter));

  return {
    capabilities: AI_CAPABILITIES,
    platformManagedKeysEnabled: false,
    billingModel: "byok",
    billingDisclosure: BILLING_DISCLOSURE_TEXT,
    providers,
  };
}

// ── 2. Tenant AI Policy ──────────────────────────────────────────────────

export async function getTenantAiPolicy(db, companyId) {
  const row = await db
    .prepare(
      `SELECT company_id, allow_personal_keys, credential_selection_policy, allow_custom_base_url,
              custom_host_allowlist_json, allowed_providers_json, allowed_capabilities_json,
              allowed_regions_json, explicit_fallback_json, monthly_budget_microusd, updated_at
       FROM ai_tenant_policy
       WHERE company_id = ?`,
    )
    .bind(Number(companyId))
    .first();
  if (!row) {
    return {
      companyId: Number(companyId),
      allowPersonalKeys: false,
      credentialSelectionPolicy: "workspace_only",
      allowCustomBaseUrl: false,
      customHostAllowlist: [],
      allowedProviders: [],
      allowedCapabilities: ["chat", "tools", "json_schema"],
      allowedRegions: ["eu"],
      explicitFallbackRules: [],
      monthlyBudgetMicrousd: 0,
      platformManagedKeysEnabled: false,
      billingDisclosure: BILLING_DISCLOSURE_TEXT,
      updatedAt: null,
    };
  }
  return {
    companyId: Number(row.company_id),
    allowPersonalKeys: Number(row.allow_personal_keys) === 1,
    credentialSelectionPolicy: row.credential_selection_policy,
    allowCustomBaseUrl: Number(row.allow_custom_base_url) === 1,
    customHostAllowlist: parseJsonArray(row.custom_host_allowlist_json),
    allowedProviders: parseJsonArray(row.allowed_providers_json),
    allowedCapabilities: parseJsonArray(row.allowed_capabilities_json, ["chat", "tools", "json_schema"]),
    allowedRegions: parseJsonArray(row.allowed_regions_json, ["eu"]),
    explicitFallbackRules: parseJsonArray(row.explicit_fallback_json),
    monthlyBudgetMicrousd: Number(row.monthly_budget_microusd || 0),
    platformManagedKeysEnabled: false,
    billingDisclosure: BILLING_DISCLOSURE_TEXT,
    updatedAt: row.updated_at,
  };
}

export async function upsertTenantAiPolicy(db, tenant, body, correlationId = "") {
  requireWorkspaceAdmin(tenant);
  assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);

  const allowPersonalKeys = body?.allowPersonalKeys === true;
  const rawPolicy = String(body?.credentialSelectionPolicy || (allowPersonalKeys ? "workspace_preferred" : "workspace_only")).trim();
  if (!CREDENTIAL_SELECTION_POLICY_SET.has(rawPolicy)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Invalid credentialSelectionPolicy: ${rawPolicy}`);
  }
  if (!allowPersonalKeys && rawPolicy !== "workspace_only") {
    throw new GatewayError(
      400,
      "VALIDATION_ERROR",
      "credentialSelectionPolicy must be 'workspace_only' when allowPersonalKeys is false.",
    );
  }
  const allowCustomBaseUrl = body?.allowCustomBaseUrl === true;
  const customHostAllowlist = Array.isArray(body?.customHostAllowlist)
    ? body.customHostAllowlist
        .map((h) => String(h || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
        .filter(Boolean)
    : [];
  const allowedProviders = Array.isArray(body?.allowedProviders)
    ? body.allowedProviders.map((p) => String(p || "").trim().toLowerCase()).filter(Boolean)
    : [];
  const allowedCapabilities = Array.isArray(body?.allowedCapabilities)
    ? body.allowedCapabilities.map((c) => assertValidCapability(c))
    : ["chat", "tools", "json_schema"];
  const allowedRegions = Array.isArray(body?.allowedRegions) && body.allowedRegions.length > 0
    ? body.allowedRegions.map((r) => {
        const nr = String(r || "").trim().toLowerCase();
        if (!ALLOWED_REGION_SET.has(nr)) throw new GatewayError(400, "VALIDATION_ERROR", `Unsupported region: ${r}`);
        return nr;
      })
    : ["eu"];
  const explicitFallbackRules = Array.isArray(body?.explicitFallbackRules) ? body.explicitFallbackRules.slice(0, 10) : [];
  const monthlyBudgetMicrousd = Math.max(0, Math.trunc(Number(body?.monthlyBudgetMicrousd || 0)));
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO ai_tenant_policy
         (company_id, allow_personal_keys, credential_selection_policy, allow_custom_base_url,
          custom_host_allowlist_json, allowed_providers_json, allowed_capabilities_json,
          allowed_regions_json, explicit_fallback_json, monthly_budget_microusd, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (company_id) DO UPDATE SET
         allow_personal_keys = excluded.allow_personal_keys,
         credential_selection_policy = excluded.credential_selection_policy,
         allow_custom_base_url = excluded.allow_custom_base_url,
         custom_host_allowlist_json = excluded.custom_host_allowlist_json,
         allowed_providers_json = excluded.allowed_providers_json,
         allowed_capabilities_json = excluded.allowed_capabilities_json,
         allowed_regions_json = excluded.allowed_regions_json,
         explicit_fallback_json = excluded.explicit_fallback_json,
         monthly_budget_microusd = excluded.monthly_budget_microusd,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = excluded.updated_at`,
    )
    .bind(
      tenant.companyId,
      allowPersonalKeys ? 1 : 0,
      rawPolicy,
      allowCustomBaseUrl ? 1 : 0,
      JSON.stringify(customHostAllowlist),
      JSON.stringify(allowedProviders),
      JSON.stringify(allowedCapabilities),
      JSON.stringify(allowedRegions),
      JSON.stringify(explicitFallbackRules),
      monthlyBudgetMicrousd,
      tenant.userId,
      ts,
    )
    .run();

  await writeAudit(
    db,
    tenant.companyId,
    tenant.userId,
    "AI_POLICY_UPDATED",
    "AiTenantPolicy",
    tenant.companyId,
    { allowPersonalKeys, credentialSelectionPolicy: rawPolicy, allowCustomBaseUrl, allowedRegions },
    correlationId,
  );
  return getTenantAiPolicy(db, tenant.companyId);
}

// ── 3. BYOK Connections (Workspace vs. Personal — Strict Privacy) ────────

export async function listConnectionsForActor(db, tenant, scope = "all") {
  const normScope = ["workspace", "personal", "all"].includes(scope) ? scope : "all";
  const items = [];
  if (normScope === "workspace" || normScope === "all") {
    const res = await db
      .prepare(
        `SELECT company_id, id, owner_type, owner_user_id, provider_id, display_label, base_url,
                endpoint_config_json, region_tag, key_fingerprint, key_version, status,
                last_validated_at, created_at, updated_at, revoked_at
         FROM ai_provider_connections
         WHERE company_id = ? AND owner_type = 'workspace'
         ORDER BY updated_at DESC, id DESC`,
      )
      .bind(tenant.companyId)
      .all();
    for (const r of res.results || []) {
      items.push({ ...toSafeConnectionDto(r), hasApiKey: r.status !== "revoked" && r.key_fingerprint !== "revoked" });
    }
  }
  if (normScope === "personal" || normScope === "all") {
    // STRICT PRIVACY: ONLY returns personal credentials owned by THIS exact tenant.userId!
    // Even Workspace Admins NEVER receive another member's personal credentials.
    const res = await db
      .prepare(
        `SELECT company_id, id, owner_type, owner_user_id, provider_id, display_label, base_url,
                endpoint_config_json, region_tag, key_fingerprint, key_version, status,
                last_validated_at, created_at, updated_at, revoked_at
         FROM ai_provider_connections
         WHERE company_id = ? AND owner_type = 'user' AND owner_user_id = ?
         ORDER BY updated_at DESC, id DESC`,
      )
      .bind(tenant.companyId, tenant.userId)
      .all();
    for (const r of res.results || []) {
      items.push({ ...toSafeConnectionDto(r), hasApiKey: r.status !== "revoked" && r.key_fingerprint !== "revoked" });
    }
  }
  return { items, billingDisclosure: BILLING_DISCLOSURE_TEXT };
}

export async function createByokConnection(db, tenant, env, { ownerType, body, correlationId = "" }) {
  assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
  const policy = await getTenantAiPolicy(db, tenant.companyId);

  if (ownerType === "workspace") {
    requireWorkspaceAdmin(tenant);
  } else if (ownerType === "user") {
    if (!policy.allowPersonalKeys || policy.credentialSelectionPolicy === "workspace_only") {
      throw new GatewayError(403, "AI_PERSONAL_KEYS_DISABLED", "Personal API keys are prohibited by Workspace policy.");
    }
  } else {
    throw new GatewayError(400, "VALIDATION_ERROR", "ownerType must be 'workspace' or 'user'.");
  }

  const providerId = String(body?.providerId || "").trim().toLowerCase();
  const provider = await db
    .prepare("SELECT provider_id, protocol, default_base_url, default_region, supports_custom_base_url, is_platform_enabled FROM ai_provider_catalog WHERE provider_id = ?")
    .bind(providerId)
    .first();
  if (!provider || Number(provider.is_platform_enabled) !== 1) {
    throw new GatewayError(400, "AI_PROVIDER_UNSUPPORTED", `Provider '${providerId}' is not enabled in the platform catalog.`);
  }
  if (policy.allowedProviders.length > 0 && !policy.allowedProviders.includes(providerId)) {
    throw new GatewayError(403, "AI_PROVIDER_NOT_PERMITTED", `Provider '${providerId}' is restricted by Workspace policy.`);
  }

  const regionTag = String(body?.regionTag || provider.default_region || "eu").trim().toLowerCase();
  if (!ALLOWED_REGION_SET.has(regionTag)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Unsupported regionTag: ${regionTag}`);
  }
  if (!policy.allowedRegions.includes(regionTag) && !policy.allowedRegions.includes("global")) {
    throw new GatewayError(403, "AI_REGION_NOT_ALLOWED", `Processing region '${regionTag}' is not permitted by Workspace policy (${policy.allowedRegions.join(", ")}).`);
  }

  const rawBaseUrl = typeof body?.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : null;
  const isCustomEndpoint = Number(provider.supports_custom_base_url) === 1 || (rawBaseUrl !== null && rawBaseUrl !== provider.default_base_url);
  const effectiveBaseUrl = rawBaseUrl || provider.default_base_url;
  if (!effectiveBaseUrl) {
    throw new GatewayError(400, "VALIDATION_ERROR", "baseUrl is required for custom or regional providers.");
  }
  const validatedUrl = validateProviderBaseUrl(effectiveBaseUrl, {
    isCustomEndpoint,
    platformAllowCustom: env?.ALLOW_CUSTOM_AI_BASE_URL === "true",
    tenantAllowCustom: policy.allowCustomBaseUrl,
    tenantHostAllowlist: policy.customHostAllowlist,
  });

  const displayLabel = String(body?.displayLabel || `${providerId} (${ownerType})`).trim().slice(0, 120);
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) {
    throw new GatewayError(400, "VALIDATION_ERROR", "apiKey is required (write-only; never returned after save).");
  }
  const endpointConfig = body?.endpointConfig && typeof body.endpointConfig === "object" && !Array.isArray(body.endpointConfig)
    ? body.endpointConfig
    : {};

  const connectionId = await allocateSeq(db, tenant.companyId, "ai_provider_connections");
  const ownerUserId = ownerType === "user" ? tenant.userId : null;
  const { encryptedApiKey, keyFingerprint } = await encryptVaultSecretV2(apiKey, {
    companyId: tenant.companyId,
    connectionId,
    ownerType,
    ownerUserId,
    providerId,
    keyVersion: 1,
    env,
  });
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO ai_provider_connections
         (company_id, id, owner_type, owner_user_id, provider_id, display_label, base_url,
          endpoint_config_json, region_tag, encrypted_api_key, key_fingerprint, key_version,
          status, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?, ?)`,
    )
    .bind(
      tenant.companyId,
      connectionId,
      ownerType,
      ownerUserId,
      providerId,
      displayLabel,
      validatedUrl.normalizedUrl,
      JSON.stringify(endpointConfig),
      regionTag,
      encryptedApiKey,
      keyFingerprint,
      tenant.userId,
      ts,
      ts,
    )
    .run();

  await writeAudit(
    db,
    tenant.companyId,
    tenant.userId,
    "BYOK_CONNECTION_CREATED",
    "AiProviderConnection",
    connectionId,
    { ownerType, providerId, regionTag, keyFingerprint },
    correlationId,
  );

  return {
    connectionId,
    companyId: tenant.companyId,
    ownerType,
    credentialSource: ownerType,
    ownerUserId,
    providerId,
    displayLabel,
    baseUrl: validatedUrl.normalizedUrl,
    endpointConfig,
    regionTag,
    keyFingerprint,
    hasApiKey: true,
    keyVersion: 1,
    status: "active",
    createdAt: ts,
    updatedAt: ts,
    billingDisclosure: BILLING_DISCLOSURE_TEXT,
  };
}

export async function rotateByokConnection(db, tenant, env, connectionId, body, correlationId = "") {
  const existing = await db
    .prepare(
      `SELECT company_id, id, owner_type, owner_user_id, provider_id, display_label, base_url,
              endpoint_config_json, region_tag, key_fingerprint, key_version, status, created_at
       FROM ai_provider_connections
       WHERE company_id = ? AND id = ?`,
    )
    .bind(tenant.companyId, Number(connectionId))
    .first();
  assertConnectionAccessibleToActor(existing, tenant, { requireManage: true });
  if (existing.status === "revoked") {
    throw new GatewayError(409, "AI_CREDENTIAL_REVOKED", "Cannot rotate a revoked connection; create a new connection instead.");
  }
  const newApiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (!newApiKey) {
    throw new GatewayError(400, "VALIDATION_ERROR", "New apiKey is required for rotation.");
  }
  const nextVersion = Number(existing.key_version || 1) + 1;
  const { encryptedApiKey, keyFingerprint } = await encryptVaultSecretV2(newApiKey, {
    companyId: existing.company_id,
    connectionId: existing.id,
    ownerType: existing.owner_type,
    ownerUserId: existing.owner_user_id,
    providerId: existing.provider_id,
    keyVersion: nextVersion,
    env,
  });
  const ts = nowIso();
  await db
    .prepare(
      `UPDATE ai_provider_connections
       SET encrypted_api_key = ?, key_fingerprint = ?, key_version = ?, status = 'active', updated_at = ?
       WHERE company_id = ? AND id = ?`,
    )
    .bind(encryptedApiKey, keyFingerprint, nextVersion, ts, tenant.companyId, Number(connectionId))
    .run();

  await writeAudit(
    db,
    tenant.companyId,
    tenant.userId,
    "BYOK_CONNECTION_ROTATED",
    "AiProviderConnection",
    connectionId,
    { ownerType: existing.owner_type, providerId: existing.provider_id, keyVersion: nextVersion, keyFingerprint },
    correlationId,
  );
  return {
    connectionId: Number(existing.id),
    ownerType: existing.owner_type,
    providerId: existing.provider_id,
    keyVersion: nextVersion,
    keyFingerprint,
    status: "active",
    updatedAt: ts,
  };
}

export async function revokeByokConnection(db, tenant, connectionId, correlationId = "") {
  const existing = await db
    .prepare("SELECT company_id, id, owner_type, owner_user_id, provider_id, status FROM ai_provider_connections WHERE company_id = ? AND id = ?")
    .bind(tenant.companyId, Number(connectionId))
    .first();
  assertConnectionAccessibleToActor(existing, tenant, { requireManage: true });
  const ts = nowIso();
  // Safe secret wipe: overwrite encrypted_api_key ciphertext with '[REVOKED]'
  await db
    .prepare(
      `UPDATE ai_provider_connections
       SET status = 'revoked', encrypted_api_key = '[REVOKED]', key_fingerprint = 'revoked', revoked_at = ?, updated_at = ?
       WHERE company_id = ? AND id = ?`,
    )
    .bind(ts, ts, tenant.companyId, Number(connectionId))
    .run();
  await writeAudit(
    db,
    tenant.companyId,
    tenant.userId,
    "BYOK_CONNECTION_REVOKED",
    "AiProviderConnection",
    connectionId,
    { ownerType: existing.owner_type, providerId: existing.provider_id },
    correlationId,
  );
  return { connectionId: Number(existing.id), status: "revoked", revokedAt: ts };
}

export async function deleteByokConnection(db, tenant, connectionId, correlationId = "") {
  const existing = await db
    .prepare("SELECT company_id, id, owner_type, owner_user_id, provider_id FROM ai_provider_connections WHERE company_id = ? AND id = ?")
    .bind(tenant.companyId, Number(connectionId))
    .first();
  assertConnectionAccessibleToActor(existing, tenant, { requireManage: true });
  await db
    .prepare("DELETE FROM ai_provider_connections WHERE company_id = ? AND id = ?")
    .bind(tenant.companyId, Number(connectionId))
    .run();
  await writeAudit(
    db,
    tenant.companyId,
    tenant.userId,
    "BYOK_CONNECTION_DELETED",
    "AiProviderConnection",
    connectionId,
    { ownerType: existing.owner_type, providerId: existing.provider_id },
    correlationId,
  );
  return null;
}

// ── 4. User Explicit Credential Preferences (Correction A) ───────────────

export async function getUserAiPreferences(db, tenant) {
  const [policy, row] = await Promise.all([
    getTenantAiPolicy(db, tenant.companyId),
    db
      .prepare(
        `SELECT preferred_credential_source, preferred_provider_id, preferred_model_id, updated_at
         FROM ai_user_preferences
         WHERE company_id = ? AND user_id = ?`,
      )
      .bind(tenant.companyId, tenant.userId)
      .first(),
  ]);
  return {
    companyId: tenant.companyId,
    userId: tenant.userId,
    preferredCredentialSource: row?.preferred_credential_source ?? null,
    preferredProviderId: row?.preferred_provider_id ?? null,
    preferredModelId: row?.preferred_model_id ?? null,
    workspacePolicy: {
      allowPersonalKeys: policy.allowPersonalKeys,
      credentialSelectionPolicy: policy.credentialSelectionPolicy,
    },
    billingDisclosure: BILLING_DISCLOSURE_TEXT,
    updatedAt: row?.updated_at ?? null,
  };
}

export async function upsertUserAiPreferences(db, tenant, body) {
  const policy = await getTenantAiPolicy(db, tenant.companyId);
  const src = body?.preferredCredentialSource ? String(body.preferredCredentialSource).trim().toLowerCase() : null;
  if (src !== null) {
    if (!CREDENTIAL_SOURCE_SET.has(src)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "preferredCredentialSource must be 'workspace' or 'user'.");
    }
    if (src === "user" && (!policy.allowPersonalKeys || policy.credentialSelectionPolicy === "workspace_only")) {
      throw new GatewayError(403, "AI_PERSONAL_KEYS_DISABLED", "Personal credentials are prohibited by Workspace policy.");
    }
    if (src === "workspace" && policy.credentialSelectionPolicy === "personal_only") {
      throw new GatewayError(403, "AI_WORKSPACE_KEYS_NOT_PERMITTED", "Workspace policy requires personal user credentials.");
    }
  }
  const prov = body?.preferredProviderId ? String(body.preferredProviderId).trim().toLowerCase() : null;
  const mod = body?.preferredModelId ? String(body.preferredModelId).trim() : null;
  const ts = nowIso();
  await db
    .prepare(
      `INSERT INTO ai_user_preferences (company_id, user_id, preferred_credential_source, preferred_provider_id, preferred_model_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (company_id, user_id) DO UPDATE SET
         preferred_credential_source = excluded.preferred_credential_source,
         preferred_provider_id = excluded.preferred_provider_id,
         preferred_model_id = excluded.preferred_model_id,
         updated_at = excluded.updated_at`,
    )
    .bind(tenant.companyId, tenant.userId, src, prov, mod, ts)
    .run();
  return getUserAiPreferences(db, tenant);
}

// ── 5. Explicit Credential-Source Selection & Billing Ownership Resolver ─

/**
 * Resolves the exact BYOK credential for an AI request with ZERO silent payer switching
 * and ZERO silent fallback across credential sources (Correction A).
 */
export async function resolveExplicitCredentialForRequest(
  db,
  tenant,
  env,
  { providerId, modelId, capability, requestedCredentialSource = null, connectionId = null },
) {
  // Platform-managed keys are STRICTLY DISABLED in Revision 4 (O4a)
  if (String(requestedCredentialSource || "").toLowerCase() === "platform") {
    throw new GatewayError(
      503,
      "AI_PLATFORM_KEYS_DISABLED",
      "Platform-managed AI credentials are disabled under TaskTune's zero-budget BYOK model.",
    );
  }
  const cap = assertValidCapability(capability);
  const policy = await getTenantAiPolicy(db, tenant.companyId);

  if (policy.allowedCapabilities.length > 0 && !policy.allowedCapabilities.includes(cap)) {
    throw new GatewayError(403, "AI_CAPABILITY_NOT_PERMITTED", `Capability '${cap}' is disabled by Workspace policy.`);
  }

  const normProvider = String(providerId || "").trim().toLowerCase();
  const provider = await db
    .prepare("SELECT provider_id, protocol, default_base_url, default_region, supports_custom_base_url, is_platform_enabled FROM ai_provider_catalog WHERE provider_id = ?")
    .bind(normProvider)
    .first();
  if (!provider || Number(provider.is_platform_enabled) !== 1) {
    throw new GatewayError(400, "AI_PROVIDER_UNSUPPORTED", `Provider '${providerId}' is not enabled.`);
  }
  if (policy.allowedProviders.length > 0 && !policy.allowedProviders.includes(normProvider)) {
    throw new GatewayError(403, "AI_PROVIDER_NOT_PERMITTED", `Provider '${normProvider}' is prohibited by Workspace policy.`);
  }

  // Validate model supports requested capability
  const modelRow = await db
    .prepare("SELECT provider_id, model_id, capabilities_json, region_tag, is_enabled FROM ai_model_catalog WHERE provider_id = ? AND model_id = ?")
    .bind(normProvider, String(modelId || "").trim())
    .first();
  if (modelRow) {
    if (Number(modelRow.is_enabled) !== 1) {
      throw new GatewayError(400, "AI_MODEL_DISABLED", `Model '${modelId}' is disabled.`);
    }
    assertModelSupportsCapability(modelRow, cap);
  } else if (Number(provider.supports_custom_base_url) !== 1) {
    throw new GatewayError(400, "AI_MODEL_UNKNOWN", `Unknown model '${modelId}' for provider '${normProvider}'.`);
  }

  // Determine exact permitted credential source (NEVER silently switch payer!)
  const userPref = await getUserAiPreferences(db, tenant);
  let targetSource = null;

  if (requestedCredentialSource) {
    const reqSrc = String(requestedCredentialSource).trim().toLowerCase();
    if (!CREDENTIAL_SOURCE_SET.has(reqSrc)) {
      throw new GatewayError(400, "VALIDATION_ERROR", `Invalid credentialSource '${requestedCredentialSource}'. Must be 'workspace' or 'user'.`);
    }
    targetSource = reqSrc;
  } else if (connectionId !== null && connectionId !== undefined) {
    const peek = await db
      .prepare("SELECT company_id, id, owner_type, owner_user_id FROM ai_provider_connections WHERE company_id = ? AND id = ?")
      .bind(tenant.companyId, Number(connectionId))
      .first();
    assertConnectionAccessibleToActor(peek, tenant, { requireManage: false });
    targetSource = peek.owner_type;
  } else if (policy.credentialSelectionPolicy === "workspace_only") {
    targetSource = "workspace";
  } else if (policy.credentialSelectionPolicy === "personal_only") {
    targetSource = "user";
  } else if (userPref.preferredCredentialSource) {
    targetSource = userPref.preferredCredentialSource;
  } else if (policy.credentialSelectionPolicy === "workspace_preferred") {
    targetSource = "workspace";
  } else if (policy.credentialSelectionPolicy === "personal_preferred") {
    targetSource = "user";
  } else {
    // user_choice_explicit: NEVER guess who pays!
    throw new GatewayError(
      409,
      "AI_CREDENTIAL_SOURCE_SELECTION_REQUIRED",
      "Workspace policy requires you to explicitly select 'workspace' or 'user' credential source before executing AI requests.",
    );
  }

  // Enforce Workspace policy against resolved targetSource
  if (targetSource === "user" && (!policy.allowPersonalKeys || policy.credentialSelectionPolicy === "workspace_only")) {
    throw new GatewayError(403, "AI_PERSONAL_KEYS_DISABLED", "Personal user credentials are not permitted by Workspace policy.");
  }
  if (targetSource === "workspace" && policy.credentialSelectionPolicy === "personal_only") {
    throw new GatewayError(403, "AI_WORKSPACE_KEYS_NOT_PERMITTED", "Workspace policy requires personal user credentials.");
  }

  // Locate exact active connection ONLY from targetSource (ZERO silent fallback to the other source!)
  let chosenConnId = connectionId !== null && connectionId !== undefined ? Number(connectionId) : null;
  if (chosenConnId === null) {
    const lookup = targetSource === "workspace"
      ? await db
          .prepare(
            `SELECT id FROM ai_provider_connections
             WHERE company_id = ? AND owner_type = 'workspace' AND provider_id = ? AND status = 'active'
             ORDER BY updated_at DESC, id DESC LIMIT 1`,
          )
          .bind(tenant.companyId, normProvider)
          .first()
      : await db
          .prepare(
            `SELECT id FROM ai_provider_connections
             WHERE company_id = ? AND owner_type = 'user' AND owner_user_id = ? AND provider_id = ? AND status = 'active'
             ORDER BY updated_at DESC, id DESC LIMIT 1`,
          )
          .bind(tenant.companyId, tenant.userId, normProvider)
          .first();

    if (!lookup) {
      throw new GatewayError(
        404,
        targetSource === "workspace" ? "AI_WORKSPACE_CREDENTIAL_MISSING" : "AI_PERSONAL_CREDENTIAL_MISSING",
        `No active ${targetSource === "workspace" ? "Workspace" : "Personal User"} API credential is configured for provider '${normProvider}'. TaskTune will NOT silently fall back to another credential source.`,
      );
    }
    chosenConnId = Number(lookup.id);
  }

  const { row: conn, plaintextKey } = await loadAndDecryptActiveConnection(db, tenant, env, chosenConnId);
  if (conn.owner_type !== targetSource) {
    throw new GatewayError(
      403,
      "AI_CREDENTIAL_SOURCE_MISMATCH",
      `Connection ${chosenConnId} belongs to '${conn.owner_type}', not requested credential source '${targetSource}'.`,
    );
  }
  if (conn.provider_id !== normProvider) {
    throw new GatewayError(400, "AI_PROVIDER_MISMATCH", `Connection ${chosenConnId} is for provider '${conn.provider_id}', not '${normProvider}'.`);
  }
  if (!policy.allowedRegions.includes(conn.region_tag) && !policy.allowedRegions.includes("global")) {
    throw new GatewayError(403, "AI_REGION_NOT_ALLOWED", `Connection region '${conn.region_tag}' is no longer permitted by Workspace policy.`);
  }

  return {
    provider,
    policy,
    connection: conn,
    plaintextKey,
    credentialSource: conn.owner_type,
    credentialOwnerUserId: conn.owner_user_id !== null ? Number(conn.owner_user_id) : null,
    billingOwner: conn.owner_type === "workspace" ? "workspace" : `user:${tenant.userId}`,
    capability: cap,
  };
}

// ── 6. Capability Probe & Guarded Execution + Audit/Usage Attribution ────

async function recordEgressAudit(db, { companyId, connectionId, userId, hostHash, port, decision, httpStatus, latencyMs, errorCode, correlationId }) {
  const id = await allocateSeq(db, companyId, "ai_egress_audit_events");
  await db
    .prepare(
      `INSERT INTO ai_egress_audit_events
         (company_id, id, connection_id, user_id, host_hash, port, decision, http_status, latency_ms, error_code, correlation_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(companyId, id, connectionId, userId, hostHash, port, decision, httpStatus, latencyMs, errorCode, correlationId, nowIso())
    .run();
}

async function recordRequestAttribution(db, {
  companyId,
  userId,
  connectionId,
  credentialSource,
  credentialOwnerUserId,
  providerId,
  modelId,
  capability,
  regionTag,
  inputTokens = 0,
  outputTokens = 0,
  status = "succeeded",
  errorCode = null,
  correlationId = "",
}) {
  const id = await allocateSeq(db, companyId, "ai_request_audit_metadata");
  const totalTokens = Math.max(0, Math.trunc(inputTokens)) + Math.max(0, Math.trunc(outputTokens));
  await db
    .prepare(
      `INSERT INTO ai_request_audit_metadata
         (company_id, id, user_id, connection_id, credential_source, credential_owner_user_id,
          provider_id, model_id, capability, region_tag, input_tokens, output_tokens, total_tokens,
          estimated_cost_microusd, status, error_code, correlation_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .bind(
      companyId,
      id,
      userId,
      connectionId,
      credentialSource,
      credentialOwnerUserId,
      providerId,
      modelId,
      capability,
      regionTag,
      Math.max(0, Math.trunc(inputTokens)),
      Math.max(0, Math.trunc(outputTokens)),
      totalTokens,
      status,
      errorCode,
      correlationId,
      nowIso(),
    )
    .run();
  return id;
}

export async function invokeRegistryAi(db, tenant, env, body, correlationId = "") {
  assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
  const resolved = await resolveExplicitCredentialForRequest(db, tenant, env, {
    providerId: body?.providerId,
    modelId: body?.modelId,
    capability: body?.capability || "chat",
    requestedCredentialSource: body?.credentialSource ?? null,
    connectionId: body?.connectionId ?? null,
  });

  const isCustomEndpoint =
    Number(resolved.provider.supports_custom_base_url) === 1 ||
    (resolved.connection.base_url && resolved.connection.base_url !== resolved.provider.default_base_url);
  let endpointConfig = {};
  try {
    endpointConfig = JSON.parse(resolved.connection.endpoint_config_json || "{}");
  } catch {
    endpointConfig = {};
  }

  try {
    const result = await invokeProtocolAdapter({
      protocol: resolved.provider.protocol,
      providerId: resolved.provider.provider_id,
      baseUrl: resolved.connection.base_url || resolved.provider.default_base_url,
      apiKey: resolved.plaintextKey,
      modelId: String(body.modelId).trim(),
      capability: resolved.capability,
      input: body?.input || { prompt: body?.prompt || "", messages: body?.messages },
      endpointConfig,
      isCustomEndpoint,
      platformAllowCustom: env?.ALLOW_CUSTOM_AI_BASE_URL === "true",
      tenantAllowCustom: resolved.policy.allowCustomBaseUrl,
      tenantHostAllowlist: resolved.policy.customHostAllowlist,
      fetchImpl: env?.AI_PROVIDER_FETCH || null,
      dnsGuard: env?.AI_DNS_GUARD || null,
      dnsResolver: env?.AI_DNS_RESOLVER || null,
      circuitBreaker: env?.AI_CIRCUIT_BREAKER || null,
      timeoutMs: Number(body?.timeoutMs || 20_000),
      maxResponseBytes: Number(env?.AI_MAX_RESPONSE_BYTES || 2 * 1024 * 1024),
      onAudit: (ev) =>
        recordEgressAudit(db, {
          companyId: tenant.companyId,
          connectionId: resolved.connection.id,
          userId: tenant.userId,
          ...ev,
          correlationId,
        }),
    });

    const auditId = await recordRequestAttribution(db, {
      companyId: tenant.companyId,
      userId: tenant.userId,
      connectionId: resolved.connection.id,
      credentialSource: resolved.credentialSource,
      credentialOwnerUserId: resolved.credentialOwnerUserId,
      providerId: resolved.provider.provider_id,
      modelId: String(body.modelId).trim(),
      capability: resolved.capability,
      regionTag: resolved.connection.region_tag,
      inputTokens: result.inputTokens || 0,
      outputTokens: result.outputTokens || 0,
      status: "succeeded",
      correlationId,
    });

    return {
      ...result,
      providerId: resolved.provider.provider_id,
      modelId: String(body.modelId).trim(),
      capability: resolved.capability,
      credentialSource: resolved.credentialSource,
      billingOwner: resolved.billingOwner,
      connectionId: Number(resolved.connection.id),
      regionTag: resolved.connection.region_tag,
      auditMetadataId: auditId,
      billingDisclosure: BILLING_DISCLOSURE_TEXT,
    };
  } catch (err) {
    await recordRequestAttribution(db, {
      companyId: tenant.companyId,
      userId: tenant.userId,
      connectionId: resolved.connection.id,
      credentialSource: resolved.credentialSource,
      credentialOwnerUserId: resolved.credentialOwnerUserId,
      providerId: resolved.provider.provider_id,
      modelId: String(body.modelId).trim(),
      capability: resolved.capability,
      regionTag: resolved.connection.region_tag,
      status: "failed",
      errorCode: err?.code || "AI_UPSTREAM_ERROR",
      correlationId,
    });
    throw err;
  }
}

export async function probeConnectionCapability(db, tenant, env, connectionId, body, correlationId = "") {
  const { row: conn, plaintextKey } = await loadAndDecryptActiveConnection(db, tenant, env, connectionId);
  const provider = await db
    .prepare("SELECT provider_id, protocol, default_base_url, supports_custom_base_url FROM ai_provider_catalog WHERE provider_id = ?")
    .bind(conn.provider_id)
    .first();
  const cap = assertValidCapability(body?.capability || "chat");
  const modelId = String(body?.modelId || "").trim();
  if (!modelId) throw new GatewayError(400, "VALIDATION_ERROR", "modelId is required to probe capability.");

  const modelRow = await db
    .prepare("SELECT provider_id, model_id, capabilities_json FROM ai_model_catalog WHERE provider_id = ? AND model_id = ?")
    .bind(conn.provider_id, modelId)
    .first();
  if (modelRow) {
    assertModelSupportsCapability(modelRow, cap);
  }
  const policy = await getTenantAiPolicy(db, tenant.companyId);
  const isCustomEndpoint = Number(provider.supports_custom_base_url) === 1 || (conn.base_url && conn.base_url !== provider.default_base_url);
  const startedAt = performance.now();
  let status = "verified";
  let errorCode = null;
  try {
    // Bounded synthetic probe — NEVER sends tenant documents!
    await invokeProtocolAdapter({
      protocol: provider.protocol,
      providerId: provider.provider_id,
      baseUrl: conn.base_url || provider.default_base_url,
      apiKey: plaintextKey,
      modelId,
      capability: cap,
      input: cap === "embeddings" ? { texts: ["ping"] } : cap === "rerank" ? { query: "ping", documents: ["pong"] } : { prompt: "ping", maxTokens: 8 },
      isCustomEndpoint,
      platformAllowCustom: env?.ALLOW_CUSTOM_AI_BASE_URL === "true",
      tenantAllowCustom: policy.allowCustomBaseUrl,
      tenantHostAllowlist: policy.customHostAllowlist,
      fetchImpl: env?.AI_PROVIDER_FETCH || null,
      dnsGuard: env?.AI_DNS_GUARD || null,
      dnsResolver: env?.AI_DNS_RESOLVER || null,
      timeoutMs: 10_000,
    });
  } catch (err) {
    status = err?.code === "AI_CAPABILITY_NOT_SUPPORTED" ? "unsupported" : "failed";
    errorCode = err?.code || "PROBE_FAILED";
  }

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const probeId = await allocateSeq(db, tenant.companyId, "ai_capability_probe_results");
  const ts = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO ai_capability_probe_results (company_id, id, connection_id, provider_id, model_id, capability, status, latency_ms, error_code, probed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(tenant.companyId, probeId, Number(conn.id), conn.provider_id, modelId, cap, status, latencyMs, errorCode, ts),
    ...(status === "verified"
      ? [db.prepare("UPDATE ai_provider_connections SET last_validated_at = ?, updated_at = ? WHERE company_id = ? AND id = ?").bind(ts, ts, tenant.companyId, Number(conn.id))]
      : []),
  ]);

  await writeAudit(db, tenant.companyId, tenant.userId, "BYOK_CONNECTION_PROBED", "AiProviderConnection", conn.id, { capability: cap, modelId, status, errorCode }, correlationId);
  return { probeId, connectionId: Number(conn.id), providerId: conn.provider_id, modelId, capability: cap, status, latencyMs, errorCode, probedAt: ts };
}

export async function getUsageAttribution(db, tenant, { credentialSource = null } = {}) {
  const isAdmin = ["CEO", "Admin"].includes(tenant.role);
  const conds = ["company_id = ?"];
  const binds = [tenant.companyId];
  if (!isAdmin) {
    conds.push("user_id = ?");
    binds.push(tenant.userId);
  }
  if (credentialSource && CREDENTIAL_SOURCE_SET.has(credentialSource)) {
    conds.push("credential_source = ?");
    binds.push(credentialSource);
  }
  const [summaryRes, recentRes] = await Promise.all([
    db
      .prepare(
        `SELECT credential_source, provider_id, model_id, capability,
                COUNT(*) AS request_count,
                SUM(input_tokens) AS input_tokens,
                SUM(output_tokens) AS output_tokens,
                SUM(total_tokens) AS total_tokens
         FROM ai_request_audit_metadata
         WHERE ${conds.join(" AND ")}
         GROUP BY credential_source, provider_id, model_id, capability
         ORDER BY total_tokens DESC`,
      )
      .bind(...binds)
      .all(),
    db
      .prepare(
        `SELECT id, user_id, connection_id, credential_source, provider_id, model_id, capability,
                region_tag, input_tokens, output_tokens, total_tokens, status, error_code, correlation_id, created_at
         FROM ai_request_audit_metadata
         WHERE ${conds.join(" AND ")}
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
      )
      .bind(...binds)
      .all(),
  ]);
  return {
    billingDisclosure: BILLING_DISCLOSURE_TEXT,
    summary: (summaryRes.results || []).map((r) => ({
      credentialSource: r.credential_source,
      providerId: r.provider_id,
      modelId: r.model_id,
      capability: r.capability,
      requestCount: Number(r.request_count || 0),
      inputTokens: Number(r.input_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      totalTokens: Number(r.total_tokens || 0),
    })),
    recent: (recentRes.results || []).map((r) => ({
      auditId: Number(r.id),
      userId: Number(r.user_id),
      connectionId: r.connection_id !== null ? Number(r.connection_id) : null,
      credentialSource: r.credential_source,
      providerId: r.provider_id,
      modelId: r.model_id,
      capability: r.capability,
      regionTag: r.region_tag,
      inputTokens: Number(r.input_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      totalTokens: Number(r.total_tokens || 0),
      status: r.status,
      errorCode: r.error_code ?? null,
      correlationId: r.correlation_id,
      createdAt: r.created_at,
    })),
  };
}

// ── 7. Route Dispatcher (/api/ai/registry/*) ─────────────────────────────

export async function handleAiRegistryRoute({ request, env, path, url, tenant, correlationId }) {
  const db = env.DB;

  if (path === "/api/ai/registry/catalog" && request.method === "GET") {
    return jsonResponse(await listProviderCatalog(db, { capability: url.searchParams.get("capability") }), 200, correlationId);
  }
  if (path === "/api/ai/registry/policy") {
    if (request.method === "GET") {
      return jsonResponse(await getTenantAiPolicy(db, tenant.companyId), 200, correlationId);
    }
    if (request.method === "PUT") {
      const body = await readBoundedJson(request);
      return jsonResponse(await upsertTenantAiPolicy(db, tenant, body, correlationId), 200, correlationId);
    }
  }
  if (path === "/api/ai/registry/preferences/me") {
    if (request.method === "GET") {
      return jsonResponse(await getUserAiPreferences(db, tenant), 200, correlationId);
    }
    if (request.method === "PUT") {
      const body = await readBoundedJson(request);
      return jsonResponse(await upsertUserAiPreferences(db, tenant, body), 200, correlationId);
    }
  }
  if (path === "/api/ai/registry/connections" && request.method === "GET") {
    return jsonResponse(await listConnectionsForActor(db, tenant, url.searchParams.get("scope") || "all"), 200, correlationId);
  }
  if (path === "/api/ai/registry/connections/workspace") {
    if (request.method === "GET") {
      return jsonResponse(await listConnectionsForActor(db, tenant, "workspace"), 200, correlationId);
    }
    if (request.method === "POST") {
      const body = await readBoundedJson(request);
      return jsonResponse(await createByokConnection(db, tenant, env, { ownerType: "workspace", body, correlationId }), 201, correlationId);
    }
  }
  if (path === "/api/ai/registry/connections/personal") {
    if (request.method === "GET") {
      return jsonResponse(await listConnectionsForActor(db, tenant, "personal"), 200, correlationId);
    }
    if (request.method === "POST") {
      const body = await readBoundedJson(request);
      return jsonResponse(await createByokConnection(db, tenant, env, { ownerType: "user", body, correlationId }), 201, correlationId);
    }
  }

  const connAction = path.match(/^\/api\/ai\/registry\/connections\/(\d+)\/(rotate|revoke|probe)$/);
  if (connAction && request.method === "POST") {
    const connId = Number(connAction[1]);
    const action = connAction[2];
    if (action === "rotate") {
      const body = await readBoundedJson(request);
      return jsonResponse(await rotateByokConnection(db, tenant, env, connId, body, correlationId), 200, correlationId);
    }
    if (action === "revoke") {
      return jsonResponse(await revokeByokConnection(db, tenant, connId, correlationId), 200, correlationId);
    }
    if (action === "probe") {
      const body = await readBoundedJson(request);
      return jsonResponse(await probeConnectionCapability(db, tenant, env, connId, body, correlationId), 200, correlationId);
    }
  }
  const connDel = path.match(/^\/api\/ai\/registry\/connections\/(\d+)$/);
  if (connDel && request.method === "DELETE") {
    await deleteByokConnection(db, tenant, Number(connDel[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  if (path === "/api/ai/registry/invoke" && request.method === "POST") {
    const body = await readBoundedJson(request);
    return jsonResponse(await invokeRegistryAi(db, tenant, env, body, correlationId), 200, correlationId);
  }
  if (path === "/api/ai/registry/usage-attribution" && request.method === "GET") {
    return jsonResponse(
      await getUsageAttribution(db, tenant, { credentialSource: url.searchParams.get("credentialSource") }),
      200,
      correlationId,
    );
  }

  return null;
}
