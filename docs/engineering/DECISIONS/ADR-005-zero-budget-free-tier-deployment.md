# ADR-005 — Zero-Budget, Free-Tier-Only Deployment Posture (Revision 4)

- **Status:** `CONFIRMED` (`O2 = $0`) / `SELECTED DEFAULT` (Cloudflare Free technical architecture)
- **Date:** `2026-12-30` (Revision 4 finalized)
- **Supersedes:** Revision 1/2 Workers Paid + R2 + Vectorize + Queues staging assumptions; refines Revision 3 with explicit D1 outbox/cron limitations and blocking Free auth CPU benchmark rule.
- **Evidence:** [FREE-TIER-FEASIBILITY-MATRIX.md](../FREE-TIER-FEASIBILITY-MATRIX.md) (official Cloudflare Developer Docs verified `2026-12-30`).

## Context
The owner confirmed **`O2` = `$0` available budget for now**. No paid Cloudflare plan, no card-on-file/overage service, no paid external API, and no temporary trial/credit may be assumed. Security, encryption, tenant isolation, authentication strength, backups, and data integrity may **never** be weakened to fit Free-tier limits.

## Decision
1. **Starting Free Architecture (`SELECTED DEFAULT`):**
   - **Workers Free** (`100k req/day`, `10 ms` CPU) + **Static SPA Assets** (unlimited free) on `workers.dev` (until `O1` domain resolved).
   - **Fresh EU-jurisdiction D1** (`--jurisdiction=eu`, `500 MB/DB`, `100k writes/day`, `5M reads/day`, `7-day` Time Travel) populated strictly with synthetic data in staging.
   - **D1 FTS5** for lexical search (not claimed equivalent to semantic vector search; FTS5 export/rebuild handled via migration + rebuild from `knowledge_chunks`).
   - **D1 `async_jobs` outbox + 1 bounded Cron Trigger** for strictly limited lightweight maintenance/async tasks — **explicitly NOT claimed as production-grade queue guarantees** (polling latency ≤15 min, `10 ms` CPU ceiling per run, single-writer contention, bounded batch size; heavy/latency-critical async jobs remain restricted/deferred).
   - **Minimal EU SQLite Durable Object (`AbuseLimiterDO`)** strictly for auth/signup/reset/Turnstile abuse counters.
   - **Cloudflare Turnstile Free** (Managed mode + server Siteverify).
   - **Sampled, redacted Workers Logs** (`<=10%`, `redact_query_string = true`, `0.5 GB/day`, `7d` max retention).
2. **Excluded Zero-Budget Dependencies (`DEFERRED` until Separate Funding Gate — R12):**
   - **Workers Paid**, **R2** (payment method / pay-as-you-go overage risk → `ENABLE_ATTACHMENTS=false`), **Queues/DLQ**, **Vectorize** (no EU pin + 5M stored dims cap), **Workflows**, **Paid Containers**, **External Paid DBs**, **Paid Monitoring**, **Live Billing (`BILLING_PROVIDER=disabled`)**, **Live Email (`EMAIL_PROVIDER=disabled`)**, **TaskTune-managed AI keys**.
3. **Blocking Auth Benchmark Rule (`RSK-13`):**
   - Preserve [ADR-004](ADR-004-password-hashing-workers.md) password hashing strength (`PBKDF2-100k` / legacy BCrypt). Require real R10 Workers Free benchmark (`cpuTime` + HTTP `1102` error rate) before enabling any public login flow; if Free CPU cannot run it reliably, keep public registration/login disabled and evaluate a secure alternative auth architecture or funded Workers Paid.
4. **Application-Level Hard Limits & Emergency Switches:**
   - Per-tenant daily request and D1 write budgets trip `429` before account-wide Free caps; `PLATFORM_READ_ONLY=true` protects data integrity while preserving GDPR export/deletion.
5. **No Free-Plan SLA or Capacity Guarantees:**
   - Never describe Free allowances as unlimited, never guarantee `$0` for pay-as-you-go products, and never claim supported user/tenant counts before R10 staging measurements.
6. **Separate Funding Gate:** Any paid service activation requires explicit separate owner approval with a written cost cap (Phase R12).
