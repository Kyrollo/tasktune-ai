// Billing Provider Adapters, Webhook HMAC Verification & Payload Scrubber (pure, zero SQL).
// Re-exported from core/billing_service.mjs for backwards compatibility.
import { GatewayError } from "../../core/errors.mjs";
import { sha256Hex, constantTimeEqualBytes } from "../../core/password_policy.mjs";

export const STRIPE_TOLERANCE_SEC = 300;
const SENSITIVE_KEY_RE = /^(card|pan|card_?number|cvc|cvv|client_?secret|bank_?account|iban|account_?number|routing_?number)$/i;

function nowUnixSec() {
  return Math.floor(Date.now() / 1000);
}

async function hmacSha256Hex(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
  return Array.from(sig).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signStripeWebhookPayload(rawBody, secret, timestampSec = nowUnixSec()) {
  const sig = await hmacSha256Hex(secret, `${timestampSec}.${rawBody}`);
  return `t=${timestampSec},v1=${sig}`;
}

export async function verifyStripeSignature(rawBody, secret, header, { toleranceSec = STRIPE_TOLERANCE_SEC, nowSec = nowUnixSec() } = {}) {
  if (!secret || typeof header !== "string" || !header.trim()) return { ok: false, reason: "missing_signature" };
  let timestamp = null;
  const v1Sigs = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t" && /^\d+$/.test(v)) timestamp = Number(v);
    if (k === "v1" && /^[a-f0-9]{64}$/i.test(v)) v1Sigs.push(v.toLowerCase());
  }
  if (timestamp === null || v1Sigs.length === 0) return { ok: false, reason: "malformed_header" };
  if (Math.abs(nowSec - timestamp) > toleranceSec) return { ok: false, reason: "timestamp_out_of_tolerance" };
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  const enc = new TextEncoder();
  const expectedBytes = enc.encode(expected);
  for (const candidate of v1Sigs) {
    if (constantTimeEqualBytes(expectedBytes, enc.encode(candidate))) {
      return { ok: true, timestamp };
    }
  }
  return { ok: false, reason: "invalid_signature" };
}

export async function signPaddleWebhookPayload(rawBody, secret, timestampSec = nowUnixSec()) {
  const sig = await hmacSha256Hex(secret, `${timestampSec}:${rawBody}`);
  return `ts=${timestampSec};h1=${sig}`;
}

export async function verifyPaddleSignature(rawBody, secret, header, { toleranceSec = STRIPE_TOLERANCE_SEC, nowSec = nowUnixSec() } = {}) {
  if (!secret || typeof header !== "string" || !header.trim()) return { ok: false, reason: "missing_signature" };
  let timestamp = null;
  const h1Sigs = [];
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "ts" && /^\d+$/.test(v)) timestamp = Number(v);
    if (k === "h1" && /^[a-f0-9]{64}$/i.test(v)) h1Sigs.push(v.toLowerCase());
  }
  if (timestamp === null || h1Sigs.length === 0) return { ok: false, reason: "malformed_header" };
  if (Math.abs(nowSec - timestamp) > toleranceSec) return { ok: false, reason: "timestamp_out_of_tolerance" };
  const expected = await hmacSha256Hex(secret, `${timestamp}:${rawBody}`);
  const enc = new TextEncoder();
  const expectedBytes = enc.encode(expected);
  for (const candidate of h1Sigs) {
    if (constantTimeEqualBytes(expectedBytes, enc.encode(candidate))) {
      return { ok: true, timestamp };
    }
  }
  return { ok: false, reason: "invalid_signature" };
}

function scrubObject(val) {
  if (Array.isArray(val)) return val.map(scrubObject);
  if (!val || typeof val !== "object") return val;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = scrubObject(v);
    }
  }
  return out;
}

export function scrubBillingPayload(rawBody) {
  try {
    return JSON.stringify(scrubObject(JSON.parse(rawBody)));
  } catch {
    return "{}";
  }
}

