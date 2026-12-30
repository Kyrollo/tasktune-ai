# TaskTune AI — Cloudflare Free-Tier Feasibility Matrix (Revision 4: Zero-Budget Design)

- **Status:** `SELECTED DEFAULT — PLANNING EVIDENCE ONLY (NOTHING PROVISIONED, NOTHING ACTIVATED)`
- **Verification Date:** `2026-12-30` (re-verify within 30 days of any provisioning — Cloudflare limits and billing terms change without notice; a free allowance is **NOT** unlimited and is **NOT** a guarantee of permanent zero charges).
- **Owner Constraint (`O2` — `CONFIRMED`):** Available budget is **`$0.00`**. Cloudflare Free and genuinely free services only; zero Workers Paid, zero paid external APIs, zero trial/credit assumptions, zero card-on-file/overage dependencies.
- **Canonical Plan:** [REVISED-MASTER-EXECUTION-PLAN.md](REVISED-MASTER-EXECUTION-PLAN.md) · **ADRs:** [ADR-005](DECISIONS/ADR-005-zero-budget-free-tier-deployment.md) · [ADR-007](DECISIONS/ADR-007-eu-first-data-residency-and-region-aware-architecture.md) · [ADR-008](DECISIONS/ADR-008-turnstile-and-abuse-protection.md)

## 0. Verification Method & Official Source URLs (`2026-12-30`)

Every row below cites official Cloudflare Developer Docs fetched on `2026-12-30`. Items marked **`[S]`** rely on a secondary/search summary and MUST be re-confirmed directly in the Cloudflare Dashboard before any activation.

| Product | Verified Official Source URLs (`2026-12-30`) |
|---|---|
| **Workers** | <https://developers.cloudflare.com/workers/platform/limits/> · <https://developers.cloudflare.com/workers/platform/pricing/> |
| **D1** | <https://developers.cloudflare.com/d1/platform/pricing/> · <https://developers.cloudflare.com/d1/platform/limits/> · <https://developers.cloudflare.com/d1/configuration/data-location/> · <https://developers.cloudflare.com/d1/reference/time-travel/> · <https://developers.cloudflare.com/d1/best-practices/import-export-data/> |
| **R2** | <https://developers.cloudflare.com/r2/pricing/> · <https://developers.cloudflare.com/r2/reference/data-location/> |
| **Queues** | <https://developers.cloudflare.com/queues/platform/pricing/> · <https://developers.cloudflare.com/queues/platform/limits/> |
| **Durable Objects** | <https://developers.cloudflare.com/durable-objects/platform/pricing/> · <https://developers.cloudflare.com/durable-objects/platform/limits/> · <https://developers.cloudflare.com/durable-objects/reference/data-location/> |
| **Workflows** | <https://developers.cloudflare.com/workflows/reference/limits/> · <https://developers.cloudflare.com/workflows/reference/pricing/> |
| **Vectorize** | <https://developers.cloudflare.com/vectorize/platform/pricing/> · <https://developers.cloudflare.com/vectorize/platform/limits/> |
| **Turnstile** | <https://developers.cloudflare.com/turnstile/plans/> · <https://developers.cloudflare.com/turnstile/get-started/server-side-validation/> · <https://developers.cloudflare.com/turnstile/troubleshooting/testing/> |
| **Workers AI** | <https://developers.cloudflare.com/workers-ai/platform/pricing/> |
| **Workers Logs** | <https://developers.cloudflare.com/workers/observability/logs/workers-logs/> |
| **Data Localization** | <https://developers.cloudflare.com/data-localization/> |

---

## 1. Service-by-Service Feasibility (Cloudflare Free Plan)

