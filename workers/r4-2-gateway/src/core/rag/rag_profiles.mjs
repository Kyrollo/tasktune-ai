// Revision 4 Phase R2 — RAG & Embedding Profiles, D1 FTS5 Lexical Default, & Live D1 ACL Enforcement
// Invariants (ADR-006 §7, RSK-09, RSK-21, RSK-25):
//   - Zero-budget default: D1 FTS5 lexical search (honestly NOT equivalent to semantic vector retrieval)
//   - Semantic vector search remains DISABLED until a verified EU-compatible vector DB is approved
//   - Per-collection embedding metadata: provider, model, dimensions, version, chunking_config_json,
//     index_version, region_tag, reindexing_status, vector_store
//   - Rejects incompatible embedding dimension/model changes with 409 EMBEDDING_PROFILE_MISMATCH
//   - Safe shadow re-indexing flips index_version atomically while keeping lexical FTS5 operational
//   - Rebuild helper (`rebuildKnowledgeFts5`) supports D1 backup/restore virtual-table recovery (RSK-25)
//   - Live D1 `knowledge_access_grants` ACL ALWAYS filters retrieved chunks before prompt assembly!

import { GatewayError, jsonResponse, readBoundedJson } from "../errors.mjs";

export const LEXICAL_SEARCH_DISCLOSURE =
  "Using EU-resident D1 FTS5 lexical search ($0 default). Semantic vector search is disabled until an EU-compatible vector store is verified; cross-lingual EN<->AR semantic recall is limited to lexical token overlap.";

function nowIso() {
  return new Date().toISOString();
}

function parseChunkingConfig(raw) {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        strategy: String(parsed.strategy || "fixed_chars"),
        chunkSize: Math.min(Math.max(Number(parsed.chunkSize || 800), 100), 8000),
        overlap: Math.min(Math.max(Number(parsed.overlap || 100), 0), 1000),
      };
    }
  } catch { /* fallback */ }
  return { strategy: "fixed_chars", chunkSize: 800, overlap: 100 };
}

// ── Pluggable Abstractions (Independent of LLM Provider) ─────────────────

export class LocalDeterministicEmbeddingProvider {
  constructor({ providerId = "local_fake", modelId = "fake-embed-eu-384", dimensions = 384, version = "v1" } = {}) {
    this.providerId = providerId;
    this.modelId = modelId;
    this.dimensions = dimensions;
    this.version = version;
  }

  async embed(texts) {
    const list = Array.isArray(texts) ? texts : [String(texts || "")];
    return list.map((t) => {
      const vec = new Array(this.dimensions).fill(0);
      const norm = String(t || "").toLowerCase();
      for (let i = 0; i < norm.length; i += 1) {
        vec[i % this.dimensions] += ((norm.charCodeAt(i) % 97) + 1) / 100;
      }
      return vec;
    });
  }
}

export class DisabledSemanticVectorStore {
  constructor() {
    this.adapterName = "disabled";
    this.semanticEnabled = false;
  }

  async upsert() {
    throw new GatewayError(503, "SEMANTIC_VECTOR_SEARCH_DISABLED", "Semantic vector search is disabled in the $0 release (D1 FTS5 lexical search is active).");
  }

  async query() {
    return { matches: [], semanticSearchEnabled: false, searchMode: "d1_fts5_lexical" };
  }

  async deleteByIds() {
    return { deleted: 0, semanticSearchEnabled: false };
  }
}

export class D1Fts5LexicalStore {
  constructor(db) {
    this.db = db;
    this.adapterName = "d1_fts5_lexical";
    this.semanticEnabled = false;
  }

  async search(tenant, { query, collectionId = null, topK = 5 } = {}) {
    return fts5LexicalSearchWithD1Acl(this.db, tenant, { query, collectionId, topK });
  }
}

// ── FTS5 Query Sanitizer & Rebuild Helper (RSK-25) ───────────────────────

export function sanitizeFts5Query(rawQuery) {
  // Preserve Unicode letters/digits (English + Arabic \u0600-\u06FF) while stripping FTS5 operators/punctuation
  const tokens = String(rawQuery || "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t.replace(/"/g, "")}"`).join(" OR ");
}

/**
 * Rebuilds the external-content FTS5 virtual table from canonical `knowledge_chunks`.
 * Required after D1 export/restore because standard SQLite/D1 dump imports restrict virtual tables (RSK-25).
 */
export async function rebuildKnowledgeFts5(db) {
  await db
    .prepare("INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES ('rebuild')")
    .run();
  const countRow = await db.prepare("SELECT COUNT(*) AS cnt FROM knowledge_chunks").first();
  return {
    rebuilt: true,
    indexedChunks: Number(countRow?.cnt || 0),
    searchMode: "d1_fts5_lexical",
    rebuiltAt: nowIso(),
  };
}

