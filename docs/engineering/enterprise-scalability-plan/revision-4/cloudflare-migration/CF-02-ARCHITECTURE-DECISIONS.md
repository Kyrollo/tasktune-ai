# CF-02 — Architecture Decisions & Cross-Cutting SaaS Design

## 1. Proposed target architecture (CF-03 onward)

```mermaid
flowchart LR
  User["Browser (EN/AR SPA)"] --> Assets["Workers Static Assets (React 19 / Vite 6)"]
  Assets -->|/api/*| GW["Cloudflare Worker Gateway (TS)"]
  GW --> D1["D1 (SQLite, composite company_id FKs)"]
  GW --> DO["Durable Objects (rate limit + ThreatGuard)"]
  GW --> R2["R2 (uploads + quarantine prefix)"]
  GW --> Vec["Vectorize (384/1536-dim cosine + company_id filter)"]
  GW --> Q["Queues / Workflows (idempotent jobs + DLQ)"]
  Q --> Scan["External HTTPS Malware Scan OR Paid ClamAV Container"]
  GW --> ExtAI["External AI Providers (fetch() + SSE + quota ledger)"]
  GW --> Email["External Email API (replaces IMAP Agent 5)"]
```

## 2. Accepted / rejected alternatives

| Decision | Accepted | Rejected | Rationale |
|---|---|---|---|
| **Agents 1–4 runtime** | TS Workers `fetch()` ports | Python Workers (Pyodide) | 61 locked pkgs include Rust/C wheels + `orjson` advisories; TS ports already pass in `0–3 ms` CPU with zero Container cost. |
| **Redis replacement** | Durable Objects (SQLite) | Workers KV | Rate limiting & ThreatGuard lockout need strong atomic consistency; KV is eventually consistent. |
| **Malware scanning** | R2 quarantine + Queue + HTTPS scan API (or Paid Container later) | Raw TCP `clamd:3310` from Worker | Workers cannot open arbitrary TCP sockets or write `App_Data/quarantine` to disk. |
| **Email Agent 5** | External REST/Webhook provider | Raw IMAP socket in Worker | `imap-tools` requires raw TCP sockets incompatible with Workers. |
| **AI inference** | External providers via `fetch()` adapter | Workers AI default | Owner decision (ADR-001). Preserves BYOK and model choice. |
| **.NET → Workers** | Incremental route-by-route port (235 actions) | Big-bang rewrite or blind EF SqlServer swap | 169 unmatched actions & extensive T-SQL (`rowversion`, `UPDLOCK`, `IDENTITY`, `DATETIME2`) require parity tests per controller family. |

## 3. SaaS cross-cutting checklist (proof required in CF-03–CF-05)

- **Tenant isolation:** Composite `(company_id, id)` FKs in D1, mandatory `company_id` filter in Vectorize, tenant-prefixed R2 keys, fail-closed `TenantContext`.
- **Auth & sessions (`R4-AUTH` blocker):** Owner must pick password policy (BCrypt 11 vs WebCrypto PBKDF2 progressive rehash). Persistent session revocation, refresh reuse detection, and MFA require D1/DO storage (not process-local memory).
- **Quotas & billing:** Atomic D1 reserve/settle/refund before outbound AI calls; daily request counter reset at UTC midnight (migration `0007`).
- **Observability & PII:** Structured logs with correlation IDs; never log tokens, BYOK keys, or raw passwords.
- **Backup / RPO / RTO:** Export/restore rehearsal tooling for D1 + R2 lifecycle policy before staging/prod.
- **i18n / RTL / Timezone:** Verify Arabic & English UI flows and UTC storage everywhere (convert to tenant TZ on display).
