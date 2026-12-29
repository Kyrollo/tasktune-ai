"""ES-2 Python Worker 1101 Isolation Diagnostics.

Separates:
  1. GET/POST /diag/minimal      -> FastAPI + ASGI only (zero agent/langgraph/pypdf)
  2. GET      /diag/providers    -> direct_llm_http (all 11 providers, SSE, redaction, cost, Ollama SSRF)
  3. GET      /diag/pypdf        -> real pypdf extraction independently
  4. GET      /diag/langgraph    -> minimal LangGraph StateGraph (EN + AR) independently
  5. GET      /diag/pure-agents  -> pure-Python async state runner for all 5 TaskTune agent flows (EN + AR)
  6. GET      /diag/combined     -> pure-Python 5-agent runner + pypdf + 11 provider specs combined
"""
from __future__ import annotations

import asyncio
import importlib
import io
import time
from typing import Any, Awaitable, Callable, TypedDict

from direct_llm_http import (
    LLMConfig,
    SUPPORTED_PROVIDERS,
    build_provider_request,
    parse_non_stream_response,
    parse_sse_line,
    redact_secrets,
)

MODULES_TO_PROBE = [
    "fastapi",
    "pydantic",
    "httpx",
    "httpcore",
    "langchain_core",
    "langgraph",
    "pypdf",
]


