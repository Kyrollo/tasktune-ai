# CF-01 — Final Source Import Report

- **Date:** 2026-12-29
- **Status:** **`CF-01 PASS — SOURCE IMPORT VERIFIED.`**
- **Canonical Cloudflare Account ID:** `776f0b633de4beac53f0148f457c14ec` (`k***7@g***.com`)
- **Non-selected account (unused):** `3aad91176119269f60c7bde41c66045d` (`k***9@g***.com`)
- **Wrangler `default` profile:** Untouched (`C:\Users\Kero\AppData\Roaming\xdg.config\.wrangler\config\default.toml`, last modified `2026-12-29 17:25:55`)
- **Dedicated `cf` CLI profile:** `tasktune-14ec` (`cf` v1.4.0, bound to `C:\Users\Kero\.cf-profiles\tasktune-14ec`, `CLOUDFLARE_API_TOKEN` unset)

---

## 1. Imported repository

| Property | Value |
|---|---|
| Account ID | `776f0b633de4beac53f0148f457c14ec` |
| Namespace | `tasktune` (`jurisdiction: unrestricted`, created `2026-12-29T16:49:42.270Z`) |
| Repository | `tasktune-ai` (`id: m3a4mb55m9gqzkrq`, created `2026-12-29T16:49:44.667Z`) |
| Visibility | Private (Artifacts repositories require repo-scoped Bearer/Basic tokens; no public access) |
| Default branch | `main` |
| Remote URL | `https://776f0b633de4beac53f0148f457c14ec.artifacts.cloudflare.net/git/tasktune/tasktune-ai.git` |
| Root commit | `30c0feb0a2d03efaaf63e8438c9ce661b9227dd4` (single root commit; history-free) |
| Approved Git tree | `e0cd72b58daec4859f8333bddc35e24795bc6b32` |
| Files | `569` |
| Raw size | `4,063,226` bytes |
| Git pack size | `1,014,605` bytes |
| Active repo tokens after cleanup | **`0`** (all 4 temporary tokens revoked with `--force`) |

---

## 2. Pre-import verification & billing check

| Check | Command | Result |
|---|---|---|
| `cf` CLI profile | `npx.cmd --yes cf@latest auth list` | `tasktune-14ec` bound to `C:\Users\Kero\.cf-profiles\tasktune-14ec` |
| Authenticated identity | `cf --profile tasktune-14ec auth whoami` | `authenticated: true`, `tokenValid: true`, `accounts[0].id = 776f0b633de4beac53f0148f457c14ec`, `overridden: false` |
| Env override check | `[bool]$env:CLOUDFLARE_API_TOKEN` | `False` |
| Artifacts scopes | `cf --profile tasktune-14ec auth scopes --filter artifacts` | `artifacts  read, write` |
| Paid subscriptions | `cf --profile tasktune-14ec accounts subscriptions get` | `[]` (HTTP 200 OK — zero paid subscriptions) |
| Billing profile | `cf --profile tasktune-14ec billing profiles get` | HTTP 404 (`code: 1324` — no billing profile attached; pure Free plan) |
| Namespaces before create | `cf --profile tasktune-14ec artifacts namespaces list` | `[]` (`total_count: 0`, 0 B used) |
| `tasktune` absent check | `cf --profile tasktune-14ec artifacts namespaces get tasktune` | HTTP 404 (`code: 10200, Namespace not found`) |
| Pre-import manifest SHA-256 | `Get-FileHash CF-01-source-manifest.csv -Algorithm SHA256` | `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7` (**MATCH**) |
| Pre-import ZIP SHA-256 | `Get-FileHash source.zip -Algorithm SHA256` | `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5` (**MATCH**, `1,152,484` B) |
| Pre-import pack size | `(Get-Item source.pack).Length` | `1,014,605` B (**MATCH**) |

### Cost accounting
- **Estimated & billed incremental cost:** **`$0.00`**
- Account has `[]` paid subscriptions and no billing profile (cannot incur paid overages).
- Artifacts Free tier includes **32 MB/repo**, **100 MB/account**, **1,000 ops/day**, and **64 MiB push limit**.
- Candidate uses ~4.06 MB raw / ~1.01 MB packed (well within included allowance).

---

## 3. Creation, push, independent clone & verification

