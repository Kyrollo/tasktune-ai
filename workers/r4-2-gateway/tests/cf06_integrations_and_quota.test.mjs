import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { D1TenantScopedRepository } from "../src/core/d1_sql_repo.mjs";
import { reserveAiQuota, settleAiQuota, releaseAiQuota, callAiProviderAdapter } from "../src/core/cf06_quota_and_ai.mjs";
import {
  uploadAttachmentToQuarantine,
  processMalwareScan,
  authorizeAttachmentDownload,
  dispatchEmailOutbox,
  enqueueAsyncJob,
  processAsyncJob,
  signWebhookHmac,
  verifyWebhookHmac,
} from "../src/core/cf06_integrations.mjs";

const JWT_SECRET = "cf06-test-jwt-secret-32-bytes-minimum!!!!";
const jwt = new WebCryptoJwtService(JWT_SECRET);

async function setup(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = "2026-12-29T18:00:00.000Z";
  db.exec(`
    INSERT INTO companies(id, name, slug, created_at, updated_at) VALUES
      (1, 'Acme', 'acme', '${now}', '${now}'),
      (2, 'Other', 'other', '${now}', '${now}');
    INSERT INTO subscription_plans(id, code, name, monthly_price_cents, max_users, max_daily_ai_tokens, max_storage_mb, created_at) VALUES
      (1, 'cf06_starter', 'Starter', 0, 10, 3000, 512, '${now}');
    INSERT INTO tenant_subscriptions(company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 1, 'Active', '2026-12-01', '2026-12-31', '${now}');
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 10, 'adm@acme.test', 'Ada Admin', 'Admin', 5, 1, 'fixture', '${now}', '${now}'),
      (2, 20, 'adm@other.test', 'Other Adm', 'Admin', 5, 1, 'fixture', '${now}', '${now}');
    INSERT INTO projects(company_id, id, name, status, created_at, updated_at) VALUES
      (1, 1, 'Core', 'Active', '${now}', '${now}');
    INSERT INTO tasks(company_id, id, project_id, title, assignee_user_id, status, priority, version, created_at, updated_at) VALUES
      (1, 101, 1, 'AI Task', 10, 'Open', 'High', 1, '${now}', '${now}');
  `);
  const repo1 = new D1TenantScopedRepository(DB, { companyId: 1, userId: 10, role: "Admin" });
  const repo2 = new D1TenantScopedRepository(DB, { companyId: 2, userId: 20, role: "Admin" });
  const gateway = createR42Gateway();
  await gateway.deps.sessionManager.create({ sessionId: "adm", userId: 10, companyId: 1 });
  const admJwt = await jwt.issue({ sub: 10, companyId: 1, role: "Admin", sid: "adm" });
  return { DB, db, repo1, repo2, gateway, admJwt };
}

