# RISK_REGISTER.md (DRAFT) — likelihood/impact are estimates

| ID | Phase | Risk | L | I | Mitigation | Blocker? | Rollback |
|---|---|---|---|---|---|---|---|
| R1 | 0 | 74 uncommitted files lost/overwritten | L | H | backup patch + zip before anything; commit only with approval | Needs user OK | restore from backup |
| R2 | 1 | Lock files generated on Windows contain RID-specific noise / differ on Linux | M | M | generate in Linux container; CI drift check | No | remove lock props |
| R3 | 1 | `--locked-mode` + `RollForward=LatestMajor` surprises across SDK versions | L | M | pin SDK in `global.json` (exists; verify) | No | revert |
| R4 | 2 | Opening egress for agents widens SSRF/exfil surface | M | H | keep app-level IP guard; host firewall/DNS allowlist; option D1 proxy | Decision D1 | revert compose |
| R5 | 2 | `read_only` agents fail without tmpfs paths | M | L | add tmpfs, test cold start | No | revert |
| R6 | 2 | Wrong trusted-proxy ⇒ wrong client IP ⇒ ThreatGuard/rate limits misfire | M | H | fixed Caddy IP via ipam; spoof test | No | revert config |
| R7 | 2 | No Docker daemon / VPS to validate | M | M | validate on staging VPS; local Docker Desktop if available | Env | — |
| R8 | 3 | Redis `noeviction` ⇒ OOM errors ⇒ API unavailability | M | M | size memory, TTLs, alert; verify fail-safe | No | switch to separate cache instance |
| R9 | 3 | Qdrant key change breaks RAG | M | M | code change + integration test first | No | disable key flag temporarily (staging only) |
| R10 | 3 | Blobs on tmpfs with 4 replicas ⇒ data loss/inconsistency | H (verified config) | H | R2/S3 or shared volume; decide D2/D7 | Decision | — |
| R11 | 3 | Secret leakage via env/`docker inspect` | M | H | Docker secrets/_FILE, perms, gitleaks | No | rotate |
| R12 | 4 | Duplicate emails (SMTP at-least-once) | M | M | stable Message-ID, idempotency key, document | No | disable outbox |
| R13 | 4 | Emails sent to real users from test/staging | M | H | `Email:Mode` fail-closed, allow-list, Mailpit-only CI | No | Mode=Disabled |
| R14 | 4 | Moving reset/invite mail to outbox delays delivery / changes UX | L | M | worker polls 2 s; load test | No | flag |
| R15 | 4 | `SmtpClient` limitations (implicit TLS 465) | M | M | MailKit adapter (check licence in P1 policy) | No | — |
| R16 | 4 | Domain DNS (SPF/DKIM/DMARC) not ready ⇒ spam | H | M | owner task; canary mailbox | Owner | stay in Sink |
| R17 | 5 | Cookie auth introduces CSRF | M | H | custom header + Origin/Sec-Fetch checks, SameSite=Strict, tests FE-3 | No | `Auth:RefreshCookie=false` |
| R18 | 5 | Strict CSP breaks UI (Tailwind/inline styles, charts, jsPDF) | H | M | Report-Only first, fix violations, then enforce | No | back to Report-Only |
| R19 | 5 | Cross-origin deployment (SPA and API different origins) breaks SameSite cookies | M | H | single origin via Caddy (P2) | Depends on D7 | flag |
| R20 | 5 | Session/MFA regressions | M | H | adapt existing auth tests first; E2E matrix | No | flag |
| R21 | 6 | Provider ineligible for seller country / KYC delay | H | H | verify before coding (D6); sandbox accounts often available pre-KYC [verify] | **Yes** | stay on sandbox adapter (fail-closed in prod) |
| R22 | 6 | Webhook spoof / replay / cross-tenant activation | M | H | verified signature, timestamp, idempotency, resolve tenant from stored ids not payload | No | disable webhook (503) |
| R23 | 6 | Entitlement drift on renewal/refund/dispute | M | H | normalised event state machine tests BIL-2/8/9 | No | manual reconcile tool |
| R24 | 6 | PAN/CVV exposure | L | Critical | hosted checkout only; grep tests BIL-10 | No | — |
| R25 | 6 | Tax/VAT & invoicing legal compliance | H | H | legal sign-off; or MoR | **Owner** | no live billing |
| R26 | 6 | Provider API/doc changes vs this plan (facts from web search, unverified) | M | M | re-verify official docs at start of P6 | No | — |
| R27 | 7 | Staging host unavailable ⇒ k6/ZAP/DR unrun | M | H | secure VPS early (owner) | **Owner** | release stays NO-GO |
| R28 | all | Scope creep / mixing phases | M | M | one branch + PR per phase; gate review | No | — |
| R29 | all | Windows/Linux line-ending churn (CRLF warnings seen in 8 files) | H | L | `.gitattributes` review (P1 side task, tiny) | No | — |
| R30 | all | Historical JWT secret `3ad47d2f` provenance | M | M | owner decision; no history rewrite without approval | Owner | rotate on owner order |

External dependencies: GitHub Actions, Docker/registry, VPS+domain+TLS, SMTP/email provider+DNS, payment provider account, backup storage, legal/tax counsel, independent security reviewer.
