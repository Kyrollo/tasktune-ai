# R4-6.2 — Complete Schema Parity Matrix (`.NET` vs. D1 `0001`–`0004` vs. TypeScript)

**Date:** `2026-12-21` · **Mode:** **DESIGN ONLY — NO MIGRATION `0005` CREATED OR APPLIED.**
**Verified Baseline:** Active Worker `tasktune-r4-2-gateway` (`v 8e353a3e-fe72-4e04-826a-a14d78e0ca95`, secret-removed atop code `aba1a8d3`), remote D1 `tasktune-es2-test` (`leftover = 0`, `PRAGMA foreign_key_check = []`), fail-closed `hasJwtSecret: false, productionAuthReady: false`.

---

## 1. `Companies` (`Company.cs` vs. D1 `companies`)

| Field / Concept | `.NET` Entity / Controller | Current D1 (`0001`) | Current TS Mapping | Risk | Proposed Disposition (`0005` Proposal) | Required Test |
|---|---|---|---|---|---|---|
| `CompanyId` | `int` PK | `id INTEGER PRIMARY KEY AUTOINCREMENT` | `id` | Low | Keep `id` (alias `companyId` in DTO) | Round-trip DTO test |
| `CompanyName` | `string` (≤150) | `name TEXT NOT NULL` | `name` | Low | Enforce `<= 150` chars in TS | `400` on 151 chars |
| `SettingsJson` | `string` (nullable, ≤20,000, sanitized via `AIConfigurationStore`) | **MISSING** | Omitted | **HIGH** | Additive `settings_json TEXT NOT NULL DEFAULT '{}'` + sanitize secrets | Round-trip + secret strip test |
| `AiSuspended` | Exposed in `CompaniesController.cs:32` (`bool`) | **MISSING** | Omitted | **HIGH** | Additive `ai_suspended INTEGER NOT NULL DEFAULT 0 CHECK (ai_suspended IN (0,1))` | Block AI invoke when `1` |
| `Slug` | Not in `Company.cs` | `slug TEXT NOT NULL UNIQUE` | `slug` | Low | Keep (generate from name if omitted) | Uniqueness test |
| `Status` | `CompaniesController.cs:31` | `status TEXT CHECK ('Active','Suspended','Archived')` | `status` | Low | Keep | Invalid status `400` |

## 2. `Projects` (`Project.cs` vs. D1 `projects`)

| Field / Concept | `.NET` Entity / Controller | Current D1 (`0001`) | Current TS Mapping | Risk | Proposed Disposition (`0005` Proposal) | Required Test |
|---|---|---|---|---|---|---|
| `ProjectName` | `string` (≤255) | `name TEXT NOT NULL` | `name` | Low | Enforce `<= 255` chars | `400` on 256 chars |
| `Description` | `string?` (nullable) | **MISSING** | Omitted | **HIGH** | Additive `description TEXT` | Create/Update/Read test |
| `ManagerId` | `int NOT NULL` FK → `Users` | **MISSING** | Omitted | **HIGH** | Additive `manager_id INTEGER` (nullable during backfill, composite FK `(company_id, manager_id) REFERENCES users`) | Cross-tenant FK reject |
| `StartDate` / `EndDate` | `DateOnly NOT NULL` | **MISSING** | Omitted | **HIGH** | Additive `start_date TEXT`, `end_date TEXT` (`YYYY-MM-DD`) + validate `start <= end` | `400` when `start > end` |
| `Status` | `byte` (`0..3`) | `status TEXT CHECK ('Active','Completed','Archived')` | String enum | **MEDIUM** | Map explicitly in DTO adapter or add `status_code` | Exact code round-trip |
| `Budget` | Not in `Project.cs` | `budget_minor_units INTEGER NOT NULL DEFAULT 0` | `budget_minor_units` | Low | Keep additive | Negative `400` |

## 3. `Subtasks` (`Subtask.cs` vs. D1 `subtasks`)

| Field / Concept | `.NET` Entity / Controller | Current D1 (`0003`) | Current TS Mapping | Risk | Proposed Disposition (`0005` Proposal) | Required Test |
|---|---|---|---|---|---|---|
| `SubtaskName` | `string` (≤200) | `title TEXT NOT NULL` | `title` / `subtaskName` | Low | Keep (`<= 200` enforced) | `400` on 201 chars |
| `Description` | `string?` | **MISSING** | Omitted | **MEDIUM** | Additive `description TEXT` | Create/Update test |
| **`Status`** | **`byte` (`0`, `1`, `2`)** — cycled `0→1→2→0` | **`is_completed INTEGER` (`0`/`1`) — LOSSY!** | `is_completed` | **CRITICAL** | **See [`R4_6_2_SUBTASK_STATE_COMPATIBILITY_DESIGN.md`](R4_6_2_SUBTASK_STATE_COMPATIBILITY_DESIGN.md)** — additive `status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0,1,2))` | `0→1→2→0` toggle + no data loss |
| `OrderIndex` | `int` | `sort_order INTEGER` | `sort_order` | Low | Keep (alias `orderIndex`) | Ordering test |

## 4. Legacy `es2_*` Tables (Untouched)
`es2_tasks` (`1` row), `es2_outbox` (`1` row), `es2_seq`: Owned exclusively by `workers/es2-feasibility/src/probe_worker.mjs:206–238`. Zero references in `workers/api/` or `workers/r4-2-gateway/`. **Archival & Retirement Procedure:** (1) archive ES-2 report & SQL dump, (2) obtain explicit owner approval, (3) drop only via dedicated cleanup command. **Not touched in R4-6.2.**
