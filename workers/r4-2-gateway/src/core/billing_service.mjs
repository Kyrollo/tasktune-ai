// Phase D — Billing Provider Port, Deterministic Stripe Test-Mode Adapter & 9 Billing Routes
// Invariants (D4, D5, R-08, R-09):
//   - Zero live external payment calls in local mode; deterministic Stripe test-mode adapter only.
//   - Server-side plan price resolution only; client amount/price inputs are ignored.
//   - Browser redirect / direct complete endpoint NEVER upgrades subscriptions in stripe_test/stripe mode.
//   - Webhooks require valid HMAC signature + timestamp tolerance, unique event deduplication,
//     authoritative DB company_id resolution, and monotonic event_timestamp ordering.
//   - Payment payload scrubber strips card/PAN/CVC/secret fields before storage.

import { GatewayError, jsonResponse, readBoundedBody, readBoundedJson } from "./errors.mjs";
import { sha256Hex, constantTimeEqualBytes } from "./password_policy.mjs";
import { assertDowngradeAllowed, currentUtcMonthKey, getUsageCounters } from "./entitlement_engine.mjs";
import { assertBodyTenantMatches } from "./rbac.mjs";

const MAX_WEBHOOK_BYTES = 256 * 1024;
const STRIPE_TOLERANCE_SEC = 300;
const SENSITIVE_KEY_RE = /^(card|pan|card_?number|cvc|cvv|client_?secret|bank_?account|iban|account_?number|routing_?number)$/i;

function nowIso() {
  return new Date().toISOString();
}

function nowUnixSec() {
  return Math.floor(Date.now() / 1000);
}

function requireBillingAdmin(tenant) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only CEO or Admin may manage billing.");
  }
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
  if (configured === "disabled" || configured === "none") return "disabled";
  if (configured === "paddle_sandbox") return "paddle_sandbox";
  if (configured === "paddle_live" || configured === "paddle") return "paddle_live";
  if (configured === "sandbox") {
    return env?.ALLOW_SANDBOX_CHECKOUT === "true" ? "sandbox" : "disabled";
  }
  if (configured === "stripe_test" || configured === "stripe") return configured;
  // Revision 4 R5 safe zero-budget default: checkout & payment collection disabled unless explicitly enabled
  return "disabled";
}

