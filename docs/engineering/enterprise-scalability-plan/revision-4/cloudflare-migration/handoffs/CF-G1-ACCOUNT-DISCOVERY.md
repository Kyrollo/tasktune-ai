# CF-G1 — Cloudflare Account Discovery Report

- **Date:** 2026-12-29
- **Mode:** READ-ONLY DISCOVERY (zero remote writes, zero account switches, zero auth/billing/DNS changes)
- **Recovered session evidence:** Codex rollout `rollout-2026-12-29T16-05-51-01a2c21f-251b-7803-8eab-ba770ebfa052.jsonl`, Wrangler logs (`wrangler-2026-12-29_15-40-*` through `15-42-*`), local `workers/*/.wrangler/cache/wrangler-account.json`, historical ES-2 report, and read-only host window inspection.
- **Preserved artifacts:** Candidate source tree (`e0cd72b58daec4859f8333bddc35e24795bc6b32`), sanitized manifest (`CF-01-source-manifest.csv`, 569 files, SHA-256 `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7`), 26 documented Gitleaks exceptions (`CF-01-screening.csv`), and offline recovery archive (`E:/TaskTune/backups/cf00-20261229-165124/source.zip`, SHA-256 `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5`) — all untouched.

---

## Account comparison

| Attribute | MCP | Wrangler |
|---|---|---|
| Account ID | `776f0b633de4beac53f0148f457c14ec` | `3aad91176119269f60c7bde41c66045d` |
| Account name | `K***7@g***.com's Account` (`standard`, created `2026-12-21T09:08:34.004592Z`) | `K***9@g***.com's Account` (`standard`, created `2026-12-26T10:38:47.339518Z`) |
| Masked identity | `k***7@g***.com` (`user:7a4b8b404e6cd3996c72ba717ef25dd3`, role: `Super Administrator - All Privileges`, `accepted`) | `k***9@g***.com` (OAuth token in `xdg.config/.wrangler/config/default.toml`, last modified `2026-12-29 17:25:55 +02:00`, role: `Super Administrator - All Privileges`) |
| TaskTune Workers | **4 found** on subdomain `es2-feasibility.workers.dev`: `tasktune-es2-api-probe`, `tasktune-es2-python-agent-probe`, `tasktune-r4-1-bench`, `tasktune-r4-2-gateway` | **0 of 4 found**: all four names reported absent via `wrangler deployments list --json` (`code: 10007` observed on `tasktune-r4-2-gateway`) |
| `tasktune.ai` zone | **0 zones** returned by `/zones` (not in this account) | **Unverified** via Wrangler CLI (no zone-list command executed; no open dashboard session to inspect) |
| `app.tasktune.ai` | **0 custom domains** returned by `/workers/domains`; public DNS returns `NXDOMAIN` (`DNS_ERROR_RCODE_NAME_ERROR`) | **Unverified** via Wrangler CLI; public DNS returns `NXDOMAIN` (`DNS_ERROR_RCODE_NAME_ERROR`) |
| Artifacts access | `/artifacts/namespaces` returned HTTP 200 OK with **0 namespaces** (`tasktune/tasktune-ai` not present). MCP `whoami` does not list token scopes, so `artifacts:write` is **unverified**. | `wrangler artifacts namespaces list --json` returned HTTP 200 OK with **0 namespaces** (`tasktune/tasktune-ai` not present). OAuth token explicitly includes **`artifacts (write)`** (plus 29 other scopes incl. `billing (write)`, `account (read)`, `workers (write)`, `d1 (write)`, `zone (read)`). |
| Free allowance | **Unverified** — `workers/account-settings` = `standard`, `entitlements` = `0` items, `/subscriptions` and `/billing/usage` returned **HTTP 403** (not proof of ineligibility). | **Unverified** — no billing/subscription query succeeded and no authenticated dashboard window was available. |

---

## Supporting evidence recovered

### 1. Existing TaskTune Workers (MCP account `...14ec`)
Returned by read-only Cloudflare MCP `GET /accounts/776f0b633de4beac53f0148f457c14ec/workers/scripts`:

