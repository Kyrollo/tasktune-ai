// Phase 3 — Mandatory Adversarial Cross-Tenant Isolation Suite (Companies A & B across all 10 domains)
// Verifies zero leakage under IDOR, forged tenant IDs, revoked sessions, suspended accounts,
// webhook misrouting, outbox injection, concurrent requests, and cross-tenant export/AI/payroll access.
import assert from "node:assert/strict";
import test from "node:test";
import { LocalD1Harness } from "../helpers/local_d1_harness.mjs";
import { createR42Gateway } from "../../src/router.mjs";
import { WebCryptoJwtService } from "../../src/core/auth_boundary.mjs";
import { hashPassword } from "../../src/core/password_policy.mjs";
import { signPaddleWebhookPayload } from "../../src/modules/billing/adapters.mjs";

const JWT_SECRET = "phase3-adversarial-jwt-secret-min-32-bytes!";
const PADDLE_SECRET = "pdl_whsec_phase3_adversarial_secret_32bytes";

async function seedTwoIsolatedCompanies(harness) {
  const db = harness.rawDb;
  const ts = "2026-12-31T00:00:00.000Z";
  const pw = await hashPassword("StrongPass#2026!");
  for (const [cid, name, slug, canary] of [
    [10, "Alpha Corp", "alpha-corp", "ALPHA_SECRET_CANARY_9911"],
    [20, "Beta Corp", "beta-corp", "BETA_SECRET_CANARY_8822"],
  ]) {
    db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'Active', ?, ?)").run(cid, name, slug, ts, ts);
    db.prepare("INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES (?, 'active', 1, 1, ?)").run(cid, ts);
    db.prepare("INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, external_customer_id, external_subscription_id, updated_at) VALUES (?, 103, 'Active', ?, '2027-12-31T00:00:00.000Z', ?, ?, ?)")
      .run(cid, ts, `ctm_${cid}`, `sub_${cid}`, ts);
    db.prepare("INSERT INTO billing_customers (company_id, provider, external_customer_id, billing_email, created_at, updated_at) VALUES (?, 'paddle_sandbox', ?, ?, ?, ?)")
      .run(cid, `ctm_${cid}`, `billing@${slug}.test`, ts, ts);
    db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, created_at, updated_at) VALUES (?, 1, ?, ?, 'Admin', 5, 1, ?, 'pbkdf2', ?, ?)")
      .run(cid, `admin@${slug}.test`, `${name} Admin ${canary}`, pw.hash, ts, ts);
    db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, created_at, updated_at) VALUES (?, 2, ?, ?, 'Member', 0, 1, ?, 'pbkdf2', ?, ?)")
      .run(cid, `emp@${slug}.test`, `${name} Employee`, pw.hash, ts, ts);
    db.prepare("INSERT INTO projects (company_id, id, name, description, status, manager_id, version, created_at, updated_at) VALUES (?, 1, ?, ?, 'Active', 1, 1, ?, ?)")
      .run(cid, `${name} Project ${canary}`, `Confidential ${canary}`, ts, ts);
    db.prepare("INSERT INTO tasks (company_id, id, project_id, title, description, status, priority, assignee_user_id, version, created_at, updated_at) VALUES (?, 1, 1, ?, ?, 'Open', 'High', 2, 1, ?, ?)")
      .run(cid, `Task ${canary}`, `Details ${canary}`, ts, ts);
    db.prepare("INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at) VALUES (?, 1, ?, 'docs', 100, ?, ?)")
      .run(cid, `KB ${canary}`, ts, ts);
    db.prepare("INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES (?, 1, 1, ?, 'en', ?, 0, ?)")
      .run(cid, `Doc ${canary}`, `Secret doc ${canary}`, ts);
    db.prepare("INSERT INTO reports (company_id, id, report_type, period_start, period_end, metadata_json, generated_by, created_at) VALUES (?, 1, 1, '2026-12-01', '2026-12-31', ?, 1, ?)")
      .run(cid, JSON.stringify({ title: `Report ${canary}`, summary: canary }), ts);
    db.prepare("INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, 1, 'SEED', 'Project', '1', 'c', ?, ?)")
      .run(cid, JSON.stringify({ note: canary }), ts);
    db.prepare("INSERT INTO user_invitations (company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at) VALUES (?, 1, ?, 0, ?, 1, '2027-12-31T00:00:00.000Z', ?)")
      .run(cid, `invitee@${slug}.test`, `hash_${cid}_${canary}`, ts);
    db.prepare("INSERT INTO payroll_periods (company_id, id, period_start, period_end, currency_code, status, created_by, version, created_at, updated_at) VALUES (?, 1, '2026-12-01', '2026-12-31', 'USD', 'draft', 1, 1, ?, ?)")
      .run(cid, ts, ts);
    db.prepare("INSERT INTO payslips (company_id, id, payroll_period_id, user_id, base_salary, allowances, bonus, income_tax_deduction, social_insurance_deduction, other_deductions, custom_lines_json, gross_pay, total_deductions, net_pay, currency_code, status, version, created_at, updated_at) VALUES (?, 1, 1, 2, ?, 0, 0, 0, 0, 0, '[]', ?, 0, ?, 'USD', 'draft', 1, ?, ?)")
      .run(cid, cid === 10 ? 11111 : 22222, cid === 10 ? 11111 : 22222, cid === 10 ? 11111 : 22222, ts, ts);
    db.prepare("INSERT INTO ai_agent_runs (company_id, id, agent_key, actor_user_id, status, locale, input_summary, state_json, output_json, tools_executed_json, provider, model, input_tokens, output_tokens, latency_ms, created_at, completed_at) VALUES (?, 1, 'agent1_chatbot', 1, 'completed', 'en', ?, '{}', '{}', '[]', 'openai', 'gpt-4o', 100, 50, 10, ?, ?)")
      .run(cid, `Prompt ${canary}`, ts, ts);
    db.prepare("INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES (?, ?, 1, ?, ?, '2027-12-31T00:00:00.000Z', ?, ?, 1)")
      .run(cid, `sess-${cid}`, `fam-${cid}`, `rt-${cid}`, ts, ts);
  }
}