// ── Collection Embedding Profiles & Mismatch / Shadow Re-Index Guards ────

export async function getCollectionProfile(db, companyId, collectionId) {
  const col = await db
    .prepare("SELECT id, name, updated_at FROM knowledge_collections WHERE company_id = ? AND id = ?")
    .bind(Number(companyId), Number(collectionId))
    .first();
  if (!col) throw new GatewayError(404, "NOT_FOUND", "Knowledge collection not found.");

  const row = await db
    .prepare(
      `SELECT company_id, collection_id, embedding_provider_id, embedding_model, embedding_dimensions,
              embedding_version, chunking_config_json, index_version, region_tag, reindexing_status,
              vector_store, search_mode, last_reindexed_at, updated_at
       FROM knowledge_collection_profiles
       WHERE company_id = ? AND collection_id = ?`,
    )
    .bind(Number(companyId), Number(collectionId))
    .first();

  if (!row) {
    return {
      companyId: Number(companyId),
      collectionId: Number(collectionId),
      embeddingProviderId: null,
      embeddingModel: null,
      embeddingDimensions: null,
      embeddingVersion: "v1",
      chunkingConfig: parseChunkingConfig(null),
      indexVersion: 1,
      regionTag: "eu",
      reindexingStatus: "none",
      vectorStore: "disabled",
      searchMode: "d1_fts5_lexical",
      semanticSearchEnabled: false,
      disclosure: LEXICAL_SEARCH_DISCLOSURE,
      lastReindexedAt: null,
      updatedAt: col.updated_at,
    };
  }
  return {
    companyId: Number(row.company_id),
    collectionId: Number(row.collection_id),
    embeddingProviderId: row.embedding_provider_id ?? null,
    embeddingModel: row.embedding_model ?? null,
    embeddingDimensions: row.embedding_dimensions !== null ? Number(row.embedding_dimensions) : null,
    embeddingVersion: row.embedding_version,
    chunkingConfig: parseChunkingConfig(row.chunking_config_json),
    indexVersion: Number(row.index_version),
    regionTag: row.region_tag,
    reindexingStatus: row.reindexing_status,
    vectorStore: row.vector_store,
    searchMode: row.search_mode,
    semanticSearchEnabled: false,
    disclosure: LEXICAL_SEARCH_DISCLOSURE,
    lastReindexedAt: row.last_reindexed_at ?? null,
    updatedAt: row.updated_at,
  };
}

export async function updateCollectionProfile(db, tenant, collectionId, body, { semanticEnabled = false } = {}) {
  const current = await getCollectionProfile(db, tenant.companyId, collectionId);
  const nextProvider = body?.embeddingProviderId !== undefined ? (body.embeddingProviderId ? String(body.embeddingProviderId).trim().toLowerCase() : null) : current.embeddingProviderId;
  const nextModel = body?.embeddingModel !== undefined ? (body.embeddingModel ? String(body.embeddingModel).trim() : null) : current.embeddingModel;
  const nextDims = body?.embeddingDimensions !== undefined ? (body.embeddingDimensions !== null ? Math.trunc(Number(body.embeddingDimensions)) : null) : current.embeddingDimensions;
  const nextVersion = body?.embeddingVersion ? String(body.embeddingVersion).trim().slice(0, 40) : current.embeddingVersion;
  const nextChunking = body?.chunkingConfig ? parseChunkingConfig(body.chunkingConfig) : current.chunkingConfig;
  const nextRegion = body?.regionTag ? String(body.regionTag).trim().toLowerCase() : current.regionTag;

  if (nextDims !== null && (!Number.isInteger(nextDims) || nextDims < 8 || nextDims > 8192)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "embeddingDimensions must be an integer between 8 and 8192.");
  }
  if (body?.vectorStore && body.vectorStore !== "disabled" && !semanticEnabled) {
    throw new GatewayError(
      503,
      "SEMANTIC_VECTOR_SEARCH_DISABLED",
      "Semantic vector stores are disabled under the $0 plan; collection remains on EU D1 FTS5 lexical search.",
    );
  }

  // Prevent silently mixing incompatible embedding dimensions, providers, or models!
  const hasExistingProfile = Boolean(current.embeddingProviderId || current.embeddingModel || current.embeddingDimensions);
  const profileChanged =
    hasExistingProfile &&
    (nextProvider !== current.embeddingProviderId ||
      nextModel !== current.embeddingModel ||
      nextDims !== current.embeddingDimensions ||
      nextVersion !== current.embeddingVersion);

  if (profileChanged && body?.confirmReindex !== true) {
    throw new GatewayError(
      409,
      "EMBEDDING_PROFILE_MISMATCH",
      `Changing embedding profile from (${current.embeddingProviderId}/${current.embeddingModel}/${current.embeddingDimensions}d) to (${nextProvider}/${nextModel}/${nextDims}d) requires confirmReindex=true to prevent mixing incompatible embeddings.`,
    );
  }

  const ts = nowIso();
  const nextStatus = profileChanged ? "stale" : current.reindexingStatus;
  await db
    .prepare(
      `INSERT INTO knowledge_collection_profiles
         (company_id, collection_id, embedding_provider_id, embedding_model, embedding_dimensions,
          embedding_version, chunking_config_json, index_version, region_tag, reindexing_status,
          vector_store, search_mode, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'disabled', 'd1_fts5_lexical', ?)
       ON CONFLICT (company_id, collection_id) DO UPDATE SET
         embedding_provider_id = excluded.embedding_provider_id,
         embedding_model = excluded.embedding_model,
         embedding_dimensions = excluded.embedding_dimensions,
         embedding_version = excluded.embedding_version,
         chunking_config_json = excluded.chunking_config_json,
         region_tag = excluded.region_tag,
         reindexing_status = excluded.reindexing_status,
         updated_at = excluded.updated_at`,
    )
    .bind(
      tenant.companyId,
      Number(collectionId),
      nextProvider,
      nextModel,
      nextDims,
      nextVersion,
      JSON.stringify(nextChunking),
      current.indexVersion,
      nextRegion,
      nextStatus,
      ts,
    )
    .run();

  return getCollectionProfile(db, tenant.companyId, collectionId);
}

