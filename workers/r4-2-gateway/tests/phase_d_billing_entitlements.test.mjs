// Phase D — Plans, Entitlements Engine, Partitioned Usage Meters & Stripe Test-Mode Billing
// Evidence level: Local integration (LocalD1ContractAdapter + deterministic Stripe test-mode adapter;
// real Stripe test-mode API sandbox is gated for Phase H).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { signStripeWebhookPayload } from "../src/core/billing_service.mjs";
import { currentUtcMonthKey, reservePartitionedMeter } from "../src/core/entitlement_engine.mjs";

const JWT_SECRET = "phase-d-jwt-secret-minimum-32-bytes-long!!";
const WEBHOOK_SECRET = "whsec_test_phase_d_secret_minimum_32_bytes!!";
const BYOK_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

async function setup(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const ts = "2026-12-30T00:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'MinCorp', 'mincorp', 'Active', '${ts}', '${ts}'),
      (2, 'DefCorp', 'defcorp', 'Active', '${ts}', '${ts}'),
      (3, 'MaxCorp', 'maxcorp', 'Active', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${ts}'),
      (2, 'active', 1, 1, '${ts}'),
      (3, 'active', 1, 1, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 101, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}'),
      (2, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}'),
      (3, 103, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 1, 'admin@min.test', 'Min Admin', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}'),
      (2, 1, 'admin@def.test', 'Def Admin', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}'),
      (3, 1, 'admin@max.test', 'Max Admin', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}');
    INSERT INTO sequences (company_id, sequence_name, next_value) VALUES
      (1, 'users', 1), (2, 'users', 1), (3, 'users', 1);
    INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES
      (1, 'ops@tasktune.test', 'Ops Admin', 'PlatformSuperAdmin', 1, 1, '${ts}', '${ts}');
    INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES
      (1, 's-min', 1, 'f-min', 'h1', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (2, 's-def', 1, 'f-def', 'h2', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (3, 's-max', 1, 'f-max', 'h3', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1);
    UPDATE subscription_plans SET monthly_price_cents = 2900 WHERE code = 'minimal';
    UPDATE subscription_plans SET monthly_price_cents = 9900 WHERE code = 'default';
    UPDATE subscription_plans SET monthly_price_cents = 29900 WHERE code = 'max';
  `);
  const gateway = createR42Gateway();
  await gateway.deps.sessionManager.create({ sessionId: "s-min", userId: 1, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s-def", userId: 1, companyId: 2 });
  await gateway.deps.sessionManager.create({ sessionId: "s-max", userId: 1, companyId: 3 });

  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const tokens = {
    min: await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "s-min" }),
    def: await jwt.issue({ sub: 1, companyId: 2, role: "Admin", sid: "s-def" }),
    max: await jwt.issue({ sub: 1, companyId: 3, role: "Admin", sid: "s-max" }),
    plat: await jwt.issue({
      sub: 1,
      platformAdminId: 1,
      email: "ops@tasktune.test",
      scope: "platform_admin",
      role: "Admin",
      companyId: 0,
      mfaVerified: true,
      mfaVerifiedAt: Math.floor(Date.now() / 1000),
    }),
  };

  const envBase = {
    JWT_SECRET,
    BYOK_MASTER_KEY,
    ENABLE_PERSISTENT_AUTH: "true",
    ENFORCE_DAILY_QUOTA: "false",
    BILLING_PROVIDER: "stripe_test",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ...extraEnv,
  };

  const send = (method, path, body, token = null, headers = {}, envOverride = {}) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    const rawBody = typeof body === "string" ? body : body !== undefined ? JSON.stringify(body) : undefined;
    return gateway.fetch(
      new Request(`https://example.test${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(rawBody !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: rawBody,
      }),
      { ...envBase, ...envOverride, DB: reqDb },
    );
  };

  const sendWebhook = async (evtObj, { secret = WEBHOOK_SECRET, timestampSec = Math.floor(Date.now() / 1000), sigOverride = null, nowSec = undefined } = {}) => {
    const raw = JSON.stringify(evtObj);
    const sig = sigOverride ?? await signStripeWebhookPayload(raw, secret, timestampSec);
    return send("POST", "/api/billing/webhooks", raw, null, { "stripe-signature": sig }, nowSec !== undefined ? { __WEBHOOK_NOW_SEC: nowSec } : {});
  };

  return { db, send, sendWebhook, tokens };
}

