# PDF Processing Architecture Decision (`$0` Cloudflare Free Pilot)

**Date:** `2026-12-21` · **Status:** **PROPOSED BASELINE — PDF REMOVED FROM NORMAL AGENT INIT**
**Parent:** [Master Plan](TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md) · [ES-2 CPU Evidence](../artifacts/es-2/20261221T083204Z-12a7bd5/live-python-nolg-cpu-summary.json)

## 1. Measured Empirical Finding
On the live zero-`langgraph` Cloudflare Free Python Worker (`v 93dff172`, `12.0 MiB`):
- **Warm agent execution (`/diag/pure-agents`):** `5–14 ms` CPU (`#03: 8 ms`, `#04: 6 ms`, `#06: 5 ms`).
- **First lazy `import pypdf` inside `/diag/combined` (`#10`):** **`1,038 ms` CPU / `1,039 ms` wallTime** — **~100× over the Workers Free `10 ms` CPU limit!**
- **Warm `pypdf` single minimal 1-page PDF parse (`/diag/pypdf`):** `5 ms` CPU (real multi-page/compressed PDFs will consume substantially more CPU & RAM inside the `128 MB` isolate limit).

## 2. Evaluated Options

| Option | CPU / Memory Fit on Free (`10 ms` / `128 MB`) | `$0.00/mo` Compliant? | Malware Scanning | Verdict |
|---|---|---|---|---|
| **A. Keep `pypdf` inside normal agent Worker** | **FAIL** (`1,038 ms` import spike; large PDFs risk `1102`/OOM) | Yes | None | **Rejected** |
| **B. Separate Cloudflare Free PDF Worker** | **Does NOT solve the limit** — same `10 ms` CPU / `128 MB` RAM cap per Worker | Yes | None | **Rejected** |
| **C. Defer binary PDF uploads in `$0` pilot (`501`) + direct text-input** | **0 ms PDF overhead** in Python Workers (drop `pypdf` = even smaller bundle!) | **Yes (`$0.00/mo`)** | Avoids unscanned uploads (`CFADR-009`) | **Recommended for `$0` pilot** |
| **D. Route PDF extraction to the `.NET 10` backend (same boundary as BCrypt Option A)** | **No Workers CPU/RAM ceiling**; supports real malware scanning | Requires owner-designated `.NET` host | Possible (ClamAV/host) | **Recommended when PDF upload is re-enabled** |

## 3. Limitations & Security Note
- **Never** treat browser-side PDF parsing as equivalent to server-side malware scanning.
- Removing `pypdf` from the Python Worker `pyproject.toml` keeps `agent1..5` fast and slim (`< 12 MiB` uncompressed).
