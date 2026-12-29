# R4-6.4 — Subtask Concurrency & 3-State Regression Report

**Date:** `2026-12-21` · **Label:** **`LIVE D1 PASS`**

- **Concurrent no-body `PATCH /toggle` test:** Sent `2` simultaneous requests against `(9401, task=1, subtask=1)` starting at `status=0, is_completed=0, version=1`.
  - `sub_conc_toggle_1`: **`200`** (`148.2 ms`)
  - `sub_conc_toggle_2`: **`200`** (`261.9 ms`)
  - Post-race `GET`: **`version = 3, status = 2, is_completed = 1`** — **ZERO lost updates!** Atomic single-SQL `CASE` serialized cleanly in D1.
- Full `0 → 1 → 2 → 0 → 1 → 2`, `status=3 → 400`, Member `403`, stale `409`, and Beta `404` previously verified **`LIVE D1 PASS`** in R4-6.3.
