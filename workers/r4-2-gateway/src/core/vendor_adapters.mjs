// Revision 4 Phase R5 — Vendor-Neutral Provider Abstractions & Disabled $0 Runtime Defaults (ADR-009)
// Pure adapter registry (zero direct SQL):
//   - EmailProvider: 'disabled' default outside local tests; 'local_fake' in-memory outbox for dev/CI
//   - MalwareScannerAdapter: 'disabled' default; 'local_eicar' deterministic scanner for dev/CI (public free scanners PROHIBITED)
//   - ObjectStorageAdapter: 'disabled' default ($0 excludes R2); 'in_memory' for local tests
//   - AnalyticsAdapter: 'noop' privacy-conscious default (zero paid trackers, zero PII/prompt collection)
//   - Runtime capability discovery DTO for honest frontend banners (never advertise disabled features as live!)

import { GatewayError } from "./errors.mjs";
import { createDeterministicMalwareScanner } from "./cf06_integrations.mjs";
import { resolveTurnstileMode } from "./turnstile.mjs";
import { BILLING_DISCLOSURE_TEXT } from "./ai/capabilities.mjs";

export function resolveEmailProviderMode(env = {}) {
  const configured = typeof env?.EMAIL_PROVIDER === "string" ? env.EMAIL_PROVIDER.trim().toLowerCase() : "";
  const envName = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
  const deployed = envName === "staging" || envName === "production";
  if (configured === "resend") return "resend";
  if (configured === "local_fake") {
    if (deployed) {
      throw new GatewayError(503, "UNSAFE_ENVIRONMENT_CONFIG", "local_fake email provider is forbidden in staging/production.");
    }
    return "local_fake";
  }
  return "disabled";
}

export class LocalFakeEmailProvider {
  constructor() {
    this.providerName = "local_fake";
    this.sentMessages = [];
  }

  async send({ to, subject, body, idempotencyKey = "" }) {
    const messageId = `local-fake-${this.sentMessages.length + 1}-${idempotencyKey.slice(0, 8) || "msg"}`;
    this.sentMessages.push({ messageId, to, subject, bodyPreview: String(body || "").slice(0, 120), sentAt: new Date().toISOString() });
    return { messageId, status: "Sent", provider: "local_fake" };
  }
}

export class DisabledEmailProvider {
  constructor() {
    this.providerName = "disabled";
  }

  async send() {
    throw new GatewayError(503, "EMAIL_PROVIDER_DISABLED", "Transactional email sending is disabled in zero-budget mode.");
  }
}

export function createEmailProvider(env = {}) {
  const mode = resolveEmailProviderMode(env);
  if (mode === "local_fake") return new LocalFakeEmailProvider();
  return new DisabledEmailProvider();
}

export function resolveScannerMode(env = {}) {
  const configured = typeof env?.MALWARE_SCANNER_PROVIDER === "string" ? env.MALWARE_SCANNER_PROVIDER.trim().toLowerCase() : "";
  const envName = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
  if (configured === "local_eicar") {
    if (envName === "staging" || envName === "production") {
      throw new GatewayError(503, "UNSAFE_ENVIRONMENT_CONFIG", "local_eicar malware scanner is forbidden in staging/production.");
    }
    return "local_eicar";
  }
  if (configured === "public_virustotal" || configured === "public_free") {
    throw new GatewayError(403, "PUBLIC_SCANNER_PROHIBITED", "Public sample-sharing malware scanners are strictly prohibited (GDPR/confidentiality violation — RSK-23).");
  }
  return "disabled";
}

export function createMalwareScannerAdapter(env = {}) {
  const mode = resolveScannerMode(env);
  if (mode === "local_eicar") {
    const fn = createDeterministicMalwareScanner();
    return { providerName: "local_eicar", scan: fn };
  }
  return {
    providerName: "disabled",
    async scan() {
      throw new GatewayError(503, "SCANNER_DISABLED_ZERO_BUDGET", "Malware scanning and attachments are disabled in the $0 release.");
    },
  };
}

export class InMemoryObjectStorageAdapter {
  constructor({ region = "eu" } = {}) {
    this.providerName = "in_memory";
    this.region = region;
    this.objects = new Map();
  }

  async put(key, bytes, meta = {}) {
    this.objects.set(key, { bytes: new Uint8Array(bytes), meta });
  }

  async get(key) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return { arrayBuffer: async () => entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength) };
  }

  async delete(key) {
    this.objects.delete(key);
  }
}

export class DisabledObjectStorageAdapter {
  constructor() {
    this.providerName = "disabled";
  }

  async put() {
    throw new GatewayError(503, "STORAGE_DISABLED_ZERO_BUDGET", "External object storage (R2) is excluded in the $0 release.");
  }

  async get() {
    throw new GatewayError(503, "STORAGE_DISABLED_ZERO_BUDGET", "External object storage (R2) is excluded in the $0 release.");
  }

  async delete() {
    return;
  }
}

export function createObjectStorageAdapter(env = {}) {
  if (env?.ENABLE_ATTACHMENTS === "true" && env?.R2_BUCKET) {
    return { providerName: "r2_compatible", bucket: env.R2_BUCKET };
  }
  if (env?.STORAGE_ADAPTER === "in_memory") {
    const envName = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
    if (envName === "staging" || envName === "production") {
      throw new GatewayError(503, "UNSAFE_ENVIRONMENT_CONFIG", "in_memory storage adapter is forbidden in staging/production.");
    }
    return new InMemoryObjectStorageAdapter({ region: env?.DATA_REGION || "eu" });
  }
  return new DisabledObjectStorageAdapter();
}

