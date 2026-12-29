# TaskTune AI — Revision 4 Cloudflare Free Cost & Limits Model

**Date:** `2026-12-21` · **Hard Recurring Budget:** **`$0.00/month`** · **Billing Status:** **No Paid Plan, No R2, No Domain Purchase, No External Hosting.**

---

## 1. Documented Cloudflare Free Hard Constraints (Applied to Revision 4)

| Resource | Documented Free Allowance | Hard Per-Invocation / Size Cap | Over-Limit Behavior | `$0` Safe Hard-Stop? | Included in R4? |
|---|---|---|---|---|---|
| **Workers (TS & Python)** | `100,000` req/day *(shared across all Workers & Static Asset hits routed to Worker)* | **`10 ms` CPU/req** · `128 MB` RAM · `64 MiB` bundle · `1 s` startup · `50` subrequests · `6` concurrent outbound conns | Rejected until `00:00 UTC` | **Yes** | **YES** |
| **Workers Static Assets** | Free static asset serving alongside Worker (`[assets]`) | Standard Workers asset limits | Fallback to Worker cap only on dynamic routes | **Yes** | **YES** *(replaces separate Pages setup)* |
| **D1 (SQLite)** | `5M` rows read/day · `100k` rows written/day · `5 GB` total · `10` DBs | `500 MB`/DB · `50` queries/invocation (`db.batch()` = 1) · `100` params/stmt · `30 s`/query · `7 d` Time Travel | Errors until `00:00 UTC` | **Yes** | **YES** |
| **Durable Objects (SQLite)** | `100,000` req/day · `13,000` GB-s/day | SQLite-backed **only** on Free | Errors until `00:00 UTC` | **Yes** | **YES** *(rate limit, nonce replay, quota ledger)* |
| **KV** | `100k` reads/day · `1,000` writes/day · `1 GB` | `512 B` key · `25 MiB` val · eventually consistent | Errors until `00:00 UTC` | **Yes** | **OPTIONAL** *(read-only config only)* |
| **Vectorize** | Excluded by R4 decision | — | — | N/A | **NO (EXCLUDED)** *(RAG V3.1 uses D1 + JS BM25 + 384-d hash)* |
| **R2 Object Storage** | Requires checkout flow with auto-billed overage | — | Auto-billed | **NO** | **NO (EXCLUDED)** *(uploads return `501`)* |
| **Cloudflare Containers** | Requires `$5/mo` Workers Paid | — | Paid | **NO** | **NO (FORBIDDEN)** |
| **Custom Domain** | Requires purchase/existing zone | — | Paid | **NO** | **NO (`*.workers.dev` only)** |
| **External BYOK LLM APIs** | Tenant-billed directly to tenant's own provider account | HTTPS egress only (no private LAN `ollama`) | Provider-side rate limit | **Yes** *(TaskTune infra = `$0`)* | **YES (ALL 11 PRESERVED)** |

---

## 2. Measured vs. Estimated CPU & Bundle-Size Budgets

| Component | Bundle Size (Measured / Est.) | `cpuTime` (Measured Live / Est.) | vs. Free `10 ms` Cap | Notes |
|---|---:|---:|---|---|
| **TS Core API Worker** (`workers/api/`) | **`57.60 KiB`** *(measured `ES-3`)* → est. **`250–600 KiB`** after full `R4-6` migration | **`2 ms`** startup *(measured)*; `JWT`/`AES-GCM` **`2 ms`** *(measured)* | **PASS** (1–5 ms typical CRUD/proxy) | Far below `64 MiB` limit |
| **External LLM HTTPS `fetch()` wait** | Included in TS or Python Worker | **`0–1 ms` CPU** during network wait *(measured)* | **PASS** | Network I/O wait does **not** bill CPU |
| **RAG V3.1** (`rag_engine.mjs`, capped `500` chunks) | **`8.7 KiB`** *(measured)* | **Est. `2–8 ms`** (must benchmark live at `500` chunks in `R4-5`!) | **PROVISIONAL** | Zero Vectorize needed |
| **Pure-JS `BCrypt $2a$11$`** | **`7.6 KiB`** *(measured)* | **`433 ms` pair** (~**`200–216 ms`** single verify, *measured*) | **FAIL (~20× over)** | Relies on Free soft burst; **`Error 1102` risk** |
| **WebCrypto `PBKDF2-100k`** (`workerd` hard cap) | `0 KiB` (native) | **`39 ms` pair** (~**`19.5 ms`** single verify, *measured*) | **FAIL (~2× over)** | Also **6× below OWASP `600k`** |
| **Chained `6×100k` PBKDF2 + Pepper** | `0 KiB` (native) | **Est. `~117 ms`** single verify | **FAIL (~12× over)** | Meets OWASP `600k`; still relies on Free soft burst |
| **Slim Python Worker (`Pyodide`, zero-`langgraph`)** | **`12.0 MiB`** (`2.99 MiB` gzip, `17` pkgs, *measured*) | **`p50=14 ms`, `p95=78 ms`, `max=124 ms`, `avg=24.27 ms`** (`n=30`, *measured*) | **FAIL (`43.3 %` ≤ `10 ms`)** | Soft burst accepted `48/48`, **not** guaranteed SLA |
| **Full Python Worker (with `langchain`/`openai`/`langgraph`)** | **`47.4 MiB`** (`5,265` mods, *measured*) | **`1,957 ms` deadlock (`1101`)** | **FAIL (`code 10021` + `1101`)** | **Rejected** |
| **Lazy `import pypdf`** | Extra wheel | **`1,038 ms` CPU** (*measured*) | **FAIL (~100× over)** | **Excluded (`501`)** |

---

## 3. Quota Enforcement & Zero-Cost Hard Stop Policy

Already implemented in `workers/api/src/middleware/quota_guard.mjs` (`ES-10`):
- **70 % daily usage:** `200 OK` + `x-tasktune-quota-status: quota-warn-70` (structured warning log).
- **85 % daily usage:** Shed non-critical routes (`/api/knowledge/*`, `/api/agents/*`) with **`503 Retry-After: 900`**, preserving interactive auth/CRUD.
- **95 % daily usage:** Reject domain routes with **`503 Retry-After: 3600`**, while **`/api/health/live` & `/api/health/ready` remain `200 OK`**.

---

## 4. Explicit Zero-Paid-Services Confirmation

Running TaskTune AI Revision 4 on Cloudflare Workers Free requires **`$0.00/month`** recurring Cloudflare spend — **no paid services, no credit card checkout, no R2, no Vectorize, no Containers, no external hosting, and no domain purchase** — **provided** the owner accepts:
1. Free daily quota ceilings (pilot scale; **12m/24m `D-01` growth projections exceed Free limits**).
2. Deferred binary PDF uploads, ClamAV scanning, and arbitrary outbound email (`501`).
3. Tenant-provided public HTTPS endpoints for `ollama`.
4. Documented risk around `BCrypt`/Pyodide CPU burst reliance (`R4-RISK-01`, `R4-RISK-02`).
