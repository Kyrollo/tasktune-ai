# R4-6.3 — Security & Regression Report

**Date:** `2026-12-21` · **Sev-0 Failures:** **`0`** · **Cross-Tenant Leaks:** **`0`**

- **Secret redaction preserved:** `PUT /api/companies/current` redacted `gsk_secret_1234567890` → `[REDACTED]`; audit empty-object fast path runs only when `Object.keys(metadata).length === 0`.
- **Cross-tenant `ai_suspended` isolation:** Suspending AI on Tenant `9401` returned `403 AI_SUSPENDED` on `/api/agents/agent1_chatbot/invoke` while leaving Tenant `9402` (`ai_suspended=0`) operational (`200 OK`).
- **Cross-tenant `managerId` validation:** Rejected nonexistent/cross-tenant `managerId: 999` with `400 INVALID_MANAGER_ID`.
- **Local regression suite:** `node --test workers/r4-2-gateway/tests/r4_2_gateway.test.mjs` → **`4/4 PASS` (`134.8 ms`)**.
- **Post-cleanup:** `leftover = 0`, `PRAGMA foreign_key_check = []`, ephemeral `JWT_SECRET` deleted, `es2_*` untouched, all **7 protected SHA-256 checksums** unchanged.