test("CF-06 Atomic AI Quota Reservation: concurrency-safe (zero overspend), idempotent reserve/settle/release", async (t) => {
  const { db, repo1 } = await setup(t);
  const makeRepo = () => {
    const scoped = new LocalD1ContractAdapter();
    scoped.rawDb.close();
    scoped.rawDb = db;
    return new D1TenantScopedRepository(scoped, { companyId: 1, userId: 10, role: "Admin" });
  };

  // 10 concurrent reservations of 1000 tokens against 3000 daily limit -> EXACTLY 3 succeed, 7 fail with 429!
  const attempts = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) =>
      reserveAiQuota(makeRepo(), {
        idempotencyKey: `conc-${i}`,
        agentKey: "agent2_task_guidance",
        featureKey: "ai.task_guidance",
        reserveTokens: 1000,
      }),
    ),
  );
  const ok = attempts.filter((a) => a.status === "fulfilled");
  const rejected = attempts.filter((a) => a.status === "rejected" && a.reason?.status === 429);
  assert.equal(ok.length, 3);
  assert.equal(rejected.length, 7);

  const dayRow = db.prepare("SELECT reserved_tokens, settled_tokens FROM daily_ai_token_usage WHERE company_id=1").get();
  assert.equal(dayRow.reserved_tokens, 3000, "Total reserved tokens must never exceed 3000");

  // Idempotent replay of an existing reservation returns same reservationId without double-charging
  const replay = await reserveAiQuota(repo1, {
    idempotencyKey: "conc-0",
    agentKey: "agent2_task_guidance",
    featureKey: "ai.task_guidance",
    reserveTokens: 1000,
  });
  assert.equal(replay.idempotentReplay, true);

  // Settle reservation #1 with 400 actual tokens -> refunds 600 unused tokens!
  const r1Id = ok[0].value.reservationId;
  const settled = await settleAiQuota(repo1, r1Id, { inputTokens: 250, outputTokens: 150, provider: "openai", model: "gpt-4o-mini" });
  assert.equal(settled.settledTokens, 400);
  // Idempotent second settle does not double-count
  const settled2 = await settleAiQuota(repo1, r1Id, { inputTokens: 250, outputTokens: 150 });
  assert.equal(settled2.idempotentReplay, true);

  // Release reservation #2 -> refunds 1000 tokens; second release is a no-op (zero double refund!)
  const r2Id = ok[1].value.reservationId;
  const rel1 = await releaseAiQuota(repo1, r2Id);
  assert.equal(rel1.refundedTokens, 1000);
  const rel2 = await releaseAiQuota(repo1, r2Id);
  assert.equal(rel2.refundedTokens, 0);
  assert.equal(rel2.idempotentReplay, true);

  const afterRow = db.prepare("SELECT reserved_tokens, settled_tokens FROM daily_ai_token_usage WHERE company_id=1").get();
  assert.equal(afterRow.reserved_tokens, 1400); // 400 settled + 1000 still reserved on ok[2]
  assert.equal(afterRow.settled_tokens, 400);
});

test("CF-06 Deferred Task AI Routes & SSRF Protection: mocked HTTPS provider + quota settlement + failure refund", async (t) => {
  const { DB, db, gateway, admJwt } = await setup(t);

  // SSRF blocks localhost / Ollama / cloud metadata
  await assert.rejects(() => callAiProviderAdapter({ provider: "ollama", model: "llama3", messages: [], fetchImpl: async () => ({}) }), /blocked/i);
  await assert.rejects(() => callAiProviderAdapter({ provider: "custom", baseUrl: "http://169.254.169.254/latest", model: "x", messages: [], fetchImpl: async () => ({}) }), /https|blocked|private|link/i);

  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ guidance_text: "Break into 2 steps", suggested_subtasks: ["Step 1", "Step 2"] }) } }],
        usage: { prompt_tokens: 120, completion_tokens: 80 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const envWithMock = { DB, JWT_SECRET, ENFORCE_DAILY_QUOTA: "false", AI_PROVIDER_FETCH: mockFetch };
  const gRes = await gateway.fetch(
    new Request("https://example.test/api/tasks/101/guidance/generate", {
      method: "POST",
      headers: { authorization: `Bearer ${admJwt}`, "content-type": "application/json" },
      body: JSON.stringify({ provider: "openai", model: "gpt-4o-mini", reserveTokens: 500 }),
    }),
    envWithMock,
  );
  assert.equal(gRes.status, 200);
  const gBody = await gRes.json();
  assert.equal(gBody.guidance_text, "Break into 2 steps");
  assert.equal(gBody.usage.inputTokens, 120);

  // AnalyzeProgress persists artifact_type=2
  const aRes = await gateway.fetch(
    new Request("https://example.test/api/tasks/101/progress/ai-analyze", {
      method: "POST",
      headers: { authorization: `Bearer ${admJwt}`, "content-type": "application/json" },
      body: JSON.stringify({ provider: "groq", model: "llama-3.3-70b-versatile", reserveTokens: 500 }),
    }),
    envWithMock,
  );
  assert.equal(aRes.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM task_ai_artifacts WHERE company_id=1 AND task_id=101").get().c, 2);

  // Provider 500 failure releases quota reservation cleanly!
  const failFetch = async () => new Response("upstream error", { status: 500 });
  const recFail = await gateway.fetch(
    new Request("https://example.test/api/tasks/ai-recommendation", {
      method: "POST",
      headers: { authorization: `Bearer ${admJwt}`, "content-type": "application/json" },
      body: JSON.stringify({ taskName: "New", reserveTokens: 500 }),
    }),
    { ...envWithMock, AI_PROVIDER_FETCH: failFetch },
  );
  assert.equal(recFail.status, 502);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM ai_quota_reservations WHERE company_id=1 AND status='Released'").get().c, 1);
});