/**
 * Validates that an incoming vector write matches the collection's declared embedding profile.
 * Never allows mixing incompatible dimensions or models.
 */
export function assertEmbeddingCompatibleWithProfile(profile, { providerId, modelId, dimensions, version = "v1" }) {
  if (profile.embeddingDimensions !== null && Number(dimensions) !== Number(profile.embeddingDimensions)) {
    throw new GatewayError(
      409,
      "EMBEDDING_PROFILE_MISMATCH",
      `Embedding dimension mismatch: collection requires ${profile.embeddingDimensions}d, got ${dimensions}d.`,
    );
  }
  if (profile.embeddingProviderId && providerId && String(providerId).toLowerCase() !== profile.embeddingProviderId) {
    throw new GatewayError(
      409,
      "EMBEDDING_PROFILE_MISMATCH",
      `Embedding provider mismatch: collection requires '${profile.embeddingProviderId}', got '${providerId}'.`,
    );
  }
  if (profile.embeddingModel && modelId && String(modelId) !== profile.embeddingModel) {
    throw new GatewayError(
      409,
      "EMBEDDING_PROFILE_MISMATCH",
      `Embedding model mismatch: collection requires '${profile.embeddingModel}', got '${modelId}'.`,
    );
  }
  if (profile.embeddingVersion && version && String(version) !== profile.embeddingVersion) {
    throw new GatewayError(
      409,
      "EMBEDDING_PROFILE_MISMATCH",
      `Embedding version mismatch: collection requires '${profile.embeddingVersion}', got '${version}'.`,
    );
  }
}

/**
 * Shadow re-index workflow: transitions profile `reindexing` -> rebuilds lexical FTS5 -> atomically increments `index_version` -> `ready`.
 * Lexical FTS5 remains operational throughout.
 */