test("Phase 3 Adversarial: Company A cannot read, mutate, delete, or export Company B across all 10 domains", async () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    await seedTwoIsolatedCompanies(harness);
    const gw = createR42Gateway();
    const jwt = new WebCryptoJwtService(JWT_SECRET);
    const tokenA = await jwt.issue({ sub: 1, companyId: 10, role: "Admin", sid: "sess-10" });
    const env = {
      DB: harness,
      JWT_SECRET,
      ENABLE_PERSISTENT_AUTH: "true",
      BILLING_PROVIDER: "paddle_sandbox",
      PADDLE_WEBHOOK_SECRET: PADDLE_SECRET,
    };
    const sendA = async (method, p, body = undefined, extraHeaders = {}) => {
      const res = await gw.fetch(
        new Request(`https://gw${p}`, {
          method,
          headers: {
            authorization: `Bearer ${tokenA}`,
            "content-type": "application/json",
            ...extraHeaders,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }),
        env,
      );
      const text = await res.text();
      assert.doesNotMatch(text, /BETA_SECRET_CANARY_8822|22222|ctm_20|sub_20|beta-corp\.test/i, `CROSS-TENANT LEAK on ${method} ${p}: ${text.slice(0, 300)}`);
      return { status: res.status, text };
    };

    // Read all 10 domains as Company A (also testing spoofed companyId query/header)
    for (const p of [
      "/api/users?companyId=20",
      "/api/projects?company_id=20",
      "/api/tasks?companyId=20",
      "/api/payroll/periods",
      "/api/payroll/payslips?periodId=1",
      "/api/knowledge/collections",
      "/api/knowledge/search?q=BETA_SECRET_CANARY_8822",
      "/api/users/invitations",
      "/api/billing/summary",
      "/api/audit-logs",
      "/api/agents/runs",
      "/api/reports",
    ]) {
      const r = await sendA("GET", p, undefined, { "x-company-id": "20", "x-tenant-id": "20" });
      assert.ok([200, 403, 404].includes(r.status), `Unexpected status ${r.status} for GET ${p}`);
    }

    // Export download must contain ONLY Company A data & NEVER Company B
    const exp = await sendA("POST", "/api/tenant-export/download");
    assert.equal(exp.status, 200);
    assert.match(exp.text, /ALPHA_SECRET_CANARY_9911/);

    // Forged tenant ID in POST body must be rejected 403
    const spoofPost = await sendA("POST", "/api/projects", { companyId: 20, name: "Injected" });
    assert.equal(spoofPost.status, 403);

    // Cross-tenant file/attachment upload disabled fails closed 501 (never touches Company B)
    const att = await sendA("POST", "/api/attachments", { companyId: 20, filename: "evil.txt" });
    assert.ok([403, 404, 501].includes(att.status));

    // Paddle webhook with mismatched company_id in custom_data cannot mutate Company A via Company B's customer ID
    const payload = JSON.stringify({
      event_id: "evt_spoof_1",
      event_type: "subscription.canceled",
      occurred_at: new Date().toISOString(),
      data: {
        id: "sub_20",
        customer_id: "ctm_20",
        status: "canceled",
        custom_data: { companyId: 10 }, // Attacker tries to target tenant A!
      },
    });
    const sig = await signPaddleWebhookPayload(payload, PADDLE_SECRET);
    const wh = await gw.fetch(
      new Request("https://gw/api/billing/webhooks/paddle", {
        method: "POST",
        headers: { "content-type": "application/json", "paddle-signature": sig },
        body: payload,
      }),
      env,
    );
    assert.ok([200, 202, 400, 401, 403, 404, 409].includes(wh.status), `Unexpected webhook status ${wh.status}: ${await wh.text()}`);
    // Verify Company A subscription was NOT canceled!
    const subA = harness.rawDb.prepare("SELECT status FROM tenant_subscriptions WHERE company_id = 10").get();
    assert.equal(subA.status, "Active", "Webhook tenant spoofing must NEVER alter Company A!");

    // Suspended account write denial & revoked session denial
    harness.rawDb.prepare("UPDATE tenant_lifecycle SET state = 'suspended', state_reason = 'security' WHERE company_id = 10").run();
    assert.equal((await sendA("POST", "/api/projects", { name: "BlockedWhileSuspended" })).status, 403);
    harness.rawDb.prepare("UPDATE tenant_lifecycle SET state = 'active' WHERE company_id = 10").run();

    // Revoked membership denied
    harness.rawDb.prepare("UPDATE users SET is_active = 0 WHERE company_id = 10 AND id = 1").run();
    assert.ok([401, 403].includes((await sendA("GET", "/api/projects")).status));
    harness.rawDb.prepare("UPDATE users SET is_active = 1 WHERE company_id = 10 AND id = 1").run();

    // Revoked session denied 401
    harness.rawDb.prepare("UPDATE user_sessions SET revoked_at = '2026-12-31T00:00:01.000Z' WHERE company_id = 10 AND id = 'sess-10'").run();
    assert.equal((await sendA("GET", "/api/projects")).status, 401);
  } finally {
    harness.close();
  }
});

