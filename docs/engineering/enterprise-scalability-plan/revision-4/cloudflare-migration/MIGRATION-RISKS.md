# Cloudflare migration risk register

| Gate | Risk | Evidence required |
|---|---|---|
| CF-01 | History and raw inventory contain local identifiers, SQL seeds and secret-like strings. | Import only a reviewed new snapshot into a confirmed unused namespace and repository. Keep backups private. |
| CF-02/03 | Local D1 success cannot determine remote capacity, sharding, batch atomicity or recovery. | Profile representative tenants, reject manual transaction controls in Worker bindings, verify failure rollback and reconcile creators and role data. |
| CF-04 | Dispatch is weaker than parity. 169 actions lack a match. | Require positive, negative, authorization, isolation and contract evidence for every action. Revisit free-tier exclusions under the new ADR. |
| CF-05 | Persistent auth, revocation and distributed replay protection absent. | Owner password and recovery decisions. Prove multi-instance behavior and select consistent coordination primitives. |
| CF-06 | Qdrant parity, file scanning, queue retries and external inference settlement unverified. | Validate R2 lifecycle, malware quarantine, Vectorize retrieval, idempotent workflows and tenant BYOK. Cross-language holdout currently 0/2. |
| CF-07/08 | Anonymous smoke coverage, four unresolved Python advisories, 90 vs 112 .NET inventory entries. | Authenticated RTL/LTR journeys, dependency reconciliation, cost, load and recovery evidence. |
| CF-09–12 | No clean approved release candidate, live proof or production approval. | Separate sign-offs for import, staging, exact remote D1 operations and go-live. |