export async function runSafeCollectionReindex(db, tenant, collectionId) {
  const profile = await getCollectionProfile(db, tenant.companyId, collectionId);
  const tsStart = nowIso();
  await db
    .prepare(
      `INSERT INTO knowledge_collection_profiles
         (company_id, collection_id, embedding_provider_id, embedding_model, embedding_dimensions,
          embedding_version, chunking_config_json, index_version, region_tag, reindexing_status,
          vector_store, search_mode, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reindexing', 'disabled', 'd1_fts5_lexical', ?)
       ON CONFLICT (company_id, collection_id) DO UPDATE SET
         reindexing_status = 'reindexing',
         updated_at = excluded.updated_at`,
    )
    .bind(
      tenant.companyId,
      Number(collectionId),
      profile.embeddingProviderId,
      profile.embeddingModel,
      profile.embeddingDimensions,
      profile.embeddingVersion,
      JSON.stringify(profile.chunkingConfig),
      profile.indexVersion,
      profile.regionTag,
      tsStart,
    )
    .run();

  await rebuildKnowledgeFts5(db);
  const chunkCnt = await db
    .prepare("SELECT COUNT(*) AS cnt FROM knowledge_chunks WHERE company_id = ? AND collection_id = ?")
    .bind(tenant.companyId, Number(collectionId))
    .first();

  const tsDone = nowIso();
  const nextVersion = profile.indexVersion + 1;
  await db
    .prepare(
      `UPDATE knowledge_collection_profiles
       SET index_version = ?, reindexing_status = 'ready', last_reindexed_at = ?, updated_at = ?
       WHERE company_id = ? AND collection_id = ?`,
    )
    .bind(nextVersion, tsDone, tsDone, tenant.companyId, Number(collectionId))
    .run();

  return {
    collectionId: Number(collectionId),
    previousIndexVersion: profile.indexVersion,
    indexVersion: nextVersion,
    reindexingStatus: "ready",
    chunksReindexed: Number(chunkCnt?.cnt || 0),
    searchMode: "d1_fts5_lexical",
    semanticSearchEnabled: false,
    completedAt: tsDone,
  };
}

// ── Live D1 FTS5 Lexical Search + Mandatory D1 ACL Re-Verification ───────

