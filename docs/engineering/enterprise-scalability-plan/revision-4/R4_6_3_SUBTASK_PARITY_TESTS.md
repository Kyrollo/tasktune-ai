# R4-6.3 — Subtask Lossless 3-State Parity Tests (`0 → 1 → 2 → 0`)

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v 6296b01b`) · **DB:** `tasktune-es2-test`

| Test Scenario | Expected | Actual | Label |
|---|---|---|---|
| Create with `status: 0`, `description: "Lossless"` | `201`, `status=0, is_completed=0` | **`201`, `0 / 0`** | **`LIVE D1 PASS`** |
| Invalid `status: 3` on `PUT` | `400 VALIDATION_ERROR` | **`400`** | **`LIVE D1 PASS`** |
| Member `PUT` subtask | `403 FORBIDDEN` | **`403`** | **`LIVE D1 PASS`** |
| Beta cross-tenant `GET` subtasks | `404 NOT_FOUND` | **`404`** | **`LIVE D1 PASS`** |
| Admin `PUT` to `status: 1` (In Progress) | `200`, `status=1, is_completed=0` | **`200`, `1 / 0`** | **`LIVE D1 PASS`** |
| Stale `expectedVersion: 1` | `409 VERSION_CONFLICT` | **`409`** | **`LIVE D1 PASS`** |
| Admin `PUT` to `status: 2` (Completed) | `200`, `status=2, is_completed=1` | **`200`, `2 / 1`** | **`LIVE D1 PASS`** |
| **No-body `PATCH /toggle` (`2 → 0`)** | `200`, `status=0, is_completed=0` | **`200`, `0 / 0`** | **`LIVE D1 PASS`** |
| **No-body `PATCH /toggle` (`0 → 1`)** | `200`, `status=1, is_completed=0` | **`200`, `1 / 0`** | **`LIVE D1 PASS`** |
| **No-body `PATCH /toggle` (`1 → 2`)** | `200`, `status=2, is_completed=1` | **`200`, `2 / 1`** | **`LIVE D1 PASS`** |

All writes synchronize `status` and `is_completed` atomically in a **single SQL `UPDATE` statement**.
