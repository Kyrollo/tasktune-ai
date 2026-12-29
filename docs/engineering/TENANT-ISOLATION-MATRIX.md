# TaskTune AI — Tenant-Isolation Threat & Test Matrix (Charter §8.5)

**Invariant (Sev-0 Stop-Ship):** Zero cross-tenant leakage across every storage, compute, retrieval, async, export, and logging boundary.

| # | Threat Family (§8.5) | Existing Coverage | Target Phase / Test File | Status |
|---|---|---|---|---|
| 1 | IDOR / BOLA across every resource family | `cf03`, `cf04_p0..p3`, `notification.test.mjs` (partial) | Phase B + `tests/isolation/` (G.2) | `IN_PROGRESS` |
| 2 | Tenant ID spoofing (URL, body, query, headers, token mismatch) | `assertBodyTenantMatches` + `rbac.mjs` | Track X1 property test + G.2 | `IN_PROGRESS` |
| 3 | Cross-tenant joins, references, FKs, bulk operations | `verify_r4_wave2.py` composite FK checks | X1 + C + G.2 | `PARTIAL` |
| 4 | Role escalation & tenant-owner / platform-admin boundary confusion | `cf04_p1_identity_rbac.test.mjs` | Phase C (`PlatformContext` isolation) + G.2 | `PLANNED` |
| 5 | Membership suspension/removal & stale session/cache behaviour | `assertActiveMembership` in `router.mjs` | X1 + C.9 + G.2 | `PARTIAL` |
| 6 | Cross-tenant cache key collision / poisoning | — (no KV cache yet) | C.6 (`env:tenant:planVersion`) + G.2 | `PLANNED` |
| 7 | R2 object path/metadata & presigned URL abuse | `cf06_integrations_and_quota.test.mjs` (adapter unit) | E.1 + G.2 + Phase H real R2 | `PARTIAL` |
| 8 | Vectorize metadata/namespace filtering & RAG prompt contamination | `cf06_multilingual_rag_eval.test.mjs` (mock embeddings) | E.5 (D1 ACL re-check per chunk) + H live | `PARTIAL` |
| 9 | Queue/Workflow message spoofing, replay & tenant-context loss | — | E.2 signed envelope + G.2 | `PLANNED` |
| 10 | Agent tool-call tenant escape & prompt-injection exfiltration | HMAC V4 (`r4_2_gateway.test.mjs`) | E.6 + G.2 | `PARTIAL` |
| 11 | Report, dashboard, CSV, export & audit-log leakage | `cf04_p2`/`p3` (partial) | B + C.8 + G.2 | `IN_PROGRESS` |
| 12 | Notification / email recipient leakage | `notification.test.mjs` | E.3 + G.2 | `PARTIAL` |
| 13 | Webhook replay & tenant/customer reference manipulation | `cf06` HMAC unit | D.3 + G.2 | `PARTIAL` |
| 14 | Backup / restore / export cross-tenant contamination | Local SQLite drill | C.8 + G.7 | `PLANNED` |
| 15 | Concurrent A/B request interleaving & hot-tenant load | — | X1 (100 parallel mixed) + G.6 k6 | `PLANNED` |
| 16 | Suspended / deleted tenant access & delayed background jobs | — | C.2/C.9 + G.2 | `PLANNED` |
| 17 | Platform support impersonation / access audit | — | C.4 (`platform_audit_log`) + G.2 | `PLANNED` |