class PaddleBillingAdapter {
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

class DeterministicStripeTestAdapter {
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

class DeterministicSandboxAdapter {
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
    if (env?.ALLOW_SANDBOX_CHECKOUT !== "true") {
      throw new GatewayError(503, "SANDBOX_BILLING_DISABLED", "Sandbox checkout is disabled in this environment.");
    }
    return new DeterministicSandboxAdapter();
  }
  if (provider === "stripe_test") return new DeterministicStripeTestAdapter();
  throw new GatewayError(503, "BILLING_NOT_CONFIGURED", "Configured billing provider is not integrated.");
}

async function allocateCompanySeq(db, companyId, seqName) {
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

async function writeTenantAudit(db, companyId, userId, action, entityType, entityId, metadata = {}, correlationId = "") {
  await db
    .prepare(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(Number(companyId), userId !== null ? Number(userId) : null, action, entityType, String(entityId), correlationId, JSON.stringify(metadata), nowIso())
    .run();
}

function addPeriod(baseIso, interval) {
  const d = new Date(baseIso);
  if (interval === "annual") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
}

// ── Route 1: GET /api/billing/plans ──────────────────────────────────────
export async function getBillingPlans(db) {
  const { results: plans } = await db
    .prepare(
      `SELECT id, code, name, monthly_price_cents, annual_price_cents, currency, trial_days,
              paddle_monthly_price_id, paddle_annual_price_id, version,
              max_users, max_daily_ai_tokens, max_storage_mb, features_json
       FROM subscription_plans
       WHERE is_active = 1 AND lower(code) != 'legacy'
       ORDER BY monthly_price_cents ASC, id ASC`,
    )
    .all();
  const { results: feats } = await db
    .prepare("SELECT plan_id, feature_code, is_enabled, limit_value, limit_unit, reset_period, enforcement_mode FROM plan_features ORDER BY feature_code ASC")
    .all();
  const byPlan = new Map();
  for (const f of feats || []) {
    const pid = Number(f.plan_id);
    if (!byPlan.has(pid)) byPlan.set(pid, []);
    byPlan.get(pid).push({
      featureCode: f.feature_code,
      isEnabled: Number(f.is_enabled) === 1,
      limitValue: f.limit_value !== null ? Number(f.limit_value) : null,
      limitUnit: f.limit_unit ?? null,
      resetPeriod: f.reset_period ?? null,
      enforcementMode: f.enforcement_mode,
    });
  }
  return {
    items: (plans || []).map((p) => ({
      planId: Number(p.id),
      code: p.code,
      name: p.name,
      trialDays: Number(p.trial_days || 0),
      maxUsers: Number(p.max_users),
      maxDailyAiTokens: Number(p.max_daily_ai_tokens),
      maxStorageBytes: Number(p.max_storage_mb) * 1024 * 1024,
      monthlyPriceCents: Number(p.monthly_price_cents),
      annualPriceCents: p.annual_price_cents !== null && p.annual_price_cents !== undefined
        ? Number(p.annual_price_cents)
        : Number(p.monthly_price_cents) * 10,
      currency: p.currency || "USD",
      paddleMonthlyPriceId: p.paddle_monthly_price_id ?? null,
      paddleAnnualPriceId: p.paddle_annual_price_id ?? null,
      version: Number(p.version || 1),
      isPlaceholderPricing: Number(p.monthly_price_cents) === 0,
      features: byPlan.get(Number(p.id)) || [],
    })),
  };
}

// ── Route 2: GET /api/billing/summary ────────────────────────────────────
export async function getBillingSummary(db, tenant, env = {}) {
  const cid = tenant.companyId;
  const periodKey = currentUtcMonthKey();
  const today = nowIso().slice(0, 10);
  const [company, sub, meta, customer, invRes, dailyAi, counters] = await Promise.all([
    db.prepare("SELECT id, name, status FROM companies WHERE id = ?").bind(cid).first(),
    db
      .prepare(
        `SELECT ts.company_id, ts.plan_id, sp.code AS plan_code, sp.name AS plan_name, ts.status,
                ts.current_period_start, ts.current_period_end, ts.cancel_at_period_end,
                ts.external_subscription_id, sp.max_users, sp.max_storage_mb, sp.max_daily_ai_tokens
         FROM tenant_subscriptions ts
         JOIN subscription_plans sp ON sp.id = ts.plan_id
         WHERE ts.company_id = ?`,
      )
      .bind(cid)
      .first(),
    db.prepare("SELECT billing_interval, price_cents, currency, past_due_since FROM tenant_subscription_billing_meta WHERE company_id = ?").bind(cid).first(),
    db.prepare("SELECT billing_email, company_legal_name, tax_id, provider, external_customer_id FROM billing_customers WHERE company_id = ?").bind(cid).first(),
    db
      .prepare(
        `SELECT bi.id, bi.external_invoice_id, bi.amount_cents, bi.currency, bi.status, bi.issued_at, bi.paid_at,
                be.invoice_number, be.refunded_cents, be.billing_interval, be.plan_code, be.period_start, be.period_end, be.refunded_at
         FROM billing_invoices bi
         LEFT JOIN billing_invoice_extras be ON be.company_id = bi.company_id AND be.invoice_id = bi.id
         WHERE bi.company_id = ?
         ORDER BY bi.issued_at DESC, bi.id DESC
         LIMIT 24`,
      )
      .bind(cid)
      .all(),
    db.prepare("SELECT reserved_tokens, settled_tokens FROM daily_ai_token_usage WHERE company_id = ? AND usage_day = ?").bind(cid, today).first(),
    getUsageCounters(db, cid, periodKey),
  ]);
  if (!company) throw new GatewayError(404, "NOT_FOUND", "Company not found.");
  const lc = await db.prepare("SELECT state, ai_enabled FROM tenant_lifecycle WHERE company_id = ?").bind(cid).first();
  return {
    company: {
      companyId: Number(company.id),
      companyName: company.name,
      status: company.status,
      lifecycleState: lc?.state || "active",
      aiEnabled: lc ? Number(lc.ai_enabled) === 1 : true,
    },
    subscription: sub
      ? {
          companyId: cid,
          planId: Number(sub.plan_id),
          planCode: sub.plan_code,
          planName: sub.plan_name,
          status: sub.status,
          billingInterval: meta?.billing_interval || "monthly",
          priceCents: Number(meta?.price_cents ?? 0),
          currency: meta?.currency || "USD",
          cancelAtPeriodEnd: Number(sub.cancel_at_period_end) === 1,
          pastDueSince: meta?.past_due_since ?? null,
          startsAt: sub.current_period_start,
          endsAt: sub.current_period_end,
          externalSubscriptionId: sub.external_subscription_id,
          maxUsers: Number(sub.max_users),
          maxStorageBytes: Number(sub.max_storage_mb) * 1024 * 1024,
          maxDailyAiTokens: Number(sub.max_daily_ai_tokens),
        }
      : null,
    usage: {
      periodKey,
      dailyAiReservedTokens: Number(dailyAi?.reserved_tokens || 0),
      dailyAiSettledTokens: Number(dailyAi?.settled_tokens || 0),
      meters: counters,
    },
    activeReservedTokens: Number(dailyAi?.reserved_tokens || 0),
    customer: customer
      ? {
          billingEmail: customer.billing_email,
          companyLegalName: customer.company_legal_name,
          taxId: customer.tax_id,
          provider: customer.provider,
          externalCustomerId: customer.external_customer_id,
        }
      : null,
    invoices: (invRes.results || []).map((i) => ({
      invoiceId: Number(i.id),
      invoiceNumber: i.invoice_number || `INV-${i.id}`,
      externalInvoiceId: i.external_invoice_id,
      status: Number(i.refunded_cents || 0) >= Number(i.amount_cents) && Number(i.amount_cents) > 0
        ? "Refunded"
        : Number(i.refunded_cents || 0) > 0
          ? "PartiallyRefunded"
          : i.status,
      amountCents: Number(i.amount_cents),
      refundedCents: Number(i.refunded_cents || 0),
      currency: i.currency,
      billingInterval: i.billing_interval || "monthly",
      planCode: i.plan_code || "default",
      periodStart: i.period_start ?? null,
      periodEnd: i.period_end ?? null,
      issuedAt: i.issued_at,
      paidAt: i.paid_at ?? null,
      refundedAt: i.refunded_at ?? null,
    })),
    providerMode: resolveBillingProvider(env),
    checkoutEnabled: resolveBillingProvider(env) !== "disabled",
    paddleConfigured: Boolean(env?.PADDLE_API_KEY || typeof env?.PADDLE_API_FETCH === "function"),
    pastDueGraceEndsAt: meta?.past_due_since ? new Date(Date.parse(meta.past_due_since) + 7 * 86400 * 1000).toISOString() : null,
    pastDueGraceDaysRemaining: meta?.past_due_since
      ? Math.max(0, Math.ceil((Date.parse(meta.past_due_since) + 7 * 86400 * 1000 - Date.now()) / (86400 * 1000)))
      : null,
    pricingStatus: resolveBillingProvider(env) === "disabled"
      ? "DISABLED_ZERO_BUDGET"
      : resolveBillingProvider(env) === "paddle_sandbox"
        ? "PADDLE_SANDBOX"
        : resolveBillingProvider(env) === "paddle_live"
          ? "PADDLE_LIVE"
          : "TEST_ADAPTER_LOCAL",
  };
}

// ── Route 3: PUT /api/billing/customer ───────────────────────────────────
export async function upsertBillingCustomer(db, tenant, body, env = {}, correlationId = "") {
  requireBillingAdmin(tenant);
  assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
  const email = typeof body?.billingEmail === "string" ? body.billingEmail.trim().toLowerCase() : "";
  if (!email || email.length > 255 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid billingEmail is required.");
  }
  const legalName = typeof body?.companyLegalName === "string" ? body.companyLegalName.trim().slice(0, 200) : null;
  const taxId = typeof body?.taxId === "string" ? body.taxId.trim().slice(0, 80) : null;
  const provider = resolveBillingProvider(env);
  const ts = nowIso();
  const existing = await db.prepare("SELECT external_customer_id FROM billing_customers WHERE company_id = ?").bind(tenant.companyId).first();
  const extCusId = existing?.external_customer_id || `cus_tt_${tenant.companyId}_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  await db
    .prepare(
      `INSERT INTO billing_customers (company_id, provider, external_customer_id, billing_email, company_legal_name, tax_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (company_id) DO UPDATE SET
         billing_email = excluded.billing_email,
         company_legal_name = excluded.company_legal_name,
         tax_id = excluded.tax_id,
         updated_at = excluded.updated_at`,
    )
    .bind(tenant.companyId, provider, extCusId, email, legalName, taxId, ts, ts)
    .run();
  await writeTenantAudit(db, tenant.companyId, tenant.userId, "UPDATE", "BillingCustomer", tenant.companyId, { billingEmail: email, companyLegalName: legalName }, correlationId);
  return { billingEmail: email, companyLegalName: legalName, taxId, provider, externalCustomerId: extCusId };
}

// ── Route 4: POST /api/billing/checkout-session ──────────────────────────
export async function createCheckoutSession(db, tenant, body, env = {}, idempotencyKey = null) {
  requireBillingAdmin(tenant);
  assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
  const idemKey = typeof idempotencyKey === "string" ? idempotencyKey.trim().slice(0, 128) : "";
  if (idemKey) {
    const cached = await db
      .prepare("SELECT response_json FROM billing_idempotency_keys WHERE company_id = ? AND idempotency_key = ?")
      .bind(tenant.companyId, idemKey)
      .first();
    if (cached) return { ...JSON.parse(cached.response_json), idempotentReplay: true };
  }
  const planCode = typeof body?.planCode === "string" ? body.planCode.trim().toLowerCase() : "";
  if (!planCode) throw new GatewayError(400, "VALIDATION_ERROR", "planCode is required.");
  const interval = String(body?.billingInterval || "monthly").toLowerCase() === "annual" ? "annual" : "monthly";

  // Server-side plan & price resolution ONLY (never trust client-supplied amountCents/priceCents!)
  const plan = await db
    .prepare(
      `SELECT id, code, name, monthly_price_cents, annual_price_cents, currency,
              paddle_monthly_price_id, paddle_annual_price_id, is_active
       FROM subscription_plans WHERE lower(code) = ? AND is_active = 1 LIMIT 1`,
    )
    .bind(planCode)
    .first();
  if (!plan) throw new GatewayError(404, "NOT_FOUND", "Selected subscription plan was not found.");

  // Block downgrades when active tenant usage exceeds target plan seat/project/KB caps.
  await assertDowngradeAllowed(db, tenant.companyId, plan.code);

  const provider = resolveBillingProvider(env);
  const adapter = getBillingAdapter(provider, env);
  const amountCents = interval === "annual"
    ? (plan.annual_price_cents !== null && plan.annual_price_cents !== undefined
        ? Number(plan.annual_price_cents)
        : Number(plan.monthly_price_cents) * 10)
    : Number(plan.monthly_price_cents);
  const currency = plan.currency || "USD";
  const paddlePriceId = interval === "annual" ? plan.paddle_annual_price_id : plan.paddle_monthly_price_id;
  const sessionToken = `chk_${crypto.randomUUID().replace(/-/g, "")}`;
  const checkout = await adapter.createCheckoutSession({
    sessionToken, companyId: tenant.companyId, planCode: plan.code, interval, amountCents, currency, paddlePriceId,
  });
  const id = await allocateCompanySeq(db, tenant.companyId, "billing_checkout_sessions");
  const ts = nowIso();
  const expiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

  await db
    .prepare(
      `INSERT INTO billing_checkout_sessions
         (company_id, id, session_token, external_session_id, requested_by_user_id, plan_id, billing_interval, provider, status, amount_cents, currency, checkout_url, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?)`,
    )
    .bind(tenant.companyId, id, sessionToken, checkout.externalSessionId, tenant.userId, Number(plan.id), interval, provider, amountCents, currency, checkout.checkoutUrl, ts, expiresAt)
    .run();

  const responsePayload = {
    checkoutSessionId: id,
    sessionToken,
    externalSessionId: checkout.externalSessionId,
    provider,
    planCode: plan.code,
    planName: plan.name,
    billingInterval: interval,
    amountCents,
    currency,
    status: "Pending",
    checkoutUrl: checkout.checkoutUrl,
    sandboxCanCompleteDirectly: adapter.supportsDirectCompletion === true,
  };
  if (idemKey) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO billing_idempotency_keys (company_id, idempotency_key, operation, response_json, created_at)
         VALUES (?, ?, 'checkout_session', ?, ?)`,
      )
      .bind(tenant.companyId, idemKey, JSON.stringify(responsePayload), ts)
      .run();
  }
  return responsePayload;
}

// Helper shared by sandbox complete and checkout.session.completed webhook
async function activateCheckoutSession(db, session, { externalSubscriptionId = null, externalInvoiceId = null, externalPaymentIntentId = null, actorType = "webhook", actorId = "stripe_test", reason = "Checkout completed", ts = nowIso() }) {
  const cid = Number(session.company_id);
  const plan = await db.prepare("SELECT id, code, name FROM subscription_plans WHERE id = ?").bind(Number(session.plan_id)).first();
  if (!plan) throw new GatewayError(409, "PLAN_NOT_ACTIVE", "Referenced plan is no longer active.");
  const periodEnd = addPeriod(ts, session.billing_interval);
  const prevSub = await db.prepare("SELECT plan_id, status FROM tenant_subscriptions WHERE company_id = ?").bind(cid).first();
  const subExtId = externalSubscriptionId || `sub_test_${cid}_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  const invExtId = externalInvoiceId || `in_test_${session.session_token}`;
  const invSeq = await allocateCompanySeq(db, cid, "billing_invoices");
  const invNumber = `INV-${ts.slice(0, 4)}-${String(invSeq).padStart(6, "0")}`;

  const existingInv = await db
    .prepare("SELECT id FROM billing_invoices WHERE company_id = ? AND external_invoice_id = ?")
    .bind(cid, invExtId)
    .first();

  const stmts = [
    db
      .prepare(
        `INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, external_subscription_id, updated_at)
         VALUES (?, ?, 'Active', ?, ?, 0, ?, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           plan_id = excluded.plan_id,
           status = 'Active',
           current_period_start = excluded.current_period_start,
           current_period_end = excluded.current_period_end,
           cancel_at_period_end = 0,
           external_subscription_id = COALESCE(excluded.external_subscription_id, tenant_subscriptions.external_subscription_id),
           updated_at = excluded.updated_at`,
      )
      .bind(cid, Number(plan.id), ts, periodEnd, subExtId, ts),
    db
      .prepare(
        `INSERT INTO tenant_subscription_billing_meta (company_id, billing_interval, price_cents, currency, past_due_since, last_webhook_event_ts, updated_at)
         VALUES (?, ?, ?, ?, NULL, 0, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           billing_interval = excluded.billing_interval,
           price_cents = excluded.price_cents,
           currency = excluded.currency,
           past_due_since = NULL,
           updated_at = excluded.updated_at`,
      )
      .bind(cid, session.billing_interval, Number(session.amount_cents), session.currency, ts),
    db
      .prepare("UPDATE billing_checkout_sessions SET status = 'Completed', completed_at = ? WHERE company_id = ? AND id = ?")
      .bind(ts, cid, Number(session.id)),
    db
      .prepare(
        `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
         VALUES (?, 'active', 'subscription_active', 1, NULL, 1, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           state = 'active',
           state_reason = 'subscription_active',
           suspended_at = NULL,
           version = tenant_lifecycle.version + 1,
           updated_at = excluded.updated_at`,
      )
      .bind(cid, ts),
    db.prepare("UPDATE companies SET status = 'Active', updated_at = ? WHERE id = ?").bind(ts, cid),
    db
      .prepare(
        `INSERT INTO subscription_events (company_id, event_type, from_plan_id, to_plan_id, status_after, actor_type, actor_id, reason, created_at)
         VALUES (?, ?, ?, ?, 'Active', ?, ?, ?, ?)`,
      )
      .bind(cid, prevSub ? "PlanChanged" : "Assigned", prevSub ? Number(prevSub.plan_id) : null, Number(plan.id), actorType, String(actorId), reason, ts),
  ];

  let invoiceId = existingInv ? Number(existingInv.id) : null;
  if (!existingInv) {
    invoiceId = invSeq;
    stmts.push(
      db
        .prepare(
          `INSERT INTO billing_invoices (company_id, id, external_invoice_id, amount_cents, currency, status, issued_at, paid_at)
           VALUES (?, ?, ?, ?, ?, 'Paid', ?, ?)`,
        )
        .bind(cid, invoiceId, invExtId, Number(session.amount_cents), session.currency, ts, ts),
      db
        .prepare(
          `INSERT INTO billing_invoice_extras (company_id, invoice_id, invoice_number, subscription_company_id, external_payment_intent_id, refunded_cents, billing_interval, plan_code, period_start, period_end)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        )
        .bind(cid, invoiceId, invNumber, cid, externalPaymentIntentId, session.billing_interval, plan.code, ts, periodEnd),
    );
  }
  await db.batch(stmts);
  return { planCode: plan.code, status: "Active", invoiceId, invoiceNumber: invNumber };
}

// ── Route 5: POST /api/billing/checkout-session/:token/complete ──────────
export async function completeSandboxCheckout(db, tenant, sessionToken, env = {}, correlationId = "") {
  requireBillingAdmin(tenant);
  const provider = resolveBillingProvider(env);
  if (provider !== "sandbox" || env?.ALLOW_SANDBOX_CHECKOUT !== "true") {
    throw new GatewayError(
      403,
      "DIRECT_COMPLETION_DISABLED",
      "Direct checkout completion is disabled outside sandbox mode; subscription activation requires a verified webhook.",
    );
  }
  const session = await db
    .prepare("SELECT * FROM billing_checkout_sessions WHERE company_id = ? AND session_token = ?")
    .bind(tenant.companyId, sessionToken)
    .first();
  if (!session) throw new GatewayError(404, "NOT_FOUND", "Checkout session not found.");
  if (session.status === "Completed") return { message: "Checkout session already completed.", status: "Completed" };
  if (session.expires_at <= nowIso()) throw new GatewayError(400, "VALIDATION_ERROR", "Checkout session has expired.");

  const res = await activateCheckoutSession(db, session, {
    actorType: "tenant_admin",
    actorId: tenant.userId,
    reason: "Sandbox direct checkout completion",
  });
  await writeTenantAudit(db, tenant.companyId, tenant.userId, "UPGRADE", "TenantSubscription", tenant.companyId, res, correlationId);
  return { message: `Subscription upgraded to ${res.planCode}.`, ...res };
}

// ── Route 6: POST /api/billing/cancel ────────────────────────────────────
export async function cancelSubscription(db, tenant, body = {}, env = {}, correlationId = "") {
  requireBillingAdmin(tenant);
  const sub = await db.prepare("SELECT plan_id, status, external_subscription_id FROM tenant_subscriptions WHERE company_id = ?").bind(tenant.companyId).first();
  if (!sub) throw new GatewayError(404, "NOT_FOUND", "No subscription found.");
  const immediate = body?.immediate === true;
  const ts = nowIso();
  const nextStatus = immediate ? "Canceled" : sub.status;
  const nextCancelAtPeriodEnd = immediate ? 0 : 1;
  const nextLifecycle = immediate ? "suspended" : "cancellation_pending";

  const stmts = [
    db
      .prepare("UPDATE tenant_subscriptions SET status = ?, cancel_at_period_end = ?, updated_at = ? WHERE company_id = ?")
      .bind(nextStatus, nextCancelAtPeriodEnd, ts, tenant.companyId),
    db
      .prepare(
        `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
         VALUES (?, ?, ?, 1, ?, 1, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           state = excluded.state,
           state_reason = excluded.state_reason,
           suspended_at = COALESCE(excluded.suspended_at, tenant_lifecycle.suspended_at),
           version = tenant_lifecycle.version + 1,
           updated_at = excluded.updated_at`,
      )
      .bind(tenant.companyId, nextLifecycle, immediate ? "cancelled_immediately" : "cancel_at_period_end", immediate ? ts : null, ts),
    db
      .prepare(
        `INSERT INTO subscription_events (company_id, event_type, from_plan_id, to_plan_id, status_after, actor_type, actor_id, reason, created_at)
         VALUES (?, 'StatusChanged', ?, ?, ?, 'tenant_admin', ?, ?, ?)`,
      )
      .bind(tenant.companyId, Number(sub.plan_id), Number(sub.plan_id), nextStatus, String(tenant.userId), immediate ? "Immediate cancellation" : "Scheduled cancel at period end", ts),
  ];
  await db.batch(stmts);
  await writeTenantAudit(db, tenant.companyId, tenant.userId, "CANCEL", "TenantSubscription", tenant.companyId, { immediate, status: nextStatus }, correlationId);
  return {
    message: immediate ? "Subscription cancelled immediately." : "Subscription scheduled to cancel at period end.",
    status: nextStatus,
    cancelAtPeriodEnd: nextCancelAtPeriodEnd === 1,
    lifecycleState: nextLifecycle,
    providerMode: resolveBillingProvider(env),
    checkoutEnabled: resolveBillingProvider(env) !== "disabled",
    pricingStatus: resolveBillingProvider(env) === "disabled"
      ? "DISABLED_ZERO_BUDGET"
      : resolveBillingProvider(env) === "paddle_sandbox"
        ? "PADDLE_SANDBOX"
        : resolveBillingProvider(env) === "paddle_live"
          ? "PADDLE_LIVE"
          : "TEST_ADAPTER_LOCAL",
  };
}

// ── Route 7: POST /api/billing/reactivate ────────────────────────────────
export async function reactivateSubscription(db, tenant, correlationId = "") {
  requireBillingAdmin(tenant);
  const sub = await db.prepare("SELECT plan_id, status FROM tenant_subscriptions WHERE company_id = ?").bind(tenant.companyId).first();
  if (!sub) throw new GatewayError(404, "NOT_FOUND", "No subscription found.");
  const ts = nowIso();
  const nextStatus = sub.status === "Canceled" ? "Active" : sub.status;
  await db.batch([
    db.prepare("UPDATE tenant_subscriptions SET status = ?, cancel_at_period_end = 0, updated_at = ? WHERE company_id = ?").bind(nextStatus, ts, tenant.companyId),
    db
      .prepare(
        `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
         VALUES (?, 'active', 'reactivated', 1, NULL, 1, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           state = 'active',
           state_reason = 'reactivated',
           suspended_at = NULL,
           version = tenant_lifecycle.version + 1,
           updated_at = excluded.updated_at`,
      )
      .bind(tenant.companyId, ts),
    db.prepare("UPDATE companies SET status = 'Active', updated_at = ? WHERE id = ?").bind(ts, tenant.companyId),
    db
      .prepare(
        `INSERT INTO subscription_events (company_id, event_type, from_plan_id, to_plan_id, status_after, actor_type, actor_id, reason, created_at)
         VALUES (?, 'StatusChanged', ?, ?, ?, 'tenant_admin', ?, 'Reactivated auto-renewal', ?)`,
      )
      .bind(tenant.companyId, Number(sub.plan_id), Number(sub.plan_id), nextStatus, String(tenant.userId), ts),
  ]);
  await writeTenantAudit(db, tenant.companyId, tenant.userId, "REACTIVATE", "TenantSubscription", tenant.companyId, { status: nextStatus }, correlationId);
  return { message: "Subscription auto-renewal reactivated.", status: nextStatus, cancelAtPeriodEnd: false, lifecycleState: "active" };
}

// ── Route 8: POST /api/billing/invoices/:invoiceId/refund ────────────────
export async function refundInvoice(db, tenant, invoiceId, body = {}, env = {}, correlationId = "", idempotencyKey = null) {
  requireBillingAdmin(tenant);
  const cid = tenant.companyId;
  const idemKey = typeof idempotencyKey === "string" ? idempotencyKey.trim().slice(0, 128) : "";
  if (idemKey) {
    const cached = await db
      .prepare("SELECT response_json FROM billing_idempotency_keys WHERE company_id = ? AND idempotency_key = ?")
      .bind(cid, idemKey)
      .first();
    if (cached) return { ...JSON.parse(cached.response_json), idempotentReplay: true };
  }
  const inv = await db
    .prepare(
      `SELECT bi.id, bi.external_invoice_id, bi.amount_cents, bi.currency, bi.status,
              be.invoice_number, be.external_payment_intent_id, COALESCE(be.refunded_cents, 0) AS refunded_cents
       FROM billing_invoices bi
       LEFT JOIN billing_invoice_extras be ON be.company_id = bi.company_id AND be.invoice_id = bi.id
       WHERE bi.company_id = ? AND bi.id = ?`,
    )
    .bind(cid, Number(invoiceId))
    .first();
  if (!inv) throw new GatewayError(404, "NOT_FOUND", "Invoice not found.");

  const totalAmount = Number(inv.amount_cents);
  const alreadyRefunded = Number(inv.refunded_cents || 0);
  const refundable = totalAmount - alreadyRefunded;
  if (refundable <= 0 || inv.status === "Void") {
    throw new GatewayError(409, "ALREADY_REFUNDED", "Invoice has already been fully refunded.");
  }
  const requested = body?.amountCents !== undefined && body?.amountCents !== null ? Math.trunc(Number(body.amountCents)) : refundable;
  if (!Number.isInteger(requested) || requested <= 0 || requested > refundable) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Refund amount must be between 1 and ${refundable} cents.`);
  }

  const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 300) : "Admin requested refund";
  const provider = resolveBillingProvider(env);
  const adapter = getBillingAdapter(provider, env);
  const refundRes = await adapter.refundPayment({
    paymentRef: inv.external_payment_intent_id || inv.external_invoice_id,
    amountCents: requested,
    currency: inv.currency,
    idempotencyKey: `tt-ref-${cid}-${inv.id}-${alreadyRefunded + requested}`,
    reason,
  });

  const refundId = await allocateCompanySeq(db, cid, "billing_refunds");
  const newTotalRefunded = alreadyRefunded + requested;
  const isFull = newTotalRefunded >= totalAmount;
  const ts = nowIso();

  await db.batch([
    db
      .prepare(
        `INSERT INTO billing_refunds (company_id, id, invoice_id, provider, external_refund_id, amount_cents, currency, status, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(cid, refundId, Number(inv.id), adapter.providerCode, refundRes.externalRefundId, requested, inv.currency, refundRes.status, reason, ts),
    db
      .prepare(
        `INSERT INTO billing_invoice_extras (company_id, invoice_id, invoice_number, refunded_cents, refunded_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (company_id, invoice_id) DO UPDATE SET
           refunded_cents = excluded.refunded_cents,
           refunded_at = excluded.refunded_at`,
      )
      .bind(cid, Number(inv.id), inv.invoice_number || `INV-${inv.id}`, newTotalRefunded, ts),
    db
      .prepare("UPDATE billing_invoices SET status = ? WHERE company_id = ? AND id = ?")
      .bind(isFull ? "Void" : "Paid", cid, Number(inv.id)),
  ]);
  await writeTenantAudit(db, cid, tenant.userId, "REFUND", "BillingInvoice", inv.id, { requested, newTotalRefunded, externalRefundId: refundRes.externalRefundId }, correlationId);

