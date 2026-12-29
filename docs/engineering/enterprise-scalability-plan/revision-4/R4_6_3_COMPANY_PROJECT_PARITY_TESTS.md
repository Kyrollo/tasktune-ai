# R4-6.3 — Companies & Projects Schema Parity Live Tests

**Date:** `2026-12-21` · **Worker:** `tasktune-r4-2-gateway` (`v 6296b01b`) · **DB:** `tasktune-es2-test`

| Test Scenario | Expected | Actual | Label |
|---|---|---|---|
| `POST /api/projects` w/ `description`, `managerId: 1`, `startDate`, `endDate` (`6×`) | `201`, fields persisted verbatim | **`201` (`6/6`)** | **`LIVE D1 PASS`** |
| Invalid date range (`startDate > endDate`) | `400 VALIDATION_ERROR` | **`400`** | **`LIVE D1 PASS`** |
| Cross-tenant / nonexistent `managerId: 999` | `400 INVALID_MANAGER_ID` | **`400`** | **`LIVE D1 PASS`** |
| Concurrent project `PUT` race (both `expectedVersion: 1`) | `[200, 409]` | **`[200, 409]`** | **`LIVE D1 PASS`** |
| `PUT /api/companies/current` w/ `settingsJson` containing `gsk_secret_1234567890` + `aiSuspended: true` | `200`, secret **`[REDACTED]`**, `ai_suspended=1` | **`200`, `[REDACTED]`, `1`** | **`LIVE D1 PASS`** |
| `POST /api/agents/agent1_chatbot/invoke` while Alpha `ai_suspended=1` | `403 AI_SUSPENDED` | **`403`** | **`LIVE D1 PASS`** |
| `POST /api/agents/agent1_chatbot/invoke` on Beta (`ai_suspended=0`) | `200 OK` (dry-run) | **`200`** | **`LIVE D1 PASS`** |