export async function fts5LexicalSearchWithD1Acl(db, tenant, { query, collectionId = null, topK = 5 } = {}) {
  if (!tenant || !Number.isInteger(Number(tenant.companyId)) || Number(tenant.companyId) <= 0) {
    throw new GatewayError(401, "INVALID_TENANT", "Valid tenant context is required.");
  }
  const rawQuery = typeof query === "string" ? query.trim() : "";
  if (!rawQuery || rawQuery.length > 500) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Query (1..500 chars) is required.");
  }
  const cid = Number(tenant.companyId);
  const uid = Number(tenant.userId);
  const limit = Math.min(Math.max(Number(topK || 5), 1), 20);
  const isPrivileged = ["Admin", "CEO", "HR"].includes(tenant.role);

  const ftsQuery = sanitizeFts5Query(rawQuery);
  let candidates = [];
  if (ftsQuery) {
    try {
      const ftsRes = await db
        .prepare(
          collectionId !== null
            ? `SELECT kc.id, kc.collection_id, kc.source_title, kc.language, kc.content,
                      bm25(knowledge_chunks_fts) AS rank_score
               FROM knowledge_chunks_fts
               JOIN knowledge_chunks kc ON kc.rowid = knowledge_chunks_fts.rowid
               WHERE knowledge_chunks_fts MATCH ? AND kc.company_id = ? AND kc.collection_id = ?
               ORDER BY rank_score ASC
               LIMIT ?`
            : `SELECT kc.id, kc.collection_id, kc.source_title, kc.language, kc.content,
                      bm25(knowledge_chunks_fts) AS rank_score
               FROM knowledge_chunks_fts
               JOIN knowledge_chunks kc ON kc.rowid = knowledge_chunks_fts.rowid
               WHERE knowledge_chunks_fts MATCH ? AND kc.company_id = ?
               ORDER BY rank_score ASC
               LIMIT ?`,
        )
        .bind(...(collectionId !== null ? [ftsQuery, cid, Number(collectionId), limit * 3] : [ftsQuery, cid, limit * 3]))
        .all();
      candidates = (ftsRes.results || []).map((r) => ({
        chunkId: Number(r.id),
        collectionId: Number(r.collection_id),
        title: r.source_title,
        language: r.language,
        content: r.content,
        score: Number((1 / (1 + Math.abs(Number(r.rank_score || 0)))).toFixed(4)),
      }));
    } catch {
      candidates = [];
    }
  }

  // Fallback substring scan strictly inside this company_id (handles short/partial Arabic morphological prefixes)
  if (candidates.length === 0) {
    const terms = rawQuery.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    const fallbackRes = await db
      .prepare(
        collectionId !== null
          ? "SELECT id, collection_id, source_title, language, content FROM knowledge_chunks WHERE company_id = ? AND collection_id = ? LIMIT 200"
          : "SELECT id, collection_id, source_title, language, content FROM knowledge_chunks WHERE company_id = ? LIMIT 200",
      )
      .bind(...(collectionId !== null ? [cid, Number(collectionId)] : [cid]))
      .all();
    candidates = (fallbackRes.results || [])
      .map((r) => {
        const hay = `${r.source_title} ${r.content}`.toLowerCase();
        let hits = 0;
        for (const t of terms) if (hay.includes(t)) hits += 1;
        return {
          chunkId: Number(r.id),
          collectionId: Number(r.collection_id),
          title: r.source_title,
          language: r.language,
          content: r.content,
          score: terms.length ? Number((hits / terms.length).toFixed(4)) : 0,
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || a.chunkId - b.chunkId)
      .slice(0, limit * 3);
  }

  if (candidates.length === 0) {
    return {
      query: rawQuery,
      searchMode: "d1_fts5_lexical",
      semanticSearchEnabled: false,
      disclosure: LEXICAL_SEARCH_DISCLOSURE,
      results: [],
      items: [],
    };
  }

  // Mandatory live D1 ACL check before ANY chunk is returned or enters an AI prompt!
  const userMeta = await db
    .prepare(
      `SELECT u.role_code, oa.department_id, oa.position_id
       FROM users u
       LEFT JOIN user_org_assignments oa ON oa.company_id = u.company_id AND oa.user_id = u.id
       WHERE u.company_id = ? AND u.id = ? AND u.is_active = 1`,
    )
    .bind(cid, uid)
    .first();
  if (!userMeta) {
    return {
      query: rawQuery,
      searchMode: "d1_fts5_lexical",
      semanticSearchEnabled: false,
      disclosure: LEXICAL_SEARCH_DISCLOSURE,
      results: [],
      items: [],
    };
  }

  const grantsRes = await db
    .prepare("SELECT collection_id, user_id, role_id, department_id, position_id FROM knowledge_access_grants WHERE company_id = ?")
    .bind(cid)
    .all();
  const grantsByCol = new Map();
  for (const g of grantsRes.results || []) {
    const colId = Number(g.collection_id);
    if (!grantsByCol.has(colId)) grantsByCol.set(colId, []);
    grantsByCol.get(colId).push(g);
  }

  const verified = [];
  for (const cand of candidates) {
    if (!isPrivileged) {
      const colGrants = grantsByCol.get(cand.collectionId) || [];
      if (colGrants.length > 0) {
        const permitted = colGrants.some(
          (g) =>
            (g.user_id !== null && Number(g.user_id) === uid) ||
            (g.role_id !== null && userMeta.role_code !== null && Number(g.role_id) === Number(userMeta.role_code)) ||
            (g.department_id !== null && userMeta.department_id !== null && Number(g.department_id) === Number(userMeta.department_id)) ||
            (g.position_id !== null && userMeta.position_id !== null && Number(g.position_id) === Number(userMeta.position_id)),
        );
        if (!permitted) continue;
      }
    }
    verified.push({
      chunkId: cand.chunkId,
      id: String(cand.chunkId),
      companyId: cid,
      collectionId: cand.collectionId,
      title: cand.title,
      language: cand.language,
      snippet: String(cand.content || "").slice(0, 300),
      content: cand.content,
      score: cand.score,
    });
    if (verified.length >= limit) break;
  }

  return {
    query: rawQuery,
    searchMode: "d1_fts5_lexical",
    semanticSearchEnabled: false,
    disclosure: LEXICAL_SEARCH_DISCLOSURE,
    results: verified,
    items: verified,
  };
}

export async function handleRagProfileRoute({ request, env, path, tenant, correlationId }) {
  const db = env.DB;
  const isAdmin = ["CEO", "Admin", "HR"].includes(tenant.role);

  const profMatch = path.match(/^\/api\/knowledge\/collections\/(\d+)\/profile$/);
  if (profMatch) {
    const colId = Number(profMatch[1]);
    if (request.method === "GET") {
      return jsonResponse(await getCollectionProfile(db, tenant.companyId, colId), 200, correlationId);
    }
    if (request.method === "PUT") {
      if (!isAdmin) throw new GatewayError(403, "FORBIDDEN", "Admin or HR role required to update embedding profile.");
      const body = await readBoundedJson(request);
      return jsonResponse(
        await updateCollectionProfile(db, tenant, colId, body, {
          semanticEnabled: env?.SEMANTIC_VECTOR_SEARCH_ENABLED === "true",
        }),
        200,
        correlationId,
      );
    }
  }

  const reindexMatch = path.match(/^\/api\/knowledge\/collections\/(\d+)\/reindex$/);
  if (reindexMatch && request.method === "POST") {
    if (!isAdmin) throw new GatewayError(403, "FORBIDDEN", "Admin or HR role required to re-index collection.");
    return jsonResponse(await runSafeCollectionReindex(db, tenant, Number(reindexMatch[1])), 200, correlationId);
  }

  if (path === "/api/knowledge/fts5/rebuild" && request.method === "POST") {
    if (!["CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Admin role required to rebuild FTS5 index.");
    return jsonResponse(await rebuildKnowledgeFts5(db), 200, correlationId);
  }

  return null;
}