  const responsePayload = {
    message: "Refund processed.",
    invoiceId: Number(inv.id),
    invoiceNumber: inv.invoice_number || `INV-${inv.id}`,
    status: isFull ? "Refunded" : "PartiallyRefunded",
    refundAmountCents: requested,
    refundedCents: newTotalRefunded,
    externalRefundId: refundRes.externalRefundId,
  };
  if (idemKey) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO billing_idempotency_keys (company_id, idempotency_key, operation, response_json, created_at)
         VALUES (?, ?, 'refund_invoice', ?, ?)`,
      )
      .bind(cid, idemKey, JSON.stringify(responsePayload), ts)
      .run();
  }
  return responsePayload;
}

// ── Route 9: POST /api/billing/webhooks & /api/billing/webhooks/paddle ───
async function resolveWebhookTargetCompany(db, data, obj) {
  let resolved = null;
  const customData = obj?.custom_data || {};
  const sessionToken = customData?.sessionToken || obj?.metadata?.sessionToken || obj?.client_reference_id || data?.sessionToken || null;
  const extSessionId = (obj?.id?.startsWith?.("cs_") || obj?.id?.startsWith?.("txn_")) ? obj.id : data?.externalSessionId || null;
  const extSubId =
    (typeof obj?.subscription_id === "string" ? obj.subscription_id : null) ||
    (typeof obj?.subscription === "string" ? obj.subscription : null) ||
    (obj?.id?.startsWith?.("sub_") ? obj.id : null) ||
    data?.externalSubscriptionId ||
    null;
  const extCusId =
    (typeof obj?.customer_id === "string" ? obj.customer_id : null) ||
    (typeof obj?.customer === "string" ? obj.customer : null) ||
    (obj?.id?.startsWith?.("ctm_") ? obj.id : null) ||
    data?.externalCustomerId ||
    null;
  const extPiId =
    (typeof obj?.transaction_id === "string" ? obj.transaction_id : null) ||
    (typeof obj?.payment_intent === "string" ? obj.payment_intent : null) ||
    data?.externalPaymentIntentId ||
    null;
  const extInvId =
    (obj?.id?.startsWith?.("in_") || obj?.id?.startsWith?.("txn_") ? obj.id : null) ||
    (typeof obj?.invoice === "string" ? obj.invoice : null) ||
    data?.externalInvoiceId ||
    null;

  if (sessionToken) {
    const s = await db.prepare("SELECT company_id FROM billing_checkout_sessions WHERE session_token = ?").bind(String(sessionToken)).first();
    if (s) resolved = Number(s.company_id);
  }
  if (!resolved && extSessionId) {
    const s = await db.prepare("SELECT company_id FROM billing_checkout_sessions WHERE external_session_id = ?").bind(String(extSessionId)).first();
    if (s) resolved = Number(s.company_id);
  }
  if (!resolved && extSubId) {
    const s = await db.prepare("SELECT company_id FROM tenant_subscriptions WHERE external_subscription_id = ?").bind(String(extSubId)).first();
    if (s) resolved = Number(s.company_id);
  }
  if (!resolved && extCusId) {
    const c = await db.prepare("SELECT company_id FROM billing_customers WHERE external_customer_id = ?").bind(String(extCusId)).first();
    if (c) resolved = Number(c.company_id);
  }
  if (!resolved && extPiId) {
    const i = await db.prepare("SELECT company_id FROM billing_invoice_extras WHERE external_payment_intent_id = ?").bind(String(extPiId)).first();
    if (i) resolved = Number(i.company_id);
  }
  if (!resolved && extInvId) {
    const i = await db.prepare("SELECT company_id FROM billing_invoices WHERE external_invoice_id = ?").bind(String(extInvId)).first();
    if (i) resolved = Number(i.company_id);
  }

  const untrustedCompany = customData?.companyId ?? obj?.metadata?.companyId ?? data?.companyId ?? null;
  if (resolved !== null && untrustedCompany !== null && Number(untrustedCompany) !== resolved) {
    throw new GatewayError(403, "CROSS_TENANT_WEBHOOK_MISMATCH", "Webhook target companyId does not match authoritative record.");
  }
  return { companyId: resolved, sessionToken, extSessionId, extSubId, extCusId, extPiId, extInvId, customData };
}

function parseWebhookTimestampSec(payload, fallbackSec) {
  if (typeof payload?.occurred_at === "string") {
    const ms = Date.parse(payload.occurred_at);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  if (Number.isFinite(Number(payload?.created))) return Math.trunc(Number(payload.created));
  return fallbackSec;
}

async function resolvePlanFromPaddleData(db, obj) {
  const firstPriceId = obj?.items?.[0]?.price?.id || obj?.items?.[0]?.price_id || null;
  if (firstPriceId) {
    const byPrice = await db
      .prepare(
        `SELECT id, code, name, monthly_price_cents, annual_price_cents, currency
         FROM subscription_plans
         WHERE paddle_monthly_price_id = ? OR paddle_annual_price_id = ?
         LIMIT 1`,
      )
      .bind(String(firstPriceId), String(firstPriceId))
      .first();
    if (byPrice) return byPrice;
  }
  const code = typeof obj?.custom_data?.planCode === "string" ? obj.custom_data.planCode.trim().toLowerCase() : "";
  if (code) {
    return await db
      .prepare("SELECT id, code, name, monthly_price_cents, annual_price_cents, currency FROM subscription_plans WHERE lower(code) = ? LIMIT 1")
      .bind(code)
      .first();
  }
  return null;
}

async function enqueueLifecycleEmailAndNotif(db, companyId, milestoneKey, notificationType, title, message, ts, metadata = {}) {
  const cid = Number(companyId);
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO billing_lifecycle_notifications
         (company_id, milestone_key, notification_type, scheduled_for, sent_at, channel, metadata_json)
       VALUES (?, ?, ?, ?, ?, 'in_app_and_email', ?)`,
    )
    .bind(cid, milestoneKey, notificationType, ts, ts, JSON.stringify(metadata))
    .run();
  if (!res?.meta?.changes) return false;

  const admins = await db
    .prepare("SELECT id, email FROM users WHERE company_id = ? AND is_active = 1 AND role_code IN (4, 5) ORDER BY role_code DESC, id ASC LIMIT 5")
    .bind(cid)
    .all();
  for (const admin of admins.results || []) {
    const seq = await allocateCompanySeq(db, cid, "notifications");
    const maxRow = await db.prepare("SELECT COALESCE(MAX(id), 0) AS mx FROM notifications WHERE company_id = ?").bind(cid).first();
    const nid = Math.max(seq, Number(maxRow?.mx || 0) + 1);
    await db
      .prepare(
        `INSERT INTO notifications (company_id, id, user_id, notification_type, title, message, is_read, sent_at)
         VALUES (?, ?, ?, 'billing', ?, ?, 0, ?)`,
      )
      .bind(cid, nid, Number(admin.id), title, message, ts)
      .run();
  }

  const cus = await db.prepare("SELECT billing_email FROM billing_customers WHERE company_id = ?").bind(cid).first();
  const recipient = cus?.billing_email || admins.results?.[0]?.email || null;
  if (recipient) {
    const logId = await allocateCompanySeq(db, cid, "email_delivery_log");
    await db
      .prepare(
        `INSERT OR IGNORE INTO email_delivery_log (company_id, id, idempotency_key, recipient_email, subject, provider, status, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'outbox', 'Queued', 0, ?, ?)`,
      )
      .bind(cid, logId, `lifecycle:${cid}:${milestoneKey}`, recipient, title, ts, ts)
      .run();
  }
  return true;
}

