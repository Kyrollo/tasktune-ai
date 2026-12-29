// ES-8 Reproducible RAG Quality Evaluation (Arabic normalization + light stemming + BM25 hybrid).
// Measures Recall@1, Recall@3, MRR, latency, and security guarantees across 10 query categories.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { verifyBcrypt } from "../../es2-feasibility/src/bcrypt_pure.mjs";
import { signJwtHs256 } from "../../es2-feasibility/src/jwt_and_tenancy.mjs";
import { createLegacyBcryptOnlyAdapter } from "../src/ports/password_hasher.mjs";
import { createJwtTenantResolver } from "../src/middleware/auth.mjs";
import { createCoreApiApp } from "../src/app.mjs";
import { chunkDocument, rankChunksHybrid } from "../src/services/rag_engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = [
  "../migrations/0001_initial_d1_schema.sql",
  "../migrations/0002_schema_migrations_and_tracking.sql",
  "../migrations/0003_subtasks_and_conversations.sql",
  "../migrations/0004_knowledge_rag_and_quotas.sql",
]
  .map((f) => fs.readFileSync(path.join(__dirname, f), "utf8"))
  .join("\n");

const DOCS = [
  { id: 1, title: "Tenant Security", text: "Strict company_id tenant isolation prevents cross-tenant database access and IDOR leaks." },
  { id: 10, title: "Leave Policy AR", text: "يستحق الموظف إجازة سنوية مدفوعة الأجر لمدة واحد وعشرين يوماً سنوياً." },
  { id: 20, title: "Payroll Guide", text: "Monthly payroll approval requires maker-checker dual sign-off before disbursement." },
  { id: 30, title: "Mixed Sprint Guide", text: "في كل sprint يجب مراجعة مهام task backlog وتحديث الأولوية قبل الاجتماع." },
  { id: 40, title: "Duplicate Copy", text: "Strict company_id tenant isolation prevents cross-tenant database access and IDOR leaks." },
  { id: 50, title: "Remote Work AR", text: "يمكن للموظفين العمل عن بعد يومين أسبوعياً بموافقة المدير المباشر." },
];

const EVAL_QUERIES = [
  { id: "en-exact", category: "en_exact", query: "company_id tenant isolation IDOR", expectTitle: "Tenant Security" },
  { id: "en-paraphrase", category: "en_paraphrase", query: "salary payout two person approval", expectTitle: "Payroll Guide" },
  { id: "ar-exact", category: "ar_exact", query: "إجازة سنوية مدفوعة الأجر", expectTitle: "Leave Policy AR" },
  { id: "ar-morph", category: "ar_morph", query: "الإجازة السنوية للموظفين", expectTitle: "Leave Policy AR" },
  { id: "ar-hamza", category: "ar_hamza", query: "اجازه سنويه", expectTitle: "Leave Policy AR" },
  { id: "ar-diacritics", category: "ar_diacritics", query: "إِجَازَة سَنَوِيَّة مَدْفُوعَة", expectTitle: "Leave Policy AR" },
  { id: "ar-tatweel", category: "ar_tatweel", query: "إجـــازة سنـــوية", expectTitle: "Leave Policy AR" },
  { id: "ar-plural-prefix", category: "ar_plural_prefix", query: "العمل عن بعد للموظف", expectTitle: "Remote Work AR" },
  { id: "mixed-en-ar", category: "mixed", query: "مراجعة sprint task backlog", expectTitle: "Mixed Sprint Guide" },
];

