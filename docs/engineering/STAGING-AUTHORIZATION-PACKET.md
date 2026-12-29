# TaskTune AI SaaS v1 — Gated Staging Authorization Packet (Phase H Gate)

- **Status:** **`AWAITING OWNER APPROVAL — ZERO REMOTE ACTIONS EXECUTED`**
- **Current Classification:** **`LOCAL IMPLEMENTATION`** (NOT staging-deployed, NOT production-ready)
- **Canonical Repo / Branch:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`)
- **Actual Remote Spend to Date:** **`$0.00`**
- **Gating Policy (D7):** Do NOT provision resources, upload secrets, mutate host Wrangler auth, run live external API calls, touch production SQL Server, change DNS, push Git, or deploy until owner explicitly approves this packet.

## 1. Account, Profile & Domain Fact Sheet
Source: [DECISION-REGISTER.md](DECISION-REGISTER.md), [COST-INVENTORY.md](COST-INVENTORY.md), [wrangler.saas.template.toml](../../workers/r4-2-gateway/wrangler.saas.template.toml).
- **Canonical intended Cloudflare account:** `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`) — hosts existing probe Workers (`tasktune-es2-api-probe`, `tasktune-es2-python-agent-probe`, `tasktune-r4-1-bench`, `tasktune-r4-2-gateway`).
- **Non-selected host default profile (DO NOT TOUCH):** `3aad91176119269f60c7bde41c66045d` (`k***9@g***.com`).
- **Artifacts namespaces:** Read-only discovery returned **0 namespaces** (`tasktune/tasktune-ai` absent) in both accounts — confirm via Cloudflare Dashboard before any import.
- **Domain gap:** `tasktune.ai` NS points to Cloudflare (`camilo.ns.cloudflare.com`, `magnolia.ns.cloudflare.com`), but the zone is **absent from `...14ec`** and `app.tasktune.ai` / `api.tasktune.ai` return `NXDOMAIN`. Staging uses `workers_dev = true` until `O1` confirms zone ownership.

## 2. Exact Staging Resources to Provision (NOT YET CREATED)
| Binding / Type | Proposed Staging Name | Purpose | Pricing / Cap Notes |
|---|---|---|---|
| Worker + Assets | `tasktune-saas-staging` | Gateway API + built `tasktune-frontend/dist` SPA (`run_worker_first = ["/api/*"]`) | Workers Paid plan req. for CPU/Queues |
| D1 (`DB`) | `tasktune-d1-staging` | Multi-tenant SQLite (`0001`–`0015`) | 10 GB max/DB; measure rows read/written |
| R2 (`R2_BUCKET`) | `tasktune-files-staging` | Quarantine + clean attachment objects | Storage GB + Class A/B ops |
| Vectorize (`VECTORIZE`) | `tasktune-kb-staging` | Tenant-filtered KB embeddings (dim per `O4` vendor) | Stored/queried dims |
| Queue (`JOBS_QUEUE`) | `tasktune-jobs-staging` | Async email/scan/export jobs | Queue ops |
| DLQ | `tasktune-jobs-dlq-staging` | Dead-letter replay queue | Queue ops |
| Durable Object (`RATE_LIMITER_DO`) | `TenantRateLimiterDO` | Per-tenant distributed rate limiting | DO duration/requests/SQLite storage |

## 3. Staging Budget, Cost-Cap Worksheet & Cleanup Policy (`O2`)
> Re-verify official Cloudflare pricing at approval time; no commercial prices are invented here (D5).
- **Approved Monthly Staging Cap (Owner to fill):** `$________ / month`
- **Approved One-Time Sandbox Test Cap (Owner to fill):** `$________`
- **Cloudflare Billing Notification Thresholds:** 50% / 80% / 100% alert to owner email.
- **External Sandbox Vendor Caps (`O4`):** AI `$___`, Embeddings `$___`, Email `$___`, AV Scanner `$___`, Stripe Test Mode `$0.00` (test keys only, zero live charges).
- **Cleanup / Teardown Policy:** Auto-delete synthetic test tenants/R2 objects after soak; keep staging Worker stopped or torn down within `___` days if acceptance pauses.

## 4. Exact Provisioning & Deploy Commands (NOT EXECUTED)
Use ONLY an **ephemeral scoped API token** (`CLOUDFLARE_API_TOKEN`) + explicit `CLOUDFLARE_ACCOUNT_ID=776f0b633de4beac53f0148f457c14ec` (never run `wrangler login` over host default `...045d`):

```powershell
# 1. Scope session ephemerally (do NOT persist token in repo or logs)
$env:CLOUDFLARE_ACCOUNT_ID = "776f0b633de4beac53f0148f457c14ec"
# $env:CLOUDFLARE_API_TOKEN = "<scoped-staging-token-entered-in-shell-only>"

# 2. Verify target account before ANY write
npx wrangler whoami

# 3. Provision staging resources (record returned IDs in staging wrangler config copy)
npx wrangler d1 create tasktune-d1-staging
npx wrangler r2 bucket create tasktune-files-staging
npx wrangler queues create tasktune-jobs-staging
npx wrangler queues create tasktune-jobs-dlq-staging
npx wrangler vectorize create tasktune-kb-staging --dimensions=<DIM_FROM_O4> --metric=cosine

# 4. Apply additive migrations 0001-0015 (in exact order)
# Copy workers/r4-2-gateway/wrangler.saas.template.toml -> wrangler.staging.toml (fill IDs)
npx wrangler d1 migrations apply DB --env staging --config workers/r4-2-gateway/wrangler.staging.toml --remote

