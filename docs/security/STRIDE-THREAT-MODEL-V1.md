# TaskTune AI SaaS v1 — STRIDE Threat Model

- **Status:** `LOCAL VERIFIED CONTROLS / STAGING PEN-TEST GATED (Phase H)`
- **Scope:** Cloudflare Workers Gateway (`workers/r4-2-gateway`), D1 multi-tenant schema (`0001`–`0015`), R2 quarantine/clean storage, Vectorize RAG, Queues/DLQ, Stripe test-mode billing, BYOK AI execution, Platform Control Plane, React SPA (`tasktune-frontend`).
- **Companion Matrix:** [TENANT-ISOLATION-MATRIX.md](../engineering/TENANT-ISOLATION-MATRIX.md) (17 families) and [ADR-004](../engineering/DECISIONS/ADR-004-password-hashing-workers.md).

## 1. Critical Assets & Trust Boundaries
| Asset | Classification | Storage / Boundary |
|---|---|---|
| Tenant operational data (projects, tasks, comments, reports, comms, KB docs) | Confidential (Tenant-Isolated) | D1 (`company_id` composite keys) |
| User credentials, MFA secrets, recovery codes, refresh tokens | Restricted | D1 (PBKDF2 hashes, AES-256-GCM TOTP secrets, SHA-256 token hashes) |
| Customer BYOK AI API keys | Restricted | D1 (`AES-256-GCM` with tenant AAD; never returned in API/logs) |
| File attachments | Confidential / Untrusted Input | R2 quarantine → AV scan → clean serve (`nosniff`) |
| Billing webhook signatures & invoice/customer records | Restricted / Financial | Stripe HMAC-verified pre-Bearer webhook inbox |
| Platform admin audit trail | Restricted / Immutable | `platform_audit_logs` isolated from tenant `audit_logs` |

**Trust Boundaries:** (1) Public Internet ↔ SPA / Gateway; (2) Pre-Bearer HMAC webhooks (Stripe, AV scanner, Email) ↔ Gateway; (3) Tenant A JWT ↔ Tenant B data plane; (4) Tenant JWT ↔ `PlatformContext`; (5) Gateway ↔ External AI / Email / Storage / Vectorize; (6) Untrusted document/attachment bytes ↔ LLM prompt / Browser render.

