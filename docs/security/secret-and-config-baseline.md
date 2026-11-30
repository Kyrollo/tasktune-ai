# TaskTune AI — Production Secret & Configuration Baseline

**Scope:** W4 (P0-06) — Inventory of all sensitive configuration keys, runtime identity requirements, key-ring recovery, and log/export redaction rules.  
*Note: This document records configuration **names and policies only** — never store actual secret values here.*

---

## 1. Secret & Sensitive Configuration Inventory

| Config Key / Env Var | Component | Dev Storage | Production Storage | Rotation / Notes |
|---|---|---|---|---|
| `ConnectionStrings:DefaultConnection` (`TASKTUNE_SQL_CONNECTION`) | `TaskTune.API` | `dotnet user-secrets` (`tasktune-api-local-development`) | Host Secret Manager / Vault | **Never use `sa` at runtime.** Use a least-privileged SQL login (`db_datareader`, `db_datawriter`, `EXECUTE` only). |
| `JwtSettings:SecretKey` (`JWT_SECRET_KEY`) | `TaskTune.API` | `dotnet user-secrets` | Host Secret Manager / Vault | >= 32 bytes random entropy. Rotating invalidates active access tokens. |
| `AISecrets:EncryptionKey` (`AI_ENCRYPTION_KEY`) | `TaskTune.API` | `dotnet user-secrets` | Host Secret Manager / Vault + **off-host encrypted backup** | 32-byte Base64 AES-GCM key for tenant BYOK provider keys. Losing it makes stored provider keys unreadable. |
| `AgentServices:ServiceApiKey` (`TASKTUNE_SERVICE_API_KEY`) | `TaskTune.API` + `tasktune-agents` (1–5) | `dotnet user-secrets` + gitignored `tasktune-agents/.env` | Host Secret Manager / Docker env | >= 32 chars; constant-time validated by `agent_security.py`. |
| `Billing:WebhookSecret` | `TaskTune.API` | `dotnet user-secrets` | Host Secret Manager / Vault | Provider webhook signing secret. |
| `Email:Smtp:*` (Host, Username, Password) | `TaskTune.API` | `dotnet user-secrets` (disabled by default) | Host Secret Manager / Vault | `Email:Outbox:Enabled` must stay `false` until staging canary passes. |
| `CloudflareR2:AccessKeyId` / `SecretAccessKey` | `TaskTune.API` | Optional / local private root | Host Secret Manager / Vault | Scoped to `tasktune-knowledge` bucket only. |
| `Cloudflare:ApiToken` / `ZoneId` | `TaskTune.API` | Optional | Host Secret Manager / Vault | Scoped to WAF/IP block rules only. |

---

## 2. Non-Secret Environment Configuration Checks

- **`Cors:AllowedOrigins`:** Must contain exact HTTPS frontend origins only (e.g. `https://app.tasktune.ai`). Never `*` in production.
- **`Web:BaseUrl`:** Must be `https://...` in production so invitation and password-reset links never downgrade to HTTP.
- **`JwtSettings:AccessTokenExpirationMinutes`:** `15` minutes in production (`docker-compose.prod.yml`).
- **`Email:Outbox:Enabled`:** `false` by default in `appsettings.json`.
- **Distinct credentials per environment:** Local dev (`SQLEXPRESS`), staging, and production must never share SQL passwords, JWT keys, AES keys, or service API keys.

---

## 3. Historical Git Exposure & Rotation Policy

- Any credential ever committed to Git history (even if deleted in a later commit) is considered compromised and **must be rotated** before staging/production with real data.
- Audit `.gitignore` to ensure `.env`, `*.mdf`, `*.ldf`, `logs/`, `App_Data/tasktune-private/`, and `appsettings.Production.json` remain untracked.

---

## 4. `AISecrets:EncryptionKey` Lifecycle & Recovery Drill

1. **Generation:** Generate 32 cryptographically random bytes encoded as Base64.
2. **Backup:** Store a copy in an encrypted off-host vault separate from the database backup (losing the key renders `Companies.SettingsJson` encrypted provider keys unrecoverable).
3. **Verification / Restore Drill:**
   - Encrypt a synthetic tenant provider key with the active `AISecrets:EncryptionKey`.
   - Restore the key from backup into a clean configuration environment.
   - Confirm `AIConfigurationStore` decrypts the synthetic key cleanly and `SanitizeCompanySettingsJson` never leaks it in exports or logs.

---

## 5. Log, Exception & Telemetry Redaction

- Never log passwords, JWTs, refresh tokens, reset/invitation tokens, `X-TaskTune-Service-Key`, `AISecrets:EncryptionKey`, or provider API keys (`gsk_...`, `sk-...`).
- Python agents use `usage_metadata.sanitize_upstream_error(exc)` to redact `gsk_*` and `sk-*` substrings before returning HTTP 502 details.
- `TenantExportController` strips `PasswordHash`, `RefreshToken`, and decryptable AI keys via `AIConfigurationStore.SanitizeCompanySettingsJson`.
