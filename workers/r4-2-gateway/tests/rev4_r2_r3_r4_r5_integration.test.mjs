// Revision 4 Phases R2, R3, R4, R5 — RAG/FTS5 Profiles, Turnstile/Abuse, Regions/Free Controls/GDPR & Vendor-Neutral Disabled Defaults
// Evidence level: Unit + Local Integration (LocalD1ContractAdapter + deterministic local test adapters).
// ZERO live external API calls, ZERO Cloudflare mutations.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { hashPassword } from "../src/core/password_policy.mjs";
import {
  DisabledSemanticVectorStore,
  LocalDeterministicEmbeddingProvider,
  assertEmbeddingCompatibleWithProfile,
  fts5LexicalSearchWithD1Acl,
  rebuildKnowledgeFts5,
} from "../src/core/rag/rag_profiles.mjs";
import { computeRetrievalMetrics } from "../src/core/cf06_hybrid_rag.mjs";
import { TURNSTILE_DUMMY_KEYS, resolveTurnstileMode } from "../src/core/turnstile.mjs";
import {
  consumeTenantD1WriteQuota,
  createProfiledDbProxy,
  drainBoundedAsyncJobsCron,
  resolveTenantDb,
} from "../src/core/region_and_free_controls.mjs";
import { enqueueAsyncJob } from "../src/core/cf06_integrations.mjs";
import { D1TenantScopedRepository } from "../src/core/d1_sql_repo.mjs";
import {
  NoopPrivacyAnalyticsAdapter,
  createEmailProvider,
  createMalwareScannerAdapter,
  createObjectStorageAdapter,
} from "../src/core/vendor_adapters.mjs";

const JWT_SECRET = "rev4-r25-jwt-secret-minimum-32-bytes-long!!";
const BYOK_MASTER_KEY = Buffer.alloc(32, 13).toString("base64");

