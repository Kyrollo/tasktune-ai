# R4-6.2 — Migration `0005` Design Proposal (**DESIGN ONLY — NOT CREATED OR APPLIED**)

**Date:** `2026-12-21` · **Existing Migrations `0001`–`0004`:** **UNTOUCHED** · **SQL File Created?** **`NO`**

> [!IMPORTANT]
> This is an **approval-gate design document only**. Do **NOT** create `0005_*.sql` or run `wrangler d1 execute` until the owner explicitly approves this proposal.

---

## 1. Proposed Additive Statements (100% Non-Destructive, Backward-Compatible)

```sql
-- PROPOSAL ONLY — DO NOT EXECUTE WITHOUT OWNER APPROVAL
-- 1. Companies parity
ALTER TABLE companies ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE companies ADD COLUMN ai_suspended INTEGER NOT NULL DEFAULT 0 CHECK (ai_suspended IN (0, 1));

-- 2. Projects parity
ALTER TABLE projects ADD COLUMN description TEXT;
ALTER TABLE projects ADD COLUMN manager_id INTEGER;
ALTER TABLE projects ADD COLUMN start_date TEXT; -- ISO YYYY-MM-DD
ALTER TABLE projects ADD COLUMN end_date TEXT;   -- ISO YYYY-MM-DD

-- 3. Subtasks lossless 3-state parity (keeps is_completed synchronized!)
ALTER TABLE subtasks ADD COLUMN status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2));
ALTER TABLE subtasks ADD COLUMN description TEXT;
UPDATE subtasks SET status = CASE WHEN is_completed = 1 THEN 2 ELSE 0 END WHERE status = 0;

-- 4. Track in schema_migrations
INSERT OR IGNORE INTO schema_migrations (version, name, checksum, applied_at)
VALUES ('0005', '0005_p1_schema_parity.sql', '<sha256-on-creation>', '<iso-utc>');
```

---

## 2. Rollback & Safety Strategy
- **D1 Time Travel:** Record D1 bookmark immediately before applying `0005` (7-day Free retention).
- **Backward compatibility:** Every new column is additive with safe defaults. Old Workers code keeps reading/writing existing columns cleanly without errors.
- **Dual-write window for Subtasks:** New code writes **both** `status` (`0/1/2`) and `is_completed` (`status === 2 ? 1 : 0`) atomically so rollback never corrupts completion flags.
- **Wave 2 HR/Leave/Payroll/RBAC tables:** Intentionally excluded from `0005` — keep `0005` tightly scoped to P1 parity and place Wave 2 domain tables in `0006+`.
- **Composite FK note:** SQLite `ALTER TABLE ADD COLUMN` cannot add composite FKs referencing `(company_id, manager_id)` inline; enforce tenant-scoped `manager_id` ownership in `D1TenantScopedRepository` (defense-in-depth) unless a controlled table rebuild is approved later.
