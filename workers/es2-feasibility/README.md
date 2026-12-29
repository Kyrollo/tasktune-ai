# TaskTune ES-2 Cloudflare Free Feasibility Harness

> **LOCAL PRE-CHECK ONLY — NOT A LIVE CLOUDFLARE DEPLOYMENT.**
> No `wrangler` / `pywrangler` CLI is installed and no Cloudflare account resources have been provisioned.

## Contents
- `src/bcrypt_pure.mjs` — Pure-JS OpenBSD Eksblowfish (`$2a$/$2b$/$2y$`) verifier deriving initial P/S boxes mathematically from π.
- `src/password_security.mjs` — Backward-compatible dual verifier + WebCrypto `PBKDF2-HMAC-SHA256` (`100,000` iter) progressive migration.
- `src/byok_keyring_crypto.mjs` — Byte-compatible WebCrypto `AES-GCM` matching `AIConfigurationStore.cs` (`enc:v1:` and `enc:v2:<keyId>:`).
- `src/jwt_and_tenancy.mjs` — WebCrypto `HS256` JWT, fail-closed `TenantContext`, `TenantScopedD1Repository`, `TenantRateLimiterBucket`.
- `src/d1_adapter_and_workloads.mjs` — Local `node:sqlite` D1 contract simulator (`BEGIN/COMMIT/ROLLBACK` rejected, `≤100` params, `≤50` queries unless batched, atomic `db.batch()`) + TaskTune workloads **`W1–W5`**.
- `tests/es2_workers_harness.test.mjs` — Real Node 24 test suite + local CPU benchmark output.
- `wrangler.toml.template` & `python-agent-probe/` — Ready-to-run templates for live ES-2 Cloudflare Free probes **after explicit owner approval**.

## Run locally (zero external packages)
```powershell
node --test workers/es2-feasibility/tests/es2_workers_harness.test.mjs
```