| Service | Verified Free Allowance & Limits (`2026-12-30`) | EU Jurisdiction? | Overage / Billing Risk | Usable at `$0`? | Key Limitations & Required Application Safeguards | Required in First Staging (R9)? |
|---|---|---|---|---|---|---|
| **Workers** (Gateway API + Static SPA Assets) | `100,000 req/day` account-wide (resets 00:00 UTC; Error `1027` on overflow) · **`10 ms` CPU/invocation** · `128 MB` memory · `50` subrequests/req · `100` Workers · `64` env vars · `64 MiB` uncompressed bundle · Static asset requests free & unlimited (`20,000` files/ver, `25 MiB`/file) | **No** (global anycast edge; EU-only execution requires Enterprise DLS) | **None automatic** (returns Error `1027` / `1102`, does not bill) | **Yes (with blocking auth benchmark)** | `10 ms` CPU vs `PBKDF2-100k` is unverified until R10 separates actual platform CPU time from wall-clock duration (see §3). Serve SPA via `[assets]` with `run_worker_first = ["/api/*"]`; enforce per-tenant daily req caps, `256 KiB` body cap, `PLATFORM_READ_ONLY` switch. | **Yes** (`workers.dev`) |
| **D1** (Primary DB + FTS5 Lexical + `async_jobs`) | `5,000,000 rows read/day` · **`100,000 rows written/day`** · **`500 MB` max/DB** · `5 GB` total storage · `10` DBs/account · `1,000` queries/Worker invocation (`db.batch()` counts as 1) · `2 MB` max row · **Time Travel: `7 days` on Free** (30 days Paid) | **Yes** (`--jurisdiction=eu`, **irreversible**, creation-time only; Workers may still access globally) | **None automatic** (queries fail when exhausted; CLI/dashboard queries count) | **Yes** | `100k` writes/day (includes index + FTS5 trigger writes!) is scarce; single-writer lock. Throttle session `last_used_at`, batch writes, profile `rows_read`/`rows_written` (R4), enforce per-tenant write caps. **FTS5 caveat (§2):** standard import of virtual tables is restricted — restore must recreate FTS5 via migration & rebuild from `knowledge_chunks`. | **Yes** (fresh EU DB, synthetic data only) |
| **Durable Objects** (`AbuseLimiterDO` only) | Free supports **SQLite-backed DO only**: `100,000 req/day` · `13,000 GB-s/day` · `5M` rows read/day · `100k` rows written/day · `5 GB` SQLite storage · `100` classes | **Yes** (`.jurisdiction("eu")`; note CF docs: **`DurableObjectId` still logged outside jurisdiction** for billing/debug) | **None automatic** (errors on exhaustion) | **Yes (strictly scoped)** | Use ONLY for auth/signup/reset/Turnstile abuse counters (never per-API-call). Isolate-local bucket sheds bursts first. Fail closed (`503`) on auth-abuse paths if DO unavailable. | **Yes (minimal)** |
| **Turnstile** | Unlimited challenges · `20` widgets/account · `10` hostnames/widget (supports `*.workers.dev` FQDN without scheme/path) · Managed/Non-Interactive/Invisible modes · WCAG 2.2 AAA · `7d` analytics | **No** (global edge `challenges.cloudflare.com`) | **None** | **Yes (Required)** | Frontend widget alone is NOT security. Mandatory server Siteverify (`300s`/single-use + 5-min replay hash cache, `3s` timeout, action+hostname check, fail-closed `503` on signup/reset/invite). No China / ephemeral IDs / offlabel on Free. | **Yes (Required)** |
| **Cron Triggers** | `5` Cron Triggers/account · `10 ms` CPU per trigger (`50 ms` listed for bundled/some triggers — design to `<=10 ms`) · `15 min` wall time | Trigger global → writes EU D1 | **None** | **Yes (bounded)** | Use `1` cron (e.g., every 15 min) for bounded `async_jobs` drain & retention prune. **See §2 for explicit non-queue delivery limitations.** | **Yes (1 bounded cron)** |
| **Workers Logs** | `0.5 GB/day` (500 MB) ingestion · `7 days` max retention · `head_sampling_rate` & `redact_query_string` configurable | **No** (global ingestion) | **None automatic** (drops excess) | **Yes (sampled)** | Emit only redacted JSON logs (`observability.mjs`); `head_sampling_rate <= 0.1`, `redact_query_string = true`; zero prompts, keys, PII, or documents logged. | **Yes (sampled)** |
| **R2 Object Storage** | `10 GB-mo` storage · `1M` Class A · `10M` Class B · free egress (Standard only) | **Yes** (`--jurisdiction eu`, irreversible) | **HIGH RISK — pay-as-you-go overage** (`$4.50/M` Class A, `$0.36/M` Class B, `$0.0185/GB-mo`); activation requires payment method on file **[S]** | **NO — Excluded at `$0`** | Violates strict zero-charge guarantee (`RSK-15`). Keep **`ENABLE_ATTACHMENTS=false`** until funded approval (R12). Use in-memory store for local CI. | **NO (Deferred)** |
| **Queues + DLQ** | `10,000 operations/day` (~3,000 msgs/day counting write/read/delete) · `128 KB` msg | **Yes** (`--jurisdiction eu`, irreversible **[S]**) | None (too small) | **NO — Deferred** | Retries multiply ops and exhaust `10k/day` rapidly. Excluded at `$0`; replaced by bounded D1 `async_jobs` outbox (§2) for minimal non-critical tasks only. | **NO (Deferred)** |
| **Vectorize** | `30M` queried dims/mo · **`5M` stored dims total** (~3,250 vectors @1536-d / ~6,500 @768-d account-wide) · `100` indexes · `1,000` namespaces/index | **NO documented EU jurisdiction pinning [S]** | None (unsuitable) | **NO — Excluded** | Cannot satisfy EU residency or multi-tenant scale. Semantic vector search stays **disabled** until a verified EU-compatible zero-cost or funded vector DB exists (R12). | **NO (Excluded)** |
| **Workflows** | `100k` executions/day (shared w/ Workers), `10 ms` CPU/step, `100` concurrent, `3d` retention | Global | None | **NO — Not needed** | Unnecessary complexity under `$0`. | **NO** |
| **Workers AI** | `10,000` Neurons/day Free; paid-only beyond | **No EU-only guarantee** | None | **Optional adapter only (OFF)** | Not required; disabled by default; customer chooses provider via BYOK Registry (`ADR-006`). | **NO** |
| **Paid Containers / External Paid DB / Paid Monitoring** | Paid only | Varies | Paid | **NO — Prohibited at `$0`** | Excluded until separate funding gate (R12). | **NO** |