| Step | Command / Action | Exit / Result |
|---|---|---|
| Create namespace | `cf --profile tasktune-14ec artifacts namespaces create --namespace tasktune` | `EXIT=0` (`created_at: 2026-12-29T16:49:42.270Z`) |
| Create repository | `cf --profile tasktune-14ec artifacts namespaces repos create tasktune --name tasktune-ai --default-branch main --description "TaskTune AI sanitized R4-6.5.11 source snapshot (private)"` | `EXIT=0` (`id: m3a4mb55m9gqzkrq`) |
| Build isolated repo | `git init --bare -b main` in `E:\TaskTune\backups\cf01-import-tmp-20261229`, `git unpack-objects < source.pack`, `git commit-tree e0cd72b58daec4859f8333bddc35e24795bc6b32` | Root commit `30c0feb0a2d03efaaf63e8438c9ce661b9227dd4`, count `1` |
| Push `main` | `git -c "http.extraHeader=Authorization: Bearer <mem-only>" push --porcelain <remote> refs/heads/main:refs/heads/main` | `PUSH_EXIT=0` |
| Independent clone | `git -c "http.extraHeader=Authorization: Bearer <mem-only>" clone --quiet --branch main --single-branch <remote> E:\TaskTune\backups\cf01-verify-clone-20261229` | `CLONE_EXIT=0` |
| Cloned branch | `git branch --show-current` | `main` (**MATCH**) |
| Cloned commit | `git rev-parse HEAD` | `30c0feb0a2d03efaaf63e8438c9ce661b9227dd4` (**MATCH**) |
| Cloned tree | `git rev-parse HEAD^{tree}` | `e0cd72b58daec4859f8333bddc35e24795bc6b32` (**MATCH**) |
| Commit count | `git rev-list --count HEAD` | `1` (**MATCH** — zero prior history) |
| Tracked file count | `git ls-files` | `569` (**MATCH**) |
| Per-file SHA-256 | `Get-FileHash -Algorithm SHA256` vs `CF-01-source-manifest.csv` | `total=569, missing=0, mismatched=0, extra=0` (**PASS**) |
| Original candidate | `git write-tree` in `E:\TaskTune\backups\cf00-20261229-165124\candidate` | `e0cd72b58daec4859f8333bddc35e24795bc6b32` (**UNCHANGED**) |
| Original ZIP | `Get-FileHash source.zip -Algorithm SHA256` | `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5` (**UNCHANGED**) |
| Original manifest | `Get-FileHash CF-01-source-manifest.csv -Algorithm SHA256` | `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7` (**UNCHANGED**) |
| Token cleanup | `cf --profile tasktune-14ec artifacts namespaces tokens revoke <id> --namespace tasktune --force` | All 4 revoked (`EXIT=0`): `qek51kh13tn7vx7k`, `g2wwnhe6jtqvqh0h`, `yvpwjscw9p2dd2t1`, `upabx7hcey1utbrp` |
| Active tokens readback | `cf --profile tasktune-14ec artifacts namespaces repos tokens list --namespace tasktune --name tasktune-ai --state active` | `[]` (`total_count: 0`) |

> **Security note:** No token values are stored in this report or in the repository. All 4 temporary repo-scoped tokens (including the auto-issued creation token `upabx7hcey1utbrp`) were revoked immediately after verification. The 26 documented Gitleaks exceptions in `CF-01-screening.csv` remain unchanged.

---

## 4. Remaining non-blocking notes & restrictions respected

- **`tasktune.ai` zone ownership:** Confirmed **not** in `776f0b633de4beac53f0148f457c14ec` (`0` zones). Owning account remains to be verified before any future DNS / custom-domain phase (non-blocking for CF-01 source import).
- **Dashboard UI inspection:** Chrome DevTools remote debugging was not enabled in this session; plan/allowance was verified via `cf` API (`accounts subscriptions get` = `[]`, `billing profiles get` = 404 / no billing profile, `namespaces list` = `[]` before import).
- **`repos get` metadata:** `last_push_at` still displayed `null` immediately after push (eventual metadata lag); full Git contents were independently cloned and verified bit-for-bit (`569/569` SHA-256 matches).
- **Zero unauthorized actions:** No Workers Builds connected, no Workers created/deployed, no staging/production deploys, no Remote D1 access, no migrations applied, no DNS changes, no R2/Vectorize resources created, no billing/subscription changes, and no public repository exposure.
- **Next step:** **STOP here.** CF-02 (local Cloudflare compatibility spikes) requires a separate handoff and review.

---

## Final status

**CF-01 PASS — SOURCE IMPORT VERIFIED.**