const ALLOWED_UPLOAD_EXT = new Set(["pdf", "png", "jpg", "jpeg", "txt", "csv", "docx", "xlsx"]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB

/**
 * Generates an opaque, tenant-scoped object storage key — never trusts client-supplied paths.
 */
export function buildTenantObjectKey(companyId, entityType, ext) {
  const cid = Number(companyId);
  if (!Number.isInteger(cid) || cid <= 0) {
    throw new GatewayError(400, "INVALID_TENANT_CONTEXT", "Positive integer companyId is required.");
  }
  const entity = String(entityType || "attachment").trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,32}$/.test(entity)) {
    throw new GatewayError(400, "INVALID_STORAGE_ENTITY", "Invalid storage entity type.");
  }
  const cleanExt = String(ext || "").trim().toLowerCase().replace(/^\./, "");
  if (!ALLOWED_UPLOAD_EXT.has(cleanExt)) {
    throw new GatewayError(400, "INVALID_FILE_TYPE", `Unsupported file extension: .${cleanExt}`);
  }
  return `tenants/${cid}/${entity}/${crypto.randomUUID()}.${cleanExt}`;
}

export function validateUploadMagicBytes(bytes, declaredExt) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (arr.byteLength === 0 || arr.byteLength > MAX_UPLOAD_BYTES) {
    throw new GatewayError(400, "INVALID_FILE_SIZE", `File size must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes.`);
  }
  const ext = String(declaredExt || "").trim().toLowerCase().replace(/^\./, "");
  if (ext === "pdf" && !(arr[0] === 0x25 && arr[1] === 0x50 && arr[2] === 0x44 && arr[3] === 0x46)) {
    throw new GatewayError(400, "INVALID_FILE_SIGNATURE", "File content does not match PDF header.");
  }
  if (ext === "png" && !(arr[0] === 0x89 && arr[1] === 0x50 && arr[2] === 0x4e && arr[3] === 0x47)) {
    throw new GatewayError(400, "INVALID_FILE_SIGNATURE", "File content does not match PNG header.");
  }
  if ((ext === "jpg" || ext === "jpeg") && !(arr[0] === 0xff && arr[1] === 0xd8 && arr[2] === 0xff)) {
    throw new GatewayError(400, "INVALID_FILE_SIGNATURE", "File content does not match JPEG header.");
  }
  if ((ext === "docx" || ext === "xlsx") && !(arr[0] === 0x50 && arr[1] === 0x4b)) {
    throw new GatewayError(400, "INVALID_FILE_SIGNATURE", "File content does not match Office ZIP header.");
  }
  return true;
}

export function createQueuePublisher(env = {}) {
  if (env?.JOB_QUEUE && typeof env.JOB_QUEUE.send === "function") {
    return {
      mode: "cloudflare_queues",
      async publish({ companyId, jobType, idempotencyKey, payload }) {
        const cid = Number(companyId);
        if (!Number.isInteger(cid) || cid <= 0) {
          throw new GatewayError(400, "INVALID_TENANT_CONTEXT", "Queue messages require a valid positive companyId.");
        }
        await env.JOB_QUEUE.send({ companyId: cid, jobType, idempotencyKey, payload, enqueuedAt: new Date().toISOString() });
        return { queued: true, mode: "cloudflare_queues" };
      },
    };
  }
  return {
    mode: "d1_outbox_cron",
    async publish() {
      return { queued: false, mode: "d1_outbox_cron" };
    },
  };
}

export class NoopPrivacyAnalyticsAdapter {
  constructor() {
    this.providerName = "noop";
    this.events = [];
  }

  track(eventName, metadata = {}) {
    // Strictly privacy-preserving: never stores prompts, API keys, documents, or emails
    this.events.push({
      eventName: String(eventName || "unknown").slice(0, 64),
      companyId: metadata.companyId ?? null,
      ts: new Date().toISOString(),
    });
    if (this.events.length > 200) this.events.shift();
  }
}

export function getRuntimeCapabilitiesSnapshot(env = {}) {
  const billingMode = typeof env?.BILLING_PROVIDER === "string" && env.BILLING_PROVIDER.trim()
    ? env.BILLING_PROVIDER.trim().toLowerCase()
    : "disabled";
  return {
    environment: env?.ENVIRONMENT || "local",
    dataRegion: env?.DATA_REGION || "eu",
    platformAiKeysEnabled: false,
    aiBillingModel: "byok",
    aiBillingDisclosure: BILLING_DISCLOSURE_TEXT,
    billingProvider: billingMode,
    billingCheckoutEnabled:
      billingMode === "stripe_test" ||
      billingMode === "paddle_sandbox" ||
      billingMode === "paddle_live" ||
      (billingMode === "sandbox" && env?.ALLOW_SANDBOX_CHECKOUT === "true"),
    emailProvider: resolveEmailProviderMode(env),
    liveEmailEnabled: resolveEmailProviderMode(env) === "resend" && Boolean(env?.RESEND_API_KEY && String(env.RESEND_API_KEY).trim().length > 0),
    attachmentsEnabled: env?.ENABLE_ATTACHMENTS === "true",
    malwareScannerMode: resolveScannerMode({ MALWARE_SCANNER_PROVIDER: env?.MALWARE_SCANNER_PROVIDER }),
    semanticVectorSearchEnabled: env?.SEMANTIC_VECTOR_SEARCH_ENABLED === "true",
    ragMode: "d1_fts5_lexical",
    turnstileMode: resolveTurnstileMode(env),
    turnstileSiteKey: env?.TURNSTILE_SITE_KEY || null,
    customAiBaseUrlPlatformAllowed: env?.ALLOW_CUSTOM_AI_BASE_URL === "true",
    platformReadOnly: env?.PLATFORM_READ_ONLY === "true",
  };
}
