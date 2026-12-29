# R4-6.2 — `12 ms` CPU Spike Investigation (Exact Trace Recovered)

**Date:** `2026-12-21` · **Source Trace:** `scratch/r4_6_1_tail.jsonl` (`n = 22` samples, `0` exceptions)
**Status:** **`TRACEABLE` — EXACT ENDPOINT IDENTIFIED.**

---

## 1. Complete Sorted Trace (Top 10 of 22 Samples)

| Rank | `cpuTime` | `wallTime` | Status | Method & Route | Request Type |
|---:|---:|---:|---:|---|---|
| **1** | **`12 ms`** | `156 ms` | `201` | **`POST /api/projects`** | **1st cold request of test run (4 D1 round-trips)** |
| **2** | **`9 ms`** | `129 ms` | `201` | **`POST /api/projects`** | 2nd write (`allocateId` + `batch` + `SELECT` back) |
| **3** | **`7 ms`** | `188 ms` | `201` | `POST /api/tasks` | Multi-step write (pre-check + `allocateId` + `batch` + `SELECT`) |
| 4 | `4 ms` | `143 ms` | `201` | `POST /api/tasks/1/comments` | Write + audit |
| 5 | `4 ms` | `130 ms` | `200` | `DELETE /api/tasks/1/comments/1` | Ownership check + delete + audit |
| 6 | `4 ms` | `141 ms` | `201` | `POST /api/tasks/1/subtasks` | Write |
| 7 | `3 ms` | `42 ms` | `200` | `GET /api/projects` | Read + count |
| 8 | `3 ms` | `46 ms` | `403` | `DELETE /api/tasks/1/comments/1` | RBAC reject |
| 9 | `3 ms` | `95 ms` | `200` | `PUT /api/tasks/1/subtasks/1` | Update |
| 10 | `3 ms` | `110 ms` | `200` | `DELETE /api/projects/1` | Guard check + delete + audit |
| 11–22 | **`0–2 ms`** | `0–47 ms` | `200/400/403/404/409` | All remaining reads/rejects | Well inside `10 ms` |

---

## 2. Root-Cause Analysis
1. **Not random jitter:** The **top 3** CPU samples were ALL multi-step `POST` creation routes (`12 ms`, `9 ms`, `7 ms`), with **#1 being the first cold isolate request**.
2. **Sequential D1 round-trips (`4` calls per create):** `createProject()` runs `allocateId()` (`UPSERT` + `SELECT`), `db.batch([INSERT, INSERT audit])`, and `getProject(id)` (`SELECT` back).
3. **Unnecessary regex work on empty metadata:** `D1AuditLogger.prepareInsert()` runs all 6 `redactSecrets()` regexes on `JSON.stringify({})` even when `metadata` has `0` keys!
4. **Cold-start JIT:** First request initializes WebCrypto `importKey`, regex compilation, and route dispatch.

## 3. Measured, Behavior-Preserving Optimization Proposal (Not Applied Yet)
1. **Skip `redactSecrets()` when `metadata` is empty (`Object.keys(metadata).length === 0`)** → saves regex execution on `{}` audits (**zero security reduction**).
2. **Use SQLite `RETURNING *` in `createProject`/`createTask`** instead of follow-up `getProject`/`getTask` `SELECT` → cuts 1 D1 round-trip + serialization pass per create.
3. **Combine `allocateId` into single `UPSERT ... RETURNING next_value`** → cuts another D1 round-trip per create (`4` → `2` total D1 ops!).
4. **Cache imported `CryptoKey` for `JWT_SECRET`** per isolate (invalidated if secret changes) to avoid repeated `importKey` on every request.

*Honest note:* Passing at `12 ms` via Free soft burst is **NOT** proof of guaranteed `10 ms` compliance. Re-benchmark `POST /api/projects` & `POST /api/tasks` after applying these safe optimizations in the next authorized phase.