export function resolveBillingProvider(env = {}) {
  const configured = typeof env?.BILLING_PROVIDER === "string" ? env.BILLING_PROVIDER.trim().toLowerCase() : "";
  const envName = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
  const deployed = envName === "staging" || envName === "production";
  if (configured === "disabled" || configured === "none") return "disabled";
  if (configured === "paddle_sandbox") return "paddle_sandbox";
  if (configured === "paddle_live" || configured === "paddle") return "paddle_live";
  if (configured === "sandbox") {
    if (deployed) {
      throw new GatewayError(503, "UNSAFE_ENVIRONMENT_CONFIG", "Sandbox billing provider is forbidden in staging/production.");
    }
    return env?.ALLOW_SANDBOX_CHECKOUT === "true" ? "sandbox" : "disabled";
  }
  if (configured === "stripe_test" || configured === "stripe") {
    if (deployed && configured === "stripe_test") {
      throw new GatewayError(503, "UNSAFE_ENVIRONMENT_CONFIG", "stripe_test billing provider is forbidden in staging/production.");
    }
    return configured;
  }
  return "disabled";
}

export class PaddleBillingAdapter {
  constructor({ sandbox = true, apiKey = "", fetchImpl = null } = {}) {
    this.providerCode = sandbox ? "paddle_sandbox" : "paddle_live";
    this.supportsDirectCompletion = false;
    this.baseUrl = sandbox ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  async _request(method, apiPath, body = undefined) {
    const fn = this.fetchImpl || (this.apiKey ? globalThis.fetch : null);
    if (!fn || (!this.apiKey && !this.fetchImpl)) {
      throw new GatewayError(503, "PADDLE_NOT_CONFIGURED", "Paddle API key is not configured.");
    }
    const res = await fn(`${this.baseUrl}${apiPath}`, {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey || "sandbox-injected"}`,
        "content-type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      throw new GatewayError(502, "PADDLE_API_ERROR", json?.error?.detail || `Paddle API failed with HTTP ${res.status}.`);
    }
    return json;
  }

  async createCheckoutSession({ sessionToken, companyId, planCode, interval, amountCents, currency = "USD", paddlePriceId = null }) {
    const items = paddlePriceId
      ? [{ price_id: paddlePriceId, quantity: 1 }]
      : [{
          quantity: 1,
          price: {
            description: `TaskTune ${planCode} (${interval})`,
            unit_price: { amount: String(Math.max(0, Math.trunc(Number(amountCents || 0)))), currency_code: currency || "USD" },
            billing_cycle: { interval: interval === "annual" ? "year" : "month", frequency: 1 },
          },
        }];
    const payload = await this._request("POST", "/transactions", {
      items,
      collection_mode: "automatic",
      custom_data: { companyId: Number(companyId), sessionToken, planCode, billingInterval: interval },
    });
    const data = payload?.data || payload || {};
    const extId = String(data.id || `txn_sbx_${await sha256Hex(`${companyId}:${sessionToken}`).then((h) => h.slice(0, 20))}`);
    const checkoutUrl = String(data.checkout?.url || `${this.baseUrl.replace("-api.", "-checkout.")}/checkout/${extId}`);
    return { externalSessionId: extId, checkoutUrl };
  }

  async refundPayment({ paymentRef, amountCents, currency = "USD", idempotencyKey, reason = "Admin requested refund" }) {
    const payload = await this._request("POST", "/adjustments", {
      action: "refund",
      type: "partial",
      transaction_id: String(paymentRef),
      reason: String(reason || "Admin requested refund").slice(0, 200),
      totals: { total: String(Math.trunc(Number(amountCents || 0))), currency_code: currency || "USD" },
      custom_data: { idempotencyKey },
    });
    const data = payload?.data || payload || {};
    const h = await sha256Hex(`${paymentRef}:${amountCents}:${idempotencyKey}`);
    return {
      externalRefundId: String(data.id || `adj_ref_${h.slice(0, 20)}`),
      status: data.status === "pending_approval" ? "Pending" : "Succeeded",
    };
  }

  async cancelSubscription({ externalSubscriptionId, immediate = false } = {}) {
    if (!externalSubscriptionId) return { ok: true };
    await this._request("POST", `/subscriptions/${encodeURIComponent(externalSubscriptionId)}/cancel`, {
      effective_from: immediate ? "immediately" : "next_billing_period",
    });
    return { ok: true };
  }

  async fetchSubscription({ externalSubscriptionId } = {}) {
    if (!externalSubscriptionId) return null;
    const payload = await this._request("GET", `/subscriptions/${encodeURIComponent(externalSubscriptionId)}`);
    return payload?.data || payload || null;
  }
}

export class DeterministicStripeTestAdapter {
  constructor() {
    this.providerCode = "stripe_test";
    this.supportsDirectCompletion = false;
  }

  async createCheckoutSession({ sessionToken, companyId }) {
    const extId = `cs_test_${await sha256Hex(`${companyId}:${sessionToken}`).then((h) => h.slice(0, 24))}`;
    return {
      externalSessionId: extId,
      checkoutUrl: `https://checkout.stripe.test/c/pay/${extId}`,
    };
  }

  async refundPayment({ paymentRef, amountCents, idempotencyKey }) {
    const h = await sha256Hex(`${paymentRef}:${amountCents}:${idempotencyKey}`);
    return { externalRefundId: `re_test_${h.slice(0, 24)}`, status: "Succeeded" };
  }

  async cancelSubscription() {
    return { ok: true };
  }
}

export class DeterministicSandboxAdapter {
  constructor() {
    this.providerCode = "sandbox";
    this.supportsDirectCompletion = true;
  }

