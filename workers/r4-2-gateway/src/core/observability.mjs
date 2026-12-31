// Phase G — Observability, W3C Trace Context, Security Headers & Log Redaction
// Pure utility module (zero D1 SQL) so static tenant-isolation lint stays clean.

export const DEFAULT_SECURITY_HEADERS = Object.freeze({
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
});

const SENSITIVE_KEY_RE =
  /^(authorization|cookie|set-cookie|cf-access-jwt-assertion|password|passwordhash|password_hash|currentpassword|newpassword|confirmpassword|totpsecret|totpcode|mfacode|recoverycode|recovery_codes_json|apikey|api_key|api_key_encrypted|encrypted_api_key|byokkey|byok_key|x-api-key|x-goog-api-key|secret|secret_encrypted|refreshtoken|refresh_token|accesstoken|access_token|stripe-signature|paddle-signature|paddle_webhook_secret|resend_api_key|x-tasktune-scan-signature|x-tasktune-email-signature|x-tasktune-signature|token|resettoken|verificationtoken|turnstiletoken|cf-turnstile-response|clientsecret|prompt|rawprompt|documentcontent|rawdocument)$/i;

const SECRET_VALUE_PATTERNS = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, // JWT
  /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, // Anthropic keys
  /\bsk-[A-Za-z0-9_-]{8,}\b/g, // OpenAI / OpenAI-compat LLM keys
  /\bgsk_[A-Za-z0-9_-]{8,}\b/g, // Groq keys
  /\bAIza[0-9A-Za-z_-]{20,}\b/g, // Google Gemini keys
  /\bxai-[A-Za-z0-9_-]{8,}\b/g, // xAI keys
  /\bwhsec_[A-Za-z0-9_-]{6,}\b/g, // Stripe webhook secrets
  /\bpdl_(?:sdbx_)?(?:apikey|whsec|ntfset)_[A-Za-z0-9_-]{8,}\b/g, // Paddle keys & webhook secrets
  /\bre_[A-Za-z0-9_]{12,}\b/g, // Resend API keys
  /\bcf[a-z]?_[A-Za-z0-9_-]{16,}\b/gi, // Cloudflare API tokens
  /\bsk_(?:test|live)_[A-Za-z0-9]{8,}\b/g, // Stripe API keys
  /\benc:v[12]:[^\s"]+/g, // BYOK ciphertext envelopes
  /\bpbkdf2_sha256\$\d+\$[^\s"]+/g,
  /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{20,}/g,
  /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, // MFA recovery codes
];

function randomHex(byteLen) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function buildSecurityHeaders(extraHeaders = {}) {
  return {
    ...DEFAULT_SECURITY_HEADERS,
    ...extraHeaders,
  };
}

export function parseOrCreateTraceparent(request) {
  const raw = request?.headers?.get?.("traceparent") || "";
  const match = raw.trim().match(/^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i);
  if (match && !/^0+$/.test(match[2]) && !/^0+$/.test(match[3])) {
    const traceId = match[2].toLowerCase();
    const spanId = randomHex(8);
    const flags = match[4].toLowerCase();
    return {
      traceparent: `00-${traceId}-${spanId}-${flags}`,
      traceId,
      spanId,
      parentSpanId: match[3].toLowerCase(),
    };
  }
  const traceId = randomHex(16);
  const spanId = randomHex(8);
  return {
    traceparent: `00-${traceId}-${spanId}-01`,
    traceId,
    spanId,
    parentSpanId: null,
  };
}

function redactString(value) {
  let out = value;
  for (const re of SECRET_VALUE_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, "[REDACTED]");
  }
  return out;
}

export function redactSensitiveData(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map((item) => redactSensitiveData(item, seen));
  if (typeof value === "object") {
    if (seen.has(value)) return "[CIRCULAR]";
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitiveData(v, seen);
      }
    }
    return out;
  }
  return String(value);
}

export function emitStructuredLog(entry, sink = null) {
  const safe = redactSensitiveData({
    ts: entry.ts || new Date().toISOString(),
    level: entry.level || "info",
    service: entry.service || "tasktune-r4-2-gateway",
    method: entry.method || "UNKNOWN",
    path: entry.path || "/",
    status: Number(entry.status || 0),
    durationMs: Number.isFinite(entry.durationMs) ? Math.max(0, Math.round(entry.durationMs * 100) / 100) : 0,
    correlationId: entry.correlationId || "",
    traceId: entry.traceId || "",
    spanId: entry.spanId || "",
    companyId: entry.companyId !== undefined && entry.companyId !== null ? Number(entry.companyId) : null,
    errorCode: entry.errorCode || null,
    message: entry.message || null,
  });
  const line = JSON.stringify(safe);
  if (typeof sink === "function") {
    sink(line, safe);
  } else {
    console.log(line);
  }
  return safe;
}
