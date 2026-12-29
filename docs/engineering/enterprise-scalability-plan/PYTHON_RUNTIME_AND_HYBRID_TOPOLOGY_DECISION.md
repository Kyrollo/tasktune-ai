# Python Agent Runtime & Hybrid Topology Decision (Post-48-Request Benchmark)

**Date:** `2026-12-21` · **Status:** **CONCRETE RECOMMENDATION FOR OWNER REVIEW — NO PAID HOSTING ASSUMED OR PROVISIONED**
**Evidence:** [live-python-bench-48-summary.json](../artifacts/es-2/20261221T083204Z-12a7bd5/live-python-bench-48-summary.json) · [AUTH_BOUNDARY_AND_OPTION_A_DESIGN.md](AUTH_BOUNDARY_AND_OPTION_A_DESIGN.md) · [PDF_PROCESSING_ARCHITECTURE_DECISION.md](PDF_PROCESSING_ARCHITECTURE_DECISION.md)

---

## 1. Why Cloudflare Free Python Workers Are Rejected as Primary Production Runtime

Even after removing `langgraph` (fixing `error code: 1101`), `langchain`, `langchain-openai`, `langchain-groq`, `openai`, `sqlalchemy`, and `pypdf` (`12.0 MiB` / `2.99 MiB` gzip, `17` pkgs):
- **HTTP success:** `48/48` (`WARM_30: 30/30`, `CONC_1/2/5/10: 1/1, 2/2, 5/5, 10/10`)
- **Tail `cpuTime` (`n = 30`, `0` exceptions):** `min = 4 ms`, **`p50 = 14 ms`**, **`p95 = 78 ms`**, **`p99/max = 124 ms`**, `avg = 24.27 ms`
- **Free `10 ms` CPU compliance:** **`13 / 30` (`43.3 %`)** — **FAILS** reliable compliance.
- Soft burst acceptance is **NOT** a production SLA.

---

## 2. Target Hybrid Architecture (Evaluated)

```mermaid
flowchart LR
  SPA["Cloudflare Pages SPA (*.pages.dev)"] --> CF["Cloudflare TypeScript/ESM Workers<br/>API, JWT (2ms), RBAC, Tenant Isolation, DO (0-1ms)"]
  CF --> D1["Cloudflare D1 (SQLite)<br/>Composite (company_id, id) FKs"]
  SPA -->|"POST /api/auth/login (BCrypt $2a$11$)"| NET[".NET 10 Backend<br/>Auth + PDF Extraction + Integrations"]
  CF -->|"Signed Service Call (HMAC)"| PY["Python Service (CPython)<br/>5 Agents (PureAsyncStateRunner + direct_llm_http)"]
  PY --> LLM["All 11 External BYOK LLM APIs"]
  NET -.->|"Co-located process"| PY
```

---

## 3. Concrete Hosting & Cost Comparison (No Free External Cloud Assumed)

| Option | Recurring Cloud Cost | Reliable CPU / RAM? | Preserves All 5 Agents + 11 Providers? | Key Trade-Off / Blocker |
|---|---|---|---|---|
| **1. Cloudflare Free Python Workers** | `$0.00/mo` | **NO** (`p50=14 ms`, `p95=78 ms`, `43.3 %` ≤ `10 ms`) | Yes (`PureAsyncStateRunner`) | **Rejected as primary prod runtime** due to CPU cap |
| **2. Co-locate CPython service alongside `.NET 10` on owner's existing host via Cloudflare Tunnel (`cloudflared`)** | **`$0.00/mo` cloud bill** | **YES** (native CPython, zero 10 ms cap, supports BCrypt + PDF + all 5 agents) | **YES** (`PureAsyncStateRunner` + `direct_llm_http.py`, all 11 providers + streaming) | **Owner-managed hardware/power/uptime** (pilot-suitable only; not HA multi-region) |
| **3. Port 5 lightweight agent orchestrators to TypeScript Workers calling the 11 external LLM APIs via `fetch()`** | **`$0.00/mo`** (100 % Cloudflare Free) | **YES** (verified live: `fetch()` wait = `0–1 ms` CPU, `AES-GCM` = `2 ms`, `JWT` = `2 ms`) | **YES** (all 11 providers; loses Python code reuse) | Best 100 % Cloudflare-only `$0` option **if** `.NET`/PDF/BCrypt aren't co-located |
| **4. Paid host (single small VM for `.NET` + Python, OR Workers Paid `$5/mo`)** | **> `$0/mo`** (paid) | **YES** (`30 s` CPU on Workers Paid or dedicated VM) | **YES** | **Requires explicit owner approval overriding `D-02`** |

---

## 4. Concrete Recommendation

1. **Immediate `$0` Pilot:** Use **Option 2** (co-locate the lightweight CPython `PureAsyncStateRunner` + `direct_llm_http.py` service directly alongside the `.NET 10` BCrypt/PDF backend on the owner's existing host, exposed securely over **free Cloudflare Tunnel** if remote access is needed) **paired with** Cloudflare TypeScript Workers + D1 + SQLite DO for the core API.
   - **Zero** extra hosting bill beyond the `.NET` host already required by Option A.
   - **Zero** `10 ms` CPU risk for Python agents, `BCrypt $2a$11$`, or PDF extraction.
   - **100 %** of all 5 real agents, all 11 external LLM providers, streaming SSE, retries, cost metadata, and EN/AR UTF-8 preserved.
2. **If strict zero-self-hosting is later required at `$0.00/mo`:** **Option 3** (TypeScript Workers calling all 11 external LLM APIs directly — `0–2 ms` CPU proven live!) is the only Cloudflare-Free-compliant path with guaranteed CPU headroom.
3. **Never** assume a free external PaaS or silently introduce a paid plan without explicit owner approval.