---

## 2. Explicit Technical Limitations Under `$0` (No Silent Downgrades)

### A. D1 `async_jobs` Outbox + Cron Is NOT a Production Queue
Replacing Cloudflare Queues with a D1 `async_jobs` table + bounded Cron Trigger (`*/15 * * * *`) carries explicit trade-offs that MUST be documented honestly:
- **Delivery latency:** Polling interval (up to 15 minutes), not sub-second push delivery.
- **CPU & batch ceiling:** Each cron invocation must stay strictly under Workers Free `10 ms` CPU (bounded batch of e.g. `<=5–10` lightweight DB rows per run).
- **Delivery semantics:** Best-effort at-least-once via idempotency keys and `<=3` retries (`DeadLetter` status column); subject to D1 single-writer lock contention and daily `100k` write cap.
- **Consequence:** High-throughput, latency-sensitive, or CPU-heavy background jobs (bulk malware scanning, large RAG re-indexing, high-volume email blasts) are **RESTRICTED / DEFERRED** until funded (R12). TaskTune will **NOT** claim production-grade queue guarantees on Free.

### B. D1 FTS5 Lexical Search Is NOT Semantic Vector Search (Plus Export Caveat)
- **Retrieval quality:** D1 FTS5 provides keyword/lexical BM25 matching inside EU-jurisdiction D1 at `$0`. It does **NOT** provide semantic similarity or cross-lingual EN↔AR vector recall — lexical limitations MUST be reported honestly in evaluation results and UI (`KnowledgeBase.jsx`).
- **Backup/Restore & Write Caveat (`2026-12-30` official D1 docs):** D1 supports FTS5 virtual tables, **but** standard `wrangler d1 export` requires CLI-compatibility options for virtual tables and **direct D1 import of virtual tables is restricted**. Therefore:
  1. D1 backup/restore scripts MUST export base tables (`knowledge_chunks`, etc.), re-apply FTS5 DDL migrations cleanly, and rebuild the FTS5 index from `knowledge_chunks`.
  2. FTS5 sync triggers multiply D1 `rows_written` per document write — measured explicitly in the R4 write profiler.

---

## 3. Blocking Authentication Benchmark — Actual Worker CPU vs. Wall-Clock Duration (`RSK-13`)

- **Official Limit:** Workers Free = **`10 ms` CPU per invocation**.
- **Prior ES-2 Probe Context (`776f0b633de4beac53f0148f457c14ec`, Free):** An earlier ES-2 probe recorded `39 ms` for `PBKDF2-HMAC-SHA256` (`100,000` iter) hash+verify (`outcome=ok`, [COMPLETION_REPORT.md](artifacts/es-2/20261221T083204Z-12a7bd5/COMPLETION_REPORT.md)). **Revision 4 Technical Correction:** That `39 ms` observation MUST **NOT** be treated as proof that Workers Free's `10 ms` CPU limit is exceeded — wall-clock duration and actual Cloudflare Worker platform CPU time must be measured separately under the deployed runtime.
- **Revision 4 Binding Rules:**
  1. **NEVER weaken password hashing** (`PBKDF2-100k` / legacy BCrypt policy in [ADR-004](DECISIONS/ADR-004-password-hashing-workers.md) is non-negotiable).
  2. **No premature claims before R10:** Do not claim Free-tier auth compatibility or incompatibility before R10, and never activate public login based on local measurements alone.
  3. **Required Benchmark Metrics (Instrumented & Validated Locally in R7/R8; Executed Live Only in R10):** Separate `performance.now()` wall-clock duration vs. actual Cloudflare platform CPU time; cold-start vs. warm execution; hash creation vs. password verification separately; `p50`/`p95`/`p99`; CPU distribution & HTTP `1102` behavior; concurrent login attempts & bursts; memory usage where available; clearly labeled `Local` vs. `Staging`.
  4. **If the live R10 benchmark shows secure hashing cannot operate reliably within Workers Free:** keep public registration/login **disabled**, evaluate a secure alternative authentication architecture (e.g., passkeys/WebAuthn, OIDC/SSO, or funded Workers Paid `30s–5m` CPU), and submit the trade-off for owner approval.

