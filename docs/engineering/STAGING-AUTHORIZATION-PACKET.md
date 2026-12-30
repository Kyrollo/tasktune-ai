# TaskTune AI SaaS — Zero-Budget Cloudflare Free EU-27 Staging Authorization Packet (v3 / Revision 4)

- **Status:** **`SEPARATE APPROVAL GATE — ZERO REMOTE ACTIONS EXECUTED`**
- **Current Classification:** **`LOCAL IMPLEMENTATION`** (NOT staging-deployed, NOT production-ready)
- **Prerequisite Before Executing Gate 1:** Complete local zero-cost alignment phases **R1–R8** ([REVISED-MASTER-EXECUTION-PLAN.md](REVISED-MASTER-EXECUTION-PLAN.md)).
- **Canonical Repo / Branch:** `E:\TaskTune\tasktune-ai-remediation` (`feat/saas-v1`)
- **Budget Constraint (`O2` — `CONFIRMED`):** **`$0.00` — CLOUDFLARE FREE ONLY.** Actual remote spend to date: **`$0.00`**.
- **AI Key Ownership (`O4a` — `CONFIRMED`):** **BYOK initial model**; platform-managed keys strictly **DISABLED** (`PLATFORM_AI_KEYS_ENABLED="false"`).

---

## 1. Account, Profile, Domain & Database Fact Sheet
Source: [DECISION-REGISTER.md](DECISION-REGISTER.md) · [FREE-TIER-FEASIBILITY-MATRIX.md](FREE-TIER-FEASIBILITY-MATRIX.md) · [wrangler.saas.template.toml](../../workers/r4-2-gateway/wrangler.saas.template.toml).
- **Canonical intended Cloudflare account:** `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`).
- **Non-selected host default profile (DO NOT TOUCH):** `3aad91176119269f60c7bde41c66045d` (`k***9@g***.com`).
- **Domain (`tasktune.ai` — `O1`):** Zone absent from `...14ec` (`camilo.ns.cloudflare.com` / `magnolia.ns.cloudflare.com`). Staging uses **`workers.dev` ONLY** — zero DNS or nameserver changes.
- **Database Clarification (`D8` — `CONFIRMED`):** Existing repo DB is **development/test ONLY** — NEVER migrated or copied. Staging creates a **brand-new EU-jurisdiction D1** populated strictly with **fresh synthetic data** (3+ synthetic tenants). Real EU customer data is strictly prohibited in staging.

## 2. Exact Zero-Budget Free Resources to Provision in Phase R9 (NOT YET CREATED)
| Binding / Service | Proposed Staging Name | Verified Official Free Limits (`2026-12-30`) | EU Jurisdiction | Billing Risk |
|---|---|---|---|---|
| **Worker + Static SPA Assets** | `tasktune-saas-staging` (`workers.dev`) | `100,000 req/day`, **`10 ms` CPU/req**, `50` subrequests, `128 MB`, `64 MiB` bundle; static assets unlimited free | Global edge (disclosed — `ADR-007`) | **`$0`** (Error `1027`/`1102`) |
| **Fresh EU D1 (`DB`)** | `tasktune-d1-eu-staging` | `5M reads/day`, **`100k writes/day`**, `500 MB/DB`, `5 GB` total, **`7-day` Time Travel** | **`--jurisdiction=eu`** (**irreversible** — verify immediately!) | **`$0`** (queries error) |
| **EU SQLite DO (`ABUSE_LIMITER_DO`)** | `AbuseLimiterDO` (auth/abuse only) | SQLite-only Free: `100k req/day`, `13k GB-s/day`, `5 GB` SQLite | **`.jurisdiction("eu")`** (`DurableObjectId` logged globally) | **`$0`** (errors) |
| **Cloudflare Turnstile** | `tasktune-staging-managed` | Unlimited challenges, `20` widgets, `10` hostnames/widget (`*.workers.dev` FQDN supported) | Global edge (`challenges.cloudflare.com`) | **`$0`** |
| **Bounded Cron Trigger (1 of 5)** | Maintenance & lightweight `async_jobs` | `5` crons/account, `10 ms` CPU (**NOT queue SLA**) | Trigger global → EU D1 | **`$0`** |
| **Workers Logs (Sampled)** | Redacted JSON (`head_sampling_rate <= 0.1`) | `0.5 GB/day`, `7-day` max retention, `redact_query_string = true` | Global ingestion (zero PII/secrets/prompts) | **`$0`** |

