// ES-8 RAG (EN/AR ingestion, chunking, 384-d cosine+lexical hybrid search, tenant isolation, citations)
// + ES-10 live request quota enforcement middleware tests.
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
import { rankChunksHybrid } from "../src/services/rag_engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = [
  "../migrations/0001_initial_d1_schema.sql",
  "../migrations/0002_schema_migrations_and_tracking.sql",
  "../migrations/0003_subtasks_and_conversations.sql",
  "../migrations/0004_knowledge_rag_and_quotas.sql",
]
  .map((f) => fs.readFileSync(path.join(__dirname, f), "utf8"))
  .join("\n");

function seedDb() {
  const db = new LocalD1ContractAdapter();
  db.rawDb.exec(SCHEMA_SQL);
  const now = "2026-12-21T14:00:00.000Z";
  db.rawDb.exec(`
    INSERT INTO companies (id, name, slug, created_at, updated_at) VALUES
      (1, 'Alpha', 'alpha', '${now}', '${now}'),
      (2, 'Beta', 'beta', '${now}', '${now}');
    INSERT INTO users (company_id, id, email, display_name, role, password_hash, created_at, updated_at) VALUES
      (1, 10, 'a@alpha.test', 'Alice', 'Admin', 'ph', '${now}', '${now}'),
      (2, 20, 'b@beta.test', 'Bob', 'Admin', 'ph', '${now}', '${now}');
  `);
  return db;
}

test("ES-8 RAG: EN+AR ingestion, chunking, hybrid retrieval accuracy, citations, and zero cross-tenant leakage", async () => {
  const db = seedDb();
  const secret = "es8-test-jwt-secret-key-at-least-32-bytes-long";
  const app = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
  });

  const tokA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });
  const tokB = await signJwtHs256({ sub: 20, companyId: 2, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  // Tenant A creates collection & ingests English + Arabic docs
  assert.equal(
    (await app.fetch(new Request("https://api.test/api/knowledge/collections", {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 10, name: "Handbook" }),
    }), { DB: db })).status,
    201
  );

  await app.fetch(new Request("https://api.test/api/knowledge/collections/10/ingest", {
    method: "POST",
    headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
    body: JSON.stringify({
      sourceTitle: "Security Policy",
      startId: 1,
      text: "Tenant isolation requires strict company_id enforcement on every database query and zero cross-tenant cache sharing.",
    }),
  }), { DB: db });

  await app.fetch(new Request("https://api.test/api/knowledge/collections/10/ingest", {
    method: "POST",
    headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
    body: JSON.stringify({
      sourceTitle: "سياسة الإجازات",
      startId: 10,
      text: "يستحق الموظف إجازة سنوية مدفوعة الأجر لمدة واحد وعشرين يوماً بعد إتمام فترة الاختبار.",
    }),
  }), { DB: db });

  // English top-1 retrieval + citation check
  const enSearch = await (
    await app.fetch(new Request("https://api.test/api/knowledge/search", {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ query: "company_id tenant isolation database", topK: 3 }),
    }), { DB: db })
  ).json();
  assert.ok(enSearch.count >= 1);
  assert.equal(enSearch.citations[0].sourceTitle, "Security Policy");
  assert.equal(enSearch.citations[0].language, "en");
  assert.ok(enSearch.citations[0].score > 0.2);

  // Arabic top-1 retrieval + citation check
  const arSearch = await (
    await app.fetch(new Request("https://api.test/api/knowledge/search", {
      method: "POST",
      headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
      body: JSON.stringify({ query: "إجازة سنوية الموظف", topK: 3 }),
    }), { DB: db })
  ).json();
  assert.ok(arSearch.count >= 1);
  assert.equal(arSearch.citations[0].sourceTitle, "سياسة الإجازات");
  assert.equal(arSearch.citations[0].language, "ar");

  // Cross-tenant search by Tenant B MUST return 0 citations
  const cross = await (
    await app.fetch(new Request("https://api.test/api/knowledge/search", {
      method: "POST",
      headers: { authorization: `Bearer ${tokB}`, "content-type": "application/json" },
      body: JSON.stringify({ query: "company_id tenant isolation إجازة سنوية", topK: 5 }),
    }), { DB: db })
  ).json();
  assert.equal(cross.count, 0);

  // Defense-in-depth: even if foreign chunk passed directly into rankChunksHybrid, it is dropped!
  const directCheck = rankChunksHybrid({
    query: "secret",
    tenantCompanyId: 2,
    chunks: [{ company_id: 1, id: 1, collection_id: 10, source_title: "Secret", language: "en", content: "secret data" }],
  });
  assert.equal(directCheck.length, 0);
});

test("ES-10 live request quota enforcement (85% sheds non-critical RAG, 95% rejects all with Retry-After)", async () => {
  const db = seedDb();
  const secret = "es10-test-jwt-secret-key-at-least-32-bytes-long";
  let used = 86;
  const app = createCoreApiApp({
    passwordHasher: createLegacyBcryptOnlyAdapter(verifyBcrypt),
    resolveTenantContext: createJwtTenantResolver({ getJwtSecret: () => secret }),
    async quotaCheckFn() {
      return { used, limit: 100 };
    },
  });
  const tokA = await signJwtHs256({ sub: 10, companyId: 1, role: "Admin" }, secret, { issuer: "TaskTune", audience: "TaskTuneClient" });

  // At 86%: non-critical RAG search is SHED with 503 + Retry-After
  const shedResp = await app.fetch(new Request("https://api.test/api/knowledge/search", {
    method: "POST",
    headers: { authorization: `Bearer ${tokA}`, "content-type": "application/json" },
    body: JSON.stringify({ query: "anything" }),
  }), { DB: db });
  assert.equal(shedResp.status, 503);
  assert.equal(shedResp.headers.get("retry-after"), "900");

  // At 96%: even critical /api/tasks is REJECTED with 503 + Retry-After: 3600
  used = 96;
  const rejResp = await app.fetch(new Request("https://api.test/api/tasks", {
    headers: { authorization: `Bearer ${tokA}` },
  }), { DB: db });
  assert.equal(rejResp.status, 503);
  assert.equal(rejResp.headers.get("retry-after"), "3600");
});