| Worker name | Created (UTC) | Modified (UTC) |
|---|---|---|
| `tasktune-es2-api-probe` | `2026-12-21T09:21:56.283223Z` | `2026-12-21T16:16:18.745862Z` |
| `tasktune-es2-python-agent-probe` | `2026-12-21T09:26:25.41465Z` | `2026-12-21T10:56:55.915361Z` |
| `tasktune-r4-1-bench` | `2026-12-21T17:12:07.809068Z` | `2026-12-21T17:12:09.903622Z` |
| `tasktune-r4-2-gateway` | `2026-12-21T17:38:53.477443Z` | `2026-12-21T18:11:37.938381Z` |

- Workers subdomain: `es2-feasibility` (`*.es2-feasibility.workers.dev`), matching repository references (`tasktune-es2-api-probe.es2-feasibility.workers.dev`, `tasktune-r4-1-bench.es2-feasibility.workers.dev`, `tasktune-r4-2-gateway.es2-feasibility.workers.dev`).
- Pages projects: `0`.

### 2. Local Wrangler cache & historical report alignment
All four local Wrangler account cache files point to the **MCP account (`776f0b633de4beac53f0148f457c14ec`)**, NOT the currently logged-in Wrangler CLI account (`3aad91176119269f60c7bde41c66045d`):

- `workers/api/.wrangler/cache/wrangler-account.json` → `776f0b633de4beac53f0148f457c14ec`
- `workers/es2-feasibility/.wrangler/cache/wrangler-account.json` → `776f0b633de4beac53f0148f457c14ec`
- `workers/r4-1-bench/.wrangler/cache/wrangler-account.json` → `776f0b633de4beac53f0148f457c14ec`
- `workers/r4-2-gateway/.wrangler/cache/wrangler-account.json` → `776f0b633de4beac53f0148f457c14ec`

Additionally, `docs/engineering/artifacts/es-2/20261221T083204Z-12a7bd5/COMPLETION_REPORT.md` explicitly records the original ES-2 `wrangler whoami` authenticating to `776f0b633de4beac53f0148f457c14ec`.

> **Supersedes prior assumption:** An earlier pre-discovery message in the Codex session asserted that Wrangler account `...045d` was the "confirmed owner". The recovered MCP, cache, and ES-2 report evidence directly contradict that assertion.

### 3. Public DNS & custom domain evidence
Preserved from `Resolve-DnsName` in the previous session:

- `tasktune.ai` `NS`: `camilo.ns.cloudflare.com`, `magnolia.ns.cloudflare.com` (confirms Cloudflare DNS hosting only; does **not** establish which Cloudflare account owns the zone).
- `app.tasktune.ai`: `DNS_ERROR_RCODE_NAME_ERROR` (NXDOMAIN).
- `api.tasktune.ai`: `DNS_ERROR_RCODE_NAME_ERROR` (NXDOMAIN).
- References in `docker-compose.prod.yml`, `deploy/Caddyfile`, `docs/security/secret-and-config-baseline.md`, and `docs/archive/TaskTune_Product_Requirements.md` describe `app.tasktune.ai` / `api.tasktune.ai` as **intended** production domains, not active Cloudflare custom domains.

### 4. Wrangler CLI inventory & logs
- `wrangler-2026-12-29_15-42-46_137.log`: `wrangler whoami --account` confirmed OAuth login as `k***9@g***.com` on `3aad91176119269f60c7bde41c66045d` (`Super Administrator - All Privileges`), 30 scopes including `artifacts (write)` and `billing (write)`.
- `wrangler-2026-12-29_15-40-26_716.log`: `wrangler pages project list --json` → `0` projects.
- `wrangler-2026-12-29_15-40-29_519.log`: `wrangler artifacts namespaces list --json` → HTTP 200 OK, `0` namespaces.
- `wrangler-2026-12-29_15-41-05_165.log`, `15-41-07_706.log`, `15-41-09_673.log`, `15-41-11_612.log`, `15-41-28_979.log`: `wrangler deployments list --json` for all four Worker names on `...045d`; all absent.