export async function handleBillingWebhook({ request, db, env = {}, correlationId = "" }) {
  const provider = resolveBillingProvider(env);
  if (provider === "disabled") {
    throw new GatewayError(503, "BILLING_DISABLED", "Billing webhooks are disabled while BILLING_PROVIDER=disabled.");
  }
  const isPaddle = provider === "paddle_sandbox" || provider === "paddle_live" || Boolean(request.headers.get("paddle-signature"));
  const secret = isPaddle
    ? (env?.PADDLE_WEBHOOK_SECRET || env?.BILLING_WEBHOOK_SECRET || "")
    : (env?.STRIPE_WEBHOOK_SECRET || env?.BILLING_WEBHOOK_SECRET || "");
  if (!secret || new TextEncoder().encode(secret).byteLength < 16) {
    throw new GatewayError(503, "WEBHOOK_NOT_CONFIGURED", "Billing webhook secret is not configured.");
  }

  const rawBytes = await readBoundedBody(request, MAX_WEBHOOK_BYTES);
  const rawBody = new TextDecoder().decode(rawBytes);
  if (!rawBody.trim()) throw new GatewayError(400, "VALIDATION_ERROR", "Empty webhook body.");

  const paddleHeader = request.headers.get("paddle-signature");
  const stripeHeader = request.headers.get("stripe-signature");
  const sandboxSig = request.headers.get("x-tasktune-webhook-signature");
  const nowSec = typeof env?.__WEBHOOK_NOW_SEC === "number" ? env.__WEBHOOK_NOW_SEC : nowUnixSec();

  if (paddleHeader) {
    const check = await verifyPaddleSignature(rawBody, secret, paddleHeader, { nowSec });
    if (!check.ok) {
      throw new GatewayError(401, "INVALID_WEBHOOK_SIGNATURE", `Invalid Paddle signature (${check.reason}).`);
    }
  } else if (stripeHeader && !provider.startsWith("paddle_")) {
    const check = await verifyStripeSignature(rawBody, secret, stripeHeader, { nowSec });
    if (!check.ok) {
      throw new GatewayError(401, "INVALID_WEBHOOK_SIGNATURE", `Invalid Stripe signature (${check.reason}).`);
    }
  } else if (sandboxSig && provider === "sandbox") {
    const expected = await hmacSha256Hex(secret, rawBody);
    const enc = new TextEncoder();
    if (!/^[a-f0-9]{64}$/i.test(sandboxSig) || !constantTimeEqualBytes(enc.encode(expected), enc.encode(sandboxSig.toLowerCase()))) {
      throw new GatewayError(401, "INVALID_WEBHOOK_SIGNATURE", "Invalid sandbox webhook signature.");
    }
  } else {
    throw new GatewayError(401, "INVALID_WEBHOOK_SIGNATURE", "Missing valid webhook signature header.");
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new GatewayError(400, "VALIDATION_ERROR", "Malformed webhook JSON.");
  }

  const eventId = String(payload?.event_id || payload?.id || payload?.eventId || "").trim();
  const eventType = String(payload?.event_type || payload?.type || payload?.eventType || "").trim();
  if (!eventId || !eventType) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Webhook event id and type are required.");
  }
  const eventTimestamp = parseWebhookTimestampSec(payload, nowSec);
  const payloadSha = await sha256Hex(rawBody);
  const sanitized = scrubBillingPayload(rawBody);

  // Deduplication check
  const existing = await db
    .prepare("SELECT id, status FROM billing_webhook_events WHERE provider = ? AND provider_event_id = ?")
    .bind(provider, eventId)
    .first();
  if (existing && (existing.status === "Processed" || existing.status === "IgnoredOutOfOrder")) {
    return jsonResponse({ received: true, deduplicated: true, eventId }, 200, correlationId);
  }

  const ts = nowIso();
  const obj = payload?.data?.object || payload?.data || {};
  const refs = await resolveWebhookTargetCompany(db, payload, obj);
  if (!refs.companyId) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO billing_webhook_events (provider, provider_event_id, event_type, company_id, event_timestamp, payload_sha256, sanitized_payload_json, status, error_message, received_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, 'Failed', 'Unresolved tenant reference', ?)`,
      )
      .bind(provider, eventId, eventType, eventTimestamp, payloadSha, sanitized, ts)
      .run();
    throw new GatewayError(400, "TENANT_UNRESOLVED", "Unable to resolve authoritative tenant for webhook event.");
  }

  const cid = refs.companyId;
  if (!existing) {
    await db
      .prepare(
        `INSERT INTO billing_webhook_events (provider, provider_event_id, event_type, company_id, event_timestamp, payload_sha256, sanitized_payload_json, status, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Processing', ?)`,
      )
      .bind(provider, eventId, eventType, cid, eventTimestamp, payloadSha, sanitized, ts)
      .run();
  }

  // Monotonic event ordering guard (prevents stale out-of-order events from regressing state)
  const meta = await db.prepare("SELECT last_webhook_event_ts FROM tenant_subscription_billing_meta WHERE company_id = ?").bind(cid).first();
  const lastTs = Number(meta?.last_webhook_event_ts || 0);
  const bypassOrder = ["checkout.session.completed", "transaction.completed", "charge.refunded", "adjustment.created", "adjustment.updated"];
  if (lastTs > 0 && eventTimestamp < lastTs && !bypassOrder.includes(eventType)) {
    await db
      .prepare("UPDATE billing_webhook_events SET status = 'IgnoredOutOfOrder', processed_at = ? WHERE provider = ? AND provider_event_id = ?")
      .bind(ts, provider, eventId)
      .run();
    return jsonResponse({ received: true, ignoredOutOfOrder: true, eventId }, 200, correlationId);
  }

  if (eventType === "checkout.session.completed") {
    const session = refs.sessionToken
      ? await db.prepare("SELECT * FROM billing_checkout_sessions WHERE session_token = ?").bind(String(refs.sessionToken)).first()
      : await db.prepare("SELECT * FROM billing_checkout_sessions WHERE external_session_id = ?").bind(String(refs.extSessionId)).first();
    if (!session) throw new GatewayError(404, "NOT_FOUND", "Checkout session not found.");
    await activateCheckoutSession(db, session, {
      externalSubscriptionId: refs.extSubId,
      externalInvoiceId: refs.extInvId || `in_wh_${eventId}`,
      externalPaymentIntentId: refs.extPiId,
      actorType: "webhook",
      actorId: eventId,
      reason: `Webhook checkout.session.completed (${eventId})`,
      ts,
    });
  } else if (eventType === "transaction.completed" || eventType === "subscription.activated") {
    const session = refs.sessionToken
      ? await db.prepare("SELECT * FROM billing_checkout_sessions WHERE session_token = ? AND status = 'Pending'").bind(String(refs.sessionToken)).first()
      : (refs.extSessionId
          ? await db.prepare("SELECT * FROM billing_checkout_sessions WHERE external_session_id = ? AND status = 'Pending'").bind(String(refs.extSessionId)).first()
          : null);
    if (session) {
      await activateCheckoutSession(db, session, {
        externalSubscriptionId: refs.extSubId,
        externalInvoiceId: refs.extInvId || obj?.id || `txn_wh_${eventId}`,
        externalPaymentIntentId: refs.extPiId || obj?.id || null,
        actorType: "webhook",
        actorId: eventId,
        reason: `Paddle webhook ${eventType} (${eventId})`,
        ts,
      });
    } else {
      const sub = await db
        .prepare("SELECT ts.plan_id, sp.code AS plan_code FROM tenant_subscriptions ts JOIN subscription_plans sp ON sp.id = ts.plan_id WHERE ts.company_id = ?")
        .bind(cid)
        .first();
      const targetPlan = (await resolvePlanFromPaddleData(db, obj)) || sub;
      if (!targetPlan) throw new GatewayError(409, "NO_SUBSCRIPTION", "Tenant subscription not found for transaction.completed.");
      const m = await db.prepare("SELECT billing_interval, price_cents, currency FROM tenant_subscription_billing_meta WHERE company_id = ?").bind(cid).first();
      const interval = obj?.billing_cycle?.interval === "year" || refs.customData?.billingInterval === "annual"
        ? "annual"
        : (m?.billing_interval || "monthly");
      const nextEnd = obj?.billing_period?.ends_at || addPeriod(ts, interval);
      const invExtId = refs.extInvId || obj?.id || `txn_rn_${eventId}`;
      const existingInv = await db.prepare("SELECT id FROM billing_invoices WHERE company_id = ? AND external_invoice_id = ?").bind(cid, invExtId).first();
      const stmts = [
        db
          .prepare(
            `INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, external_subscription_id, external_customer_id, updated_at)
             VALUES (?, ?, 'Active', ?, ?, 0, ?, ?, ?)
             ON CONFLICT (company_id) DO UPDATE SET
               plan_id = excluded.plan_id,
               status = 'Active',
               current_period_start = excluded.current_period_start,
               current_period_end = excluded.current_period_end,
               cancel_at_period_end = 0,
               external_subscription_id = COALESCE(excluded.external_subscription_id, tenant_subscriptions.external_subscription_id),
               external_customer_id = COALESCE(excluded.external_customer_id, tenant_subscriptions.external_customer_id),
               updated_at = excluded.updated_at`,
          )
          .bind(cid, Number(targetPlan.id ?? targetPlan.plan_id), ts, nextEnd, refs.extSubId, refs.extCusId, ts),
        db
          .prepare(
            `INSERT INTO tenant_subscription_billing_meta (company_id, billing_interval, price_cents, currency, past_due_since, last_webhook_event_ts, updated_at)
             VALUES (?, ?, ?, ?, NULL, ?, ?)
             ON CONFLICT (company_id) DO UPDATE SET
               billing_interval = excluded.billing_interval,
               past_due_since = NULL,
               last_webhook_event_ts = MAX(tenant_subscription_billing_meta.last_webhook_event_ts, excluded.last_webhook_event_ts),
               updated_at = excluded.updated_at`,
          )
          .bind(cid, interval, Number(m?.price_cents || 0), obj?.currency_code || m?.currency || "USD", eventTimestamp, ts),
        db
          .prepare(
            `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
             VALUES (?, 'active', 'subscription_active', 1, NULL, 1, ?)
             ON CONFLICT (company_id) DO UPDATE SET state = 'active', state_reason = 'subscription_active', suspended_at = NULL, version = tenant_lifecycle.version + 1, updated_at = excluded.updated_at`,
          )
          .bind(cid, ts),
        db.prepare("UPDATE companies SET status = 'Active', updated_at = ? WHERE id = ?").bind(ts, cid),
      ];
      if (!existingInv && eventType === "transaction.completed") {
        const invSeq = await allocateCompanySeq(db, cid, "billing_invoices");
        const rawTotal = obj?.details?.totals?.total ?? obj?.totals?.total ?? m?.price_cents ?? 0;
        const amountCents = Math.max(0, Math.trunc(Number(rawTotal) || 0));
        const currency = obj?.currency_code || obj?.details?.totals?.currency_code || m?.currency || "USD";
        stmts.push(
          db
            .prepare("INSERT INTO billing_invoices (company_id, id, external_invoice_id, amount_cents, currency, status, issued_at, paid_at) VALUES (?, ?, ?, ?, ?, 'Paid', ?, ?)")
            .bind(cid, invSeq, invExtId, amountCents, currency, ts, ts),
          db
            .prepare("INSERT INTO billing_invoice_extras (company_id, invoice_id, invoice_number, subscription_company_id, external_payment_intent_id, refunded_cents, billing_interval, plan_code, period_start, period_end) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)")
            .bind(cid, invSeq, `INV-PD-${String(invSeq).padStart(6, "0")}`, cid, refs.extPiId || obj?.id || null, interval, targetPlan.code || targetPlan.plan_code || "default", ts, nextEnd),
        );
      }
      await db.batch(stmts);
    }
  } else if (eventType === "subscription.created" || eventType === "subscription.updated") {
    const resolvedPlan = await resolvePlanFromPaddleData(db, obj);
    const subStatusMap = { trialing: "Trial", active: "Active", past_due: "PastDue", paused: "Suspended", canceled: "Canceled" };
    const lifecycleMap = { trialing: "trialing", active: "active", past_due: "past_due", paused: "suspended", canceled: "suspended" };
    const rawState = String(obj?.status || "active").toLowerCase();
    const cancelScheduled = obj?.scheduled_change?.action === "cancel";
    const nextSubStatus = subStatusMap[rawState] || "Active";
    const nextLifecycle = cancelScheduled && rawState === "active" ? "cancellation_pending" : (lifecycleMap[rawState] || "active");
    const periodStart = obj?.current_billing_period?.starts_at || ts;
    const periodEnd = obj?.current_billing_period?.ends_at || addPeriod(ts, "monthly");
    const currentSub = await db.prepare("SELECT plan_id FROM tenant_subscriptions WHERE company_id = ?").bind(cid).first();
    const planId = resolvedPlan ? Number(resolvedPlan.id) : Number(currentSub?.plan_id || 102);
    await db.batch([
      db
        .prepare(
          `INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, external_subscription_id, external_customer_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (company_id) DO UPDATE SET
             plan_id = excluded.plan_id,
             status = excluded.status,
             current_period_start = excluded.current_period_start,
             current_period_end = excluded.current_period_end,
             cancel_at_period_end = excluded.cancel_at_period_end,
             external_subscription_id = COALESCE(excluded.external_subscription_id, tenant_subscriptions.external_subscription_id),
             external_customer_id = COALESCE(excluded.external_customer_id, tenant_subscriptions.external_customer_id),
             updated_at = excluded.updated_at`,
        )
        .bind(cid, planId, nextSubStatus, periodStart, periodEnd, cancelScheduled ? 1 : 0, refs.extSubId, refs.extCusId, ts),
      db
        .prepare(
          `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
           VALUES (?, ?, ?, 1, ?, 1, ?)
           ON CONFLICT (company_id) DO UPDATE SET
             state = excluded.state,
             state_reason = excluded.state_reason,
             suspended_at = CASE WHEN excluded.state = 'suspended' THEN COALESCE(tenant_lifecycle.suspended_at, excluded.suspended_at) ELSE NULL END,
             version = tenant_lifecycle.version + 1,
             updated_at = excluded.updated_at`,
        )
        .bind(cid, nextLifecycle, nextLifecycle === "suspended" ? "subscription_canceled" : (cancelScheduled ? "cancel_at_period_end" : `subscription_${rawState}`), nextLifecycle === "suspended" ? ts : null, ts),
      db
        .prepare("UPDATE companies SET status = ?, updated_at = ? WHERE id = ?")
        .bind(nextLifecycle === "suspended" ? "Suspended" : "Active", ts, cid),
    ]);
  } else if (eventType === "checkout.session.expired") {
    if (refs.sessionToken) {
      await db.prepare("UPDATE billing_checkout_sessions SET status = 'Expired' WHERE company_id = ? AND session_token = ? AND status = 'Pending'").bind(cid, String(refs.sessionToken)).run();
    } else if (refs.extSessionId) {
      await db.prepare("UPDATE billing_checkout_sessions SET status = 'Expired' WHERE company_id = ? AND external_session_id = ? AND status = 'Pending'").bind(cid, String(refs.extSessionId)).run();
    }
  } else if (eventType === "invoice.paid") {
    const sub = await db
      .prepare("SELECT ts.plan_id, sp.code AS plan_code FROM tenant_subscriptions ts JOIN subscription_plans sp ON sp.id = ts.plan_id WHERE ts.company_id = ?")
      .bind(cid)
      .first();
    if (!sub) throw new GatewayError(409, "NO_SUBSCRIPTION", "Tenant subscription not found for invoice.paid.");
    const m = await db.prepare("SELECT billing_interval, price_cents, currency FROM tenant_subscription_billing_meta WHERE company_id = ?").bind(cid).first();
    const interval = m?.billing_interval || "monthly";
    const nextEnd = addPeriod(ts, interval);
    const invExtId = refs.extInvId || `in_rn_${eventId}`;
    const existingInv = await db.prepare("SELECT id FROM billing_invoices WHERE company_id = ? AND external_invoice_id = ?").bind(cid, invExtId).first();
    const stmts = [
      db.prepare("UPDATE tenant_subscriptions SET status = 'Active', current_period_end = ?, updated_at = ? WHERE company_id = ?").bind(nextEnd, ts, cid),
      db
        .prepare(
          `INSERT INTO tenant_subscription_billing_meta (company_id, billing_interval, price_cents, currency, past_due_since, last_webhook_event_ts, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?)
           ON CONFLICT (company_id) DO UPDATE SET past_due_since = NULL, last_webhook_event_ts = MAX(tenant_subscription_billing_meta.last_webhook_event_ts, excluded.last_webhook_event_ts), updated_at = excluded.updated_at`,
        )
        .bind(cid, interval, Number(m?.price_cents || 0), m?.currency || "USD", eventTimestamp, ts),
      db
        .prepare(
          `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
           VALUES (?, 'active', 'invoice_paid', 1, NULL, 1, ?)
           ON CONFLICT (company_id) DO UPDATE SET state = 'active', state_reason = 'invoice_paid', suspended_at = NULL, version = tenant_lifecycle.version + 1, updated_at = excluded.updated_at`,
        )
        .bind(cid, ts),
      db.prepare("UPDATE companies SET status = 'Active', updated_at = ? WHERE id = ?").bind(ts, cid),
    ];
    if (!existingInv) {
      const invSeq = await allocateCompanySeq(db, cid, "billing_invoices");
      const amountCents = Number(obj?.amount_paid ?? obj?.amountCents ?? m?.price_cents ?? 0);
      stmts.push(
        db
          .prepare("INSERT INTO billing_invoices (company_id, id, external_invoice_id, amount_cents, currency, status, issued_at, paid_at) VALUES (?, ?, ?, ?, ?, 'Paid', ?, ?)")
          .bind(cid, invSeq, invExtId, amountCents, m?.currency || "USD", ts, ts),
        db
          .prepare("INSERT INTO billing_invoice_extras (company_id, invoice_id, invoice_number, subscription_company_id, external_payment_intent_id, refunded_cents, billing_interval, plan_code, period_start, period_end) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)")
          .bind(cid, invSeq, `INV-RN-${String(invSeq).padStart(6, "0")}`, cid, refs.extPiId, interval, sub.plan_code, ts, nextEnd),
      );
    }
    await db.batch(stmts);
  } else if (eventType === "invoice.payment_failed" || eventType === "charge.dispute.created" || eventType === "transaction.payment_failed" || eventType === "subscription.past_due") {
    const m = await db.prepare("SELECT billing_interval, price_cents, currency FROM tenant_subscription_billing_meta WHERE company_id = ?").bind(cid).first();
    const stmts = [
      db.prepare("UPDATE tenant_subscriptions SET status = 'PastDue', updated_at = ? WHERE company_id = ?").bind(ts, cid),
      db
        .prepare(
          `INSERT INTO tenant_subscription_billing_meta (company_id, billing_interval, price_cents, currency, past_due_since, last_webhook_event_ts, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (company_id) DO UPDATE SET
             past_due_since = COALESCE(tenant_subscription_billing_meta.past_due_since, excluded.past_due_since),
             last_webhook_event_ts = MAX(tenant_subscription_billing_meta.last_webhook_event_ts, excluded.last_webhook_event_ts),
             updated_at = excluded.updated_at`,
        )
        .bind(cid, m?.billing_interval || "monthly", Number(m?.price_cents || 0), m?.currency || "USD", ts, eventTimestamp, ts),
      db
        .prepare(
          `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, updated_at)
           VALUES (?, 'past_due', ?, 1, 1, ?)
           ON CONFLICT (company_id) DO UPDATE SET state = 'past_due', state_reason = excluded.state_reason, version = tenant_lifecycle.version + 1, updated_at = excluded.updated_at`,
        )
        .bind(cid, eventType, ts),
    ];
    await db.batch(stmts);
    await enqueueLifecycleEmailAndNotif(
      db, cid, `payment_failed:${eventId}`, "payment_failed",
      "Action required: payment failed",
      "Your subscription payment failed. You have a 7-day grace period before your workspace is suspended.",
      ts, { eventId, eventType },
    );
  } else if (eventType === "customer.subscription.deleted" || eventType === "subscription.canceled" || eventType === "subscription.paused") {
    const reason = eventType === "customer.subscription.deleted" ? "subscription_deleted" : "subscription_canceled";
    await db.batch([
      db.prepare("UPDATE tenant_subscriptions SET status = 'Canceled', cancel_at_period_end = 0, updated_at = ? WHERE company_id = ?").bind(ts, cid),
      db
        .prepare(
          `INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at)
           VALUES (?, 'suspended', ?, 1, ?, 1, ?)
           ON CONFLICT (company_id) DO UPDATE SET state = 'suspended', state_reason = excluded.state_reason, suspended_at = excluded.suspended_at, version = tenant_lifecycle.version + 1, updated_at = excluded.updated_at`,
        )
        .bind(cid, reason, ts, ts),
      db.prepare("UPDATE companies SET status = 'Suspended', updated_at = ? WHERE id = ?").bind(ts, cid),
      db
        .prepare(
          `INSERT INTO tenant_subscription_billing_meta (company_id, billing_interval, price_cents, currency, last_webhook_event_ts, updated_at)
           VALUES (?, 'monthly', 0, 'USD', ?, ?)
           ON CONFLICT (company_id) DO UPDATE SET last_webhook_event_ts = MAX(tenant_subscription_billing_meta.last_webhook_event_ts, excluded.last_webhook_event_ts), updated_at = excluded.updated_at`,
        )
        .bind(cid, eventTimestamp, ts),
    ]);
  } else if (eventType === "charge.refunded" || ((eventType === "adjustment.created" || eventType === "adjustment.updated") && ["refund", "chargeback"].includes(String(obj?.action || "").toLowerCase()))) {
    const extRefId = String(obj?.refund_id || obj?.refunds?.data?.[0]?.id || (eventType.startsWith("adjustment.") ? obj?.id : null) || `re_wh_${eventId}`);
    const dupRef = await db.prepare("SELECT id FROM billing_refunds WHERE provider = ? AND external_refund_id = ?").bind(provider, extRefId).first();
    if (!dupRef) {
      let inv = null;
      if (refs.extPiId) {
        inv = await db
          .prepare(
            `SELECT bi.id, bi.amount_cents, bi.currency, be.invoice_number, COALESCE(be.refunded_cents, 0) AS refunded_cents
             FROM billing_invoices bi LEFT JOIN billing_invoice_extras be ON be.company_id = bi.company_id AND be.invoice_id = bi.id
             WHERE bi.company_id = ? AND (be.external_payment_intent_id = ? OR bi.external_invoice_id = ?)`,
          )
          .bind(cid, refs.extPiId, refs.extPiId)
          .first();
      }
      if (!inv) {
        inv = await db
          .prepare(
            `SELECT bi.id, bi.amount_cents, bi.currency, be.invoice_number, COALESCE(be.refunded_cents, 0) AS refunded_cents
             FROM billing_invoices bi LEFT JOIN billing_invoice_extras be ON be.company_id = bi.company_id AND be.invoice_id = bi.id
             WHERE bi.company_id = ? ORDER BY bi.issued_at DESC, bi.id DESC LIMIT 1`,
          )
          .bind(cid)
          .first();
      }
      if (inv) {
        const rawRef = obj?.amount_refunded ?? obj?.totals?.total ?? inv.amount_cents;
        const refAmount = Math.min(Number(inv.amount_cents) - Number(inv.refunded_cents), Math.max(1, Math.trunc(Number(rawRef) || 0)));
        if (refAmount > 0) {
          const refSeq = await allocateCompanySeq(db, cid, "billing_refunds");
          const newTotal = Number(inv.refunded_cents) + refAmount;
          await db.batch([
            db
              .prepare("INSERT INTO billing_refunds (company_id, id, invoice_id, provider, external_refund_id, amount_cents, currency, status, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Succeeded', 'Webhook refund confirmation', ?)")
              .bind(cid, refSeq, Number(inv.id), provider, extRefId, refAmount, inv.currency, ts),
            db
              .prepare(
                `INSERT INTO billing_invoice_extras (company_id, invoice_id, invoice_number, refunded_cents, refunded_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT (company_id, invoice_id) DO UPDATE SET refunded_cents = excluded.refunded_cents, refunded_at = excluded.refunded_at`,
              )
              .bind(cid, Number(inv.id), inv.invoice_number || `INV-${inv.id}`, newTotal, ts),
            db.prepare("UPDATE billing_invoices SET status = ? WHERE company_id = ? AND id = ?").bind(newTotal >= Number(inv.amount_cents) ? "Void" : "Paid", cid, Number(inv.id)),
          ]);
        }
      }
    }
  }

  // Update high-water timestamp on processed events
  await db.batch([
    db
      .prepare(
        `INSERT INTO tenant_subscription_billing_meta (company_id, billing_interval, price_cents, currency, last_webhook_event_ts, updated_at)
         VALUES (?, 'monthly', 0, 'USD', ?, ?)
         ON CONFLICT (company_id) DO UPDATE SET last_webhook_event_ts = MAX(tenant_subscription_billing_meta.last_webhook_event_ts, excluded.last_webhook_event_ts), updated_at = excluded.updated_at`,
      )
      .bind(cid, eventTimestamp, ts),
    db
      .prepare("UPDATE billing_webhook_events SET status = 'Processed', processed_at = ? WHERE provider = ? AND provider_event_id = ?")
      .bind(ts, provider, eventId),
  ]);

  return jsonResponse({ received: true, eventId, eventType, companyId: cid }, 200, correlationId);
}