# 5. Upload required staging secrets (names only below — enter interactively)
# npx wrangler secret put <SECRET_NAME> --env staging --config workers/r4-2-gateway/wrangler.staging.toml

# 6. Build exact candidate SHA frontend & deploy staging
Set-Location E:\TaskTune\tasktune-ai-remediation\tasktune-frontend; npm.cmd run build
Set-Location E:\TaskTune\tasktune-ai-remediation\workers\r4-2-gateway
npx wrangler deploy --env staging --config wrangler.staging.toml
```

## 5. Required Staging Secret Names ONLY (Zero Values)
- `JWT_SECRET` (minimum 32 random bytes)
- `BYOK_MASTER_KEY` (32-byte base64 AES-256-GCM key)
- `MFA_ENC_KEY` (32-byte base64 AES-256-GCM key)
- `STRIPE_WEBHOOK_SECRET` (Stripe **test-mode** webhook signing secret)
- `SCAN_CALLBACK_SECRET` (HMAC secret for AV scanner callback)
- `EMAIL_WEBHOOK_SECRET` (HMAC secret for email delivery webhook)
- `HMAC_KEYRING_JSON` (agent tool-call V4 HMAC keyring)
- `PASSWORD_PEPPER` (optional, recommended per [ADR-004](DECISIONS/ADR-004-password-hashing-workers.md))
- Sandbox provider API keys (`O4`): AI/Embeddings/Email/AV keys entered via `wrangler secret put` only.

## 6. Phase H Staging Acceptance, Benchmark & Rollback Runbook
1. **Smoke & Security Headers:** verify `/api/health`, `/api/health/live`, `CSP`, `HSTS`, `X-Frame-Options: DENY`, `nosniff`, `traceparent`, redacted structured logs.
2. **Workers Password Hashing CPU Benchmark (`ADR-004` / `RSK-02`):** measure `p50`/`p95`/`p99` CPU ms for `PBKDF2-100k` under cold start + 100 RPS burst; confirm plan limit headroom before enabling `productionLoginEnabled`.
3. **Live Sandbox Integration Matrix:**
   - **Stripe test mode (D4):** real test checkout → signed webhook → `past_due` read-only banner → `invoice.paid` recovery → refund + reconciliation.
   - **R2 + Malware Scanner:** real upload quarantine, EICAR detection & object purge, signed Clean callback, `nosniff` download.
   - **Email Outbox:** real sandbox send, bounce webhook suppression (`422`), DKIM/SPF/DMARC verification.
   - **AI + Embeddings + RAG (`O10`):** real EN/AR ground-truth recall eval after owner reviews Arabic fixture, live D1 ACL revoke drop, BYOK masking, kill-switch.
4. **Open-Model Load, Spike, Soak & Noisy-Neighbour (`scripts/perf/k6-saas-load.js`):** run `PROFILE=50`, `100`, `250`, `spike`, `soak`, `noisy`; assert `p(95)<500ms`, `error<1%`, **`tasktune_cross_tenant_leaks==0`**.
5. **Cloudflare D1 Time Travel / Backup-Restore Drill:** snapshot staging D1, corrupt a test tenant row, restore via D1 Time Travel / SQL export, verify checksum + 3-tenant isolation + measured RPO/RTO.
6. **Rollback Procedure (Instant):**
   ```powershell
   npx wrangler deployments list --env staging --config workers/r4-2-gateway/wrangler.staging.toml
   npx wrangler rollback <PREVIOUS_VERSION_ID> --env staging --config workers/r4-2-gateway/wrangler.staging.toml
   ```
   Schema migrations `0001`–`0015` are strictly additive — rollback of Worker code leaves old columns intact without destructive down-migrations.

## 7. Open Owner Decisions (`O1`–`O10`) & Sign-Off Gates
| # | Question | Blocks | Owner Status |
|---|---|---|---|
| O1 | Account owning `tasktune.ai` zone + staging Workers Paid plan & Artifacts write check | Phase H | `OPEN` |
| O2 | Monthly/one-time Cloudflare staging spend cap + cleanup policy | Phase H | `OPEN` |
| O3 | Final commercial plan names, prices, currency, trial, grace, refund, tax/VAT, markets | Public billing | `OPEN` |
| O4 | Live vendor selections (AI, embeddings, email, AV scanner) + credentials + spend caps | Phase H live sandboxes | `OPEN` |
| O5 | AI data policy (provider retention, training opt-out, DPA) | Live customer AI | `OPEN` |
| O6 | Target geography, data residency, legal/privacy review (Egypt PDPL / GDPR) | Phase J launch | `OPEN` |
| O7 | 12/24-month scale targets, availability SLO, RPO/RTO, support/on-call | Phase H / J | `OPEN` |
| O8 | Whether real SQL Server production dataset migrates to D1 + authorized access | Phase I | `OPEN` |
| O9 | Separate explicit production go-live approval | Phase J | `OPEN` |
| O10 | Owner review of Arabic RAG ground-truth queries & Arabic landing copy | Phase H RAG / UI | `OPEN` |

**Explicit Separate Approval Sign-Offs Required:**
- [ ] **Phase H (Staging Provisioning, Secrets & Live Sandboxes):** Owner approval + `O1`/`O2`/`O4` filled.
- [ ] **Phase I (Production SQL Server → D1 Migration, if required):** Separate approval + `O8` + rehearsal evidence.
- [ ] **Phase J (Production Go-Live):** Separate approval + `O3`/`O5`/`O6`/`O7`/`O9` + signed Staging Acceptance Report.
