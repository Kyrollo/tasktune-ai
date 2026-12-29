# TaskTune AI — Release Readiness Checklist (Charter §18)

**Current Label:** **`LOCAL IMPLEMENTATION`** (NOT Staging Deployed, NOT Staging Accepted, NOT Production Ready)

- [x] Exactly one canonical working repository remains (`E:\TaskTune\tasktune-ai-remediation`, standalone Git); second copy and duplicate root planning/report trees consolidated and safely removed.
- [x] Documentation pruned and indexed (`docs/INDEX.md` + single Master Charter in `docs/` + single active trackers).
- [x] Exactly one complete latest backup remains (`E:\TaskTune\backups\TaskTune-LATEST\`) and passed isolated restore + build/test verification.
- [x] Source tree, base commit, manifests, backup, and preserved user/ignored files reconciled.
- [x] Current API inventory refreshed; 23 `PARTIAL_PARITY` gaps closed with exact executable assertions (Phase B, `7c2dcc5`).
- [x] Platform tenant control plane (19 actions) and tenant lifecycle implemented and authenticated locally (Phase C — Local integration).
- [x] Onboarding, membership/invitations, workspace switching (D2), and role management work end-to-end locally (Phase C + Phase F UI/E2E `J1`–`J5`, `phase-f-suite.json`).
- [x] Plans/entitlements/usage enforcement (`minimal`/`default`/`max`, D5) work server-side (Phase D `8b97614` — Local integration).
- [ ] Billing provider sandbox (Stripe test mode, D4) and webhook lifecycle pass (local deterministic adapter + `J15` PASS; live Stripe test-mode sandbox gated for Phase H).
- [x] All advertised core product modules work in frontend and API locally (`UI-AUDIT.csv`, `J1`–`J20` — local Chromium + Worker + SQLite).
- [ ] EN/AR, RTL/LTR, responsive design, and accessibility (WCAG 2.2 AA) gates pass (local RTL/overflow/labels PASS in `J19`–`J20`; minor 390px header wrap, remaining English feature/role descriptions pending O10 Arabic owner review, and full WCAG audit pending).
- [x] Three-tenant authenticated E2E suite (J1–J20) passes with persisted backend assertions locally (`phase-f-suite.json`: `30/30 PASS` Chromium + local Worker + SQLite D1 + deterministic adapters).
- [x] Zero cross-tenant leakage across all 17 threat families locally (`tenant_isolation_17_families.test.mjs`, `phase_g_recovery_faults.test.mjs`, `wave5-suite.json`; live Cloudflare checks gated for Phase H).
- [ ] Authentication and password hashing benchmark pass in deployed staging Workers runtime (`ADR-004` ready; Phase H gated).
- [ ] Real RAG embeddings evaluated with curated EN↔AR ground truth (owner Arabic review `O10`) and zero cross-tenant leaks (Phase E/H).
- [ ] R2/scanner, email, AI, and payment sandbox integrations pass real staging tests (Phase H).
- [ ] All migrations, SQL data mapping, and authorized production dataset rehearsal pass (Phase I, if required).
- [ ] SAST/SCA/license/SBOM/secret/DAST and security review pass; zero Critical/Sev-0 issues (local SCA/license/SBOM/npm-audit/secret scans PASS `phase-g-supply-chain.json`, `8` waived `orjson` advisories; live DAST/pen-test gated for Phase H).
- [ ] Load, stress, spike, soak, noisy-neighbour, and failure-recovery tests pass; SLOs measured and approved (local §8.8 fault injection PASS + `scripts/perf/k6-saas-load.js` syntax-validated; open-model staging execution gated for Phase H).
- [ ] Backup, full restore, tenant export/delete, and RPO/RTO drills pass (local SQLite RPO/RTO drill PASS in `phase_g_recovery_faults.test.mjs`; Cloudflare D1 Time Travel drill gated for Phase H).
- [ ] Structured logs/traces/metrics/alerts and redaction tests are live (`observability.mjs` + redaction canary + W3C `traceparent` + security headers PASS locally; live log drains/alerts gated for Phase H).
- [ ] Single CI/CD pipeline runs on exact candidate SHA; rollback proven (Track X3 / Phase H).
- [ ] Cloudflare account (`776f0b633de4beac53f0148f457c14ec`), domain, resources, secrets, and costs approved (Phase H gate).
- [ ] Privacy, Terms, DPA, retention, support, billing, and legal/commercial review completed for target markets (Track X2 / Owner).
- [ ] Staging Acceptance Report signed (Phase H).
- [ ] Separate production D1/data migration approval obtained where required (Phase I gate).
- [ ] Separate production go-live approval obtained (Phase J gate).
- [ ] Production deploy completed and post-deploy smoke tests + monitoring pass (Phase J).