test("ES-8 Quality Eval (v2): Arabic normalization + light stemming + BM25 hybrid + security regressions", async () => {
  const db = new LocalD1ContractAdapter();
  db.rawDb.exec(SCHEMA_SQL);
  const now = "2026-12-21T14:20:00.000Z";
  db.rawDb.exec(`
    INSERT INTO companies (id,name,slug,created_at,updated_at) VALUES (1,'Alpha','alpha','${now}','${now}'),(2,'Beta','beta','${now}','${now}');
    INSERT INTO users (company_id,id,email,display_name,role,password_hash,created_at,updated_at) VALUES (1,10,'a@a','A','Admin','ph','${now}','${now}'),(2,20,'b@b','B','Admin','ph','${now}','${now}');
  `);

  const secret = "es8-eval-jwt-secret-key-at-least-32-bytes-long";
  const tokA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });
  const tokB = await signJwtHs256({ sub: 20, companyId: 2, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  let quotaUsed = 0;
  const app = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
    async quotaCheckFn() {
      return { used: quotaUsed, limit: 100 };
    },
  });

  await app.fetch(new Request("https://api.test/api/knowledge/collections", {
    method: "POST",
    headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
    body: JSON.stringify({ id: 1, name: "EvalKB" }),
  }), { DB: db });

  for (const d of DOCS) {
    await app.fetch(new Request("https://api.test/api/knowledge/collections/1/ingest", {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ sourceTitle: d.title, startId: d.id, text: d.text }),
    }), { DB: db });
  }

  assert.ok(chunkDocument("word ".repeat(200), { chunkSize: 120, overlap: 30 }).length > 5);

  let r1 = 0, r3 = 0, rrSum = 0;
  const details = [];
  for (const q of EVAL_QUERIES) {
    const t0 = performance.now();
    const out = await (await app.fetch(new Request("https://api.test/api/knowledge/search", {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ query: q.query, topK: 3 }),
    }), { DB: db })).json();
    const ms = Number((performance.now() - t0).toFixed(2));
    const titles = out.citations.map((c) => c.sourceTitle);
    const rankIdx = titles.indexOf(q.expectTitle);
    if (rankIdx === 0) r1 += 1;
    if (rankIdx >= 0 && rankIdx < 3) r3 += 1;
    const rr = rankIdx >= 0 ? 1 / (rankIdx + 1) : 0;
    rrSum += rr;
    details.push({ id: q.id, category: q.category, expected: q.expectTitle, top3: titles, rr, ms });
  }

  const metrics = {
    engine: "Arabic norm + light stem + BM25 + 384-d feature-hash hybrid (NOT trained semantic model)",
    queries: EVAL_QUERIES.length,
    recall_at_1: Number((r1 / EVAL_QUERIES.length).toFixed(2)),
    recall_at_3: Number((r3 / EVAL_QUERIES.length).toFixed(2)),
    mrr: Number((rrSum / EVAL_QUERIES.length).toFixed(2)),
    details,
  };
  console.log("RAG_QUALITY_EVAL_V2_JSON=" + JSON.stringify(metrics));

  // Verify Arabic morphology specifically improved from 0.0 -> 1.0!
  assert.equal(details.find((d) => d.id === "ar-morph").rr, 1, JSON.stringify(metrics));
  assert.equal(details.find((d) => d.id === "ar-hamza").rr, 1, JSON.stringify(metrics));
  assert.equal(details.find((d) => d.id === "ar-diacritics").rr, 1, JSON.stringify(metrics));
  assert.equal(details.find((d) => d.id === "ar-tatweel").rr, 1, JSON.stringify(metrics));
  assert.equal(details.find((d) => d.id === "ar-plural-prefix").rr, 1, JSON.stringify(metrics));
  assert.ok(metrics.recall_at_1 >= 0.9, JSON.stringify(metrics));

  // No-result & out-of-domain queries return 0 false hits
  for (const ood of ["quantumbanana123456 xyzzy999", "طقس القمر المريخ كوكب"]) {
    const noRes = await (await app.fetch(new Request("https://api.test/api/knowledge/search", {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ query: ood, topK: 3 }),
    }), { DB: db })).json();
    assert.equal(noRes.count, 0, `Unexpected hit for OOD query: ${ood}`);
  }

  // Cross-tenant isolation = 0 hits
  const cross = await (await app.fetch(new Request("https://api.test/api/knowledge/search", {
    method: "POST",
    headers: { authorization: `Bearer ${tokB}`, "content-type": "application/json" },
    body: JSON.stringify({ query: "company_id tenant isolation الإجازة السنوية", topK: 5 }),
  }), { DB: db })).json();
  assert.equal(cross.count, 0);

  // Malformed query -> 400
  const bad = await app.fetch(new Request("https://api.test/api/knowledge/search", {
    method: "POST",
    headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
    body: JSON.stringify({ query: "   " }),
  }), { DB: db });
  assert.equal(bad.status, 400);

  // Defense-in-depth ranker drops foreign tenant chunks
  assert.equal(rankChunksHybrid({
    query: "company_id",
    tenantCompanyId: 2,
    chunks: [{ company_id: 1, id: 1, collection_id: 1, source_title: "Secret", language: "en", content: "company_id secret" }],
  }).length, 0);

  // Quota regression checks (70% warn, 85% shed, 95% reject, health always 200)
  quotaUsed = 72;
  const warnResp = await app.fetch(new Request("https://api.test/api/tasks", { headers: { authorization: `Bearer ${tokA}` } }), { DB: db });
  assert.equal(warnResp.status, 200);
  assert.equal(warnResp.headers.get("x-tasktune-quota-status"), "quota-warn-70");

  quotaUsed = 86;
  const shedRag = await app.fetch(new Request("https://api.test/api/knowledge/search", {
    method: "POST",
    headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
    body: JSON.stringify({ query: "test" }),
  }), { DB: db });
  assert.equal(shedRag.status, 503);
  assert.equal(shedRag.headers.get("retry-after"), "900");

  quotaUsed = 96;
  assert.equal((await app.fetch(new Request("https://api.test/api/health/live"), { DB: db })).status, 200);
  assert.equal((await app.fetch(new Request("https://api.test/api/health/ready"), { DB: db })).status, 200);
  const rejDomain = await app.fetch(new Request("https://api.test/api/tasks", { headers: { authorization: `Bearer ${tokA}` } }), { DB: db });
  assert.equal(rejDomain.status, 503);
  assert.equal(rejDomain.headers.get("retry-after"), "3600");
});