  async createCheckoutSession({ sessionToken }) {
    return {
      externalSessionId: `cs_sbx_${sessionToken.slice(0, 20)}`,
      checkoutUrl: `https://sandbox.tasktune.invalid/checkout/${sessionToken}`,
    };
  }

  async refundPayment({ paymentRef, amountCents, idempotencyKey }) {
    const h = await sha256Hex(`sbx:${paymentRef}:${amountCents}:${idempotencyKey}`);
    return { externalRefundId: `re_sbx_${h.slice(0, 24)}`, status: "Succeeded" };
  }

  async cancelSubscription() {
    return { ok: true };
  }
}

export function getBillingAdapter(provider, env = {}) {
  if (provider === "disabled") {
    throw new GatewayError(503, "BILLING_DISABLED", "Billing checkout and payment collection are disabled under the $0 release.");
  }
  if (provider === "paddle_sandbox" || provider === "paddle_live") {
    const apiKey = typeof env?.PADDLE_API_KEY === "string" ? env.PADDLE_API_KEY.trim() : "";
    const fetchImpl = typeof env?.PADDLE_API_FETCH === "function" ? env.PADDLE_API_FETCH : null;
    if (!apiKey && !fetchImpl) {
      throw new GatewayError(503, "PADDLE_NOT_CONFIGURED", "Paddle API credentials are not configured in this environment.");
    }
    return new PaddleBillingAdapter({ sandbox: provider === "paddle_sandbox", apiKey, fetchImpl });
  }
  if (provider === "sandbox") {
    const envName = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
    if (envName === "staging" || envName === "production" || env?.ALLOW_SANDBOX_CHECKOUT !== "true") {
      throw new GatewayError(503, "SANDBOX_BILLING_DISABLED", "Sandbox checkout is disabled in this environment.");
    }
    return new DeterministicSandboxAdapter();
  }
  if (provider === "stripe_test") {
    const envName = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
    if (envName === "staging" || envName === "production") {
      throw new GatewayError(503, "UNSAFE_ENVIRONMENT_CONFIG", "stripe_test adapter is forbidden in staging/production.");
    }
    return new DeterministicStripeTestAdapter();
  }
  throw new GatewayError(503, "BILLING_NOT_CONFIGURED", "Configured billing provider is not integrated.");
}
