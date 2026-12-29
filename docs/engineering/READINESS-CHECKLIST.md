# TaskTune AI — Release Readiness Checklist (Charter §18)

**Current Label:** **`LOCAL IMPLEMENTATION`** (NOT Staging Deployed, NOT Staging Accepted, NOT Production Ready)

- [x] Exactly one canonical working repository remains (`E:\TaskTune\tasktune-ai-remediation`, standalone Git); second copy and duplicate root planning/report trees consolidated and safely removed.
- [x] Documentation pruned and indexed (`docs/INDEX.md` + single Master Charter in `docs/` + single active trackers).
- [x] Exactly one complete latest backup remains (`E:\TaskTune\backups\TaskTune-LATEST\`) and passed isolated restore + build/test verification.
- [x] Source tree, base commit, manifests, backup, and preserved user/ignored files reconciled.
- [x] Current API inventory refreshed; 23 `PARTIAL_PARITY` gaps closed with exact executable assertions (Phase B, `7c2dcc5`).
- [x] Platform tenant control plane (19 actions) and tenant lifecycle implemented and authenticated locally (Phase C — Local integration).
- [ ] Onboarding, membership/invitations, workspace switching (D2), and role management work end-to-end (backend Phase C done; UI Phase F pending).
- [x] Plans/entitlements/usage enforcement (`minimal`/`default`/`max`, D5) work server-side (Phase D `8b97614` — Local integration).
- [ ] Billing provider sandbox (Stripe test mode, D4) and webhook lifecycle pass (local deterministic adapter PASS `8b97614`; live Stripe test-mode sandbox gated for Phase H).
- [ ] All advertised core product modules work in frontend and API (Phase F).
- [ ] EN/AR, RTL/LTR, responsive design, and accessibility (WCAG 2.2 AA) gates pass (Phase F).
- [ ] Three-tenant authenticated E2E suite (J1–J20) passes with persisted backend assertions (Phase F).
- [ ] Zero cross-tenant leakage across all 17 threat families (Phase G/H).
- [ ] Authentication and password hashing benchmark pass in deployed staging Workers runtime (Phase H).
- [ ] Real RAG embeddings evaluated with curated EN↔AR ground truth (owner Arabic review) and zero cross-tenant leaks (Phase E/H).
- [ ] R2/scanner, email, AI, and payment sandbox integrations pass real staging tests (Phase H).
- [ ] All migrations, SQL data mapping, and authorized production dataset rehearsal pass (Phase I, if required).
- [ ] SAST/SCA/license/SBOM/secret/DAST and security review pass; zero Critical/Sev-0 issues (Phase G/H).
- [ ] Load, stress, spike, soak, noisy-neighbour, and failure-recovery tests pass; SLOs measured and approved (Phase G/H).
- [ ] Backup, full restore, tenant export/delete, and RPO/RTO drills pass (Phase G/H).
- [ ] Structured logs/traces/metrics/alerts and redaction tests are live (Phase G/H).
- [ ] Single CI/CD pipeline runs on exact candidate SHA; rollback proven (Track X3 / Phase H).
- [ ] Cloudflare account (`776f0b633de4beac53f0148f457c14ec`), domain, resources, secrets, and costs approved (Phase H gate).
- [ ] Privacy, Terms, DPA, retention, support, billing, and legal/commercial review completed for target markets (Track X2 / Owner).
- [ ] Staging Acceptance Report signed (Phase H).
- [ ] Separate production D1/data migration approval obtained where required (Phase I gate).
- [ ] Separate production go-live approval obtained (Phase J gate).
- [ ] Production deploy completed and post-deploy smoke tests + monitoring pass (Phase J).
