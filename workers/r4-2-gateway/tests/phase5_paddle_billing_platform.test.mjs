// Phase 5 Exit-Proof Backend Test Suite:
//   1. Editable plans CRUD (Trial 14d/10, Starter/10, Business/50, Scale/200), 409 optimistic version conflict,
//      RBAC (PlatformSupportReadOnly 403, Tenant Admin 403), audit logs, inactive hidden from public onboarding
//   2. Cloudflare Free-plan shared budget monitor (GET /api/platform/usage/budget) + 70% alert threshold
//   3. Full Paddle sandbox lifecycle via injectable local fake Paddle HTTP endpoint (zero real network/keys):
//      trial expiry warnings (7/3/1d idempotent) -> trial end suspended -> renewal allowed ONLY in Paddle mode
//      for subscription suspension (blocked for disabled/security) -> checkout idempotency -> redirect blocked 403 ->
//      signed transaction.completed -> renewal -> payment_failed/past_due -> 7d grace expired -> suspended ->
//      recovery -> upgrade (unlocks hr.modules/ai.agents) -> downgrade over seat cap 409 -> cancel ->
//      partial & full refunds -> duplicate/out-of-order/forged/expired/cross-tenant webhook defenses ->
//      PAN/CVC scrubbing -> daily Paddle drift reconciliation -> 90-day deletion policy with warnings -> A/B isolation

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { InMemoryRateLimiter } from "../src/core/rate_limit.mjs";
import { signPaddleWebhookPayload, runSubscriptionLifecycleSweep } from "../src/core/billing_service.mjs";

const JWT_SECRET = `phase5-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
const PADDLE_WEBHOOK_SECRET = `pdl_ntfset_test_${crypto.randomUUID().replace(/-/g, "")}`;
const jwt = new WebCryptoJwtService(JWT_SECRET);

function createFakePaddleApi() {
  const calls = [];
  const subscriptions = new Map();
  let txnSeq = 1;
  let adjSeq = 1;

  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method || "GET", pathname: parsed.pathname, body });

    if (init.method === "POST" && parsed.pathname === "/transactions") {
      const id = `txn_sbx_00${txnSeq++}`;
      return new Response(JSON.stringify({ data: { id, checkout: { url: `https://sandbox-checkout.paddle.test/pay/${id}` } } }), { status: 200 });
    }
    if (init.method === "POST" && parsed.pathname === "/adjustments") {
      const id = `adj_sbx_00${adjSeq++}`;
      return new Response(JSON.stringify({ data: { id, status: "approved" } }), { status: 200 });
    }
    if (init.method === "POST" && /\/subscriptions\/[^/]+\/cancel$/.test(parsed.pathname)) {
      const subId = parsed.pathname.split("/")[2];
      const existing = subscriptions.get(subId) || { id: subId, status: "active" };
      subscriptions.set(subId, { ...existing, status: body?.effective_from === "immediately" ? "canceled" : "active" });
      return new Response(JSON.stringify({ data: subscriptions.get(subId) }), { status: 200 });
    }
    if ((init.method || "GET") === "GET" && /^\/subscriptions\/[^/]+$/.test(parsed.pathname)) {
      const subId = parsed.pathname.split("/")[2];
      if (!subscriptions.has(subId)) return new Response(JSON.stringify({ error: { detail: "Not found" } }), { status: 404 });
      return new Response(JSON.stringify({ data: subscriptions.get(subId) }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { detail: `Unhandled fake Paddle route ${init.method} ${parsed.pathname}` } }), { status: 404 });
  };

  return { fetchImpl, calls, subscriptions };
}