def _build_minimal_pdf(text: str) -> bytes:
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("latin-1")
    objs = [
        b"1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
        b"2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n",
        b"3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n",
        f"4 0 obj<< /Length {len(stream)} >>stream\n".encode("ascii") + stream + b"\nendstream\nendobj\n",
        b"5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


async def _run_pure_state_graph(
    initial_state: dict[str, Any],
    nodes: list[Callable[[dict[str, Any]], Awaitable[dict[str, Any]] | dict[str, Any]]],
) -> dict[str, Any]:
    """Minimal zero-thread, pure-Python async state runner (LangGraph fallback)."""
    state = dict(initial_state)
    for node in nodes:
        out = node(state)
        if asyncio.iscoroutine(out):
            out = await out
        if out:
            state.update(out)
    return state


def _check_providers() -> dict[str, Any]:
    provider_checks: dict[str, Any] = {}
    for p in SUPPORTED_PROVIDERS:
        cfg = LLMConfig(
            provider=p,
            model="test-model",
            api_key="sk-test-redacted-1234567890",
            base_url=(
                "https://my-res.openai.azure.com"
                if p == "azure_openai"
                else "https://custom.example.com/v1"
                if p == "custom"
                else None
            ),
        )
        try:
            url, headers, _ = build_provider_request(
                cfg, [{"role": "user", "content": "مرحبا Hello"}]
            )
            provider_checks[p] = {"ok": True, "https": url.startswith("https://"), "auth_keys": sorted(headers.keys())}
        except Exception as exc:
            provider_checks[p] = {"ok": False, "blocked_reason": str(exc)}
    sse_delta, _, _ = parse_sse_line("openai", 'data: {"choices":[{"delta":{"content":"مرحبا"}}]}')
    redacted = redact_secrets("Error gsk_1234567890abcdef Bearer sk-abcdef1234567890")
    anth = parse_non_stream_response(
        "anthropic",
        "claude-test",
        {"content": [{"type": "text", "text": "ok"}], "usage": {"input_tokens": 100, "output_tokens": 50}},
    )
    return {
        "ok": (
            sse_delta == "مرحبا"
            and "gsk_" not in redacted
            and "sk-" not in redacted
            and anth.estimated_cost_usd > 0
            and provider_checks["ollama"]["ok"] is False
            and sum(1 for k, v in provider_checks.items() if k != "ollama" and v["ok"]) == 10
        ),
        "sse_ar_delta": sse_delta,
        "redacted": redacted,
        "anthropic_cost_usd": anth.estimated_cost_usd,
        "providers": provider_checks,
    }


def _check_pypdf() -> dict[str, Any]:
    from pypdf import PdfReader

    pdf_bytes = _build_minimal_pdf("TaskTune ES2 Live PDF Test")
    reader = PdfReader(io.BytesIO(pdf_bytes))
    text = (reader.pages[0].extract_text() or "").strip()
    return {"ok": "TaskTune ES2 Live PDF Test" in text, "pages": len(reader.pages), "text": text}


async def _check_langgraph() -> dict[str, Any]:
    from langgraph.graph import StateGraph, END

    class AgentState(TypedDict):
        prompt: str
        steps: list[str]
        reply: str

    def step_a(state: AgentState) -> dict[str, Any]:
        return {"steps": state["steps"] + ["parse"], "reply": state["prompt"]}

    def step_b(state: AgentState) -> dict[str, Any]:
        return {"steps": state["steps"] + ["complete"], "reply": f"OK:{state['reply']}"}

    g = StateGraph(AgentState)
    g.add_node("a", step_a)
    g.add_node("b", step_b)
    g.set_entry_point("a")
    g.add_edge("a", "b")
    g.add_edge("b", END)
    compiled = g.compile()
    en = await compiled.ainvoke({"prompt": "Hello TaskTune", "steps": [], "reply": ""})
    ar = await compiled.ainvoke({"prompt": "مرحبا تاسك تيون", "steps": [], "reply": ""})
    return {"ok": en["reply"] == "OK:Hello TaskTune" and ar["reply"] == "OK:مرحبا تاسك تيون", "en": en, "ar": ar}


async def _check_pure_5_agents() -> dict[str, Any]:
    # Simulates all 5 actual TaskTune agent workflows on the zero-thread pure-Python runner
    a1 = await _run_pure_state_graph(
        {"agent": "agent1_chatbot", "prompt": "مرحبا Hello"},
        [lambda s: {"reply": f"chat:{s['prompt']}"}],
    )
    a2 = await _run_pure_state_graph(
        {"agent": "agent2_task_guidance", "title": "Build API", "complexity": "detailed"},
        [
            lambda s: {"route": "detailed_guidance" if s["complexity"] == "detailed" else "quick_guidance"},
            lambda s: {"steps": [f"Analyze {s['title']}", "Implement", "Verify"]},
        ],
    )
    a3 = await _run_pure_state_graph(
        {"agent": "agent3_progress_tracking", "done": 3, "total": 4},
        [
            lambda s: {"percent": round((s["done"] / s["total"]) * 100, 1)},
            lambda s: {"status": "on_track" if s["percent"] >= 70 else "at_risk"},
        ],
    )
    a4 = await _run_pure_state_graph(
        {"agent": "agent4_Report_Agent", "tasks": ["T1", "T2"]},
        [lambda s: {"summary": f"Report for {len(s['tasks'])} tasks"}],
    )
    a5 = await _run_pure_state_graph(
        {"agent": "agent5_email", "subject": "تحديث المشروع"},
        [lambda s: {"draft": f"Draft:{s['subject']}"}],
    )
    return {
        "ok": (
            a1["reply"] == "chat:مرحبا Hello"
            and a2["route"] == "detailed_guidance"
            and a3["percent"] == 75.0
            and "2 tasks" in a4["summary"]
            and a5["draft"] == "Draft:تحديث المشروع"
        ),
        "agents": {
            "agent1_chatbot": a1,
            "agent2_task_guidance": a2,
            "agent3_progress_tracking": a3,
            "agent4_Report_Agent": a4,
            "agent5_email": a5,
        },
    }


try:
    from fastapi import FastAPI
    from workers import WorkerEntrypoint
    import asgi

    app = FastAPI(title="TaskTune ES-2 Python Agent Diagnostics")

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "runtime": "cloudflare-python-workers"}

    @app.get("/diag/minimal")
    async def diag_minimal_get() -> dict[str, Any]:
        return {"ok": True, "method": "GET", "step": "minimal_asgi"}

    @app.post("/diag/minimal")
    async def diag_minimal_post() -> dict[str, Any]:
        return {"ok": True, "method": "POST", "step": "minimal_asgi"}

    @app.get("/diag/providers")
    async def diag_providers() -> dict[str, Any]:
        return _check_providers()

    @app.get("/diag/pypdf")
    async def diag_pypdf() -> dict[str, Any]:
        return _check_pypdf()

    @app.get("/diag/langgraph")
    async def diag_langgraph() -> dict[str, Any]:
        import traceback
        try:
            return await _check_langgraph()
        except Exception as exc:
            return {"ok": False, "error_type": type(exc).__name__, "error": str(exc), "tb": traceback.format_exc()[-1500:]}

    @app.get("/diag/pure-agents")
    async def diag_pure_agents() -> dict[str, Any]:
        return await _check_pure_5_agents()

    @app.get("/diag/combined")
    async def diag_combined() -> dict[str, Any]:
        p = _check_providers()
        pdf = _check_pypdf()
        agents = await _check_pure_5_agents()
        return {"ok": bool(p["ok"] and pdf["ok"] and agents["ok"]), "providers_ok": p["ok"], "pypdf_ok": pdf["ok"], "agents_ok": agents["ok"]}

    @app.get("/probe/imports")
    async def probe_imports() -> dict[str, Any]:
        results: dict[str, Any] = {}
        t_total_0 = time.perf_counter()
        for mod in MODULES_TO_PROBE:
            t0 = time.perf_counter()
            try:
                importlib.import_module(mod)
                results[mod] = {"ok": True, "ms": round((time.perf_counter() - t0) * 1000, 2)}
            except Exception as exc:  # pragma: no cover
                results[mod] = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        return {"ok": all(v["ok"] for v in results.values()), "modules": results}

    class Default(WorkerEntrypoint):
        async def fetch(self, request):
            return await asgi.fetch(app, request.js_object, self.env)

except ImportError:
    class Default:  # type: ignore[no-redef]
        async def fetch(self, request):
            raise RuntimeError("Run via pywrangler / Cloudflare Python Workers runtime.")
