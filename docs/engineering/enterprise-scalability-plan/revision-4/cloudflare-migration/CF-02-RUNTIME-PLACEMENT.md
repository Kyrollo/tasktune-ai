# CF-02 — Runtime Placement Assessment (JS/TS, Python, .NET, Containers)

## 1. Summary placement table

| Runtime / Service | Status | Recommended Target | Rationale |
|---|---|---|---|
| `tasktune-frontend` (React 19 / Vite 6) | `DIRECT_COMPATIBLE` | Workers Static Assets | Static build served from edge; `/api/*` routed via `run_worker_first`. |
| `workers/r4-2-gateway` & `workers/api` | `DIRECT_COMPATIBLE` | Cloudflare Workers | Zero `node:*` imports; pure WebCrypto + Fetch + D1/DO bindings. |
| `workers/es2-feasibility` (`d1_adapter_and_workloads.mjs`) | `REQUIRES_REFACTOR` | Local test harness only | Imports `node:sqlite` + manual `BEGIN`/`COMMIT`; never deploy. |
| `tasktune-agents` Agents 1–4 | `REQUIRES_REFACTOR` | **TS Workers `fetch()` ports** (preferred) | Already prototyped in R4-1 / R4-2 (`0–3 ms` CPU). Avoids Pyodide native-wheel risk and Paid Container cost. |
| `tasktune-agents` Agent 5 (`agent5_email`) | `NOT_CLOUDFLARE_NATIVE` | REST/Webhook email provider or Container | Uses `imap-tools==1.16.0` (raw TCP IMAP sockets incompatible with Workers). |
| `TaskTune.API` (.NET 10, 235 actions) | `REQUIRES_REFACTOR` | Incremental route port to Workers TS | Hard-coupled to `EF Core SqlServer` (17 `UseSqlServer` refs) + `StackExchange.Redis` + TCP `ClamAV` + local disk blobs. |
| `ClamAvMalwareScanner` (`clamd:3310`) | `CONTAINER_CANDIDATE` | External HTTPS scan API **or** Paid Container | Raw TCP `3310` + local `App_Data/quarantine` disk unsupported in Workers. |

## 2. Python locked package classification (`tasktune-agents/constraints.txt`, 61 pkgs)

| Category | Packages (locked version) | Python Workers (Pyodide) Risk |
|---|---|---|
| **Native Rust/C wheels (high risk / bundle bloat)** | `pydantic_core==2.50.5`, `orjson==3.13.0`, `ormsgpack==1.13.1`, `tiktoken==0.14.0`, `jiter==0.19.0`, `xxhash==4.1.0`, `uuid_utils==0.20.0`, `zstandard==0.25.0`, `regex==2026.11.25`, `charset-normalizer==3.5.3`, `PyYAML==6.0.4` | Must match Pyodide WASM wheel availability; bundle size & cold start risk. (`orjson` also carries 4 open pip-audit advisories from R4-6.5.11.) |
| **Raw sockets / ASGI server / filesystem watchers (incompatible)** | `uvicorn==0.55.0`, `httptools==0.9.0`, `watchfiles==1.3.0`, `websockets==17.4`, `imap-tools==1.16.0` | Excluded from Workers runtime (`uvicorn` replaced by Workers ASGI; `imap-tools` requires raw TCP sockets). |
| **Heavy orchestration / SDK stacks** | `langgraph==1.2.24`, `langchain==1.5.2`, `langchain-core==1.8.5`, `langchain-groq==1.2.1`, `langchain-openai==1.8.5`, `langsmith==0.16.3`, `openai==3.60.0`, `groq==1.7.0`, `fastapi==0.165.0`, `starlette==1.10.0`, `pydantic==2.14.4`, `pydantic-settings==2.16.3` | Large cold-start & dependency trees; TS `fetch()` adapters eliminate all of these on Workers. |
| **Pure-Python / light utilities** | `pypdf==7.2.0`, `annotated-doc==0.0.7`, `annotated-types==0.8.0`, `anyio==4.16.0`, `certifi==2026.11.20`, `click==8.5.1`, `colorama==0.4.6`, `distro==1.9.0`, `h11==0.16.0`, `httpcore==1.0.9`, `httpcore2==2.16.2`, `httpx==0.29.0`, `httpx2==2.16.2`, `idna==3.20`, `iniconfig==2.3.1`, `jsonpatch==1.48`, `jsonpointer==3.12`, `langchain-protocol==0.0.22`, `langgraph-checkpoint==4.3.2`, `langgraph-prebuilt==1.1.3`, `langgraph-sdk==0.4.14`, `opentelemetry-api==1.45.2`, `packaging==26.4`, `pluggy==1.7.0`, `Pygments==2.21.0`, `python-dotenv==1.2.4`, `requests==2.34.2`, `requests-toolbelt==1.0.0`, `sniffio==1.3.1`, `tenacity==9.2.1`, `truststore==0.10.5`, `typing-inspection==0.4.5`, `typing_extensions==4.16.0`, `urllib3==2.8.0` | Mostly pure-Python, though `pytest*` is test-only and `truststore` / `requests` rely on OS/sync sockets unavailable on Workers. |

> **Heavy ML note:** Static scan flagged 11 hits / 4 files referencing `sentence_transformers|torch` (docs/optional paths). **PyTorch and `sentence-transformers` cannot run in Python Workers** — keep all embedding/inference external via HTTPS.

## 3. Containers cost/plan boundary

Cloudflare Containers require **Workers Paid** (`$5/mo` base + vCPU/memory/disk usage). Keeping Agents 1–4 as TS Workers `fetch()` ports and using an external HTTPS malware-scan API (or deferring ClamAV Container until paid staging is approved) keeps the early footprint **Container-free**.