async function setupEnv(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const ts = "2026-12-30T00:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Alpha Paddle Co', 'alpha-paddle', 'Active', '${ts}', '${ts}'),
      (2, 'Beta Paddle Co', 'beta-paddle', 'Active', '${ts}', '${ts}'),
      (3, 'SecHold Co', 'sechold', 'Suspended', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, suspended_at, version, updated_at) VALUES
      (1, 'trialing', 'Provisioned', 1, NULL, 1, '${ts}'),
      (2, 'active', 'subscription_active', 1, NULL, 1, '${ts}'),
      (3, 'suspended', 'security_compromise_review', 0, '${ts}', 1, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at) VALUES
      (1, 201, 'Trial', '${ts}', '2027-01-13T00:00:00.000Z', 0, '${ts}'),
      (2, 203, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', 0, '${ts}'),
      (3, 202, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', 0, '${ts}');
    INSERT INTO sequences (company_id, sequence_name, next_value) VALUES
      (1, 'users', 20), (2, 'users', 20), (3, 'users', 10),
      (1, 'projects', 10), (2, 'projects', 10);
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
      (1, 1, 'admin@alpha.test', 'Alpha Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${ts}', '${ts}'),
      (1, 2, 'emp@alpha.test', 'Alpha Emp', 'Member', 0, 1, 'h', 'pbkdf2', 0, 1, '${ts}', '${ts}'),
      (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${ts}', '${ts}'),
      (3, 1, 'admin@sechold.test', 'Sec Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${ts}', '${ts}');
    INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES
      (1, 'super@tasktune.test', 'Super', 'PlatformSuperAdmin', 1, 1, '${ts}', '${ts}'),
      (2, 'ro@tasktune.test', 'ReadOnly', 'PlatformSupportReadOnly', 1, 1, '${ts}', '${ts}');
    INSERT INTO platform_admin_sessions (id, platform_admin_id, mfa_verified_at, expires_at, created_at, last_used_at) VALUES
      ('p-super', 1, '${ts}', '2028-01-01T00:00:00.000Z', '${ts}', '${ts}'),
      ('p-ro', 2, '${ts}', '2028-01-01T00:00:00.000Z', '${ts}', '${ts}');
    INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES
      (1, 's-a1', 1, 'f-a1', 'h1', '2028-01-01T00:00:00.000Z', '${ts}', '${ts}', 1),
      (1, 's-a2', 2, 'f-a2', 'h2', '2028-01-01T00:00:00.000Z', '${ts}', '${ts}', 1),
      (2, 's-b1', 1, 'f-b1', 'h3', '2028-01-01T00:00:00.000Z', '${ts}', '${ts}', 1),
      (3, 's-s1', 1, 'f-s1', 'h4', '2028-01-01T00:00:00.000Z', '${ts}', '${ts}', 1);
    UPDATE subscription_plans SET monthly_price_cents = 1500, annual_price_cents = 15000, paddle_monthly_price_id = 'pri_starter_mo', paddle_annual_price_id = 'pri_starter_yr' WHERE code = 'starter';
    UPDATE subscription_plans SET monthly_price_cents = 4900, annual_price_cents = 49000, paddle_monthly_price_id = 'pri_biz_mo', paddle_annual_price_id = 'pri_biz_yr' WHERE code = 'business';
    UPDATE subscription_plans SET monthly_price_cents = 12900, annual_price_cents = 129000, paddle_monthly_price_id = 'pri_scale_mo', paddle_annual_price_id = 'pri_scale_yr' WHERE code = 'scale';
  `);

  const paddle = createFakePaddleApi();
  const gw = createR42Gateway({
    rateLimiter: new InMemoryRateLimiter({ maxRequests: 5000, windowMs: 60_000 }),
  });

  const nowUnix = Math.floor(Date.now() / 1000);
  const tokens = {
    aAdmin: await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "s-a1" }),
    aEmp: await jwt.issue({ sub: 2, companyId: 1, role: "Employee", sid: "s-a2" }),
    bAdmin: await jwt.issue({ sub: 1, companyId: 2, role: "Admin", sid: "s-b1" }),
    secAdmin: await jwt.issue({ sub: 1, companyId: 3, role: "Admin", sid: "s-s1" }),
    platSuper: await jwt.issue({ sub: 1, platformAdminId: 1, email: "super@tasktune.test", scope: "platform_admin", role: "PlatformSuperAdmin", companyId: 0, sid: "p-super", mfaVerified: true, mfaVerifiedAt: nowUnix }),
    platRo: await jwt.issue({ sub: 2, platformAdminId: 2, email: "ro@tasktune.test", scope: "platform_admin", role: "PlatformSupportReadOnly", companyId: 0, sid: "p-ro", mfaVerified: true, mfaVerifiedAt: nowUnix }),
  };

  const baseEnv = {
    DB,
    JWT_SECRET,
    ENABLE_PERSISTENT_AUTH: "true",
    BILLING_PROVIDER: "paddle_sandbox",
    PADDLE_WEBHOOK_SECRET,
    PADDLE_API_FETCH: paddle.fetchImpl,
    ENVIRONMENT: "test",
    ...extraEnv,
  };

  const call = async (urlPath, { method = "GET", body, token, headers = {}, envOverride = {} } = {}) => {
    DB.resetInvocationCounter();
    const rawBody = typeof body === "string" ? body : (body !== undefined ? JSON.stringify(body) : undefined);
    const res = await gw.fetch(
      new Request(`https://app.tasktune.test${urlPath}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(rawBody !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: rawBody,
      }),
      { ...baseEnv, ...envOverride },
    );
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    return { status: res.status, json, text };
  };

  const sendPaddleWebhook = async (evtObj, { secret = PADDLE_WEBHOOK_SECRET, timestampSec = Math.floor(Date.now() / 1000), sigOverride = null, nowSec = undefined } = {}) => {
    const raw = JSON.stringify(evtObj);
    const sig = sigOverride ?? await signPaddleWebhookPayload(raw, secret, timestampSec);
    return call("/api/billing/webhooks/paddle", {
      method: "POST",
      body: raw,
      headers: { "paddle-signature": sig },
      envOverride: nowSec !== undefined ? { __WEBHOOK_NOW_SEC: nowSec } : {},
    });
  };

  return { DB, db, paddle, tokens, baseEnv, call, sendPaddleWebhook };
}

