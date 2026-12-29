# R4-6.2 — Subtask Three-State Compatibility Design (Lossless)

**Date:** `2026-12-21` · **Mode:** **DESIGN ONLY — NO MIGRATION APPLIED.**

---

## 1. Original `.NET` Semantics (Verified from Source)
- **Entity (`Subtask.cs:18`):** `public byte Status { get; set; }`
- **Toggle (`SubtasksController.cs:93`):**
  ```csharp
  subtask.Status = subtask.Status switch { 0 => (byte)1, 1 => (byte)2, _ => (byte)0 };
  ```
- **Validation (`SubtasksController.cs:74`):** `dto.Status > 2` → `400 BadRequest`.
- **Frontend (`tasktune-frontend/src/.../taskService.js:14`):**
  ```js
  toggleSubtask: (taskId, id) => api.patch(`/tasks/${taskId}/subtasks/${id}/toggle`)
  ```
  Calls `PATCH .../toggle` with **no body** expecting server-side `0 → 1 → 2 → 0` cycling!
- **Canonical state meanings:**
  - `0` = Not Started / Pending / Open
  - `1` = In Progress
  - `2` = Completed / Done

## 2. Information Loss Assessment
- **Has production data been lost?** **NO** — zero production data exists in D1 (`tasktune-es2-test` has only cleaned synthetic test data, `leftover_companies = 0`).
- **Would keeping boolean `is_completed` alone lose data?** **YES** — states `0` (Not Started) and `1` (In Progress) would both collapse into `is_completed = 0`, permanently breaking the 3-state `0 → 1 → 2 → 0` cycle!

## 3. Lossless Additive D1 Representation (Proposed for Migration `0005`)
Keep `is_completed` for backward compatibility and **add** `status`:
```sql
ALTER TABLE subtasks ADD COLUMN status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2));
ALTER TABLE subtasks ADD COLUMN description TEXT;
UPDATE subtasks SET status = CASE WHEN is_completed = 1 THEN 2 ELSE 0 END WHERE status = 0;
```

### Read / Write Mapping Invariants (Dual-Write During Transition)
- **On Write (`PUT` or `PATCH .../toggle`):**
  - `PATCH .../toggle` *(body optional for `.NET`/frontend parity)*:
    `nextStatus = (current.status === 0 ? 1 : current.status === 1 ? 2 : 0)`
  - Keep `is_completed = (nextStatus === 2 ? 1 : 0)` **always synchronized atomically in the same SQL `UPDATE`**.
  - Support optional `expectedVersion` optimistic concurrency (`409` if supplied & stale).
- **On Read:** Always return **both** `status` (`0|1|2`) and `is_completed` (`status === 2`) so both legacy `.NET`-style clients and R4 clients work without loss.
- **Rollback safety:** Rolling back the Worker leaves `is_completed` accurate (`1` iff `status == 2`) without dropping the `status` column. No destructive column drop required.
