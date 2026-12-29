# Observability and Operations Plan — Cloudflare-Only `$0` (Revision 3)

**Status:** REVISION 3 — NO PAID EXTERNAL OBSERVABILITY SAAS · **Date:** 2026-12-21
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md)
*Revision 2 OpenTelemetry/Prometheus/Grafana plan is archived in `_revision-2-archive/OBSERVABILITY_AND_OPERATIONS_PLAN.md`.*

## 1. Zero-Cost Tooling (Cloudflare-Native Only)

| Signal | Cloudflare Free Tooling | Cost | Known Free-Plan Limitation |
|---|---|---|---|
| **Structured Logs** | **Workers Logs** (JSON output + `wrangler tail` / `cf observability tail`) `[P29]` | `$0` | Limited retention/invocation sampling on Free; **no paid Logpush** to external SIEM |
| **Worker Metrics** | Cloudflare Dashboard **Metrics** + **GraphQL Analytics API** (requests, errors, CPU time, subrequests) | `$0` | Coarse granularity / shorter lookback vs paid telemetry |
| **D1 Metrics** | D1 Dashboard + `meta.rows_read` / `meta.rows_written` returned on every query `[P19]` | `$0` | Track cumulative daily usage in-app inside DO/D1 quota ledger |
| **Queues / Workflows / DO** | Dashboard queue backlog/DLQ, Workflow run state (3 d retention `[P24]`), DO metrics | `$0` | No built-in PagerDuty/Opsgenie integration on Free |
| **Quota Ledger & Health** | Custom `/api/health/live`, `/api/health/ready`, `/api/health/deps` (admin-auth) + D1 `QuotaDailyRollup` | `$0` | Uses minimal DO/D1 reads; never triggers paid overage |
| **Alerting** | **Honest limitation:** Cloudflare Free has **no automated native PagerDuty/SMS paging** and Email Sending is verified-address only `[P26]`. Use: (a) verified-address owner email alert if enabled, (b) Platform Admin dashboard red/amber banner, (c) scheduled operator check during pilot. | `$0` | Documented pilot operational constraint (not enterprise 24×7 paging) |

## 2. Mandatory Structured Log Schema & Redaction Contract

Every Worker (TS API & Python Agents) emits single-line JSON:
```json
{
  "ts": "2026-12-21T10:00:00.123Z",
  "level": "info|warn|error",
  "service": "tasktune-api|agent1_chatbot|...",
  "version": "<worker-version-id>",
  "env": "preview|prod",
  "correlationId": "<X-Correlation-ID>",
  "companyId": 42,
  "userHash": "<truncated sha256(userId) or id>",
  "route": "/api/tasks/:id",
  "method": "GET",
  "status": 200,
  "durationMs": 48,
  "errorCode": "provider_rate_limited|quota_exhausted|null",
  "d1RowsRead": 12,
  "d1RowsWritten": 0
}
```

**Strict Redaction Rules (`TI-15` Sev-0):** NEVER log passwords, BCrypt/PBKDF2 hashes, JWTs, refresh tokens, `X-TaskTune-Service-Key`, HMAC secrets, BYOK API keys (`gsk_*`, `sk-*`, `sk-ant-*`, `sk-or-*`, `Bearer *`), full prompts, email bodies, or tenant document contents.

## 3. Operational Metrics Tracked (Tenant-Safe)

1. **Request & Error Rates:** total req/day vs 100k Free cap, 4xx/429/5xx counts, CPU exceeded errors (`Exceeded CPU limit`), memory exceeded errors (`Exceeded memory limit`).
2. **D1 Health:** daily rows read vs 5M, rows written vs 100k, DB size vs 500 MB, `db.batch()` failures, `version` optimistic-lock conflicts.
3. **External LLM Health:** per-provider status (`200/401/429/5xx/timeout`), latency percentiles, sanitized error counts, quota reserve/settle/refund balance.
4. **Vectorize & Queues:** stored dims vs 5M, queried dims/mo vs 30M, Queue ops/day vs 10k, DLQ count (`> 0` requires daily review before 24 h retention expires!), Workflow steps/day vs 3k.
5. **Security Events:** auth failures, refresh-token reuse detections (Critical), MFA failures, DO ThreatGuard blocks, cross-tenant denial spikes, admin account-recovery resets, `QUOTA_WARN` (70 %/85 %/95 %).

## 4. Pilot Operational Runbooks

| Runbook | Trigger | Immediate Action |
|---|---|---|
| **RB-01 Service Failure / 5xx Spike** | Error rate spike or failed smoke check | Inspect `wrangler tail` by `correlationId`; if deploy-related, `wrangler rollback` / Pages rollback |
| **RB-02 D1 Errors / DB Cap** | `503` D1 errors or size > 400 MB (80 %) | Check D1 status; pause writes if corrupt; run retention purge or Time Travel restore `[P20]` |
| **RB-03 External LLM Outage** | Provider 429/5xx/timeout | Confirm zero fake-200 fallbacks; verify quota refund; notify affected tenant to retry or switch BYOK provider |
| **RB-04 Quota Exhaustion** | 70 % / 85 % / 95 % daily ledger | Confirm non-critical shedding @ 85 % and `503 Retry-After` @ 95 %; identify noisy tenant via DO stats; **do NOT auto-upgrade** |
| **RB-05 Data Corruption** | Integrity check fail or tenant delete error | Capture Time Travel bookmark immediately; follow single-tenant isolated restore (`TI-16`) |
| **RB-06 Security / Cross-Tenant Incident (Sev-0)** | Any suspected Company A ↔ B exposure | **Immediate freeze** (disable affected route/Worker), preserve Workers Logs, rotate affected secrets, notify owner, execute root-cause + regression test before reopening |
| **RB-07 Queue DLQ Non-Empty** | `DLQ count > 0` | Inspect within **24 h** (fixed Free retention `[P24b]`); inspect D1 job row, fix cause, replay idempotently |
