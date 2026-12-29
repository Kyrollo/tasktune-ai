# R4-6.4 — Cross-Tenant Manager Ownership Report

**Date:** `2026-12-21` · **Label:** **`LIVE D1 PASS`**

Beta `(9402)` seeded with real user **`(9402, 10, role='Manager')`** (absent from Alpha `9401`):

| Scenario | Expected | Actual | Label |
|---|---|---|---|
| Alpha creates project w/ own `managerId: 1` | `201` | **`201`** | **`LIVE D1 PASS`** |
| **Alpha creates project w/ Beta's real `managerId: 10`** | **`400 INVALID_MANAGER_ID`** | **`400`** | **`LIVE D1 PASS`** |
| Alpha creates project w/ nonexistent `managerId: 99999` | `400 INVALID_MANAGER_ID` | **`400`** | **`LIVE D1 PASS`** |
| Alpha creates project w/ missing `managerId` (`null`) | `201`, `manager_id: null` | **`201`, `null`** | **`LIVE D1 PASS`** |
| Beta creates project w/ its own `managerId: 10` | `201`, `manager_id: 10` | **`201`, `10`** | **`LIVE D1 PASS`** |

Manager deletion/revocation hook remains **`NOT RUN`** (user deletion endpoint is Wave 2).