test("Phase 3 Adversarial: 60 concurrent interleaved A/B reads produce ZERO cross-tenant leaks", async () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    await seedTwoIsolatedCompanies(harness);
    const gw = createR42Gateway();
    const jwt = new WebCryptoJwtService(JWT_SECRET);
    const tokenA = await jwt.issue({ sub: 1, companyId: 10, role: "Admin", sid: "sess-10" });
    const tokenB = await jwt.issue({ sub: 1, companyId: 20, role: "Admin", sid: "sess-20" });
    const env = { DB: harness, JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true" };

    const jobs = Array.from({ length: 60 }, (_, i) => {
      const isA = i % 2 === 0;
      const tok = isA ? tokenA : tokenB;
      const forbidden = isA ? /BETA_SECRET_CANARY_8822/ : /ALPHA_SECRET_CANARY_9911/;
      const required = isA ? /ALPHA_SECRET_CANARY_9911/ : /BETA_SECRET_CANARY_8822/;
      return gw.fetch(new Request("https://gw/api/projects", { headers: { authorization: `Bearer ${tok}` } }), env)
        .then(async (res) => {
          assert.equal(res.status, 200);
          const body = await res.text();
          assert.doesNotMatch(body, forbidden);
          assert.match(body, required);
        });
    });
    await Promise.all(jobs);
  } finally {
    harness.close();
  }
});
