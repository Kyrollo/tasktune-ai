# TESTING_AND_ACCEPTANCE_MATRIX.md (DRAFT)

Baseline to preserve (recorded in repo artifacts; pytest 48/48 and eslint re-run in audit): .NET 247/247, pytest 48/48, Vitest 19/19, Playwright 4/4, ESLint 0. Any phase that lowers these fails its gate. Tests are written **before** implementation (red → green).

Legend: U=unit, I=integration, E=e2e, S=security, R=regression, D=docker/build, F=failure/recovery.

| ID | Phase | Type | Test case | Environment | Pass criteria |
|---|---|---|---|---|---|
| CI-1 | 1 | U | check-licenses: allowed / denied / unknown / dual / missing | local py | all fixtures classified correctly |
| CI-2 | 1 | I | clean-clone restore with `--locked-mode` (Linux container) | Docker sdk:10.0 | exit 0 |
| CI-3 | 1 | S/neg | bump a package without updating lock | Docker | restore **fails** (NU1004) |
| CI-4 | 1 | I | pip install with constraints; `pip-audit` | py3.12 | 0 vulns, 0 denied licences |
| CI-5 | 1 | R | dotnet/pytest/vitest/lint suites | CI | counts ≥ baseline, 0 fail |
| CI-6 | 1 | D | API image build uses lock files | Docker | build ok, restore locked |
| CI-7 | 1 | I | actionlint on all workflows | CI | 0 errors; artifacts uploaded |
| NET-1 | 2 | D | `compose config -q`; JSON asserts: only caddy has `ports`; redis/qdrant only `internal` | local | all asserts true |
| NET-2 | 2 | I | cold start | Docker | all services healthy within agreed N min; dependency order respected |
| NET-3 | 2 | I | agent → public HTTPS host (no key) | stack | TLS connects (401/403 from provider acceptable) |
| NET-4 | 2 | S | agent → private IP / metadata IP | stack | blocked by `provider_egress` |
| NET-5 | 2 | S | host/`egress` network → redis:6379, qdrant:6333 | stack | unreachable |
| NET-6 | 2 | I | freshclam update; EICAR via clamdscan | stack | DB updated; EICAR detected |
| NET-7 | 2 | F | stop redis / agent / clamav | stack | api ready=503 where designed; auto-recovery; upload 503 on AV down |
| NET-8 | 2 | I | client IP via Caddy | stack | `X-Forwarded-For` honoured only from Caddy IP; spoof from outside ignored (existing proxy-spoof test passes) |
| SEC-1 | 3 | S | unauthenticated Redis/Qdrant access | stack | denied |
| SEC-2 | 3 | S | ACL user runs FLUSHALL/CONFIG | stack | NOPERM |
| SEC-3 | 3 | I | Redis & Qdrant integration tests with auth | CI containers | pass |
| SEC-4 | 3 | F | memory pressure on Redis | stack | no silent eviction of ThreatGuard/rate keys; API fails safe |
| SEC-5 | 3 | F | backup→wipe→restore (SQL, Qdrant, blobs) | disposable | canary/point-count/sha256 equal; RTO recorded |
| SEC-6 | 3 | S | gitleaks dir+git; trivy image scan | CI | 0 new secrets; 0 Critical/High image vulns (or documented waivers) |
| SEC-7 | 3 | I | startup validation without required secrets | local | process refuses to start (Production) |
| EM-1 | 4 | U | template escape, CRLF injection, recipient validation | .NET | rejected/escaped |
| EM-2 | 4 | I | enqueue in same tx; rollback ⇒ no row | SQL 2022 | 0 rows |
| EM-3 | 4 | I | 2 workers 1 row; lease expiry reclaim | SQL | exactly one delivery attempt per lease |
| EM-4 | 4 | I | retry/backoff/dead-letter/replay | SQL+Mailpit | status transitions as spec |
| EM-5 | 4 | E | invite + reset flows read from Mailpit | Playwright | link works once; expired fails |
| EM-6 | 4 | S | `Email:Mode=Sink/Disabled` | CI | no connection to non-test SMTP |
| EM-7 | 4 | S | logs contain no body/token/full recipient | CI | grep clean |
| EM-8 | 4 | R | existing outbox/approval tests (5+ suites) | CI | pass |
| FE-1 | 5 | U | in-memory token, legacy storage purge, refresh single-flight | Vitest | pass |
| FE-2 | 5 | I | cookie flags HttpOnly/Secure/SameSite/Path | .NET | asserted |
| FE-3 | 5 | S | refresh/logout without CSRF header or wrong Origin | .NET | 403 |
| FE-4 | 5 | S | refresh-token reuse | .NET | family revoked (existing behaviour kept) |
| FE-5 | 5 | E | login, reload, expiry→refresh, logout, revoked session, 2-tab logout, MFA | Playwright via Caddy | all pass |
| FE-6 | 5 | S | CSP enforced; inline-script injection | Playwright | blocked; 0 violations in core journeys |
| FE-7 | 5 | S | headers: CSP, HSTS, XFO/frame-ancestors, nosniff, Referrer, Permissions-Policy | curl script | exact expected values |
| FE-8 | 5 | S | XSS corpus in task/comment/chat/profile fields | Playwright | no execution; escaped |
| FE-9 | 5 | S | ZAP baseline (staging) | ZAP | 0 High/Medium unresolved |
| BIL-1 | 6 | U | signature verify: valid/invalid/tampered/stale/replay | .NET | per spec |
| BIL-2 | 6 | U | event mapping & state machine (active, past_due, canceled, refunded) | .NET | table-driven pass |
| BIL-3 | 6 | I | duplicate/out-of-order events | SQL | one invoice; consistent final state |
| BIL-4 | 6 | S | forged CompanyId/session of other tenant | SQL | rejected; no cross-tenant effect |
| BIL-5 | 6 | I | webhook processing failure then provider retry | SQL | Failed → 503 → success on retry |
| BIL-6 | 6 | E | sandbox success card checkout → plan active | **provider sandbox, official test card** | entitlement applied after webhook only |
| BIL-7 | 6 | E | declined / insufficient funds / expired / 3-DS | sandbox | clear user error; no entitlement change |
| BIL-8 | 6 | E | renewal success & renewal failure (test clock / simulated) | sandbox | invoice paid / PastDue → grace → downgrade |
| BIL-9 | 6 | E | cancel, reactivate, refund (full/partial) | sandbox | state & invoice reflect; entitlements correct |
| BIL-10 | 6 | S | no PAN/CVV/keys in logs, DB, HAR, test artifacts | automated grep | 0 hits |
| BIL-11 | 6 | S | `sk_live`/live keys rejected outside Production | .NET | startup/adapter refuses |
| BIL-12 | 6 | R | entitlements, seats, storage, UsageAndBilling Vitest | CI | pass |
| INT-1 | 7 | R | full suites on frozen SHA | CI | all green on GitHub |
| INT-2 | 7 | I | cold deploy on staging + migrations 002–024 | VPS | success; `SchemaMigrations` rows present |
| INT-3 | 7 | F | combined DR drill (SQL+Qdrant+blobs) | staging | within approved RTO/RPO |
| INT-4 | 7 | I | k6 ramp & authenticated ZAP | staging | SLO thresholds (set by owner) met; 0 High |
| INT-5 | 7 | F | dependency outage matrix | staging | fail-closed/self-heal per design |
| INT-6 | 7 | R | docs vs code reconciliation | review | 0 known discrepancies |

## Global rules
- Payment tests: official provider sandbox + official test cards **only**; test-mode keys only; real cards forbidden; no live key in any env file in repo or CI.
- Email tests: Mailpit/sink only; recipient allow-list; no external SMTP from CI.
- Every phase produces `docs/engineering/phase-reports/PHASE-N.md` with commands, exit codes, counts, artifact hashes.
- "Passing" means executed and observed, never assumed.