test("Phase D: minimal vs default vs max entitlements, feature flags, downgrade guard", async (t) => {
  const { db, send, tokens } = await setup(t);

  // 1. Minimal plan: seats.active cap = 5 (1 admin already active -> 4 more succeed, 5th returns 402 PLAN_LIMIT_EXCEEDED)
  for (let i = 2; i <= 5; i++) {
    const r = await send("POST", "/api/users", { firstName: "U", lastName: String(i), email: `u${i}@min.test`, password: "StrongSeatPassword#2026!", role: 0 }, tokens.min);
    assert.equal(r.status, 201, `Seat ${i} should succeed on minimal`);
  }
  const seatBlock = await send("POST", "/api/users", { firstName: "U", lastName: "6", email: "u6@min.test", password: "StrongSeatPassword#2026!", role: 0 }, tokens.min);
  assert.equal(seatBlock.status, 402);
  assert.equal((await seatBlock.json()).error, "PLAN_LIMIT_EXCEEDED");

  // 2. Minimal plan: projects.max cap = 5
  for (let i = 1; i <= 5; i++) {
    const r = await send("POST", "/api/projects", { projectName: `P${i}` }, tokens.min);
    assert.equal(r.status, 201);
  }
  const projBlock = await send("POST", "/api/projects", { projectName: "P6" }, tokens.min);
  assert.equal(projBlock.status, 402);
  assert.equal((await projBlock.json()).error, "PLAN_LIMIT_EXCEEDED");

  // 3. Minimal plan: kb.collections cap = 3
  for (let i = 1; i <= 3; i++) {
    const r = await send("POST", "/api/knowledge/collections", { name: `C${i}` }, tokens.min);
    assert.equal(r.status, 201);
  }
  const colBlock = await send("POST", "/api/knowledge/collections", { name: "C4" }, tokens.min);
  assert.equal(colBlock.status, 402);

  // 4. Minimal plan: kb.documents cap = 50 -> seed 49 docs, 50th succeeds, 51st returns 402
  for (let i = 1; i <= 49; i++) {
    db.prepare("INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES (1, ?, 1, ?, 'en', 'doc', 0, '2026-12-30T00:00:00Z')").run(i, `D${i}`);
  }
  db.prepare("INSERT OR REPLACE INTO sequences (company_id, sequence_name, next_value) VALUES (1, 'knowledge_chunks', 49)").run();
  assert.equal((await send("POST", "/api/knowledge/collections/1/documents", { title: "D50", content: "ok" }, tokens.min)).status, 201);
  assert.equal((await send("POST", "/api/knowledge/collections/1/documents", { title: "D51", content: "blocked" }, tokens.min)).status, 402);

  // 5. Minimal plan: exports.monthly cap = 2
  assert.equal((await send("POST", "/api/tenant-export/download", {}, tokens.min)).status, 200);
  assert.equal((await send("POST", "/api/tenant-export/download", {}, tokens.min)).status, 200);
  const expBlock = await send("POST", "/api/tenant-export/download", {}, tokens.min);
  assert.equal(expBlock.status, 402);
  assert.equal((await expBlock.json()).error, "PLAN_LIMIT_EXCEEDED");

  // 6. Minimal plan: ai.byok disabled (403 PLAN_FEATURE_LOCKED), default plan enabled (200)
  const byokMin = await send("PUT", "/api/ai/config", { agentKey: "agent1_chatbot", provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test-1234567890" }, tokens.min);
  assert.equal(byokMin.status, 403);
  assert.equal((await byokMin.json()).error, "PLAN_FEATURE_LOCKED");
  const byokDef = await send("PUT", "/api/ai/config", { agentKey: "agent1_chatbot", provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test-1234567890" }, tokens.def);
  assert.equal(byokDef.status, 200);

  // 7. Minimal plan: rbac.overrides disabled (403), default plan enabled (200)
  const rbacPayload = { permissions: [{ roleId: 0, resource: "tasks", action: "read", canPerform: true }] };
  const rbacMin = await send("PUT", "/api/role-permissions", rbacPayload, tokens.min);
  assert.equal(rbacMin.status, 403);
  assert.equal((await rbacMin.json()).error, "PLAN_FEATURE_LOCKED");
  const rbacDef = await send("PUT", "/api/role-permissions", rbacPayload, tokens.def);
  assert.equal(rbacDef.status, 200);

  // 8. Downgrade cap guard: Default tenant creates 6 projects -> downgrade to minimal (cap 5) blocked 409!
  for (let i = 1; i <= 6; i++) {
    assert.equal((await send("POST", "/api/projects", { projectName: `DefP${i}` }, tokens.def)).status, 201);
  }
  const dgBlock = await send("PUT", "/api/platform/subscriptions/tenants/2", { planCode: "minimal", reason: "Customer requested downgrade" }, tokens.plat);
  assert.equal(dgBlock.status, 409);
  assert.equal((await dgBlock.json()).error, "DOWNGRADE_BLOCKED_OVER_LIMIT");
});

test("Phase D Concurrency: 200-parallel quota reservation race + noisy-neighbour isolation", async (t) => {
  const { db } = await setup(t);
  // Set custom limit of 50 units on Tenant 1 for 'ai.requests_monthly'
  db.prepare("INSERT OR REPLACE INTO tenant_entitlement_overrides (company_id, feature_code, is_enabled, limit_value, reason, updated_at) VALUES (1, 'ai.requests_monthly', 1, 50, 'race test', '2026-12-30T00:00:00Z')").run();
  const periodKey = currentUtcMonthKey();
  const makeDb = () => {
    const adapter = new LocalD1ContractAdapter();
    adapter.rawDb.close();
    adapter.rawDb = db;
    return adapter;
  };

  // 200 concurrent reservations of 1 unit against cap of 50 -> EXACTLY 50 succeed, 150 fail 402!
  const race = await Promise.allSettled(
    Array.from({ length: 200 }, () =>
      reservePartitionedMeter(makeDb(), { companyId: 1 }, {
        meterCode: "ai.requests_monthly",
        periodKey,
        delta: 1,
        limitFeatureCode: "ai.requests_monthly",
      }),
    ),
  );
  const ok = race.filter((r) => r.status === "fulfilled");
  const blocked = race.filter((r) => r.status === "rejected" && r.reason?.status === 402);
  assert.equal(ok.length, 50, `Expected exactly 50 successes, got ${ok.length}`);
  assert.equal(blocked.length, 150, `Expected exactly 150 402 blocks, got ${blocked.length}`);

  const row1 = db.prepare("SELECT reserved_value FROM tenant_usage_counters WHERE company_id = 1 AND meter_code = 'ai.requests_monthly'").get();
  assert.equal(Number(row1.reserved_value), 50);

  // Noisy-neighbour: Tenant 2 (default) is completely unaffected by Tenant 1 exhaustion!
  const t2Res = await reservePartitionedMeter(makeDb(), { companyId: 2 }, {
    meterCode: "ai.requests_monthly",
    periodKey,
    delta: 1,
    limitFeatureCode: "ai.requests_monthly",
  });
  assert.equal(t2Res.skipped, false);
  assert.equal(t2Res.reserved, 1);
});

test("Phase D Billing (9 routes) & Stripe Test-Mode Webhook Matrix (local deterministic adapter)", async (t) => {
  const { db, send, sendWebhook, tokens } = await setup(t);
  const baseNow = Math.floor(Date.now() / 1000);

  // Route 1: GET /api/billing/plans
  const plansRes = await send("GET", "/api/billing/plans", undefined, tokens.min);
  assert.equal(plansRes.status, 200);
  const plansBody = await plansRes.json();
  assert.ok(plansBody.items.some((p) => p.code === "max" && p.monthlyPriceCents === 29900 && p.isPlaceholderPricing === false));
  assert.ok(plansBody.items.some((p) => p.code === "starter" && p.monthlyPriceCents === 0 && p.isPlaceholderPricing === true));

  // Route 3: PUT /api/billing/customer
  const cusRes = await send("PUT", "/api/billing/customer", { billingEmail: "billing@min.test", companyLegalName: "MinCorp LLC", taxId: "EG-12345" }, tokens.min);
  assert.equal(cusRes.status, 200);
  const cusBody = await cusRes.json();
  assert.equal(cusBody.billingEmail, "billing@min.test");

  // Route 4: POST /api/billing/checkout-session — server-side pricing ignores spoofed amountCents: 1!
  const chkRes = await send("POST", "/api/billing/checkout-session", { planCode: "max", billingInterval: "monthly", amountCents: 1, priceCents: 1 }, tokens.min);
  assert.equal(chkRes.status, 201);
  const chk = await chkRes.json();
  assert.equal(chk.amountCents, 29900);
  assert.equal(chk.status, "Pending");
  assert.equal(chk.sandboxCanCompleteDirectly, false);

  // Route 5: Direct completion blocked 403 in stripe_test mode (browser redirect never upgrades!)
  const directComp = await send("POST", `/api/billing/checkout-session/${chk.sessionToken}/complete`, {}, tokens.min);
  assert.equal(directComp.status, 403);
  assert.equal((await directComp.json()).error, "DIRECT_COMPLETION_DISABLED");

  // Route 9: Forged signature -> 401; expired timestamp -> 401
  const badSig = await sendWebhook({ id: "evt_bad", type: "checkout.session.completed", data: { object: { id: chk.externalSessionId } } }, { sigOverride: `t=${baseNow},v1=${"a".repeat(64)}` });
  assert.equal(badSig.status, 401);
  const staleSig = await sendWebhook({ id: "evt_stale", type: "checkout.session.completed", data: { object: { id: chk.externalSessionId } } }, { timestampSec: baseNow - 600, nowSec: baseNow });
  assert.equal(staleSig.status, 401);

  // Cross-tenant metadata mismatch forgery -> 403, Tenant 2 untouched
  const xTenantWh = await sendWebhook({
    id: "evt_forge_xt",
    type: "checkout.session.completed",
    created: baseNow,
    data: { object: { id: chk.externalSessionId, metadata: { companyId: 2, sessionToken: chk.sessionToken } } },
  });
  assert.equal(xTenantWh.status, 403);

  // Valid signed checkout.session.completed with sensitive PAN/CVC field scrubbed before storage
  const whOk = await sendWebhook({
    id: "evt_chk_1",
    type: "checkout.session.completed",
    created: baseNow + 10,
    data: {
      object: {
        id: chk.externalSessionId,
        subscription: "sub_test_min_001",
        invoice: "in_test_min_001",
        payment_intent: "pi_test_min_001",
        card: "4242-SECRET-NEVER-STORE",
        cvc: "999",
        metadata: { sessionToken: chk.sessionToken },
      },
    },
  });
  assert.equal(whOk.status, 200);
  const storedEvt = db.prepare("SELECT sanitized_payload_json FROM billing_webhook_events WHERE provider_event_id = 'evt_chk_1'").get();
  assert.ok(!storedEvt.sanitized_payload_json.includes("4242-SECRET-NEVER-STORE"));
  assert.ok(!storedEvt.sanitized_payload_json.includes("999"));

  // Duplicate replay -> 200 deduplicated, single invoice only
  const whDup = await sendWebhook({
    id: "evt_chk_1",
    type: "checkout.session.completed",
    created: baseNow + 10,
    data: { object: { id: chk.externalSessionId, metadata: { sessionToken: chk.sessionToken } } },
  });
  assert.equal(whDup.status, 200);
  assert.equal((await whDup.json()).deduplicated, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM billing_invoices WHERE company_id = 1").get().cnt, 1);

  // checkout.session.expired does NOT alter active plan
  const chk2 = await (await send("POST", "/api/billing/checkout-session", { planCode: "minimal" }, tokens.min)).json();
  const expWh = await sendWebhook({
    id: "evt_exp_1",
    type: "checkout.session.expired",
    created: baseNow + 15,
    data: { object: { id: chk2.externalSessionId, metadata: { sessionToken: chk2.sessionToken } } },
  });
  assert.equal(expWh.status, 200);
  assert.equal(db.prepare("SELECT status FROM billing_checkout_sessions WHERE session_token = ?").get(chk2.sessionToken).status, "Expired");

  // Newer invoice.paid (t+50), then stale out-of-order invoice.payment_failed (t+20) -> IgnoredOutOfOrder!
  const invPaid = await sendWebhook({
    id: "evt_paid_1",
    type: "invoice.paid",
    created: baseNow + 50,
    data: { object: { id: "in_test_rn_1", subscription: "sub_test_min_001", payment_intent: "pi_test_rn_1", amount_paid: 29900 } },
  });
  assert.equal(invPaid.status, 200);
  const oooFail = await sendWebhook({
    id: "evt_fail_old",
    type: "invoice.payment_failed",
    created: baseNow + 20,
    data: { object: { subscription: "sub_test_min_001" } },
  });
  assert.equal(oooFail.status, 200);
  assert.equal((await oooFail.json()).ignoredOutOfOrder, true);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "active");

  // In-order invoice.payment_failed (t+60) -> PastDue + lifecycle past_due (writes blocked 403, billing/export allowed 200!)
  const inOrderFail = await sendWebhook({
    id: "evt_fail_new",
    type: "invoice.payment_failed",
    created: baseNow + 60,
    data: { object: { subscription: "sub_test_min_001" } },
  });
  assert.equal(inOrderFail.status, 200);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "past_due");
  assert.equal((await send("POST", "/api/projects", { projectName: "Blocked" }, tokens.min)).status, 403);
  assert.equal((await send("GET", "/api/billing/summary", undefined, tokens.min)).status, 200);
  assert.equal((await send("POST", "/api/tenant-export/download", {}, tokens.min)).status, 200);
  // Dunning email queued in email_delivery_log
  assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM email_delivery_log WHERE company_id = 1 AND status = 'Queued'").get().cnt, 1);

  // Route 6 & 7: cancel (schedule) + reactivate (restores active)
  const cancelRes = await send("POST", "/api/billing/cancel", { immediate: false }, tokens.min);
  assert.equal(cancelRes.status, 200);
  assert.equal((await cancelRes.json()).cancelAtPeriodEnd, true);
  const reactRes = await send("POST", "/api/billing/reactivate", {}, tokens.min);
  assert.equal(reactRes.status, 200);
  assert.equal((await reactRes.json()).lifecycleState, "active");

  // Route 8: Partial refund -> over-refund 400 -> full refund -> repeat 409
  const invId = db.prepare("SELECT id FROM billing_invoices WHERE company_id = 1 AND external_invoice_id = 'in_test_min_001'").get().id;
  const partRef = await send("POST", `/api/billing/invoices/${invId}/refund`, { amountCents: 10000, reason: "partial" }, tokens.min);
  assert.equal(partRef.status, 200);
  assert.equal((await partRef.json()).status, "PartiallyRefunded");
  const overRef = await send("POST", `/api/billing/invoices/${invId}/refund`, { amountCents: 25000 }, tokens.min);
  assert.equal(overRef.status, 400);
  const fullRef = await send("POST", `/api/billing/invoices/${invId}/refund`, {}, tokens.min);
  assert.equal(fullRef.status, 200);
  assert.equal((await fullRef.json()).status, "Refunded");
  const dupRef = await send("POST", `/api/billing/invoices/${invId}/refund`, {}, tokens.min);
  assert.equal(dupRef.status, 409);

  // charge.refunded webhook idempotent on renewal invoice
  const whRef1 = await sendWebhook({ id: "evt_ref_1", type: "charge.refunded", created: baseNow + 70, data: { object: { payment_intent: "pi_test_rn_1", refund_id: "re_wh_uniq_1", amount_refunded: 5000 } } });
  const whRef2 = await sendWebhook({ id: "evt_ref_2", type: "charge.refunded", created: baseNow + 71, data: { object: { payment_intent: "pi_test_rn_1", refund_id: "re_wh_uniq_1", amount_refunded: 5000 } } });
  assert.equal(whRef1.status, 200);
  assert.equal(whRef2.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM billing_refunds WHERE external_refund_id = 're_wh_uniq_1'").get().cnt, 1);

  // Route 2: GET /api/billing/summary while active (BEFORE suspension freezes billing reads!)
  const sumRes = await send("GET", "/api/billing/summary", undefined, tokens.min);
  assert.equal(sumRes.status, 200);
  const sum = await sumRes.json();
  assert.equal(sum.providerMode, "stripe_test");
  assert.equal(sum.invoices.length, 2);
  assert.equal(sum.subscription.planCode, "max");

  // customer.subscription.deleted -> suspended (export-only freeze: billing & reads denied with 403 TENANT_SUSPENDED!)
  const subDel = await sendWebhook({ id: "evt_del_1", type: "customer.subscription.deleted", created: baseNow + 80, data: { object: { subscription: "sub_test_min_001" } } });
  assert.equal(subDel.status, 200);
  assert.equal(db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = 1").get().state, "suspended");
  const suspSum = await send("GET", "/api/billing/summary", undefined, tokens.min);
  assert.equal(suspSum.status, 403);
  assert.equal((await suspSum.json()).error, "TENANT_SUSPENDED");
  const suspChk = await send("POST", "/api/billing/checkout-session", { planCode: "max" }, tokens.min);
  assert.equal(suspChk.status, 403);
  assert.equal((await suspChk.json()).error, "TENANT_SUSPENDED");
  const suspRead = await send("GET", "/api/projects", undefined, tokens.min);
  assert.equal(suspRead.status, 403);
  assert.equal((await suspRead.json()).error, "TENANT_SUSPENDED");

  // Sandbox direct completion works ONLY when explicitly enabled
  const sbxChk = await (await send("POST", "/api/billing/checkout-session", { planCode: "max" }, tokens.def, {}, { BILLING_PROVIDER: "sandbox", ALLOW_SANDBOX_CHECKOUT: "true" })).json();
  assert.equal(sbxChk.sandboxCanCompleteDirectly, true);
  const sbxComp = await send("POST", `/api/billing/checkout-session/${sbxChk.sessionToken}/complete`, {}, tokens.def, {}, { BILLING_PROVIDER: "sandbox", ALLOW_SANDBOX_CHECKOUT: "true" });
  assert.equal(sbxComp.status, 200);
});
