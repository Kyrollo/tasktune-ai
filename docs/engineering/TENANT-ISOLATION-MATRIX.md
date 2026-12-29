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
| 7 | R2 object path/metadata & presigned URL abuse | `cf06`, `phase_e` (MIME-sniff, EICAR, signed callback, R2 cleanup) | G.2 + Phase H real R2 | `LOCAL_PASS` |
| 8 | Vectorize metadata/namespace filtering & RAG prompt contamination | `cf06_rag`, `phase_e` (live D1 `knowledge_access_grants` ACL re-check + stale vector drop) | G.2 + H live embeddings | `LOCAL_PASS` |
| 9 | Queue/Workflow message spoofing, replay & tenant-context loss | `phase_e` (`signQueueEnvelope` / `verifyQueueEnvelope` tamper & expiry) | G.2 | `LOCAL_PASS` |
| 10 | Agent tool-call tenant escape & prompt-injection exfiltration | HMAC V4 (`r4_2`), `phase_e` (`<untrusted_data_*>` delimiters + kill-switch) | G.2 | `LOCAL_PASS` |
| 11 | Report, dashboard, CSV, export & audit-log leakage | `cf04_p2`/`p3`, `phase_b`, `phase_c` export canary | G.2 | `LOCAL_PASS` |
| 12 | Notification / email recipient leakage | `notification.test.mjs`, `phase_e` bounce suppression + webhook HMAC | G.2 | `LOCAL_PASS` |
| 13 | Webhook replay & tenant/customer reference manipulation | `phase_d` Stripe HMAC + timestamp + dedup + ordering + cross-tenant `403` | G.2 | `LOCAL_PASS` |
| 14 | Backup / restore / export cross-tenant contamination | Local SQLite backup/restore RPO-RTO drill (`phase_g_recovery_faults.test.mjs`, SHA-256 + 3-tenant canaries) + `phase_c` export | Phase G `LOCAL_PASS` + Phase H D1 Time Travel | `LOCAL_PASS` |
| 15 | Concurrent A/B request interleaving & hot-tenant load | `x1` (100 parallel A/B) + `phase_d` (200-parallel quota race + noisy neighbour) | G.6 k6 | `LOCAL_PASS` |
| 16 | Suspended / deleted tenant access & delayed background jobs | `tenant_lifecycle` 9×9 + `phase_c` + `phase_e` mid-job abort (`0` calls) | G.2 | `LOCAL_PASS` |
| 17 | Platform support impersonation / access audit | `platform_audit_logs` isolated in `phase_c` + `tenant_isolation_17_families.test.mjs` | G.2 + Phase H audit alerting | `LOCAL_PASS` |

> **Verification Note (Phase G):** All 17 threat families now have automated executable assertions in [tenant_isolation_17_families.test.mjs](../../workers/r4-2-gateway/tests/isolation/tenant_isolation_17_families.test.mjs) and [phase_g_recovery_faults.test.mjs](../../workers/r4-2-gateway/tests/phase_g_recovery_faults.test.mjs) (`Local integration` / `Local SQLite drill`). Live Cloudflare D1, R2, Vectorize, Queues, and Stripe sandbox checks remain gated for **Phase H**.
