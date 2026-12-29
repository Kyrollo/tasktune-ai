# ES-8 V3.1 Frozen Pilot Baseline (`$0.00/mo` — NOT Production Approval)

**Date:** `2026-12-21` · **Status:** **FROZEN AS `$0.00/mo` PILOT BASELINE**
**Change Policy:** No additional retrieval changes unless a reproducible critical defect is discovered. Never tune against Holdout V1 or Holdout V2.

## 1. Recorded Metrics

| Dataset | `Recall@1` | `Recall@3` | `MRR` | `P@1` / `P@3` | `OOD FPR` | Cross-Tenant Leaks |
|---|---:|---:|---:|---:|---:|---:|
| **Dev (`52` pos / `50` OOD)** | `1.000` | `1.000` | `1.000` | — | `0.020` (`1/50`) | **`0`** |
| **V2 Regression Suite (`9` pos)** | `1.00` | `1.00` | `1.00` | — | `0.00` (`0/2`) | **`0`** |
| **Holdout V2 (`14` mono / `16` OOD, unseen)** | **`1.000`** | **`1.000`** | **`1.000`** | **`1.000 / 1.000`** | **`0.000` (`0/16`)** | **`0`** |
| **Holdout V1 (`9` pos / `4` OOD, frozen)** | `0.56` | `0.56` | `0.56` | `0.56 / 0.56` | `0.25` (`1/4`) | **`0`** |

## 3. Frozen SHA-256 Checksums
- `workers/api/src/services/rag_engine_v2_baseline.mjs`: `5C80877AEFE05F15EBD609873C0C887EE39BCCBEF5795FBD3E9509E2BF3988AD`
- `workers/api/src/services/rag_engine_v3_baseline.mjs`: `EF7F00DFB8CE78BFAE165F8F5033F4E60415E7972E72AC1AB4FE60E8EBE5A43A`
- `workers/api/src/services/rag_engine.mjs` *(active V3.1)*: `89CB12643980D43898907A6A68A790DF5FE5B3F85E39EE499D3D54782D1DC03F`
- `workers/api/tests/es8_rag_holdout_eval.test.mjs`: `5E68A2C3A1F1E62E996FF2F6411FAB3F4395AB2675A0BFF7105DAD7CDE5B15C4`
- `workers/api/tests/es8_rag_holdout_v2_eval.test.mjs`: `9228F53511003123DCCB7168649FD05B456CF67061FF304DB38EAC63DB85ED`
- Live preview deployment: `https://tasktune-es2-api-probe.es2-feasibility.workers.dev` (`Version c779d3b8-fb46-415f-b3f2-808f63a00f1d`).

## 2. Documented Known Limitations
1. **Cross-lingual retrieval (`AR↔EN` = `0.00`):** Normalized lexical + 384-d feature-hash embeddings cannot bridge Arabic↔English semantics. Requires a tenant-configured BYOK multilingual embedding model if cross-lingual search becomes a product requirement.
2. **Holdout V1 `"نتائج"` false positive (`1/4` OOD in tiny 6-doc corpus):** `"نتائج مباريات كرة القدم في الدوري الأوروبي"` matched `مكافآت الأداء السنوية` (`0.3025`) because `"نتائج"` occurred in only 1 of 6 docs (`df === 1`, `len >= 5`) and cleared the rare-sparse-term gate. Larger real tenant corpora naturally raise `df` of generic terms like `"نتائج"`.
3. **Synthetic eval caveat:** Pilot baseline only — **not** production sign-off.