### Explicitly EXCLUDED From Zero-Budget Staging
- **Workers Paid**, **R2** (card-on-file/overage risk → `ENABLE_ATTACHMENTS="false"`), **Queues + DLQ** (`10k ops/day` too small), **Vectorize** (`5M` dims + no EU pin → `SEMANTIC_VECTOR_SEARCH_ENABLED="false"`), **Workflows**, **Paid Containers / External Paid DB / Paid Monitoring**, **Live Billing (`BILLING_PROVIDER="disabled"`)**, **Live Email (`EMAIL_PROVIDER="disabled"`)**, **Platform-Managed AI Keys (`PLATFORM_AI_KEYS_ENABLED="false"`)**, and any live external vendor credentials unless separately approved and genuinely free.

## 3. Exact Provisioning & Deploy Commands (NOT EXECUTED — Run Only After R1–R8 + Gate 1)
Use ONLY an **ephemeral scoped API token** (`CLOUDFLARE_API_TOKEN`) + explicit `CLOUDFLARE_ACCOUNT_ID=776f0b633de4beac53f0148f457c14ec` (never run `wrangler login` over host default `...045d`):

```powershell
# 1. Scope session ephemerally (NEVER persist token in repo, shell history files, or logs)
$env:CLOUDFLARE_ACCOUNT_ID = "776f0b633de4beac53f0148f457c14ec"
# $env:CLOUDFLARE_API_TOKEN = "<scoped-free-staging-token>"

# 2. Confirm canonical account before ANY write
npx wrangler whoami

# 3. Create brand-new EU-jurisdiction D1 (verify jurisdiction = eu IMMEDIATELY — irreversible!)
npx wrangler d1 create tasktune-d1-eu-staging --jurisdiction=eu
npx wrangler d1 info tasktune-d1-eu-staging

# 4. Create Turnstile Free widget (Managed mode) in Cloudflare Dashboard
#    Add staging FQDN hostname (e.g., tasktune-saas-staging.<subdomain>.workers.dev — NO scheme/path)
#    Record site key (public var) and upload secret via `wrangler secret put TURNSTILE_SECRET_KEY`

# 5. Copy workers/r4-2-gateway/wrangler.saas.template.toml -> wrangler.staging.toml (fill staging D1 ID & Turnstile site key;
#    verify NO R2, NO Queues, NO Vectorize, ENABLE_ATTACHMENTS="false", BILLING_PROVIDER="disabled", PLATFORM_AI_KEYS_ENABLED="false")
npx wrangler d1 migrations apply DB --env staging --config workers/r4-2-gateway/wrangler.staging.toml --remote

# 6. Upload required staging secrets (names only below — enter interactively)
# npx wrangler secret put <SECRET_NAME> --env staging --config workers/r4-2-gateway/wrangler.staging.toml

# 7. Build exact candidate SHA SPA & deploy Free staging Worker
Set-Location E:\TaskTune\tasktune-ai-remediation\tasktune-frontend; npm.cmd run build
Set-Location E:\TaskTune\tasktune-ai-remediation\workers\r4-2-gateway
npx wrangler deploy --env staging --config wrangler.staging.toml
```

## 4. Required Staging Secret Names ONLY (Zero Values)
- `JWT_SECRET` (≥32 random bytes)
- `BYOK_MASTER_KEY` (32-byte base64 AES-256-GCM master key for BYOK vault)
- `MFA_ENC_KEY` (32-byte base64 AES-256-GCM key for TOTP secrets)
- `TURNSTILE_SECRET_KEY` (Cloudflare Turnstile Free widget secret)
- `HMAC_KEYRING_JSON` (agent tool-call V4 HMAC keyring)
- Optional: `PASSWORD_PEPPER` ([ADR-004](DECISIONS/ADR-004-password-hashing-workers.md))
- *(NOT uploaded at `$0`: billing webhook secrets, scan callback secrets, email webhook secrets, or paid provider keys.)*