async function setup(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const ts = "2026-12-30T00:00:00.000Z";
  const pw = await hashPassword("StrongPass#2026!");
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'EuroCorp A', 'eurocorp-a', 'Active', '${ts}', '${ts}'),
      (2, 'EuroCorp B', 'eurocorp-b', 'Active', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${ts}'), (2, 'active', 1, 1, '${ts}');
    INSERT INTO tenant_region_config (company_id, data_region, db_shard_key, residency_mode, allowed_ai_regions_json, max_daily_requests, max_daily_d1_writes, max_daily_d1_reads, retention_days, updated_at) VALUES
      (1, 'eu', 'eu-primary', 'eu_data_at_rest', '["eu"]', 2000, 3, 100000, 365, '${ts}'),
      (2, 'eu', 'eu-primary', 'eu_data_at_rest', '["eu"]', 2000, 2000, 100000, 365, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}'),
      (2, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, created_at, updated_at) VALUES
      (1, 1, 'admin@a.test', 'Admin A', 'Admin', 5, 1, '${pw.hash}', '${pw.algo}', '${ts}', '${ts}'),
      (1, 2, 'emp@a.test', 'Emp A', 'Member', 0, 1, '${pw.hash}', '${pw.algo}', '${ts}', '${ts}'),
      (2, 1, 'admin@b.test', 'Admin B', 'Admin', 5, 1, '${pw.hash}', '${pw.algo}', '${ts}', '${ts}');
    INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES
      (1, 's-a1', 1, 'f-a1', 'h1', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (1, 's-a2', 2, 'f-a2', 'h2', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (2, 's-b1', 1, 'f-b1', 'h3', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1);
  `);
  const gateway = createR42Gateway();
  await gateway.deps.sessionManager.create({ sessionId: "s-a1", userId: 1, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s-a2", userId: 2, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s-b1", userId: 1, companyId: 2 });

  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const tokens = {
    adminA: await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "s-a1" }),
    empA: await jwt.issue({ sub: 2, companyId: 1, role: "Employee", sid: "s-a2" }),
    adminB: await jwt.issue({ sub: 1, companyId: 2, role: "Admin", sid: "s-b1" }),
  };

  const envBase = {
    JWT_SECRET,
    BYOK_MASTER_KEY,
    ENABLE_PERSISTENT_AUTH: "true",
    ...extraEnv,
  };

  const makeAdapter = () => {
    const a = new LocalD1ContractAdapter();
    a.rawDb.close();
    a.rawDb = db;
    return a;
  };

  const send = (method, path, token, body, envOverride = {}, headers = {}) =>
    gateway.fetch(
      new Request(`https://example.test${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ...envBase, ...envOverride, DB: makeAdapter() },
    );

  return { db, makeAdapter, gateway, send, tokens };
}

test("R2: Collection embedding profiles, 409 mismatch guard, shadow re-index, D1 FTS5 rebuild, ACL revocation & EN/AR lexical baseline", async (t) => {
  const { db, makeAdapter, send, tokens } = await setup(t);

  const colA = await (await send("POST", "/api/knowledge/collections", tokens.adminA, {
    name: "EU Compliance",
    grants: [{ granteeType: "Role", granteeId: 0, permission: "Read" }],
  })).json();
  const colB = await (await send("POST", "/api/knowledge/collections", tokens.adminB, { name: "Beta Private" })).json();

  // Default profile is EU D1 FTS5 lexical with vector_store=disabled
  const p0 = await (await send("GET", `/api/knowledge/collections/${colA.collectionId}/profile`, tokens.adminA)).json();
  assert.equal(p0.searchMode, "d1_fts5_lexical");
  assert.equal(p0.semanticSearchEnabled, false);
  assert.equal(p0.vectorStore, "disabled");
  assert.match(p0.disclosure, /D1 FTS5 lexical search/i);

  // Semantic vector store activation blocked at $0
  assert.equal((await send("PUT", `/api/knowledge/collections/${colA.collectionId}/profile`, tokens.adminA, { vectorStore: "eu_qdrant" })).status, 503);
  const disabledStore = new DisabledSemanticVectorStore();
  await assert.rejects(() => disabledStore.upsert([]), /SEMANTIC_VECTOR_SEARCH_DISABLED|disabled/i);

  // Set initial embedding profile metadata (for future portable re-indexing)
  const p1 = await (await send("PUT", `/api/knowledge/collections/${colA.collectionId}/profile`, tokens.adminA, {
    embeddingProviderId: "local_fake",
    embeddingModel: "fake-embed-eu-384",
    embeddingDimensions: 384,
    embeddingVersion: "v1",
    chunkingConfig: { strategy: "fixed_chars", chunkSize: 600, overlap: 80 },
  })).json();
  assert.equal(p1.embeddingDimensions, 384);
  assert.equal(p1.chunkingConfig.chunkSize, 600);

  // Changing dimensions/model WITHOUT confirmReindex=true rejected with 409 EMBEDDING_PROFILE_MISMATCH
  const mismatch = await send("PUT", `/api/knowledge/collections/${colA.collectionId}/profile`, tokens.adminA, {
    embeddingProviderId: "mistral",
    embeddingModel: "mistral-embed",
    embeddingDimensions: 1024,
  });
  assert.equal(mismatch.status, 409);
  assert.equal((await mismatch.json()).error, "EMBEDDING_PROFILE_MISMATCH");

  assert.throws(
    () => assertEmbeddingCompatibleWithProfile(p1, { providerId: "mistral", modelId: "mistral-embed", dimensions: 1024 }),
    /mismatch/i,
  );

  // Confirm re-index marks stale -> shadow re-index increments index_version -> ready
  const p2 = await (await send("PUT", `/api/knowledge/collections/${colA.collectionId}/profile`, tokens.adminA, {
    embeddingProviderId: "mistral",
    embeddingModel: "mistral-embed",
    embeddingDimensions: 1024,
    confirmReindex: true,
  })).json();
  assert.equal(p2.reindexingStatus, "stale");
  const reindexed = await (await send("POST", `/api/knowledge/collections/${colA.collectionId}/reindex`, tokens.adminA)).json();
  assert.equal(reindexed.indexVersion, 2);
  assert.equal(reindexed.reindexingStatus, "ready");

  // Upload EN & Arabic documents to Tenant A and secret doc to Tenant B
  await send("POST", `/api/knowledge/collections/${colA.collectionId}/documents`, tokens.adminA, {
    title: "GDPR Encryption Guide",
    content: "All workspace API credentials are encrypted using AES-256-GCM in EU jurisdiction.",
  });
  await send("POST", `/api/knowledge/collections/${colA.collectionId}/documents`, tokens.adminA, {
    title: "سياسة خصوصية البيانات",
    content: "تخضع مساحات العمل الأوروبية للائحة حماية البيانات العامة والتشفير الكامل.",
  });
  await send("POST", `/api/knowledge/collections/${colB.collectionId}/documents`, tokens.adminB, {
    title: "Beta Secret GDPR",
    content: "CONFIDENTIAL_BETA_ONLY encryption AES-256-GCM.",
  });

  // FTS5 lexical search finds EN & AR for Tenant A and ZERO Beta docs
  const enQ = await (await send("POST", "/api/knowledge/query", tokens.empA, { query: "GDPR AES encryption" })).json();
  assert.equal(enQ.searchMode, "d1_fts5_lexical");
  assert.equal(enQ.semanticSearchEnabled, false);
  assert.equal(enQ.results.length, 1);
  assert.ok(!JSON.stringify(enQ).includes("CONFIDENTIAL_BETA_ONLY"));

  const arQ = await (await send("POST", "/api/knowledge/query", tokens.empA, { query: "حماية البيانات" })).json();
  assert.equal(arQ.results.length, 1);

  // ACL restriction: restrict collection strictly to Admin (user_id=1) -> Employee (user_id=2) gets 0 chunks!
  db.exec(`DELETE FROM knowledge_access_grants WHERE company_id = 1 AND collection_id = ${colA.collectionId};
           INSERT INTO knowledge_access_grants (company_id, id, collection_id, user_id, permission, granted_by, created_at) VALUES (1, 10, ${colA.collectionId}, 1, 'read', 1, '2026-12-30T00:00:00.000Z')`);
  const afterAclRevoke = await (await send("POST", "/api/knowledge/query", tokens.empA, { query: "GDPR AES encryption" })).json();
  assert.equal(afterAclRevoke.results.length, 0);
  // Admin still sees it
  const adminStillSees = await (await send("POST", "/api/knowledge/query", tokens.adminA, { query: "GDPR AES encryption" })).json();
  assert.equal(adminStillSees.results.length, 1);

  // FTS5 drop/rebuild recovery drill (RSK-25)
  const rebuildRes = await (await send("POST", "/api/knowledge/fts5/rebuild", tokens.adminA)).json();
  assert.equal(rebuildRes.rebuilt, true);
  assert.equal(rebuildRes.indexedChunks, 3);

  // Local deterministic EmbeddingProvider offline sanity check
  const localEmb = new LocalDeterministicEmbeddingProvider({ dimensions: 16 });
  const vecs = await localEmb.embed(["hello", "مرحبا"]);
  assert.equal(vecs.length, 2);
  assert.equal(vecs[0].length, 16);

  // Honest EN/AR lexical baseline metrics on rag_en_ar_ground_truth.json (zero cross-tenant leaks)
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/rag_en_ar_ground_truth.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(fixture.documents) && Array.isArray(fixture.positiveQueries));
  const evalDb = new LocalD1ContractAdapter();
  t.after(() => evalDb.rawDb.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      evalDb.rawDb.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  evalDb.rawDb.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (1, 'EvalCo', 'eval', 'Active', 'a', 'a'), (2, 'OtherCo', 'other', 'Active', 'a', 'a');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES (1, 1, 'e@t', 'E', 'Admin', 5, 1, 'x', 'a', 'a');
    INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at) VALUES (1, 1, 'Eval', '', 500, 'a', 'a'), (2, 2, 'Other', '', 500, 'a', 'a');
  `);
  const insChunk = evalDb.rawDb.prepare("INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 'a')");
  fixture.documents.forEach((d) => insChunk.run(d.companyId, Number(d.id), d.collectionId, d.title, d.lang || "en", d.content));
  const evals = [];
  for (const q of fixture.positiveQueries) {
    const reqAdapter = new LocalD1ContractAdapter();
    reqAdapter.rawDb.close();
    reqAdapter.rawDb = evalDb.rawDb;
    const res = await fts5LexicalSearchWithD1Acl(reqAdapter, { companyId: q.companyId, userId: 1, role: "Admin" }, { query: q.query, topK: 5 });
    evals.push({ companyId: q.companyId, category: q.category, expectedIds: q.expectedIds, results: res.results });
  }
  const metricsAll = computeRetrievalMetrics(evals, 5);
  const metricsExactEnAr = computeRetrievalMetrics(evals.filter((e) => e.category === "en_exact" || e.category === "ar_exact"), 5);
  assert.equal(metricsAll.crossTenantLeaks, 0);
  assert.ok(metricsExactEnAr.recallAt5 >= 0.9, `Expected >=0.90 EN+AR exact lexical recall, got ${metricsExactEnAr.recallAt5}`);
  console.log("REV4_R2_D1_FTS5_LEXICAL_BASELINE_JSON=" + JSON.stringify({
    searchMode: "d1_fts5_lexical",
    semanticSearchEnabled: false,
    arabicOwnerReviewStatus: fixture.arabicOwnerReviewStatus,
    exactEnAr: metricsExactEnAr,
    overallInclCrossLingual: metricsAll,
  }));
});

test("R3: Turnstile Managed server Siteverify (expiry, replay, action, hostname, timeout fail-closed, risk-based login & SPA CSP)", async (t) => {
  const { send } = await setup(t, { TURNSTILE_MODE: "local_test", TURNSTILE_EXPECTED_HOSTNAME: "staging.workers.dev" });

  // Staging/production ALWAYS enforce Turnstile regardless of TURNSTILE_MODE omission
  assert.equal(resolveTurnstileMode({ ENVIRONMENT: "staging" }), "enforce");
  assert.equal(resolveTurnstileMode({ ENVIRONMENT: "production" }), "enforce");

  // 1. Onboarding requires valid Turnstile token
  assert.equal((await send("POST", "/api/onboarding/workspaces", null, {
    companyName: "BotCorp", email: "bot@a.test", firstName: "B", lastName: "O", password: "StrongPassword#123",
  })).status, 403);
  // Invalid / expired / wrong action / wrong hostname -> 403
  for (const badTok of ["cf-test-fail", "cf-test-expired:workspace_onboarding:staging.workers.dev", "cf-test-wrong-action", "cf-test-wrong-host"]) {
    assert.equal((await send("POST", "/api/onboarding/workspaces", null, {
      companyName: "BotCorp", email: "bot@a.test", firstName: "B", lastName: "O", password: "StrongPassword#123", turnstileToken: badTok,
    })).status, 403, `Expected 403 for ${badTok}`);
  }
  // Siteverify timeout -> fail-closed 503 CHALLENGE_UNAVAILABLE
  const timeoutRes = await send("POST", "/api/onboarding/workspaces", null, {
    companyName: "BotCorp", email: "bot@a.test", firstName: "B", lastName: "O", password: "StrongPassword#123", turnstileToken: "cf-test-timeout",
  });
  assert.equal(timeoutRes.status, 503);
  assert.equal((await timeoutRes.json()).error, "CHALLENGE_UNAVAILABLE");

  // Valid token passes ONCE, then replay of the EXACT same token is rejected with 403 TURNSTILE_TOKEN_REPLAYED!
  const goodTok = "cf-test-pass:workspace_onboarding:staging.workers.dev";
  const ok1 = await send("POST", "/api/onboarding/workspaces", null, {
    companyName: "GoodEU", email: "founder@goodeu.test", firstName: "F", lastName: "E", password: "StrongPassword#123", turnstileToken: goodTok,
  });
  assert.equal(ok1.status, 201);
  const replay = await send("POST", "/api/onboarding/workspaces", null, {
    companyName: "ReplayEU", email: "founder2@goodeu.test", firstName: "F", lastName: "E", password: "StrongPassword#123", turnstileToken: goodTok,
  });
  assert.equal(replay.status, 403);
  assert.equal((await replay.json()).error, "TURNSTILE_TOKEN_REPLAYED");

  // 2. Public contact form protected by Turnstile + forgot-password protected
  assert.equal((await send("POST", "/api/public/contact", null, { email: "hi@eu.test", message: "hello" })).status, 403);
  assert.equal((await send("POST", "/api/public/contact", null, {
    email: "hi@eu.test", message: "hello", turnstileToken: "cf-test-pass:public_form:staging.workers.dev",
  })).status, 202);
  assert.equal((await send("POST", "/api/auth/forgot-password", null, { email: "admin@a.test" })).status, 403);
  assert.equal((await send("POST", "/api/auth/forgot-password", null, {
    email: "admin@a.test", turnstileToken: "cf-test-pass:password_reset:staging.workers.dev",
  })).status, 202);

  // 3. Risk-based login: 3 failed attempts -> 4th attempt requires Turnstile (`403 TURNSTILE_REQUIRED`), valid `login_risk` token unlocks login!
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await send("POST", "/api/auth/login", null, { email: "admin@a.test", password: "WrongPassword#123" })).status, 401);
  }
  const challenged = await send("POST", "/api/auth/login", null, { email: "admin@a.test", password: "StrongPass#2026!" });
  assert.equal(challenged.status, 403);
  const challJson = await challenged.json();
  assert.equal(challJson.error, "TURNSTILE_REQUIRED");
  assert.equal(challJson.challengeRequired, true);

  const solvedLogin = await send("POST", "/api/auth/login", null, {
    email: "admin@a.test",
    password: "StrongPass#2026!",
    turnstileToken: "cf-test-pass:login_risk:staging.workers.dev",
  });
  assert.equal(solvedLogin.status, 200);

  // 4. Remote enforce mode uses mocked TURNSTILE_FETCH (zero live calls) & retries once on 5xx with same idempotency_key
  const seenKeys = [];
  const remoteRes = await send("POST", "/api/public/contact", null, {
    email: "remote@eu.test", message: "test", turnstileToken: "live-mock-token-unique-1",
  }, {
    TURNSTILE_MODE: "enforce",
    TURNSTILE_SECRET_KEY: TURNSTILE_DUMMY_KEYS.SECRET_ALWAYS_PASS,
    TURNSTILE_FETCH: async (_u, init) => {
      const parsed = JSON.parse(init.body);
      seenKeys.push(parsed.idempotency_key);
      if (seenKeys.length === 1) return new Response("err", { status: 502 });
      return new Response(JSON.stringify({ success: true, challenge_ts: new Date().toISOString(), action: "public_form", hostname: "staging.workers.dev" }), { status: 200 });
    },
  });
  assert.equal(remoteRes.status, 202);
  assert.equal(seenKeys.length, 2);
  assert.equal(seenKeys[0], seenKeys[1]);

  // 5. Verify SPA public/_headers allows Turnstile while API keeps strict default-src 'none'
  const spaHeaders = readFileSync(new URL("../../../tasktune-frontend/public/_headers", import.meta.url), "utf8");
  assert.match(spaHeaders, /https:\/\/challenges\.cloudflare\.com/);
  const apiResp = await send("GET", "/api/health/live", null);
  assert.equal(apiResp.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
});

test("R4 & R5: Tenant Regions, Write Profiler, Noisy-Neighbor Caps, Bounded Cron Outbox, PLATFORM_READ_ONLY, GDPR DSAR/Erasure & Vendor-Neutral Disabled Defaults", async (t) => {
  const { db, makeAdapter, send, tokens } = await setup(t);

  // 1. Portable region router: EU resolves, unprovisioned Egypt cell fails closed (503) — NEVER silently writes to EU DB!
  const euBinding = resolveTenantDb({ DB: makeAdapter() }, "eu");
  assert.equal(euBinding.region, "eu");
  assert.throws(() => resolveTenantDb({ DB: makeAdapter() }, "eg"), /REGION_CELL_UNAVAILABLE|not provisioned/i);

  // Primary data_region is immutable via PUT (409 REGION_MIGRATION_REQUIRED)
  const reg0 = await (await send("GET", "/api/tenant/region", tokens.adminA)).json();
  assert.equal(reg0.dataRegion, "eu");
  assert.equal((await send("PUT", "/api/tenant/region", tokens.adminA, { dataRegion: "eg" })).status, 409);

  // 2. Write-amplification profiler captures FTS5 trigger amplification
  const profiled = createProfiledDbProxy(makeAdapter());
  await profiled.prepare("INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at) VALUES (1, 99, 'Prof', '', 50, 'a', 'a')").run();
  await profiled.prepare("INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES (1, 99, 99, 'T', 'en', 'C', 0, 'a')").run();
  assert.ok(profiled.stats.writes >= 2);
  assert.ok(profiled.stats.ftsWriteAmplificationEstimate >= 2);

  // 3. Per-tenant D1 write quota trips 429 for Tenant 1 (limit=3) without affecting Tenant 2!
  const adapter = makeAdapter();
  await consumeTenantD1WriteQuota(adapter, 1, { writeDelta: 2 });
  await consumeTenantD1WriteQuota(adapter, 1, { writeDelta: 1 });
  await assert.rejects(() => consumeTenantD1WriteQuota(adapter, 1, { writeDelta: 1 }), { code: "TENANT_DAILY_WRITE_QUOTA_EXCEEDED" });
  const tenantBQuota = await consumeTenantD1WriteQuota(adapter, 2, { writeDelta: 5 });
  assert.equal(tenantBQuota.d1WritesUsed, 5);

  // 4. Bounded D1 async_jobs Cron drain (explicitly NOT a queue SLA)
  const repoA = new D1TenantScopedRepository(makeAdapter(), { companyId: 1, userId: 1, role: "Admin" });
  await enqueueAsyncJob(repoA, { jobType: "retention_prune", idempotencyKey: "k-1", payload: { ok: true }, maxAttempts: 2 });
  await enqueueAsyncJob(repoA, { jobType: "always_fail", idempotencyKey: "k-fail", payload: {}, maxAttempts: 2 });
  const cronRun1 = await drainBoundedAsyncJobsCron(makeAdapter(), {
    maxBatch: 5,
    handlers: {
      retention_prune: async () => ({ pruned: 0 }),
      always_fail: async () => { throw new Error("boom"); },
    },
  });
  assert.equal(cronRun1.deliveryModel, "best_effort_d1_polling_not_queue_sla");
  assert.equal(cronRun1.processedCount, 2);
  const cronRun2 = await drainBoundedAsyncJobsCron(makeAdapter(), {
    maxBatch: 5,
    handlers: { always_fail: async () => { throw new Error("boom2"); } },
  });
  assert.equal(cronRun2.processed[0].status, "DeadLetter");

  // 5. PLATFORM_READ_ONLY blocks normal writes (503) while keeping GDPR export & erasure open!
  assert.equal((await send("POST", "/api/projects", tokens.adminA, { name: "Blocked" }, { PLATFORM_READ_ONLY: "true" })).status, 503);
  const dsarRes = await send("GET", "/api/gdpr/me/export", tokens.empA, undefined, { PLATFORM_READ_ONLY: "true" });
  assert.equal(dsarRes.status, 200);
  const dsar = await dsarRes.json();
  assert.equal(dsar.data.userId, 2);
  assert.ok(!JSON.stringify(dsar).includes("password_hash"));

  // Last Owner/Admin cannot erase themselves (409 LAST_OWNER_PROTECTED), while regular member CAN erase + pseudonymize cleanly!
  assert.equal((await send("POST", "/api/gdpr/me/erase", tokens.adminA, {}, { PLATFORM_READ_ONLY: "true" })).status, 409);
  const erasedRes = await send("POST", "/api/gdpr/me/erase", tokens.empA, {}, { PLATFORM_READ_ONLY: "true" });
  assert.equal(erasedRes.status, 200);
  const erasedUser = db.prepare("SELECT email, is_active, password_hash FROM users WHERE company_id = 1 AND id = 2").get();
  assert.match(erasedUser.email, /^erased-.*@erased\.invalid$/);
  assert.equal(erasedUser.is_active, 0);
  assert.equal(erasedUser.password_hash, "[ERASED]");

  // 6. R5 Vendor-Neutral Disabled Defaults ($0 mode)
  const caps = await (await send("GET", "/api/runtime/capabilities", null)).json();
  assert.equal(caps.platformAiKeysEnabled, false);
  assert.equal(caps.billingProvider, "disabled");
  assert.equal(caps.billingCheckoutEnabled, false);
  assert.equal(caps.attachmentsEnabled, false);
  assert.equal(caps.emailProvider, "disabled");
  assert.equal(caps.semanticVectorSearchEnabled, false);
  assert.equal(caps.ragMode, "d1_fts5_lexical");

  // Billing disabled: plans & summary still work (entitlements preserved), checkout & webhooks return 503 BILLING_DISABLED
  const sumDisabled = await (await send("GET", "/api/billing/summary", tokens.adminA)).json();
  assert.equal(sumDisabled.providerMode, "disabled");
  assert.equal(sumDisabled.checkoutEnabled, false);
  assert.equal((await send("POST", "/api/billing/checkout-session", tokens.adminA, { planCode: "max" })).status, 503);
  assert.equal((await send("POST", "/api/billing/webhooks", null, { id: "evt_1" })).status, 503);

  // Email disabled vs local_fake
  await assert.rejects(() => createEmailProvider({}).send({ to: "a@b.test" }), { code: "EMAIL_PROVIDER_DISABLED" });
  const fakeEmail = createEmailProvider({ EMAIL_PROVIDER: "local_fake" });
  const sent = await fakeEmail.send({ to: "a@b.test", subject: "Hi", body: "Test" });
  assert.equal(sent.provider, "local_fake");

  // Malware scanner: disabled default, public free scanner PROHIBITED (403), local_eicar catches EICAR
  await assert.rejects(() => createMalwareScannerAdapter({}).scan({}), { code: "SCANNER_DISABLED_ZERO_BUDGET" });
  assert.throws(() => createMalwareScannerAdapter({ MALWARE_SCANNER_PROVIDER: "public_virustotal" }), { code: "PUBLIC_SCANNER_PROHIBITED" });
  const localScan = createMalwareScannerAdapter({ MALWARE_SCANNER_PROVIDER: "local_eicar" });
  const eicarVerdict = await localScan.scan({ contentBytes: new TextEncoder().encode("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*") });
  assert.equal(eicarVerdict.status, "Infected");

  // Object storage disabled at $0 vs in_memory in local tests; privacy-conscious analytics noop
  await assert.rejects(() => createObjectStorageAdapter({}).put("k", new Uint8Array([1])), { code: "STORAGE_DISABLED_ZERO_BUDGET" });
  const memStore = createObjectStorageAdapter({ STORAGE_ADAPTER: "in_memory" });
  await memStore.put("k", new Uint8Array([1, 2]));
  assert.ok(await memStore.get("k"));
  const analytics = new NoopPrivacyAnalyticsAdapter();
  analytics.track("page_view", { companyId: 1 });
  assert.equal(analytics.events.length, 1);
});
