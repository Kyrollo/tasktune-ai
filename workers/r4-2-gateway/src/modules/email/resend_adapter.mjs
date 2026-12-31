// Transactional Email Adapter (Resend HTTP + DoH URL validator + locale/base-URL helpers).
// Pure module (zero SQL). Re-exported from core/email_service.mjs.
import { GatewayError } from "../../core/errors.mjs";
import { normalizeLocale } from "../../core/email_templates.mjs";

export const EMAIL_PRIORITY = Object.freeze({
  password_reset: 10,
  operator_quota_alert: 20,
  email_verification: 30,
  invitation: 40,
  contact_inquiry: 50,
});

function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

export function resolveAppBaseUrl(request, env = {}) {
  const configured = typeof env?.APP_BASE_URL === "string" ? env.APP_BASE_URL.trim() : "";
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === "https:" || (u.protocol === "http:" && isLoopbackHost(u.hostname))) {
        return u.origin;
      }
    } catch { /* fall back to request origin */ }
  }
  if (request?.url) {
    try {
      const u = new URL(request.url);
      if (u.protocol === "https:" || (u.protocol === "http:" && isLoopbackHost(u.hostname))) {
        return u.origin;
      }
    } catch { /* ignore */ }
  }
  return "http://127.0.0.1";
}

export function resolveRequestLocale(request, body = null, fallback = "en") {
  if (body && typeof body.locale === "string" && body.locale.trim()) {
    return normalizeLocale(body.locale);
  }
  const acceptLang = request?.headers?.get?.("accept-language") || "";
  if (acceptLang.trim()) {
    const first = acceptLang.split(",")[0].trim();
    if (first.toLowerCase().startsWith("ar")) return "ar";
    if (first.toLowerCase().startsWith("en")) return "en";
  }
  return normalizeLocale(fallback);
}

export function resolveResendEndpoint(env = {}) {
  const envName = String(env?.ENVIRONMENT || "local").trim().toLowerCase();
  const isProdOrStaging = envName === "staging" || envName === "production";
  const configured = typeof env?.RESEND_API_BASE_URL === "string" ? env.RESEND_API_BASE_URL.trim() : "";
  if (!configured) return "https://api.resend.com/emails";
  let parsed;
  try {
    parsed = new URL(configured);
  } catch {
    throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "Invalid RESEND_API_BASE_URL configuration.");
  }
  if (isProdOrStaging) {
    if (parsed.protocol !== "https:" || parsed.hostname !== "api.resend.com") {
      throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "Custom RESEND_API_BASE_URL is forbidden in staging/production.");
    }
  } else if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))) {
    throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "Local RESEND_API_BASE_URL must use HTTPS or loopback HTTP.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}/emails`;
}

export function resolveDohUrl(env = {}) {
  const envName = String(env?.ENVIRONMENT || "local").trim().toLowerCase();
  const isProdOrStaging = envName === "staging" || envName === "production";
  const configured = typeof env?.DNS_DOH_URL === "string" ? env.DNS_DOH_URL.trim() : "";
  if (!configured) return "https://cloudflare-dns.com/dns-query";
  let parsed;
  try {
    parsed = new URL(configured);
  } catch {
    throw new GatewayError(503, "DNS_VERIFIER_MISCONFIGURED", "Invalid DNS_DOH_URL configuration.");
  }
  if (isProdOrStaging) {
    if (parsed.protocol !== "https:") {
      throw new GatewayError(503, "DNS_VERIFIER_MISCONFIGURED", "DNS_DOH_URL must use HTTPS in staging/production.");
    }
  } else if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))) {
    throw new GatewayError(503, "DNS_VERIFIER_MISCONFIGURED", "Local DNS_DOH_URL must use HTTPS or loopback HTTP.");
  }
  return parsed.toString();
}

export async function sendViaResendHttp({ from, to, replyTo = null, subject, html, text, idempotencyKey, env = {} }) {
  const apiKey = typeof env?.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  if (!apiKey) {
    throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "RESEND_API_KEY secret is not configured.");
  }
  const endpoint = resolveResendEndpoint(env);
  const fetchImpl = env?.EMAIL_FETCH || (typeof fetch === "function" ? fetch : null);
  if (typeof fetchImpl !== "function") {
    throw new GatewayError(503, "EMAIL_PROVIDER_UNAVAILABLE", "Fetch API unavailable for email dispatch.");
  }
  const ctrl = new AbortController();
  const timeoutMs = Number(env?.EMAIL_HTTP_TIMEOUT_MS || 5000);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": String(idempotencyKey || crypto.randomUUID()),
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
        text,
      }),
      redirect: "manual",
      signal: ctrl.signal,
    });
    const raw = await resp.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* ignore */ }
    if (!resp.ok) {
      const err = new Error(`Resend HTTP ${resp.status}: ${parsed?.message || parsed?.name || raw.slice(0, 180)}`);
      err.httpStatus = resp.status;
      throw err;
    }
    return {
      provider: "resend",
      messageId: String(parsed?.id || `resend-${crypto.randomUUID()}`),
    };
  } finally {
    clearTimeout(timer);
  }
}