## 5. Phase R10 Verification, Blocking Auth Benchmark, Cleanup & Rollback Runbook
1. **Jurisdiction & Security Headers:** Confirm `d1 info` reports `eu`; verify `/api/health`, API `CSP default-src 'none'`, SPA Turnstile CSP, `HSTS`, `X-Frame-Options: DENY`, `nosniff`, `traceparent`, and sampled redacted logs.
2. **Blocking Auth CPU Benchmark (`RSK-13`, `ADR-004`, Correction B):** Prior `39 ms` probe is **NOT** proof of exceeding Workers Free `10 ms` CPU. Under the exact deployed Free runtime, separately record: `performance.now()` wall-clock duration vs. actual Cloudflare Worker platform CPU time (where available), cold-start vs. warm execution, `hashPassword` vs. `verifyPassword` separately, `p50`/`p95`/`p99`, CPU time distribution & HTTP `1102` error behavior, concurrent login attempts & bursts, and memory usage if available. **Do not activate public login from local measurements alone; if live R10 results prove unreliable on Free, keep public registration/login disabled and escalate for alternative auth or funded Workers Paid — NEVER weaken password hashing.**
3. **Free-Safe Capacity & Quota Profile:** Cap traffic strictly `<25,000` requests and `<30,000` D1 writes (<50% of daily caps); measure p95/p99 latency, `rows_read`/`rows_written` (incl. FTS5 triggers), DO reqs, and assert `0` cross-tenant leaks across 3 synthetic tenants.
4. **Live Turnstile Verification:** Verify Managed pass, replay rejection (`403`), wrong-action rejection (`403`), and timeout fail-closed (`503`).
5. **EU D1 Backup, Export, FTS5 Rebuild & Time Travel Drill (`RSK-25`):** Run `wrangler d1 export tasktune-d1-eu-staging --remote --output <file>` (excluding or using CLI compatibility for FTS5 virtual tables) + verify `7-day` Time Travel restore + verify FTS5 index rebuild from `knowledge_chunks` + SHA-256 & 3-tenant isolation checks.
6. **Cleanup / Teardown:** Purge synthetic data or delete staging Worker/D1 if acceptance pauses (`npx wrangler delete --env staging` / `npx wrangler d1 delete tasktune-d1-eu-staging`).
7. **Instant Rollback:**
   ```powershell
   npx wrangler deployments list --env staging --config workers/r4-2-gateway/wrangler.staging.toml
   npx wrangler rollback <PREVIOUS_VERSION_ID> --env staging --config workers/r4-2-gateway/wrangler.staging.toml
   ```

## 6. Separate Approval Gates (All Unchecked — Owner Sign-Off Required)
- [ ] **Approval 0 (NOW — Local `$0` Alignment R1–R8):** Approve Revision 4 plan ([REVISED-MASTER-EXECUTION-PLAN.md](REVISED-MASTER-EXECUTION-PLAN.md)) and begin local offline Phase R1 (optional separate approval to commit Revision 4 docs locally first; no `git push`).
- [ ] **Gate 1 (After R8 — R9–R10 Free EU Staging):** Approve provisioning the Free resources in §2 on `776f0b633de4beac53f0148f457c14ec` and supply ephemeral scoped token.
- [ ] **Gate 2 (R11 — EU-27 Private Beta):** Legal review + `O1` domain + `O5` AI DPA + `O6` legal entity/geo + `O7` beta targets + `O10` Arabic review.
- [ ] **Gate 3 (R12 — Funded Features & Commercial Billing):** Separate funding approval lifting `O2=$0`, plus `O3` commercial terms & payment provider.
- [ ] **Gate 4 (R13 — Production DB & Go-Live):** Separate approvals for clean-room production EU DB creation & production Go-Live (`O9`).
- [ ] **Gate 5 (R14 — Egypt Market #2):** Egypt PDPL legal review, Egypt payments, Arabic sign-off (`O10`), and regional hosting decision.