### 5. Cloudflare Dashboard inspection limitation
- Previous session checked open desktop windows via Computer Use (`sky.list_apps()`): only `cloudflare-migration - rustyfiles` (file manager) was open.
- Current session re-checked `Get-Process | Where-Object { $_.MainWindowTitle -match "cloudflare|dash\.cloudflare" }`: **0 matching browser dashboard windows**.
- Per safety restrictions, no browser login, credential read, or account switch was performed. Therefore, dashboard-only views (plan/Free allowance, remaining storage, `tasktune.ai` zone ownership in `...045d`, and Artifacts UI permissions) could not be inspected.

---

## Findings

1. **Evidence identifying the existing TaskTune infrastructure owner:** All deployed TaskTune infrastructure discovered to date (4 Workers, `es2-feasibility.workers.dev` subdomain, all 4 local Wrangler account caches, and the ES-2 completion report) resides in **MCP account `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`)**.
2. **Whether the two accounts match:** **No.** MCP (`776f0b633de4beac53f0148f457c14ec`, `k***7@g***.com`, created `2026-12-21`) and Wrangler (`3aad91176119269f60c7bde41c66045d`, `k***9@g***.com`, created `2026-12-26`) are two separate single-account Cloudflare identities.
3. **Whether the source repository can be placed in the same account:** Technically **yes** (no `tasktune/tasktune-ai` namespace exists in either account), and official Artifacts Free limits (32 MB/repo, 100 MB/account, 1,000 ops/day) comfortably exceed the 4.06 MB raw / 1.01 MB packed candidate. However, **actual Free allowance, remaining storage, and `artifacts:write` permission on `...14ec` are not yet verified** (MCP returned HTTP 403 on `/subscriptions` and `/billing/usage`, and does not expose token scopes).
4. **Remaining uncertainty:**
   - Which Cloudflare account owns the `tasktune.ai` DNS zone (confirmed **not** in `...14ec`; unverified for `...045d` or a third account).
   - Exact plan, Free allowance, and remaining Artifacts storage on `...14ec` (and `...045d`).
   - Whether `...14ec` has `artifacts:write` permission and global availability of namespace `tasktune` (an empty account list does not guarantee global uniqueness).
   - Whether the owner intentionally created `...045d` as a new separate account or logged into it by mistake.
5. **Recommended account:** **`776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`, MCP account)** — supported by all 4 existing TaskTune Workers, `es2-feasibility.workers.dev`, all 4 local `wrangler-account.json` caches, and the historical ES-2 report. Do **not** import into `...045d` unless the owner explicitly chooses to migrate/re-anchor TaskTune there.
6. **Owner confirmation required:** **Yes.** Before any G1 import or tool reconfiguration, the owner must confirm:
   - Which account (`...14ec` vs `...045d`) is the intended long-term owner for TaskTune AI.
   - Which account owns the `tasktune.ai` zone (or check `dash.cloudflare.com` directly).
   - Plan/Artifacts Free allowance and `artifacts:write` availability on the chosen account.
   - Separate explicit approval to align Wrangler/MCP authentication if switching tools to the chosen account.

---

## Owner confirmation update (2026-12-29)

- **Canonical TaskTune account confirmed by owner:** `776f0b633de4beac53f0148f457c14ec` (matches MCP account containing all 4 TaskTune Workers on `es2-feasibility.workers.dev`).
- **Wrangler account `3aad91176119269f60c7bde41c66045d`:** Confirmed **not** the selected infrastructure account.
- **No auth changes performed:** Existing Wrangler `default` profile remains untouched.
- **Final readiness packet:** [CF-G1-FINAL-READINESS.md](CF-G1-FINAL-READINESS.md) — `BLOCKED WITH EXACT REMAINING PREREQUISITES`.

---

## Final status

**ACCOUNT MISMATCH — RECONCILIATION REQUIRED.** (Owner has confirmed `776f0b633de4beac53f0148f457c14ec` as canonical; Wrangler alignment and remaining read-only Artifacts/billing/zone prerequisites are tracked in [CF-G1-FINAL-READINESS.md](CF-G1-FINAL-READINESS.md).)
