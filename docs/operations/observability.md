# TaskTune AI — Observability, Metrics & Alerting Baseline

**Scope:** W9-A (P2) — Structured logging, health probes, core SLIs, and alert rules required before general production launch.

## 1. Health Probes
- **Liveness:** `GET /api/health/live` (process alive, no dependency calls; used by container `healthcheck`).
- **Readiness:** `GET /api/health/ready` (verifies SQL Server connectivity without exposing connection details or tenant payloads).
- **Agent health:** `GET /api/health` on each Python FastAPI service (`8001`, `5050`, `8003`, `8004`, `8005`).

## 2. Structured Logging & Correlation
- Propagate `X-Correlation-ID` across Browser → `TaskTune.API` → Python Agents (`agent1`–`agent5`).
- Log fields: `timestamp`, `level`, `correlationId`, `companyId`, `userId`, `route`, `statusCode`, `elapsedMs`.
- **Mandatory redaction:** never log passwords, JWTs, refresh tokens, `AISecrets:EncryptionKey`, `X-TaskTune-Service-Key`, provider API keys (`gsk_*`, `sk-*`), employee documents, or full prompt/email bodies.

## 3. Core Metrics & Alert Thresholds

| Signal | Target / Threshold | Alert Action |
|---|---|---|
| API 5xx rate | > 1% over 5 min | Page on-call operator |
| API p95 latency | > 1500 ms over 5 min | Warning alert |
| SQL connection pool saturation | > 80% pool used | Warning / scale check |
| `CommunicationOutbox` oldest pending age | > 15 min (`Email:Outbox:QueueAgeWarningMinutes`) | Investigate worker / SMTP |
| `CommunicationOutbox` dead-letter count | > 0 new dead-letters | Operator review & replay check |
| ThreatGuard auto-blocks / auth-denial spike | > 20 blocks in 5 min | Security triage |
| Billing webhook `Failed` events | >= 1 | Immediate billing operator review |
| AI quota reservation timeouts / 502s | > 5% over 5 min | Check provider status & kill switch |
