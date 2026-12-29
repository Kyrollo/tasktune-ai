# CF-G1 — Final Readiness Report

- **Date:** 2026-12-29
- **Mode:** READ-ONLY verification (no import, no auth switch, no token creation, no deployment, no Remote D1, no DNS/billing change)
- **Canonical account (owner-confirmed):** `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`, MCP account)
- **Non-selected account:** `3aad91176119269f60c7bde41c66045d` (`k***9@g***.com`, current Wrangler `default` profile)
- **Discovery reference:** [CF-G1-ACCOUNT-DISCOVERY.md](CF-G1-ACCOUNT-DISCOVERY.md)
- **Candidate snapshot (unchanged):** Tree `e0cd72b58daec4859f8333bddc35e24795bc6b32`, manifest `CF-01-source-manifest.csv` (569 files, 4,063,226 raw bytes, SHA-256 `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7`), 26 documented Gitleaks exceptions (`CF-01-screening.csv`), offline ZIP `E:/TaskTune/backups/cf00-20261229-165124/source.zip` (SHA-256 `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5`).

---

## Read-only prerequisite checklist (`776f0b633de4beac53f0148f457c14ec`)

| # | Check | Result | Evidence / Limitation |
|---|---|---|---|
| 1 | `tasktune.ai` zone ownership | **ABSENT from `...14ec`; owner unverified** | MCP `GET /zones` on `776f0b633de4beac53f0148f457c14ec` returned `0` zones. Public DNS shows `camilo.ns.cloudflare.com`, `magnolia.ns.cloudflare.com` (`app.tasktune.ai` / `api.tasktune.ai` return `NXDOMAIN`). No Cloudflare Dashboard window is accessible to this session (`Get-Process` shows zero titled windows), so whether `tasktune.ai` sits in `...045d` or another account could not be checked here. |
| 2 | Artifacts **Read** permission on `...14ec` | **PASS** | MCP `GET /accounts/776f0b633de4beac53f0148f457c14ec/artifacts/namespaces` returned HTTP 200 OK (`count: 0`). |
| 2b | Artifacts **Write/Edit** permission on `...14ec` | **UNVERIFIED** | MCP `whoami` does not expose token scopes, and Wrangler `default` is bound to `...045d`. No write probe attempted. |
| 3 | Actual remaining Free allowance on `...14ec` | **UNVERIFIED** | `workers/account-settings` = `standard`, `entitlements` = `0`, `/subscriptions` and `/billing/usage` returned **HTTP 403** (not proof of ineligibility). No Dashboard billing view accessible in this session. |
| 4 | Namespace `tasktune` availability | **ACCOUNT EMPTY; GLOBAL UNVERIFIED** | Account `...14ec` has `0` namespaces. Cloudflare Artifacts namespaces are globally checked on creation; an empty account list does not guarantee global uniqueness. No create probe attempted. |
| 5 | Repository `tasktune-ai` does not exist | **PASS (within `...14ec`)** | Account `...14ec` has `0` namespaces, so `tasktune/tasktune-ai` does not exist in `...14ec`. (Also absent in `...045d`, which has `0` namespaces.) |
| 6 | Safe Wrangler alignment plan | **PASS (plan verified, not executed)** | `wrangler auth list` (Wrangler `4.176.2`) shows only `default` profile (`-` bound dirs). Safe non-destructive options documented below. |

---

## Safest way to align Wrangler with `776f0b633de4beac53f0148f457c14ec`

Existing `default` OAuth credentials (`C:\Users\Kero\AppData\Roaming\xdg.config\.wrangler\config\default.toml`, bound to `...045d`) were **not** modified.

### Option A — Named Wrangler auth profile (recommended for interactive use)
Wrangler `4.176.2` supports experimental named profiles without overwriting `default`:

```powershell
# Owner runs interactively and signs into k***7@g***.com (...14ec)
wrangler auth create tasktune-14ec

# Verify account ID and scopes without modifying global default
wrangler --profile tasktune-14ec whoami --json
```

Use `--profile tasktune-14ec` explicitly for G1 commands, or bind only a dedicated candidate directory with `wrangler auth activate tasktune-14ec <dir>`. Leave `default` untouched.

### Option B — Ephemeral account-scoped API token (recommended for strict least privilege)
Owner creates a short-lived API token scoped **only** to account `776f0b633de4beac53f0148f457c14ec` (`Artifacts: Edit`, `Account Settings: Read`) and exports it only in the current shell session (never saved to repo or config):

```powershell
$env:CLOUDFLARE_ACCOUNT_ID = "776f0b633de4beac53f0148f457c14ec"
$env:CLOUDFLARE_API_TOKEN  = "<paste in own terminal only>"
```

Unset both variables immediately after the G1 import verification.

---

## Exact remaining prerequisites before executing G1 import

1. **Dashboard check (owner, read-only) on `776f0b633de4beac53f0148f457c14ec`:**
   - Confirm Workers/Artifacts plan is Free and check remaining Artifacts storage/operations allowance (candidate needs ~4.06 MB raw / ~1.01 MB packed vs Free limits: 32 MB/repo, 100 MB/account, 1,000 ops/day).
   - Confirm Artifacts Read + Write/Edit access is enabled for `k***7@g***.com` (or for the chosen API token).
   - Confirm which Cloudflare account owns the `tasktune.ai` zone (note: it is confirmed **not** in `...14ec`; this does not block source import into Artifacts, but must be known before any future DNS/custom-domain phase).
2. **Align Wrangler safely (after explicit approval):**
   - Run Option A (`wrangler auth create tasktune-14ec` + `wrangler --profile tasktune-14ec whoami --json`) **or** Option B (ephemeral account-scoped token).
   - Confirm `account.id == "776f0b633de4beac53f0148f457c14ec"` and `artifacts (write)` permission before any create/push.
3. **Final pre-create check on target:**
   - Confirm `tasktune` namespace is globally available at creation time (stop immediately if it already exists or conflicts; never overwrite).

---

## Status

**BLOCKED WITH EXACT REMAINING PREREQUISITES**

> Import was **not** executed. Existing G1 approval remains preserved for the exact snapshot (`e0cd72b58daec4859f8333bddc35e24795bc6b32`) once the three prerequisites above are confirmed.
