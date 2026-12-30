// Revision 4 Phase R1 — Independent AI Capabilities, Credential Policies & Normalized Error Codes
// Pure utility module (zero SQL).

import { GatewayError } from "../errors.mjs";

export const AI_CAPABILITIES = Object.freeze([
  "chat",
  "tools",
  "json_schema",
  "embeddings",
  "rerank",
  "vision",
  "stt",
  "tts",
  "image_generation",
]);

export const AI_CAPABILITY_SET = new Set(AI_CAPABILITIES);

export const CREDENTIAL_SELECTION_POLICIES = Object.freeze([
  "workspace_only",
  "workspace_preferred",
  "personal_preferred",
  "personal_only",
  "user_choice_explicit",
]);

export const CREDENTIAL_SELECTION_POLICY_SET = new Set(CREDENTIAL_SELECTION_POLICIES);

export const CREDENTIAL_SOURCES = Object.freeze(["workspace", "user"]);
export const CREDENTIAL_SOURCE_SET = new Set(CREDENTIAL_SOURCES);

export const ALLOWED_REGIONS = Object.freeze(["eu", "us", "global", "eg"]);
export const ALLOWED_REGION_SET = new Set(ALLOWED_REGIONS);

export const BILLING_DISCLOSURE_TEXT =
  "External AI providers bill the owner of the selected API credential (Workspace or Personal User) directly. TaskTune AI does not pay inference fees and never silently switches credentials or providers.";

export function assertValidCapability(capability) {
  const norm = String(capability || "").trim().toLowerCase();
  if (!AI_CAPABILITY_SET.has(norm)) {
    throw new GatewayError(400, "AI_CAPABILITY_INVALID", `Unsupported AI capability: ${capability}`);
  }
  return norm;
}

export function assertModelSupportsCapability(modelRow, capability) {
  const cap = assertValidCapability(capability);
  let supported = [];
  try {
    supported = Array.isArray(modelRow?.capabilities)
      ? modelRow.capabilities
      : JSON.parse(modelRow?.capabilities_json || "[]");
  } catch {
    supported = [];
  }
  if (!supported.includes(cap)) {
    throw new GatewayError(
      400,
      "AI_CAPABILITY_NOT_SUPPORTED",
      `Model '${modelRow?.model_id || modelRow?.modelId || "unknown"}' does not support capability '${cap}'.`,
    );
  }
  return cap;
}

export function normalizeProviderError(status, message = "", { providerId = "", retryAfter = null } = {}) {
  const cleanMsg = String(message || "Upstream AI provider request failed.").slice(0, 220);
  if (status === 401 || status === 403) {
    return new GatewayError(401, "AI_AUTH_FAILED", `Provider '${providerId}' rejected the selected API credential.`);
  }
  if (status === 429) {
    return new GatewayError(429, "AI_RATE_LIMITED", `Provider '${providerId}' rate-limited the request.`, {
      "retry-after": String(retryAfter || "60"),
    });
  }
  if (status === 400 || status === 422) {
    if (/safety|content_filter|policy|blocked/i.test(cleanMsg)) {
      return new GatewayError(422, "AI_CONTENT_BLOCKED", `Provider '${providerId}' blocked content under safety filters.`);
    }
    return new GatewayError(400, "AI_UPSTREAM_BAD_REQUEST", cleanMsg);
  }
  if (status === 408 || status === 504) {
    return new GatewayError(504, "AI_TIMEOUT", `Provider '${providerId}' request timed out.`);
  }
  return new GatewayError(502, "AI_UPSTREAM_ERROR", `Provider '${providerId}' failed (HTTP ${status || 502}).`);
}
