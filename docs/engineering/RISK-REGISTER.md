# TaskTune AI — Active Risk Register

| ID | Risk | Severity | Area | Status | Mitigation |
|---|---|---|---|---|---|
| **RSK-01** | Cross-tenant data leak across D1/R2/Vectorize/cache/queues/agents/exports/logs | **Sev-0 (Stop-Ship)** | Security/Isolation | Active Control | Mandatory `company_id` composite keys, typed `TenantContext`, static governance check, 17-family isolation suite |
| **RSK-02** | Password hashing CPU limit vs OWASP strength in deployed Cloudflare Workers | **High** | Auth | Documented (`ADR-004`, Gated H) | `PBKDF2-100k` ceiling + BCrypt progressive rehash + lockout/MFA/12+ char policy + optional `PASSWORD_PEPPER`; benchmark exact CPU ms in staging Worker before enabling prod login |
| **RSK-03** | D1 10 GB max DB size & single-threaded query contention | **High** | Scale/DB | Monitored | Indexed queries, rows-read budgets, k6 contention test in H, shard-routing seam design in X1 |
| **RSK-04** | Cloudflare account/Artifacts mismatch (`...14ec` vs `...045d`) & unknown `tasktune.ai` zone owner | **High** | Cloud/DNS | Open (Gated H) | Canonical `...14ec` confirmed; block remote actions until dashboard check & named profile approved |
| **RSK-05** | Mocked local RAG/AI/scanner/billing tests mistaken for live provider proof | **High** | Quality/Trust | Active Rule | Strict Charter §0.1 evidence labels; live sandbox verification required in Phase H |
| **RSK-06** | AI overspend / SSRF / plaintext BYOK key exposure / fabricated agent fallbacks | **Critical** | AI/Security | Active Control | Atomic reserve/settle/refund, SSRF egress allowlist, AES-256-GCM BYOK w/ tenant AAD, log redaction tests, fail-closed errors |
| **RSK-07** | Webhook spoofing, replay, duplicate, or out-of-order billing events | **High** | Billing | Mitigated Local (`8b97614`) | HMAC verify + timestamp tolerance + unique inbox + monotonic ordering + cross-tenant reject; live Stripe test in H |
| **RSK-08** | Live production SQL Server → D1 migration unvalidated | **High** | Migration | Open (Gated I) | Fixture only so far; require de-identified rehearsal, checksums, resume test, separate approval |
| **RSK-09** | Arabic↔English RAG retrieval quality unverified on real embeddings | **Medium-High** | AI/RAG | Harness Ready (`d190ed4`) | 24-query EN/AR fixture (`PENDING_OWNER_REVIEW_O10`) + live D1 ACL re-check; real embeddings benchmark in Phase H |
| **RSK-10** | Legal/privacy/tax readiness for Egypt/EU markets unreviewed | **High** | Commercial | Drafted (X2) | 8 draft policies in `docs/commercial/` flagged for qualified legal review prior to public paid launch |
| **RSK-11** | 8 waived `orjson` Python advisories (`PYSEC-2026-4403..4406` × 2, `orjson==3.13.0`) | **Medium** | Supply Chain | Audited (`0` blocking, expires `2027-03-31`) | Verified via `check-python-vulns.py` (`phase-g-supply-chain.json`); no upstream fix yet, tracing disabled in prod; re-audit prior to `2027-03-31` |
| **RSK-12** | Payroll/HR exclusion misrepresentation | **Medium** | Product Scope | Mitigated | 59 HR actions explicitly excluded from v1; hide from nav/marketing |
