# Findings & Decisions

## Requirements
-

## Research Findings
-

## Technical Decisions
| Decision | Rationale |
|----------|-----------|

## Issues Encountered
| Issue | Resolution |
|-------|------------|

## Resources
-
# Findings: TaskTune Production Remediation

- Work is in `E:\TaskTune\tasktune-ai-remediation`, branch `feat/production-remediation`; the original checkout remains separate.
- User constraints prohibit writes to the existing `TaskTuneAIDatabase`, production data, deployment, payment/email activity, GitHub rule changes, pushes/merges, and real credential rotation without separate approval.
- Current release verdict remains NO-GO. External evidence still required: final SHA GitHub CI, repository-owner branch rules and historical-secret provenance, database-owner SQL Server 2022 review, staging and operations evidence, provider eligibility/credentials, and named product/security/operations sign-off.
- Local synthetic key rotation test now proves re-encryption using a new active key while the old key is available; after dropping the old key from config, the new key still decrypts the provider key. It asserts plaintext is absent from persisted settings.
- The key rotation regression initially failed because the synthetic key ring omitted the legacy `default` key ID required for existing ciphertext. Including it made the test pass, which confirms the migration setup requires both old key material and a new active key during rewrap.
- Migration checksum semantics: tracked `dbo.SchemaMigrations.Sha256Hex` rows for `011`–`022` hash the migration name, while the registry hashes each full SQL file and a Python regression compares file hashes. I compared file digests with SQL's UTF-16LE name-hash construction for migrations `011`–`014`, `021`, and `022`; none is a file-content checksum. This is an integrity limitation, not proof that deployed SQL was modified. The owner should decide whether a runner is needed; until then verify release SQL artifacts against the registry before execution.
- Endpoint authorization CSV is route/auth metadata only (233 actions), not proof of resource, field, role, or tenant isolation.
- Codex Security scan snapshots in earlier evidence predate subsequent code/doc changes; launch a fresh diff scan only after source changes settle, and do not describe any partial scan as clean.

## 2026-12-29 Revision 4

The [R4 continuation](docs/engineering/enterprise-scalability-plan/revision-4/continuation/EXECUTION_LEDGER.md) records the frozen checkpoint, user settings mismatch, task access rules, supply-chain findings and release blockers.
