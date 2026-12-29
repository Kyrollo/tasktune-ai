# CF-02 — RAG & Vectorize Analysis (Qdrant → Cloudflare Vectorize)

## 1. Current implementation (verified in source)

- **Vector store:** `KnowledgeVectorStore.cs` (Qdrant client via HTTP; optional fallback).
- **Embeddings:** `KnowledgeEmbeddingService.cs` — **384-dim** L2-normalized signed feature-hash fallback (`local-hash-v1`), OR remote OpenAI / Gemini embeddings when configured.
- **Metric:** Cosine similarity (`CosineSimilarity` helper in `KnowledgeEmbeddingService.cs`).
- **Frozen Worker RAG baselines** (`workers/api/src/services/rag_engine*.mjs`): untouched in CF-02.

## 2. Observed baseline evaluation results (`CF02-TEST-W34`, 2026-12-29)

| Dataset | Engine | Monolingual R@1 / MRR | Cross-lingual EN↔AR (n=2) | OOD FPR | Cross-tenant leaks |
|---|---|---:|---:|---:|---:|
| Dev (52 pos / 50 OOD) | V2 | `1.00` / `1.00` | — | `6.0%` (`3/50`) | `0` |
| Dev (52 pos / 50 OOD) | V3 | `1.00` / `1.00` | — | `2.0%` (`1/50`) | `0` |
| Holdout v1 (9 pos / 4 OOD) | V2 | `0.56` overall | `0/2` (`r1=0`) | `25.0%` (`1/4`) | `0` |
| Holdout v2 (14 mono / 2 xl / 16 OOD) | V2 | `1.00` / `1.00` | **`0/2`** (`r1=0`) | `12.5%` (`2/16`) | `0` |
| Holdout v2 | V3 | `0.929` / `0.929` | **`0/2`** (`r1=0`) | **`0%`** (`0/16`) | `0` |
| Holdout v2 | V3.1 | **`1.00` / `1.00`** | **`0/2`** (`r1=0`) | **`0%`** (`0/16`) | `0` |

## 3. Critical cross-lingual finding

All three frozen engines (V2, V3, V3.1) score **`0/2` (`r1=0`) on EN↔AR cross-lingual holdout v2 queries** (*"مدة الاحتفاظ بالسجلات قبل الحذف"* → Data Retention Policy; *"emergency outage support team 24/7"* → دليل الدعم الفني).
**Cause:** lexical/BM25 + local feature hashing shares zero cross-script vocabulary between English and Arabic.
**Vectorize implication:** Moving from Qdrant to Vectorize alone will **not** fix `0/2` cross-lingual recall. Fixing it requires a real **multilingual external embedding model** (e.g., `text-embedding-3-small`, 1536-dim, or multilingual equivalent), with versioned re-indexing metadata stored in D1.

## 4. Qdrant → Vectorize mapping & spike result (`CF02-SPK-03`)

- **Dimensions:** `384` (current fallback) and `1536` (OpenAI standard) are both within Vectorize's documented limit (`<= 1536` dims).
- **Metric:** `cosine` supported natively.
- **Tenant isolation:** Vectorize requires explicit metadata filtering on `company_id` (validated in `CF02-SPK-03`: identical vectors for tenant `1` vs tenant `2` returned **only** tenant `1`). Always treat metadata filter omission as a P0 security bug.
- **Hybrid BM25/RRF:** Vectorize provides dense ANN only; combine with D1 FTS5/BM25 keyword search in the Worker to preserve hybrid retrieval.
- **No remote Vectorize index created during CF-02.**