---

## 4. Free-Tier Failure Policy & Emergency Safeguards

| Dependency | On Exhaustion | User-Visible Behavior | Data-Loss Risk | Retry / Cost Risk | Noisy-Neighbor Control | Emergency Switch |
|---|---|---|---|---|---|---|
| **Workers (`100k req/day`)** | CF Error `1027` on `/api/*` | Static SPA still loads; shows capacity banner | None | Exponential backoff + `Retry-After` | Per-tenant daily req cap trips `429` before global cap; soft-cap at 80% enters read-only | `PLATFORM_READ_ONLY=true` |
| **D1 (`5M reads` / `100k writes/day`, `500 MB/DB`)** | Query errors | Controlled `503 DATA_CAPACITY_EXHAUSTED`; writes shed first | Atomic batches → zero partial state | Disable auto-retry on `503` | Per-tenant daily write budget; throttled `last_used_at`; export/delete remain accessible | `PLATFORM_READ_ONLY=true` |
| **DO (`100k req/day`)** | DO error | Auth/signup/reset **fail closed (`503`)**; non-auth uses isolate-local limiter | None | Zero internal retries on `429`/`503` | Scoped strictly to auth/abuse routes + IP/email hash | `DISABLE_DO_LIMITER` (falls back to stricter isolate cap) |
| **Turnstile (CF outage)** | Siteverify timeout/5xx | Signup/reset/invite/public forms **fail closed (`503 CHALLENGE_UNAVAILABLE`)**; risk-login falls back to stricter DO lockout | None | `3s` timeout, max `1` retry w/ same `idempotency_key` | Layered DO + isolate rate limits | `TURNSTILE_MODE=enforce\|local_test` (`local_test` dev/CI only) |
| **Customer BYOK AI Provider** | Provider `4xx`/`5xx` | Normalized `AI_PROVIDER_*` error; **zero silent failover to another provider or key** | None | Max `2` retries on `429`/`5xx` w/ jitter; zero retry on `4xx` | Per-connection circuit breaker + per-tenant cap | Tenant admin disables connection; platform disables adapter |
| **Workers Logs (`0.5 GB/day`)** | Excess dropped | None | Diagnostics only | None | `head_sampling_rate <= 0.1` | `LOG_SAMPLE_RATE` |

---

## 5. Strict 5-Bucket Capability Classification

| Bucket | Items |
|---|---|
| **1. Local / Offline at `$0`** | All engineering alignment R1–R8, SQLite migrations `0001`–`0019`, deterministic fake AI/embeddings/email/scanner/billing/storage/Turnstile adapters, 18-family isolation, 30+ Playwright journeys, supply-chain/SBOM scans |
| **2. Cloudflare Free (`$0`)** | Worker API + static SPA assets (`workers.dev`), fresh `--jurisdiction=eu` D1 (synthetic data), D1 FTS5 lexical search, bounded D1 `async_jobs` + 1 cron, minimal EU SQLite `AbuseLimiterDO`, Turnstile Managed Free, sampled redacted Workers Logs |
| **3. Optional Third-Party Free Plans (Not Required)** | Customer-chosen free-tier AI APIs via BYOK; future free-tier email (only after `O1` domain + legal review, never assumed permanent) |
| **4. Requires External Credentials (No TaskTune Spend)** | Live BYOK AI calls using customer/owner's own provider API key; Cloudflare ephemeral scoped API token for R9 staging |
| **5. Requires Separate Future Funding Approval (Disabled Now)** | Workers Paid CPU, EU R2 + attachments (`ENABLE_ATTACHMENTS=false`), private malware scanner, semantic vector DB (EU `pgvector`/Qdrant), Queues/DLQ at scale, TaskTune-managed Hybrid AI keys, live commercial billing / MoR, paid email/monitoring, Egypt hosting cell (if required) |

**Capacity Honesty Rule:** Do NOT claim any supported user/tenant count, SLA, or p95/p99 capacity until measured on live EU staging (Phase R10).
