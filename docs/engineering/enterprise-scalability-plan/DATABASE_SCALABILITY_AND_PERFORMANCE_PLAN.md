# Database Scalability, Migration & Reliability Plan — Cloudflare D1 (Revision 3)

**Status:** REVISION 3 — SQL SERVER + EF CORE → CLOUDFLARE D1 (SQLITE) · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 SQL Server 2022 edition/Query Store/RCSI plan is archived in `_revision-2-archive/DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md`.*

> [!WARNING]
> **D1 is NOT a drop-in SQL Server replacement.** D1 is built on SQLite with strict Free-plan limits (**500 MB/DB**, **5M rows read/day**, **100k rows written/day**, **50 queries/Worker invocation**, **100 bound params/stmt**, **no `BEGIN/COMMIT/ROLLBACK` SQL**, **no RLS**, **no `UPDLOCK/READPAST`**, **no per-query timeout/AbortSignal**) `[Primary Doc P18, P19]`. Every migration item below must pass **real D1 reliability tests** (not CRUD mocks).

## 1. Complete SQL Server Dependency Inventory `[Repo: 22 migrations, 1,938 lines, 43 DbSets]`

| SQL Server Construct | Count in Migrations | Exact D1 / SQLite Redesign |
|---|---|---|
| Stored procedures / triggers / views / functions | **0** | None to rewrite (major migration advantage!) |
| `OPENJSON` / `JSON_VALUE` / `ISJSON` | **0** | JSON columns stored as `TEXT` (validated in Zod/TS; SQLite `json_extract` if needed) |
| `IDENTITY(1,1)` | **44** | `INTEGER PRIMARY KEY AUTOINCREMENT` (strictly monotonic IDs) or UUIDv7 `TEXT` for externally visible opaque IDs |
| `DATETIME2` + `SYSUTCDATETIME()` / `GETUTCDATE()` | **103** / **67** | **`TEXT` ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SS.fffZ`)** with default `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))` — lexicographically sortable and preserves millisecond precision |
| `UNIQUEIDENTIFIER` | **6** | `TEXT` lowercase canonical UUID (`crypto.randomUUID()`) |
| `SEQUENCE` (`dbo.BillingInvoiceNumberSeq`) | **1** (`024`) | Dedicated `sequences (name TEXT PRIMARY KEY, next_value INTEGER NOT NULL)` table incremented atomically inside `db.batch()` (`UPDATE ... SET next_value = next_value + 1 RETURNING next_value`) |
| `ROWVERSION` | **7 migrations** (`002, 003, 007, 010, 016, 017, 023`) | Explicit **`version INTEGER NOT NULL DEFAULT 1`** column; updates use `WHERE company_id = ? AND id = ? AND version = ?` + `SET version = version + 1`, asserting `meta.changes === 1` |
| `DECIMAL(p,s)` / `MONEY` | **24** | **Integer minor units** (`INTEGER`, e.g., cents × 100 or micro-units × 10⁴ for payroll/costs) to eliminate IEEE-754 floating-point drift |
| `BIT` | **26** | `INTEGER NOT NULL CHECK (col IN (0, 1))` |
| `NVARCHAR(MAX)` | **13** | `TEXT` (bounded by app validation + D1 **2 MB max row size** `[P18]`) |
| `VARBINARY(MAX)` (`EmbeddingBinary`) | **1** (`013`) | `BLOB` (384 × 4 B = 1,536 B float32) or move vector primary storage to Vectorize + keep D1 text chunks |
| `CHECK (...)` constraints | **52** | Supported directly in SQLite (must be rewritten without SQL Server-specific casts) |
| `dbo.` schema prefixes & `IF NOT EXISTS`/`IF OBJECT_ID` | **432** / **123** | Strip `dbo.`; use ordered Wrangler D1 migrations (`0001_...sql`) tracked in `d1_migrations` |
| `BEGIN TRAN` / `Serializable` / `UPDLOCK/HOLDLOCK/READPAST` | **8** + 4 services | **D1 rejects `BEGIN`/`COMMIT`/`ROLLBACK` SQL `[P19]`.** Replace with **`db.batch([...])`** atomic SQLite transactions + conditional SQL + optional per-tenant DO serialization |

## 2. Entity & Relationship Mapping (43 EF Core Entities `[Repo: TaskTuneDbContext.cs]`)

Grouped by domain (every tenant entity carries `company_id INTEGER NOT NULL` and composite `UNIQUE(company_id, id)` for child FKs):
- **Identity & Tenancy (8):** `Company`, `User`, `UserSetting`, `UserSession`, `AccountSecurityToken`, `RolePermission`, `TenantLifecycleEvent`, `TenantOnboardingState`.
- **Platform & Governance (4):** `PlatformAuditLog`, `AuditLog`, `SubscriptionPlan`, `SubscriptionPlanFeature`.
- **Subscriptions, Usage & Billing (10):** `TenantSubscription`, `TenantSubscriptionEvent`, `TenantUsageEvent`, `TenantAiUsageReservation`, `AiProviderCostLedger`, `BillingCustomer`, `BillingCheckoutSession`, `BillingWebhookEvent`, `BillingInvoice`, `TenantDataExportRequest`.
- **Work Management (10):** `Department`, `Position`, `Project`, `Task`, `Subtask`, `TaskDependency`, `TaskAccessControl`, `TaskAttachment` *(metadata only; uploads deferred)*, `TaskComment`, `TaskProgress`.
- **Evaluations, Bugs, Reports & Comms (7):** `Evaluation`, `Bug`, `Report`, `Notification`, `CommunicationLog`, `CommunicationApproval`, `CommunicationOutbox`, `SystemEmailOutbox` *(8 tables — total count: 8+4+10+10+8 = 40; plus `ChatThread`, `ChatMessage`, `AIActionsLog` = **43** `DbSet`s!)*

## 3. Mandatory `db.batch()` Transactional Workload Redesign (Requirement 4)

CRUD-only prototypes do **not** prove D1 reliability. The following **5 real TaskTune workloads** must pass atomic, partial-failure, and concurrency tests (locally in ES-2 harness AND on real Cloudflare D1 in ES-5):

| ID | Legacy SQL Service | D1 `db.batch()` Redesign | Atomicity & Reliability Test |
|---|---|---|---|
| **W1** | `TenantAiQuotaReservationService` (`Serializable`, `UPDLOCK/HOLDLOCK`) | Atomic conditional `INSERT INTO tenant_ai_usage_reservations ... SELECT ... WHERE used + reserved + ? <= limit` + idempotency `UNIQUE(company_id, idempotency_key)`. Settle/refund updates ledger & reservation in one `db.batch()`. Serialize hot bursts via tenant DO. | Concurrent burst exceeds limit ⇒ **0** over-reservations; duplicate key reuses reservation; settle/refund preserves exact balance. |
| **W2** | `TenantSeatCapacityService` & `TenantStorageCapacityService` | Conditional `INSERT` checking `(SELECT COUNT(*) ...) < max_users` and text-byte total `< max_storage_bytes` inside single `db.batch()`. | Simultaneous invites/inserts at `max - 1` ⇒ exactly 1 succeeds, rest rejected cleanly. |
| **W3** | Payroll maker-checker + optimistic concurrency (`ROWVERSION`) | Approval updates `version = version + 1 WHERE company_id = ? AND id = ? AND version = ? AND maker_user_id != ?` + audit log row in same `db.batch()`. | Stale `version` fails (`changes === 0`); maker cannot self-approve; rollback leaves audit log clean. |
| **W4** | `CommunicationOutboxWorker` (`UPDLOCK, READPAST`) | Claim due/expired row using conditional `UPDATE ... SET status='Processing', lease_token=?, lease_expires_at=?, attempts=attempts+1 WHERE id = (SELECT id FROM ... WHERE ... ORDER BY next_attempt_at LIMIT 1) AND (status='Pending' OR lease_expires_at <= ?) RETURNING *`. Move exhausted rows to `DeadLetter`. | Two racing workers ⇒ only 1 claims; expired lease reclaimed; exhausted item dead-lettered once. |
| **W5** | Multi-statement partial failure & composite FK | Intentional 4-statement `db.batch()` where statement #4 fails a `CHECK` or composite `(company_id, parent_id)` FK constraint. | Statements #1–#3 **completely rolled back** (0 persisted mutations); cross-tenant FK rejected. |

## 4. Index Strategy & 5M Row-Reads/Day Budget

D1 bills/counts **every row scanned** — not rows returned `[P19]`. A single unindexed query over 10,000 rows executed 500 times consumes the **entire 5,000,000 daily Free row-read budget!**

- **Rule 1:** Every composite index **leads with `company_id`**: `CREATE INDEX idx_tasks_company_status_due ON tasks(company_id, is_deleted, status, due_date)`.
- **Rule 2:** Use **keyset (cursor) pagination** (`WHERE company_id = ? AND id > ? ORDER BY id LIMIT 20`), never deep `OFFSET`.
- **Rule 3:** Inspect `EXPLAIN QUERY PLAN` for every hot query in ES-5 — **zero `SCAN <table>` full-table scans** allowed on tenant tables.
- **Rule 4:** Use `meta.rows_read` and `meta.rows_written` returned by every D1 query to log real consumption into the quota ledger.
- **Rule 5:** Aggressive retention on `audit_logs`, `ai_actions_log`, `tenant_usage_events`, and dead-lettered outbox rows to keep DB **< 500 MB** (`Free` cap `[P18]`).

## 5. Migration, Validation & Rollback Strategy

1. **Pre-migration bookmark:** Record D1 Time Travel bookmark via `wrangler d1 time-travel info` `[P20]` + logical SQL dump **before** every migration.
2. **Idempotent forward migrations:** Ordered SQL files (`0001_init.sql`..), tested against local SQLite **and** isolated test D1 before preview/prod.
3. **Data validation (if importing legacy SQL Server data):** Compare per-table row counts, per-tenant counts, decimal minor-unit sums (payroll/billing), and FK integrity checks (`PRAGMA foreign_key_check`).
4. **Rollback:** Restore to recorded Time Travel bookmark (`max 10 restores / 10 min`, **7-day window on Free** `[P20]`) or re-import pre-migration SQL dump, then roll back Worker version.
5. **Query performance benchmarks (ES-5 / ES-11):** Measure `p50/p95/p99`, `meta.rows_read`, `meta.rows_written`, and `db.batch()` latency under realistic synthetic tenant skew (20 tenants / 100-MAU largest tenant).
