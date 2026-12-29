# R4-6 — Schema & Migration Audit (`0001`–`0004` on `tasktune-es2-test`)

**Date:** `2026-12-21` · **Existing Migration Files Modified:** **`0` (NONE)** · **Remote `PRAGMA foreign_key_check`:** **`[]` (0 violations)**

## 1. Applied Migrations Verified Remotely
| Version | File | Applied At | Remote Status |
|---|---|---|---|
| `0001` | `0001_initial_d1_schema.sql` | `2026-12-21T10:50:00.000Z` | **PRESENT** |
| `0002` | `0002_schema_migrations_and_tracking.sql` | `2026-12-21T10:55:00.000Z` | **PRESENT** |
| `0003` | `0003_subtasks_and_conversations.sql` | `2026-12-21T11:05:00.000Z` | **PRESENT** |
| `0004` | `0004_knowledge_rag_and_quotas.sql` | `2026-12-21T13:55:00.000Z` | **PRESENT** |

**Remote Tables (`22` total):** `17` declared tables (`companies`, `users`, `refresh_tokens`, `projects`, `tasks`, `task_comments`, `ai_configurations`, `outbox_events`, `audit_logs`, `sequences`, `schema_migrations`, `subtasks`, `ai_conversations`, `ai_messages`, `knowledge_collections`, `knowledge_chunks`, `tenant_quotas`) + `sqlite_sequence`, `_cf_KV`, and 3 legacy `es2_*` scratch tables (`es2_outbox`, `es2_seq`, `es2_tasks`). **DB Size:** `217,088` bytes (`0.22 MB` / `500 MB` Free cap).

## 2. Schema Mismatches Caught & Reconciled (Against R4-2 In-Memory Adapter)
1. `users.role` CHECK is `('Owner','Admin','Manager','Member','Viewer')` (aligned `rbac.mjs`).
2. `projects` has NO `description` column; uses `status CHECK ('Active','Completed','Archived')` and `budget_minor_units`.
3. `tasks.project_id` is **`NOT NULL`** with composite FK `(company_id, project_id)`; `status` CHECK is `('Open','InProgress','Blocked','Done')` (not `'Todo'`); `priority` CHECK is `('Low','Medium','High','Critical')`.
4. `task_comments` text column is **`body`** (not `content`) with composite FKs `(company_id, task_id)` and `(company_id, author_user_id)`.
5. `projects`, `tasks`, `task_comments`, `subtasks` use explicit `(company_id, id)` PKs allocated via `sequences` (no `AUTOINCREMENT`).

## 3. Missing Tables for Future API Waves (`NOT` in `0001`–`0004`)
Unmigrated Wave 2–4 `.NET` domains require new additive migrations (`0005+`) before implementation: `departments`, `positions`, `work_shifts`, `attendance_records`, `leave_requests`, `payroll_runs`, `evaluations`, `onboarding_steps`, `notifications`, `communications`, `bugs`, `task_dependencies`, `roles`/`permissions`, `billing_plans`/`subscriptions`. **Never silently alter `0001`–`0004`.**