## 2. STRIDE Analysis by Subsystem
| Subsystem | Threat (STRIDE) | Specific Attack Vector | Mitigations (Local Verified) | Residual Risk / Phase H Action |
|---|---|---|---|---|
| **Auth & Sessions (D2)** | **S**poofing / **E**levation | Forged JWT, reused refresh token, replayed TOTP, MFA bypass on Admin UI | HS256 Web Crypto JWT + server session revocation check (`401 SESSION_REVOKED`), refresh-family CAS rotation + reuse revoke, monotonic TOTP `last_used_step`, `mfaVerified`/`mfaVerifiedAt` claims, HTTP `202` MFA challenge, progressive lockout | `RSK-02`: `PBKDF2-100k` vs OWASP 600k — benchmark CPU & consider pepper in Phase H |
| **Multi-Tenant Data Plane** | **I**nformation Disclosure / **T**ampering | IDOR/BOLA (`companyId` query/body/header spoof), cross-tenant FK joins, concurrent interleaving | `TenantContext` derived solely from verified JWT + active membership; `assertBodyTenantMatches` (`403`); composite `(company_id, id)` FKs; static linter (`verify_d1_tenant_isolation.py`, `44/44`); 17-family isolation suite | Live D1 read-after-write & shard boundary testing in Phase H |
| **Platform Control Plane** | **E**levation / **R**epudiation | Tenant Admin hitting `/api/platform/*`, read-only support mutating tenant, unlogged suspension | Separate `PlatformContext` (`403 PLATFORM_ADMIN_REQUIRED`), mandatory MFA + 15-min step-up on mutations, RBAC (`PlatformSupportReadOnly` blocked `403`), mandatory 3–500 char audit reason stored only in `platform_audit_logs` | Live break-glass runbook + alerting on platform actions in Phase H |
| **Billing & Entitlements** | **T**ampering / **R**epudiation / **D**oS | Client-supplied `$0.01` price, spoofed/replayed/out-of-order Stripe webhook, quota race (`200` parallel creates) | Server-authoritative DB plan pricing (`9900` ignores client `1`); HMAC + `±300s` replay window + unique webhook inbox + monotonic `last_webhook_event_ts`; `403` direct complete in `stripe_test`; atomic CAS partitioned meters (`50/150` race pass); `409 DOWNGRADE_BLOCKED_OVER_LIMIT` | Real Stripe test-mode webhook delivery + reconciliation job in Phase H |
| **R2 Attachments & Scanner** | **T**ampering / **I**nformation Disclosure / **D**oS | HTML/SVG polyglot XSS, EICAR/malware download before scan, spoofed callback, storage cap exhaustion | Magic-byte MIME sniffing rejecting HTML/SVG/script/ELF/MZ/NUL; quarantine gate (`403` while `Pending`); EICAR detection purging R2 object; HMAC-verified scan callback; `X-Content-Type-Options: nosniff`; per-plan byte caps | Real AV vendor sandbox + signed URL TTL review in Phase H |
| **RAG & AI Agents (BYOK)** | **I**nformation Disclosure / **E**levation / **D**oS | Stale Vectorize chunk leak after ACL revoke/delete, prompt injection, SSRF, key leakage, cost drain | Live D1 `knowledge_access_grants` ACL re-check dropping stale vectors (`0` results); `<untrusted_data_*>` delimiters; SSRF egress policy; AES-256-GCM BYOK + masked API response; kill-switch (`403 AI_ACCESS_DISABLED`); circuit breaker (`503 AI_CIRCUIT_OPEN`); conservative no-refund on `504` | Real embeddings EN/AR recall eval + owner Arabic query review (`O10`) in Phase H |
| **Queues / DLQ & Email** | **S**poofing / **T**ampering / **I**nformation Disclosure | Forged/replayed queue message, delayed job executing on suspended tenant, bounced recipient loops | Signed HMAC queue envelope with expiry; mid-job lifecycle re-check aborting with `0` handler calls (`DeadLetter`); email bounce suppression (`422`) + signed delivery webhook + ambiguous-timeout guard | Real Cloudflare Queues + email provider sandbox in Phase H |
| **Observability & Exports** | **I**nformation Disclosure / **R**epudiation | Bearer/JWT/`sk-*`/`whsec_*`/password leaked into JSON logs, foreign rows inside tenant export | `observability.mjs` `redactSensitiveData` canary-tested; W3C `traceparent` + `X-Correlation-ID`; strict security headers (`CSP default-src 'none'`, `HSTS`, `DENY`, `nosniff`); SHA-256 tenant export scoped strictly to `company_id` | External log drain retention + SIEM alert rules in Phase H |
| **Supply Chain & CI/CD** | **T**ampering | Compromised GH Action tag, unreviewed vuln, accidental secret commit | SHA-pinned `ci-release-pipeline.yml`, manual gated deploy jobs, `check-python-vulns.py`, `check-licenses.py --strict`, `generate-sboms.py`, `npm audit --audit-level=high`, secret regex scan | Track `RSK-11` (`orjson` waivers expiring `2027-03-31`); run container/DAST scan in Phase H |

## 3. Verification References
- 17-family adversarial isolation + headers + redaction + fuzz: `workers/r4-2-gateway/tests/isolation/tenant_isolation_17_families.test.mjs`
- Local SQLite backup/restore RPO-RTO drill + fault injection: `workers/r4-2-gateway/tests/phase_g_recovery_faults.test.mjs`
- Supply-chain scan output: `E:\TaskTune\backups\TaskTune-LATEST\reports\phase-g-supply-chain.json`
