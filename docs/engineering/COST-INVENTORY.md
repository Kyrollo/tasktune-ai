# TaskTune AI — Cost & Resource Inventory (Configurable Placeholders)

> **Policy (D5):** No commercial prices are invented or advertised. The `minimal`, `default`, and `max` tenant profiles below are **configurable engineering test profiles** for quota/entitlement contract testing. Cloudflare pricing is date-sensitive and must be re-checked on official Cloudflare docs before Phase H staging approval.

## 1. Test Profile Placeholders (Non-Commercial)
| Dimension | `minimal` | `default` | `max` | Reset / Mode |
|---|---|---|---|---|
| Active members / seats | 5 | 25 | 250 | Hard cap |
| Projects | 5 | 50 | 500 | Hard cap |
| File storage (bytes) | 100 MB | 5 GB | 100 GB | Hard cap |
| Max upload size | 5 MB | 25 MB | 100 MB | Per file |
| KB collections / docs | 3 / 50 | 20 / 500 | 200 / 5,000 | Hard cap |
| AI requests / month | 100 | 2,500 | 50,000 | Monthly UTC reset |
| AI tokens / month | 50,000 | 2,000,000 | 50,000,000 | Monthly UTC reset (atomic reserve/settle/refund) |
| Data exports / month | 2 | 10 | 100 | Monthly UTC reset |
| Audit retention (days) | 30 | 90 | 365 | Policy |
| BYOK custom providers | Disabled (or flag) | Enabled | Enabled | Feature flag |
| Advanced RBAC overrides | Disabled | Enabled | Enabled | Feature flag |

## 2. Target Cloudflare Resource Inventory (NOT YET PROVISIONED — GATED H)
| Resource | Environment | Proposed Name (Placeholder) | Billing Dimensions to Measure in H | Current Status |
|---|---|---|---|---|
| Worker (API + Static Assets) | Staging / Prod | `tasktune-saas-staging` / `tasktune-saas-prod` | Requests, CPU ms | Not provisioned |
| D1 Database | Staging / Prod | `tasktune-d1-staging` / `tasktune-d1-prod` | Storage GB (10 GB max/DB), rows read/written | Not provisioned |
| R2 Bucket | Staging / Prod | `tasktune-files-staging` / `tasktune-files-prod` | Storage GB, Class A/B ops | Not provisioned |
| Vectorize Index | Staging / Prod | `tasktune-kb-staging` / `tasktune-kb-prod` | Queried/stored dimensions, metadata indexes | Not provisioned |
| Queues + DLQ | Staging / Prod | `tasktune-jobs-staging` / `tasktune-jobs-dlq-staging` | Operations | Not provisioned |
| Durable Object | Staging / Prod | `TenantRateLimiterDO` (sharded by tenant) | Duration, requests, SQLite storage | Not provisioned |
| External AI / Embedding / Email / Scanner / Stripe | Staging (sandbox) | TBD (O4) | Token/msg/scan/tx fees | Not selected / gated |

**Actual Staging Spend to Date:** `$0.00` (no remote resources created or modified).