test("CF-06 R2 Quarantine, Fail-Closed Scanner, Webhook HMAC, Email Outbox & Idempotent Async Jobs", async (t) => {
  const { repo1, repo2 } = await setup(t);

  // Mock R2 bucket
  const r2Store = new Map();
  const mockR2 = { put: async (k, v, opts) => { r2Store.set(k, { v, opts }); } };

  // Upload to quarantine
  const att = await uploadAttachmentToQuarantine(repo1, mockR2, {
    taskId: 101,
    fileName: "spec.pdf",
    contentType: "application/pdf",
    contentBytes: new TextEncoder().encode("%PDF-1.4 test"),
  });
  assert.ok(att.r2ObjectKey.startsWith("quarantine/company-1/task-101/"));
  assert.equal(att.scanStatus, "Pending");

  // Download blocked while Pending & cross-tenant 404
  await assert.rejects(() => authorizeAttachmentDownload(repo1, att.attachmentId), /quarantined|Pending/i);
  await assert.rejects(() => authorizeAttachmentDownload(repo2, att.attachmentId), /not found/i);

  // Fail-closed when scanner unavailable
  await assert.rejects(() => processMalwareScan(repo1, { attachmentId: att.attachmentId, scannerAdapter: null }), /unavailable/i);
  await assert.rejects(() => authorizeAttachmentDownload(repo1, att.attachmentId), /Error/i);

  // Clean scan enables authorized download
  const scanRes = await processMalwareScan(repo1, {
    attachmentId: att.attachmentId,
    scannerAdapter: async () => ({ status: "Clean", reference: "scan-ref-1" }),
  });
  assert.equal(scanRes.scanStatus, "Clean");
  const dl = await authorizeAttachmentDownload(repo1, att.attachmentId);
  assert.equal(dl.fileName, "spec.pdf");

  // Webhook HMAC verification
  const payload = JSON.stringify({ event: "scan.complete", attachmentId: att.attachmentId });
  const sig = await signWebhookHmac("webhook-secret-123", payload);
  assert.equal(await verifyWebhookHmac("webhook-secret-123", payload, sig), true);
  assert.equal(await verifyWebhookHmac("webhook-secret-123", payload + "!", sig), false);

  // Email outbox idempotency
  let sendCount = 0;
  const mockEmail = async () => { sendCount += 1; return { messageId: "msg-1" }; };
  const e1 = await dispatchEmailOutbox(repo1, { idempotencyKey: "em-1", recipientEmail: "u@acme.test", subject: "Hi", body: "Hello", emailAdapter: mockEmail });
  const e2 = await dispatchEmailOutbox(repo1, { idempotencyKey: "em-1", recipientEmail: "u@acme.test", subject: "Hi", body: "Hello", emailAdapter: mockEmail });
  assert.equal(e1.status, "Sent");
  assert.equal(e2.idempotentReplay, true);
  assert.equal(sendCount, 1);

  // Async job deduplication, bounded retry & dead-letter isolation
  const j1 = await enqueueAsyncJob(repo1, { jobType: "FILE_SCAN", idempotencyKey: "scan-101", payload: { attId: 1 }, maxAttempts: 2 });
  const jDup = await enqueueAsyncJob(repo1, { jobType: "FILE_SCAN", idempotencyKey: "scan-101", payload: { attId: 1 }, maxAttempts: 2 });
  assert.equal(jDup.deduplicated, true);
  assert.equal(jDup.jobId, j1.jobId);

  const attempt1 = await processAsyncJob(repo1, j1.jobId, async () => { throw new Error("transient"); });
  assert.equal(attempt1.status, "Failed");
  const attempt2 = await processAsyncJob(repo1, j1.jobId, async () => { throw new Error("poison"); });
  assert.equal(attempt2.status, "DeadLetter");
  const replayDlq = await processAsyncJob(repo1, j1.jobId, async () => ({ ok: true }));
  assert.equal(replayDlq.status, "DeadLetter");
});
