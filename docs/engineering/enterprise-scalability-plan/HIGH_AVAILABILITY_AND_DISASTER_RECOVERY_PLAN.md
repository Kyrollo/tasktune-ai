# High Availability, Failure Handling & Disaster Recovery Plan (Revision 3)

**Status:** REVISION 3 — CLOUDFLARE FREE `$0` PILOT (`D-06`: **Provisional RTO = 24 h, RPO = 24 h**) · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 multi-zone Azure/SQL Server Always On plan is archived in `_revision-2-archive/HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md`.*

> [!CAUTION]
> **Global Edge ≠ Multi-Region Database HA:** Cloudflare runs stateless Workers/Pages across hundreds of global PoPs `[AEKB E19]`, **NOT** multi-region active-active D1 databases. On the Free plan there is **no** database read replica failover SLA, **no** paid DR standby, and **no** enterprise 99.99 % guarantee. Pilot **RTO = 24 h / RPO = 24 h** are **provisional targets**, not SLAs, and remain **`UNVERIFIED`** until real restore drills pass in ES-11.

## 1. Realistic Failure & Recovery Matrix (Cloudflare Free)

| Failure Scenario | Expected System Behavior | Data Durability / Risk | Recovery Procedure | Tested? |
|---|---|---|---|---|
| **Worker bug / bad deploy** | 5xx spike detected in Workers Logs / smoke check | No data loss (unless bad migration ran) | `wrangler rollback` (instant version rollback; short propagation window `[P29]`) | `NOT RUN` (ES-11) |
| **Pages bad deploy** | Broken SPA assets | None | Instant rollback to previous Pages deployment (100 retained + 30 d `[P27]`) | `NOT RUN` (ES-11) |
| **D1 unavailable / error** | API returns `503` JSON (fail closed — never fake 200 or cache cross-tenant data) | Committed writes durable inside D1 | Wait for platform recovery; if corrupt, restore via Time Travel `[P20]` | `NOT RUN` (ES-11) |
| **D1 logical corruption / accidental delete** | Detected via audit/ops check | **7-day minute-level PITR** via D1 Time Travel (Free, always on, max 10 restores / 10 min `[P20]`) + manual SQL export | Record current bookmark → `wrangler d1 time-travel restore` → run `PRAGMA foreign_key_check` & tenant checksums | `NOT RUN` (ES-11) |
| **Vectorize outage / error** | RAG degrades explicitly to D1 lexical search or *"vector search unavailable"* notice (no fake hits) | Source text chunks durable in D1 `knowledge_chunks` | Retry or **full re-index** from D1 chunks once Vectorize recovers | `NOT RUN` (ES-11) |
| **Durable Object outage / limit hit** | Rate-limit / auth throttling **fails closed** on sensitive endpoints (`429`/`503`); quota ledger blocks unbudgeted writes | SQLite-backed DO state durable within Free tier | Wait for 00:00 UTC reset if daily cap hit, or platform recovery | `NOT RUN` (ES-11) |
| **Queue failure / poison message** | Retries up to limit → **DLQ**; D1 job row stays auditable | **24 h fixed message retention** `[P24b]` — monitor DLQ daily! | Fix bug → replay from D1 source job row (do not rely solely on 24 h Queue retention!) | `NOT RUN` (ES-11) |
| **Workflow step failure** | Retries step idempotently; state retained **3 days** on Free `[P24]` | Persisted checkpoints up to 100 MB | Re-run failed instance from D1 source record | `NOT RUN` (ES-11) |
| **External LLM provider outage / 429** | Explicit error returned (`ai_unavailable` / `provider_rate_limited`); **zero fake 200 fallback**; quota refunded atomically | No data loss; tenant can switch BYOK provider | Circuit-break failing provider/tenant pair; tenant retries or switches provider | ES-2 wire **`PASS (Local only)`**; live **`BLOCKED`** |
| **Daily Free-quota exhaustion** | At **85 %** shed non-critical jobs; at **95 %** reject non-essential calls with `503` + `Retry-After` until 00:00 UTC | Prevents corrupt partial states | Resets automatically at **00:00 UTC**; never auto-upgrade to Paid | `NOT RUN` (ES-10/11) |
| **D1 500 MB DB cap reached** | New inserts fail | Data intact | Emergency retention purge (old logs/audit beyond policy) + export to local archive | `NOT RUN` (ES-11) |
| **Secret compromise (JWT / AES / HMAC)** | Rotate via `wrangler secret put` (`KeyRingJson` keeps old `keyId` for decrypt until re-encrypted) | Old JWTs invalidated; BYOK keys re-encrypted cleanly | Follow secret-rotation runbook; review Workers Logs & `PlatformAuditLogs` | `NOT RUN` (ES-11) |

## 2. Backup & Restore Design Achieving Pilot `RTO ≤ 24 h / RPO ≤ 24 h`

| Store | Primary Backup Mechanism | Secondary Off-Platform Backup (Zero Cost) | Achievable RPO / RTO Assessment |
|---|---|---|---|
| **D1 (`tasktune-prod`)** | **D1 Time Travel** (always-on, **7-day window** on Free `[P20]`) | Daily/weekly manual/scheduled `wrangler d1 export` downloaded to encrypted operator local storage (zero cloud cost; **never commit dumps to Git!**) | **Meets 24 h RPO/RTO target** *if* operator runs exports regularly & rehearses restore in ES-11 |
| **Vectorize** | None native required | Rebuilt deterministically from D1 `knowledge_chunks` + embeddings | Rebuild time measured in ES-8/ES-11 (well under 24 h for ≤ 13k pilot vectors) |
| **Durable Objects (counters)** | Ephemeral rolling windows / daily counters | Quota summary periodically flushed to D1 by Cron | Rebuildable / resets cleanly at 00:00 UTC |
| **KV (config/flags)** | Source-of-truth in D1/Git | Re-seeded via deployment script | Minutes |
| **Source Code & Migrations** | Git repo (`Kyrollo/tasktune-ai`) | Local worktrees + `_revision-2-archive/` | Immediate |
| **Secrets (`JWT`, `KeyRingJson`, `HMAC`)** | Cloudflare Secrets (write-only) | Operator offline encrypted password manager (never in repo/logs!) | Owner custody required |

## 3. Single-Tenant Restore Isolation (`TI-16`)

Since D1 is shared, **never** restore an entire D1 backup over live production to fix one tenant's mistake:
1. Export or Time-Travel restore the snapshot into a **separate disposable D1 database** (within Free 10-DB limit).
2. Extract **only** `WHERE company_id = <TargetTenantId>` rows; assert **0 rows** from any other tenant.
3. Review diff with owner; replay selectively via `TenantScopedD1Repository` inside `db.batch()`.
4. Delete the temporary restore DB after verification.

## 4. Verification Rule

A backup is **UNVERIFIED** until a timed restore drill records: start/end UTC timestamps, source bookmark/dump hash, `PRAGMA foreign_key_check`, per-tenant row counts, minor-unit financial checksums, smoke + isolation test pass, and actual achieved RTO/RPO vs the 24 h target.