// ── Scheduled Lifecycle Sweep & Daily Paddle Reconciliation ──────────────
export async function runSubscriptionLifecycleSweep(
  db,
  env = {},
  { nowIsoOverride = null, maxTenants = 50, executeDeletions = false, triggerSource = "cron" } = {},
) {
  const nowStr = nowIsoOverride || nowIso();
  const nowMs = Date.parse(nowStr);
  const DAY_MS = 86400 * 1000;
  const provider = resolveBillingProvider(env);
  const limit = Math.min(Math.max(1, Math.trunc(Number(maxTenants) || 50)), 200);

  let warningsSent = 0;
  let transitionsApplied = 0;
  let discrepanciesFound = 0;
  let deletionsTriggered = 0;
  const details = [];

  const rowsRes = await db
    .prepare(
      `SELECT c.id AS company_id, c.name AS company_name, c.status AS company_status,
              tl.state AS lifecycle_state, tl.state_reason, tl.suspended_at, tl.deletion_due_at,
              ts.plan_id, ts.status AS sub_status, ts.current_period_end, ts.cancel_at_period_end, ts.external_subscription_id,
              m.past_due_since
       FROM companies c
       LEFT JOIN tenant_lifecycle tl ON tl.company_id = c.id
       LEFT JOIN tenant_subscriptions ts ON ts.company_id = c.id
       LEFT JOIN tenant_subscription_billing_meta m ON m.company_id = c.id
       WHERE COALESCE(tl.state, lower(c.status)) != 'deleted'
       ORDER BY c.id ASC
       LIMIT ?`,
    )
    .bind(limit)
    .all();
  const rows = rowsRes?.results || [];

  let adapter = null;
  if (provider === "paddle_sandbox" || provider === "paddle_live") {
    try { adapter = getBillingAdapter(provider, env); } catch { adapter = null; }
  }

  for (const row of rows) {
    const cid = Number(row.company_id);
    const lcState = String(row.lifecycle_state || "active").toLowerCase();
    const endMs = row.current_period_end ? Date.parse(row.current_period_end) : NaN;
    const pastDueMs = row.past_due_since ? Date.parse(row.past_due_since) : NaN;
    const suspendedMs = row.suspended_at ? Date.parse(row.suspended_at) : NaN;

    // 1. Daily Paddle reconciliation (drift repair)
    if (adapter && typeof adapter.fetchSubscription === "function" && row.external_subscription_id) {
      try {
        const remote = await adapter.fetchSubscription({ externalSubscriptionId: row.external_subscription_id });
        if (remote && remote.status) {
          const rStatus = String(remote.status).toLowerCase();
          const expectedSub = { trialing: "Trial", active: "Active", past_due: "PastDue", paused: "Suspended", canceled: "Canceled" }[rStatus];
          const expectedLc = { trialing: "trialing", active: "active", past_due: "past_due", paused: "suspended", canceled: "suspended" }[rStatus];
          if (expectedSub && expectedLc && (expectedSub !== row.sub_status || (expectedLc !== lcState && !(expectedLc === "active" && lcState === "cancellation_pending")))) {
            discrepanciesFound += 1;
            transitionsApplied += 1;
            await db.batch([
              db.prepare("UPDATE tenant_subscriptions SET status = ?, updated_at = ? WHERE company_id = ?").bind(expectedSub, nowStr, cid),
              db.prepare("UPDATE tenant_lifecycle SET state = ?, state_reason = 'paddle_reconciled', suspended_at = CASE WHEN ? = 'suspended' THEN COALESCE(suspended_at, ?) ELSE NULL END, version = version + 1, updated_at = ? WHERE company_id = ?")
                .bind(expectedLc, expectedLc, nowStr, nowStr, cid),
              db.prepare("UPDATE companies SET status = ?, updated_at = ? WHERE id = ?").bind(expectedLc === "suspended" ? "Suspended" : "Active", nowStr, cid),
            ]);
            details.push({ companyId: cid, action: "reconciled_drift", from: lcState, to: expectedLc });
            continue;
          }
        }
      } catch (err) {
        details.push({ companyId: cid, action: "reconcile_error", error: String(err?.message || "unknown").slice(0, 120) });
      }
    }

    // 2. Expiry warnings (7, 3, 1 days before period end) for trialing & active
    if ((lcState === "trialing" || lcState === "active") && Number.isFinite(endMs) && endMs > nowMs) {
      const daysLeft = Math.ceil((endMs - nowMs) / DAY_MS);
      const endDateKey = row.current_period_end.slice(0, 10);
      for (const mark of [7, 3, 1]) {
        if (daysLeft <= mark) {
          const sent = await enqueueLifecycleEmailAndNotif(
            db, cid, `expiry_warn_${mark}d:${endDateKey}`, "expiry_warning",
            `Subscription expires in ${mark} day${mark === 1 ? "" : "s"}`,
            `Your workspace subscription period ends on ${endDateKey}. Renew before expiry to avoid interruption.`,
            nowStr, { daysLeft, mark, periodEnd: row.current_period_end },
          );
          if (sent) warningsSent += 1;
        }
      }
    }

    // 3. Trial end -> suspended
    if (lcState === "trialing" && Number.isFinite(endMs) && endMs <= nowMs) {
      await db.batch([
        db.prepare("UPDATE tenant_subscriptions SET status = 'Suspended', updated_at = ? WHERE company_id = ?").bind(nowStr, cid),
        db.prepare("UPDATE tenant_lifecycle SET state = 'suspended', state_reason = 'trial_expired', suspended_at = ?, version = version + 1, updated_at = ? WHERE company_id = ?").bind(nowStr, nowStr, cid),
        db.prepare("UPDATE companies SET status = 'Suspended', updated_at = ? WHERE id = ?").bind(nowStr, cid),
      ]);
      await enqueueLifecycleEmailAndNotif(
        db, cid, `trial_expired:${row.current_period_end.slice(0, 10)}`, "trial_expired",
        "Trial ended — workspace suspended",
        "Your 14-day trial has ended. Data export remains available while suspended.",
        nowStr, { periodEnd: row.current_period_end },
      );
      transitionsApplied += 1;
      details.push({ companyId: cid, action: "trial_expired" });
      continue;
    }

    // 4. 7-day past_due grace end -> suspended
    if (lcState === "past_due" && Number.isFinite(pastDueMs) && nowMs - pastDueMs >= 7 * DAY_MS) {
      await db.batch([
        db.prepare("UPDATE tenant_subscriptions SET status = 'Suspended', updated_at = ? WHERE company_id = ?").bind(nowStr, cid),
        db.prepare("UPDATE tenant_lifecycle SET state = 'suspended', state_reason = 'grace_period_expired', suspended_at = ?, version = version + 1, updated_at = ? WHERE company_id = ?").bind(nowStr, nowStr, cid),
        db.prepare("UPDATE companies SET status = 'Suspended', updated_at = ? WHERE id = ?").bind(nowStr, cid),
      ]);
      await enqueueLifecycleEmailAndNotif(
        db, cid, `grace_expired:${row.past_due_since.slice(0, 10)}`, "grace_expired",
        "Grace period ended — workspace suspended",
        "Your 7-day payment grace period has expired. Data export remains available while suspended.",
        nowStr, { pastDueSince: row.past_due_since },
      );
      transitionsApplied += 1;
      details.push({ companyId: cid, action: "grace_expired" });
      continue;
    }

    // 5. Scheduled cancellation period end -> suspended
    if (lcState === "cancellation_pending" && Number.isFinite(endMs) && endMs <= nowMs) {
      await db.batch([
        db.prepare("UPDATE tenant_subscriptions SET status = 'Canceled', cancel_at_period_end = 0, updated_at = ? WHERE company_id = ?").bind(nowStr, cid),
        db.prepare("UPDATE tenant_lifecycle SET state = 'suspended', state_reason = 'subscription_canceled', suspended_at = ?, version = version + 1, updated_at = ? WHERE company_id = ?").bind(nowStr, nowStr, cid),
        db.prepare("UPDATE companies SET status = 'Suspended', updated_at = ? WHERE id = ?").bind(nowStr, cid),
      ]);
      transitionsApplied += 1;
      details.push({ companyId: cid, action: "cancellation_effective" });
      continue;
    }

    // 6. 90-day suspended deletion policy (warnings at 30, 14, 7, 1 days remaining; never delete without warnings)
    if (lcState === "suspended" && Number.isFinite(suspendedMs)) {
      const daysSuspended = Math.floor((nowMs - suspendedMs) / DAY_MS);
      const daysRemaining = 90 - daysSuspended;
      const suspKey = row.suspended_at.slice(0, 10);
      for (const mark of [30, 14, 7, 1]) {
        if (daysRemaining <= mark) {
          const sent = await enqueueLifecycleEmailAndNotif(
            db, cid, `deletion_warn_${mark}d:${suspKey}`, "deletion_warning",
            `Workspace deletion scheduled in ${Math.max(0, daysRemaining)} day(s)`,
            "Suspended workspaces are permanently deactivated after 90 days. Export your data or renew before the deadline.",
            nowStr, { daysSuspended, daysRemaining, mark, suspendedAt: row.suspended_at },
          );
          if (sent) warningsSent += 1;
        }
      }
      if (daysSuspended >= 90) {
        const warnCount = await db
          .prepare("SELECT COUNT(*) AS cnt FROM billing_lifecycle_notifications WHERE company_id = ? AND notification_type = 'deletion_warning'")
          .bind(cid)
          .first();
        if (Number(warnCount?.cnt || 0) > 0) {
          await db
            .prepare("UPDATE tenant_lifecycle SET state = 'deletion_pending', state_reason = 'suspended_90d_policy', deletion_requested_at = COALESCE(deletion_requested_at, ?), deletion_due_at = COALESCE(deletion_due_at, ?), version = version + 1, updated_at = ? WHERE company_id = ?")
            .bind(nowStr, nowStr, nowStr, cid)
            .run();
          transitionsApplied += 1;
          details.push({ companyId: cid, action: "marked_deletion_pending", daysSuspended });
        }
      }
      continue;
    }

    // 7. Finalize deletion_pending -> deleted when due and explicit flag enabled
    if (lcState === "deletion_pending" && executeDeletions && row.deletion_due_at && Date.parse(row.deletion_due_at) <= nowMs) {
      const warnCount = await db
        .prepare("SELECT COUNT(*) AS cnt FROM billing_lifecycle_notifications WHERE company_id = ? AND notification_type = 'deletion_warning'")
        .bind(cid)
        .first();
      if (Number(warnCount?.cnt || 0) > 0) {
        await db.batch([
          db.prepare("UPDATE tenant_lifecycle SET state = 'deleted', state_reason = 'suspended_90d_deleted', version = version + 1, updated_at = ? WHERE company_id = ?").bind(nowStr, cid),
          db.prepare("UPDATE companies SET status = 'Archived', updated_at = ? WHERE id = ?").bind(nowStr, cid),
          db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE company_id = ? AND revoked_at IS NULL").bind(nowStr, cid),
          db.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE company_id = ? AND revoked_at IS NULL").bind(nowStr, cid),
          db.prepare(
            `INSERT INTO platform_audit_logs (platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at)
             VALUES (NULL, 'system@tasktune.internal', 'AUTO_DELETE_SUSPENDED_90D', ?, 'Company', ?, '90-day suspended retention policy elapsed with warnings issued', '{}', ?, ?)`,
          ).bind(cid, String(cid), `sweep-${nowStr.slice(0, 10)}`, nowStr),
        ]);
        await enqueueLifecycleEmailAndNotif(db, cid, `deleted:${nowStr.slice(0, 10)}`, "deleted", "Workspace permanently deleted", "Your suspended workspace exceeded the 90-day retention policy and has been deleted.", nowStr);
        deletionsTriggered += 1;
        transitionsApplied += 1;
        details.push({ companyId: cid, action: "deleted_90d_policy" });
      }
    }
  }

  const summary = { triggerSource, details: details.slice(0, 25) };
  await db
    .prepare(
      `INSERT INTO billing_reconciliation_runs
         (provider, run_at, tenants_checked, warnings_sent, transitions_applied, discrepancies_found, deletions_triggered, summary_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(provider, nowStr, rows.length, warningsSent, transitionsApplied, discrepanciesFound, deletionsTriggered, JSON.stringify(summary))
    .run();

  return {
    provider,
    runAt: nowStr,
    tenantsChecked: rows.length,
    warningsSent,
    transitionsApplied,
    discrepanciesFound,
    deletionsTriggered,
    details,
  };
}

export async function handleBillingRoute({ request, env, path, tenant, correlationId }) {
  const db = env.DB;
  if (path === "/api/billing/plans" && request.method === "GET") {
    return jsonResponse(await getBillingPlans(db), 200, correlationId);
  }
  if (path === "/api/billing/summary" && request.method === "GET") {
    return jsonResponse(await getBillingSummary(db, tenant, env), 200, correlationId);
  }
  if (path === "/api/billing/customer" && request.method === "PUT") {
    return jsonResponse(await upsertBillingCustomer(db, tenant, await readBoundedJson(request), env, correlationId), 200, correlationId);
  }
  if (path === "/api/billing/checkout-session" && request.method === "POST") {
    return jsonResponse(await createCheckoutSession(db, tenant, await readBoundedJson(request), env, request.headers.get("idempotency-key")), 201, correlationId);
  }
  const chkComplete = path.match(/^\/api\/billing\/checkout-session\/([A-Za-z0-9_-]+)\/complete$/);
  if (chkComplete && request.method === "POST") {
    return jsonResponse(await completeSandboxCheckout(db, tenant, chkComplete[1], env, correlationId), 200, correlationId);
  }
  if (path === "/api/billing/cancel" && request.method === "POST") {
    return jsonResponse(await cancelSubscription(db, tenant, await readBoundedJson(request), env, correlationId), 200, correlationId);
  }
  if (path === "/api/billing/reactivate" && request.method === "POST") {
    return jsonResponse(await reactivateSubscription(db, tenant, correlationId), 200, correlationId);
  }
  const invRefund = path.match(/^\/api\/billing\/invoices\/(\d+)\/refund$/);
  if (invRefund && request.method === "POST") {
    return jsonResponse(await refundInvoice(db, tenant, Number(invRefund[1]), await readBoundedJson(request), env, correlationId, request.headers.get("idempotency-key")), 200, correlationId);
  }
  return null;
}
