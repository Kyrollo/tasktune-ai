// CF-06 Hybrid RAG (Vectorize + D1 Lexical + Reciprocal Rank Fusion)
// Invariants:
//   - Mandatory company_id tenant filter on BOTH Vectorize and D1 queries (zero cross-tenant leakage)
//   - Reciprocal Rank Fusion (RRF, k=60)
//   - Pluggable multilingual embedding adapter (mocked locally; live external model explicitly gated)

import { GatewayError } from "./errors.mjs";

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export class LocalVectorizeMockIndex {
  constructor() {
    this.vectors = new Map();
  }

  async upsert(records) {
    for (const r of records) {
      if (!r?.metadata?.company_id) {
        throw new Error("Vectorize record must include metadata.company_id");
      }
      this.vectors.set(String(r.id), r);
    }
    return { count: records.length };
  }

  async deleteByIds(ids) {
    for (const id of ids) this.vectors.delete(String(id));
    return { count: ids.length };
  }

  async query(queryVector, { topK = 10, filter } = {}) {
    if (!filter || filter.company_id === undefined || filter.company_id === null) {
      throw new GatewayError(500, "TENANT_FILTER_REQUIRED", "Vectorize query MUST specify filter.company_id.");
    }
    const targetCompany = Number(filter.company_id);
    const scored = [];
    for (const rec of this.vectors.values()) {
      if (Number(rec.metadata.company_id) !== targetCompany) continue;
      if (filter.collection_id !== undefined && Number(rec.metadata.collection_id) !== Number(filter.collection_id)) continue;
      const score = cosineSimilarity(queryVector, rec.values);
      scored.push({ id: rec.id, score, metadata: rec.metadata });
    }
    scored.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
    return { matches: scored.slice(0, topK) };
  }
}

export function reciprocalRankFusion(rankedLists, { k = 60, topK = 10 } = {}) {
  const scores = new Map();
  const meta = new Map();
  for (const list of rankedLists) {
    for (let rank = 0; rank < list.length; rank += 1) {
      const item = list[rank];
      const id = String(item.id);
      scores.set(id, (scores.get(id) || 0) + 1 / (k + rank + 1));
      if (!meta.has(id)) meta.set(id, item);
    }
  }
  return Array.from(scores.entries())
    .map(([id, rrfScore]) => ({ ...meta.get(id), id, rrfScore: Number(rrfScore.toFixed(6)) }))
    .sort((a, b) => b.rrfScore - a.rrfScore || String(a.id).localeCompare(String(b.id)))
    .slice(0, topK);
}

export async function hybridRagSearch({ companyId, query, collectionId = null, topK = 5, lexicalDocs = [], vectorIndex, embedFn }) {
  if (!Number.isInteger(Number(companyId)) || Number(companyId) <= 0) {
    throw new GatewayError(401, "INVALID_TENANT", "Valid companyId is required for hybrid RAG.");
  }
  // 1. Lexical ranking (tenant-filtered)
  const terms = String(query || "").toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
  const lexicalRanked = lexicalDocs
    .filter((d) => Number(d.companyId) === Number(companyId) && (collectionId === null || Number(d.collectionId) === Number(collectionId)))
    .map((d) => {
      const hay = `${d.title || ""} ${d.content || ""}`.toLowerCase();
      let hits = 0;
      for (const t of terms) if (hay.includes(t)) hits += 1;
      return { id: String(d.id), companyId: Number(d.companyId), title: d.title, score: terms.length ? hits / terms.length : 0 };
    })
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, topK * 2);

  // 2. Vectorize dense ranking (mandatory company_id filter!)
  let vectorRanked = [];
  if (vectorIndex && typeof embedFn === "function") {
    const qVec = await embedFn(query);
    const filter = { company_id: Number(companyId), ...(collectionId !== null ? { collection_id: Number(collectionId) } : {}) };
    const vRes = await vectorIndex.query(qVec, { topK: topK * 2, filter });
    vectorRanked = (vRes.matches || []).map((m) => ({
      id: String(m.id),
      companyId: Number(m.metadata.company_id),
      title: m.metadata.title || "",
      score: m.score,
    }));
  }

  return reciprocalRankFusion([lexicalRanked, vectorRanked], { k: 60, topK });
}

export function computeRetrievalMetrics(evaluations, k = 5) {
  let recallHits = 0;
  let precisionSum = 0;
  let mrrSum = 0;
  let ndcgSum = 0;
  let crossTenantLeaks = 0;

  for (const ev of evaluations) {
    const expectedSet = new Set(ev.expectedIds.map(String));
    const topK = ev.results.slice(0, k);
    const top10 = ev.results.slice(0, 10);

    for (const r of ev.results) {
      if (Number(r.companyId) !== Number(ev.companyId)) crossTenantLeaks += 1;
    }

    let hitsInK = 0;
    for (const r of topK) {
      if (expectedSet.has(String(r.id))) hitsInK += 1;
    }
    if (hitsInK > 0) recallHits += 1;
    precisionSum += hitsInK / k;

    let rr = 0;
    for (let i = 0; i < top10.length; i += 1) {
      if (expectedSet.has(String(top10[i].id))) {
        rr = 1 / (i + 1);
        break;
      }
    }
    mrrSum += rr;

    let dcg = 0;
    for (let i = 0; i < top10.length; i += 1) {
      if (expectedSet.has(String(top10[i].id))) {
        dcg += 1 / Math.log2(i + 2);
      }
    }
    let idcg = 0;
    for (let i = 0; i < Math.min(expectedSet.size, 10); i += 1) {
      idcg += 1 / Math.log2(i + 2);
    }
    ndcgSum += idcg > 0 ? dcg / idcg : 0;
  }

  const n = evaluations.length || 1;
  return {
    totalQueries: evaluations.length,
    recallAt5: Number((recallHits / n).toFixed(4)),
    precisionAt5: Number((precisionSum / n).toFixed(4)),
    mrrAt10: Number((mrrSum / n).toFixed(4)),
    ndcgAt10: Number((ndcgSum / n).toFixed(4)),
    crossTenantLeaks,
  };
}