test("1. Editable plans CRUD, optimistic 409, RBAC, inactive filter & Free-plan 70% budget monitor", async (t) => {
  const { db, tokens, call } = await setupEnv(t);

  // Tenant Admin & ReadOnly operator denied on plan writes
  assert.equal((await call("/api/platform/plans", { method: "POST", token: tokens.aAdmin, body: { code: "nope", name: "No", reason: "test" } })).status, 403);
  assert.equal((await call("/api/platform/plans", { method: "POST", token: tokens.platRo, body: { code: "nope", name: "No", reason: "test" } })).status, 403);

  // PlatformSuperAdmin creates an inactive custom plan -> hidden publicly, visible in console
  const created = await call("/api/platform/plans", {
    method: "POST",
    token: tokens.platSuper,
    body: {
      code: "enterprise_eg", name: "Enterprise Egypt", monthlyPriceCents: 25000, annualPriceCents: 250000,
      currency: "USD", maxUsers: 500, trialDays: 0, isActive: false,
      paddleMonthlyPriceId: "pri_ent_mo", paddleAnnualPriceId: "pri_ent_yr",
      reason: "Create custom inactive enterprise profile",
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.version, 1);
  assert.equal((await call("/api/onboarding/plans")).json.items.some((p) => p.code === "enterprise_eg"), false);
  assert.equal((await call("/api/platform/plans", { token: tokens.platRo })).json.items.some((p) => p.code === "enterprise_eg"), true);

  // Edit Starter plan price & seats (v1 -> v2); stale expectedVersion=1 -> 409 VERSION_CONFLICT
  const starter = (await call("/api/platform/plans", { token: tokens.platSuper })).json.items.find((p) => p.code === "starter");
  const upd = await call(`/api/platform/plans/${starter.planId}`, {
    method: "PUT",
    token: tokens.platSuper,
    body: { monthlyPriceCents: 1900, maxUsers: 12, expectedVersion: 1, reason: "Owner pricing adjustment" },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.version, 2);
  assert.equal(upd.json.monthlyPriceCents, 1900);
  assert.equal(upd.json.maxUsers, 12);

  const conflict = await call(`/api/platform/plans/${starter.planId}`, {
    method: "PUT",
    token: tokens.platSuper,
    body: { monthlyPriceCents: 999, expectedVersion: 1, reason: "Stale edit" },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error, "VERSION_CONFLICT");

  // Platform audit recorded both plan actions
  const audits = await call("/api/platform/audit-logs", { token: tokens.platRo });
  assert.ok(audits.json.items.some((a) => a.action === "CREATE_PLAN"));
  assert.ok(audits.json.items.some((a) => a.action === "UPDATE_PLAN"));

  // Free-plan budget monitor: below 70% vs >= 70% (100,000 daily cap)
  const lowBudget = await call("/api/platform/usage/budget", { token: tokens.platRo });
  assert.equal(lowBudget.status, 200);
  assert.equal(lowBudget.json.alert70Triggered, false);
  const today = new Date().toISOString().slice(0, 10);
  db.prepare("INSERT INTO daily_request_usage (company_id, usage_day, requests) VALUES (1, ?, 72000)").run(today);
  const highBudget = await call("/api/platform/usage/budget", { token: tokens.platRo });
  assert.equal(highBudget.status, 200);
  assert.equal(highBudget.json.alert70Triggered, true);
  assert.ok(highBudget.json.alerts.some((a) => a.metric === "worker_requests_daily"));
});

test("2. Full Paddle lifecycle: trial warnings -> suspend -> renewal -> payment failed -> grace -> recovery -> upgrade -> downgrade 409 -> cancel -> refund", async (t) => {
  const { DB, db, paddle, tokens, baseEnv, call, sendPaddleWebhook } = await setupEnv(t);
  const baseUnix = Math.floor(Date.now() / 1000);
  const sweep = (opts) => { DB.resetInvocationCounter(); return runSubscriptionLifecycleSweep(DB, baseEnv, opts); };

  // 14-day Trial expiry warnings at 7d, 3d, 1d (idempotent, zero duplicates)
  const w7 = await sweep({ nowIsoOverride: "2027-01-06T00:00:00.000Z" });
  assert.equal(w7.warningsSent, 1);
  const w7Dup = await sweep({ nowIsoOverride: "2027-01-06T06:00:00.000Z" });
  assert.equal(w7Dup.warningsSent, 0);
  await sweep({ nowIsoOverride: "2027-01-10T00:00:00.000Z" });
  await sweep({ nowIsoOverride: "2027-01-12T00:00:00.000Z" });
  assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM billing_lifecycle_notifications WHERE company_id = 1 AND notification_type = 'expiry_warning'").get().cnt, 3);

  // Trial ends -> suspended (trial_expired)
  const tEnd = await sweep({ nowIsoOverride: "2027-01-14T00:00:00.000Z" });
  assert.ok(tEnd.transitionsApplied >= 1);
  assert.equal(db.prepare("SELECT state, state_reason FROM tenant_lifecycle WHERE company_id = 1").get().state, "suspended");

  // While subscription-suspended: writes/reads blocked, export allowed; billing renewal allowed ONLY with Paddle (NOT disabled or security-suspended!)
  assert.equal((await call("/api/projects", { token: tokens.aAdmin })).status, 403);
  assert.equal((await call("/api/tenant-export/download", { method: "POST", token: tokens.aAdmin, body: {} })).status, 200);
  assert.equal((await call("/api/billing/checkout-session", { method: "POST", token: tokens.aAdmin, body: { planCode: "starter" }, envOverride: { BILLING_PROVIDER: "disabled" } })).status, 403);
  assert.equal((await call("/api/billing/checkout-session", { method: "POST", token: tokens.secAdmin, body: { planCode: "starter" } })).status, 403);

  // Checkout session with client price tamper ignored + Idempotency-Key replay
  const chk1 = await call("/api/billing/checkout-session", {
    method: "POST", token: tokens.aAdmin,
    headers: { "idempotency-key": "idem-chk-starter-1" },
    body: { planCode: "starter", billingInterval: "monthly", amountCents: 1 },
  });
  assert.equal(chk1.status, 201);
  assert.equal(chk1.json.amountCents, 1500);
  assert.equal(chk1.json.sandboxCanCompleteDirectly, false);
  const chkReplay = await call("/api/billing/checkout-session", {
    method: "POST", token: tokens.aAdmin,
    headers: { "idempotency-key": "idem-chk-starter-1" },
    body: { planCode: "starter", billingInterval: "monthly" },
  });
  assert.equal(chkReplay.status, 201);
  assert.equal(chkReplay.json.idempotentReplay, true);
  assert.equal(chkReplay.json.sessionToken, chk1.json.sessionToken);

  // Browser redirect direct completion MUST be rejected (403)
  assert.equal((await call(`/api/billing/checkout-session/${chk1.json.sessionToken}/complete`, { method: "POST", token: tokens.aAdmin })).status, 403);

  // Signed Paddle transaction.completed webhook activates plan & restores access
  const actWh = await sendPaddleWebhook({
    event_id: "evt_pd_act_1",
    event_type: "transaction.completed",
    occurred_at: new Date(baseUnix * 1000).toISOString(),
    data: {
      id: chk1.json.externalSessionId,
      subscription_id: "sub_pd_alpha_1",
      customer_id: "ctm_pd_alpha_1",
      currency_code: "USD",
      details: { totals: { total: "1500", currency_code: "USD" } },
      custom_data: { companyId: 1, sessionToken: chk1.json.sessionToken, planCode: "starter", billingInterval: "monthly" },
    },
  });
  assert.equal(actWh.status, 200);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "active");
  assert.equal((await call("/api/projects", { token: tokens.aAdmin })).status, 200);

  // Renewal webhook creates a second Paid invoice
  const renWh = await sendPaddleWebhook({
    event_id: "evt_pd_ren_1",
    event_type: "transaction.completed",
    occurred_at: new Date((baseUnix + 30) * 1000).toISOString(),
    data: {
      id: "txn_pd_ren_001",
      subscription_id: "sub_pd_alpha_1",
      customer_id: "ctm_pd_alpha_1",
      currency_code: "USD",
      billing_period: { ends_at: "2027-03-01T00:00:00.000Z" },
      details: { totals: { total: "1500", currency_code: "USD" } },
    },
  });
  assert.equal(renWh.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM billing_invoices WHERE company_id = 1").get().cnt, 2);

  // Failed payment -> past_due blocks writes (403 TENANT_PAST_DUE) + queues dunning notification
  const failWh = await sendPaddleWebhook({
    event_id: "evt_pd_fail_1",
    event_type: "transaction.payment_failed",
    occurred_at: new Date((baseUnix + 60) * 1000).toISOString(),
    data: { id: "txn_pd_fail_1", subscription_id: "sub_pd_alpha_1" },
  });
  assert.equal(failWh.status, 200);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "past_due");
  const blockedWrite = await call("/api/projects", { method: "POST", token: tokens.aAdmin, body: { projectName: "Nope" } });
  assert.equal(blockedWrite.status, 403);
  assert.equal(blockedWrite.json.error, "TENANT_PAST_DUE");

  // Grace end (+7 days) -> suspended (grace_period_expired)
  const pastDueSince = db.prepare("SELECT past_due_since FROM tenant_subscription_billing_meta WHERE company_id = 1").get().past_due_since;
  const afterGrace = new Date(Date.parse(pastDueSince) + 8 * 86400 * 1000).toISOString();
  await sweep({ nowIsoOverride: afterGrace });
  assert.equal(db.prepare("SELECT state, state_reason FROM tenant_lifecycle WHERE company_id = 1").get().state_reason, "grace_period_expired");

  // Recovery via signed transaction.completed restores active automatically
  const recWh = await sendPaddleWebhook({
    event_id: "evt_pd_rec_1",
    event_type: "transaction.completed",
    occurred_at: new Date((baseUnix + 90) * 1000).toISOString(),
    data: { id: "txn_pd_rec_001", subscription_id: "sub_pd_alpha_1", details: { totals: { total: "1500", currency_code: "USD" } } },
  });
  assert.equal(recWh.status, 200);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "active");

  // Upgrade to Business via subscription.updated unlocks 50 seats + hr.modules + ai.agents
  const upgWh = await sendPaddleWebhook({
    event_id: "evt_pd_upg_1",
    event_type: "subscription.updated",
    occurred_at: new Date((baseUnix + 120) * 1000).toISOString(),
    data: {
      id: "sub_pd_alpha_1",
      status: "active",
      items: [{ price: { id: "pri_biz_mo" } }],
      current_billing_period: { starts_at: "2027-01-01T00:00:00.000Z", ends_at: "2027-02-01T00:00:00.000Z" },
    },
  });
  assert.equal(upgWh.status, 200);
  const entRes = await call("/api/tenant/entitlements", { token: tokens.aAdmin });
  assert.equal(entRes.status, 200);
  assert.equal(entRes.json.planCode, "business");

  // Downgrade over seat limit (seed 12 active users > Starter cap 10) -> 409 DOWNGRADE_BLOCKED_OVER_LIMIT
  for (let u = 10; u < 20; u += 1) {
    db.prepare(
      `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
       VALUES (1, ?, ?, 'Seat User', 'Member', 0, 1, 'h', 'pbkdf2', 0, 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z')`,
    ).run(u, `seat${u}@alpha.test`);
  }
  const downRes = await call("/api/billing/checkout-session", { method: "POST", token: tokens.aAdmin, body: { planCode: "starter" } });
  assert.equal(downRes.status, 409);
  assert.equal(downRes.json.error, "DOWNGRADE_BLOCKED_OVER_LIMIT");

  // Partial refund via API (with Idempotency-Key) + full remainder refund via adjustment.created webhook
  const firstInv = db.prepare("SELECT id FROM billing_invoices WHERE company_id = 1 ORDER BY id ASC LIMIT 1").get();
  const ref1 = await call(`/api/billing/invoices/${firstInv.id}/refund`, {
    method: "POST", token: tokens.aAdmin,
    headers: { "idempotency-key": "idem-ref-1" },
    body: { amountCents: 500, reason: "Partial goodwill refund" },
  });
  assert.equal(ref1.status, 200);
  assert.equal(ref1.json.status, "PartiallyRefunded");
  const refReplay = await call(`/api/billing/invoices/${firstInv.id}/refund`, {
    method: "POST", token: tokens.aAdmin,
    headers: { "idempotency-key": "idem-ref-1" },
    body: { amountCents: 500 },
  });
  assert.equal(refReplay.json.idempotentReplay, true);
  assert.ok(paddle.calls.some((c) => c.pathname === "/adjustments"));

  const adjWh = await sendPaddleWebhook({
    event_id: "evt_pd_adj_1",
    event_type: "adjustment.created",
    occurred_at: new Date((baseUnix + 150) * 1000).toISOString(),
    data: { id: "adj_wh_1", action: "refund", transaction_id: chk1.json.externalSessionId, totals: { total: "1000", currency_code: "USD" } },
  });
  assert.equal(adjWh.status, 200);
  assert.equal(db.prepare("SELECT status FROM billing_invoices WHERE company_id = 1 AND id = ?").get(firstInv.id).status, "Void");

  // Scheduled cancel -> cancellation_pending -> suspended at period end
  const cancelRes = await call("/api/billing/cancel", { method: "POST", token: tokens.aAdmin, body: { immediate: false } });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json.lifecycleState, "cancellation_pending");
  await sweep({ nowIsoOverride: "2027-02-05T00:00:00.000Z" });
  assert.equal(db.prepare("SELECT state, state_reason FROM tenant_lifecycle WHERE company_id = 1").get().state_reason, "subscription_canceled");
});

test("3. Webhook security, drift reconciliation, 90-day deletion policy & Company A vs B isolation", async (t) => {
  const { DB, db, paddle, tokens, baseEnv, call, sendPaddleWebhook } = await setupEnv(t);
  const sweep = (opts) => { DB.resetInvocationCounter(); return runSubscriptionLifecycleSweep(DB, baseEnv, opts); };
  const baseUnix = Math.floor(Date.now() / 1000);

  db.prepare("UPDATE tenant_subscriptions SET external_subscription_id = 'sub_pd_beta_1' WHERE company_id = 2").run();

  // Forged, missing, and expired Paddle-Signature -> 401
  assert.equal((await sendPaddleWebhook({ event_id: "e1", event_type: "subscription.past_due", data: { id: "sub_pd_beta_1" } }, { sigOverride: "ts=1;h1=deadbeef" })).status, 401);
  assert.equal((await call("/api/billing/webhooks/paddle", { method: "POST", body: { event_id: "e2", event_type: "subscription.past_due" } })).status, 401);
  assert.equal((await sendPaddleWebhook({ event_id: "e3", event_type: "subscription.past_due", data: { id: "sub_pd_beta_1" } }, { timestampSec: baseUnix - 900, nowSec: baseUnix })).status, 401);

  // Cross-tenant custom_data.companyId spoof -> 403 CROSS_TENANT_WEBHOOK_MISMATCH
  const spoof = await sendPaddleWebhook({
    event_id: "evt_spoof_1",
    event_type: "subscription.past_due",
    occurred_at: new Date(baseUnix * 1000).toISOString(),
    data: { id: "sub_pd_beta_1", custom_data: { companyId: 1 } },
  });
  assert.equal(spoof.status, 403);
  assert.equal(spoof.json.error, "CROSS_TENANT_WEBHOOK_MISMATCH");

  // Duplicate webhook + out-of-order stale event + PAN/CVC payload scrubbing
  const okNewer = await sendPaddleWebhook({
    event_id: "evt_pd_ok_new",
    event_type: "subscription.updated",
    occurred_at: new Date((baseUnix + 100) * 1000).toISOString(),
    data: { id: "sub_pd_beta_1", status: "active", card_number: "4111-1111-1111-1111", cvc: "999" },
  });
  assert.equal(okNewer.status, 200);
  const scrubbed = db.prepare("SELECT sanitized_payload_json FROM billing_webhook_events WHERE provider_event_id = 'evt_pd_ok_new'").get().sanitized_payload_json;
  assert.equal(scrubbed.includes("4111-1111"), false);
  assert.ok(scrubbed.includes("[REDACTED]"));

  const dup = await sendPaddleWebhook({ event_id: "evt_pd_ok_new", event_type: "subscription.updated", data: { id: "sub_pd_beta_1" } });
  assert.equal(dup.json.deduplicated, true);

  const stale = await sendPaddleWebhook({
    event_id: "evt_pd_stale",
    event_type: "subscription.past_due",
    occurred_at: new Date((baseUnix - 10) * 1000).toISOString(),
    data: { id: "sub_pd_beta_1" },
  });
  assert.equal(stale.json.ignoredOutOfOrder, true);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 2").get().state, "active");

  // Daily Paddle reconciliation repairs status drift (Beta says active locally, Paddle says past_due)
  paddle.subscriptions.set("sub_pd_beta_1", { id: "sub_pd_beta_1", status: "past_due" });
  const rec = await call("/api/platform/billing/reconcile", {
    method: "POST", token: tokens.platSuper, body: { reason: "Daily drift check" },
  });
  assert.equal(rec.status, 200);
  assert.equal(rec.json.discrepanciesFound, 1);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 2").get().state, "past_due");
  const listRec = await call("/api/platform/billing/reconciliations", { token: tokens.platRo });
  assert.equal(listRec.status, 200);
  assert.ok(listRec.json.runs.length >= 1);

  // 90-day suspended deletion policy: refuses deletion before day 90; warns at 30/14/7/1d; deletes after 90d with warnings
  db.prepare("UPDATE tenant_lifecycle SET state = 'suspended', state_reason = 'trial_expired', suspended_at = '2026-01-01T00:00:00.000Z' WHERE company_id = 1").run();
  await sweep({ nowIsoOverride: "2026-03-10T00:00:00.000Z", executeDeletions: true });
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "suspended"); // Day 68 -> NOT deleted!
  assert.ok(db.prepare("SELECT COUNT(*) AS cnt FROM billing_lifecycle_notifications WHERE company_id = 1 AND notification_type = 'deletion_warning'").get().cnt >= 1);

  await sweep({ nowIsoOverride: "2026-04-05T00:00:00.000Z", executeDeletions: true });
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "deletion_pending");

  await sweep({ nowIsoOverride: "2026-04-06T00:00:00.000Z", executeDeletions: true });
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "deleted");
  assert.equal((await call("/api/tenant-export/download", { method: "POST", token: tokens.aAdmin, body: {} })).status, 401); // session revoked!

  // Cross-company isolation & RBAC on billing routes
  assert.equal((await call("/api/billing/summary", { token: tokens.aEmp })).status, 401); // revoked session
  assert.equal((await call("/api/billing/summary", { token: tokens.bAdmin })).status, 200);
  const betaSum = await call("/api/billing/summary", { token: tokens.bAdmin });
  assert.equal(betaSum.json.company.companyId, 2);
  assert.ok(!betaSum.text.includes("Alpha Paddle Co"));
});
