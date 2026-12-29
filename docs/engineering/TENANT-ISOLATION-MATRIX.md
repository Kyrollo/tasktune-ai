# TaskTune AI — Tenant-Isolation Threat & Test Matrix (Charter §8.5)

**Invariant (Sev-0 Stop-Ship):** Zero cross-tenant leakage across every storage, compute, retrieval, async, export, and logging boundary.

| # | Threat Family (§8.5) | Existing Coverage | Target Phase / Test File | Status |
|---|---|---|---|---|
| 1 | IDOR / BOLA across every resource family | `cf03`, `cf04_p0..p3`, `phase_b`, `phase_c` | `tests/isolation/` (G.2) | `LOCAL_PASS` |
| 2 | Tenant ID spoofing (URL, body, query, headers, token mismatch) | `assertBodyTenantMatches`, `x1_identity_isolation.test.mjs` | G.2 fuzz | `LOCAL_PASS` |
| 3 | Cross-tenant joins, references, FKs, bulk operations | `verify_r4_wave2.py`, `0014` composite FKs | G.2 | `LOCAL_PASS` |
| 4 | Role escalation & tenant-owner / platform-admin boundary confusion | `cf04_p1`, `phase_c_control_plane.test.mjs` (`PlatformContext`) | G.2 | `LOCAL_PASS` |
| 5 | Membership suspension/removal & stale session/cache behaviour | `assertActiveMembership`, `x1_identity_isolation`, `phase_c` | G.2 | `LOCAL_PASS` |
| 6 | Cross-tenant cache key collision / poisoning | `cacheKey = env:tenant:id:vPlanVersion` (`control_plane_repo.mjs`) | G.2 | `LOCAL_PASS` |
| 7 | R2 object path/metadata & presigned URL abuse | `cf06_integrations_and_quota.test.mjs` (adapter unit) | E.1 + G.2 + Phase H real R2 | `PARTIAL` |
| 8 | Vectorize metadata/namespace filtering & RAG prompt contamination | `cf06_multilingual_rag_eval.test.mjs` (mock embeddings) | E.5 (D1 ACL re-check per chunk) + H live | `PARTIAL` |
| 9 | Queue/Workflow message spoofing, replay & tenant-context loss | — | E.2 signed envelope + G.2 | `PLANNED` |
| 10 | Agent tool-call tenant escape & prompt-injection exfiltration | HMAC V4 (`r4_2_gateway.test.mjs`) | E.6 + G.2 | `PARTIAL` |
| 11 | Report, dashboard, CSV, export & audit-log leakage | `cf04_p2`/`p3`, `phase_b`, `phase_c` export canary | G.2 | `LOCAL_PASS` |
| 12 | Notification / email recipient leakage | `notification.test.mjs` | E.3 + G.2 | `PARTIAL` |
| 13 | Webhook replay & tenant/customer reference manipulation | `cf06` HMAC unit | D.3 + G.2 | `PARTIAL` |
| 14 | Backup / restore / export cross-tenant contamination | Local SQLite drill + `phase_c` export SHA-256 | G.7 | `PARTIAL` |
| 15 | Concurrent A/B request interleaving & hot-tenant load | `x1_identity_isolation.test.mjs` (100 parallel A/B) | G.6 k6 | `LOCAL_PASS` |
| 16 | Suspended / deleted tenant access & delayed background jobs | `tenant_lifecycle.mjs` 9×9 + `phase_c` suspend/reactivate | E.2 (job re-check) + G.2 | `PARTIAL` |
| 17 | Platform support impersonation / access audit | `platform_audit_logs` isolated in `phase_c` | G.2 | `LOCAL_PASS` |
