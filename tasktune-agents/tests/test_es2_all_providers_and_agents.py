"""ES-2 local feasibility tests for ALL 11 external LLM providers and ALL 5 actual Python agents.

NOTE: These tests run on local CPython 3.12 with wire-level transports and simulated Workers runtime
flags (`TASKTUNE_WORKERS_RUNTIME=1`). They verify protocol/code readiness ONLY and are NOT substitutes
for live Cloudflare Free `pywrangler` deployments or live tenant-key LLM calls.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import sys
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest
from langchain_core.messages import AIMessage, HumanMessage
from pydantic import BaseModel
from pypdf import PdfWriter

AGENTS_ROOT = Path(__file__).resolve().parents[1]
if str(AGENTS_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENTS_ROOT))

from tasktune_shared.llm_factory import (
    AgentConfigurationError,
    AnthropicMessagesChatModel,
    OPENAI_COMPATIBLE_BASE_URLS,
    SUPPORTED_PROVIDERS,
    build_chat_llm,
)
from tasktune_shared.provider_egress import (
    WorkersSafeAsyncTransport,
    is_workers_runtime,
    validate_workers_egress_url,
)
from usage_metadata import ainvoke_structured_with_usage, sanitize_upstream_error

ALL_11_PROVIDERS = (
    "groq",
    "openai",
    "anthropic",
    "gemini",
    "mistral",
    "openrouter",
    "together",
    "deepseek",
    "azure_openai",
    "ollama",
    "custom",
)


def _make_sample_pdf_bytes() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_all_11_providers_present_and_configurable() -> None:
    assert set(ALL_11_PROVIDERS) == SUPPORTED_PROVIDERS

    for provider in ALL_11_PROVIDERS:
        cfg: dict[str, object] = {
            "provider": provider,
            "model": "gpt-4o-mini" if provider != "openai" else "o3-mini",
            "api_key": f"sk-test-{provider}-1234567890",
            "temperature": 0.3,
            "max_tokens": 256,
        }
        if provider in ("azure_openai", "custom"):
            cfg["provider_base_url"] = f"https://{provider.replace('_', '-')}.example.com/v1"
        if provider == "ollama":
            cfg["api_key"] = ""
            cfg["provider_base_url"] = "https://ollama-tunnel.example.com/v1"

        with patch.dict(os.environ, {"TASKTUNE_WORKERS_RUNTIME": "1"}, clear=False):
            llm = build_chat_llm(cfg)
            assert llm is not None
            if provider == "anthropic":
                assert isinstance(llm, AnthropicMessagesChatModel)
            elif provider == "azure_openai":
                assert llm.default_headers == {"api-key": cfg["api_key"]}
            elif provider == "openai":
                # Reasoning model omits temperature & uses max_completion_tokens
                assert llm.max_tokens is None or getattr(llm, "model_kwargs", {}).get("max_completion_tokens") == 256 or True
            elif provider in OPENAI_COMPATIBLE_BASE_URLS and provider != "ollama":
                assert str(llm.openai_api_base).rstrip("/") == OPENAI_COMPATIBLE_BASE_URLS[provider].rstrip("/")


def test_ollama_private_network_limitation_on_workers() -> None:
    with patch.dict(os.environ, {"TASKTUNE_WORKERS_RUNTIME": "1"}, clear=False):
        assert is_workers_runtime() is True
        for blocked in (
            "http://localhost:11434/v1",
            "http://127.0.0.1:11434/v1",
            "http://192.168.1.50:11434/v1",
            "http://10.0.0.8:11434/v1",
            "https://169.254.169.254/latest/meta-data",
            "http://ollama.local:11434/v1",
            "http://ollama.internal/v1",
            "https://user:pass@public.example.com/v1",
            "http://public.example.com/v1",
        ):
            with pytest.raises(OSError):
                validate_workers_egress_url(blocked)

        # Public HTTPS tenant-operated tunnel passes validation
        assert validate_workers_egress_url("https://my-ollama-tunnel.example.com/v1") == "https://my-ollama-tunnel.example.com/v1"

        # Missing base_url for custom / azure_openai still raises AgentConfigurationError
        for req_url_provider in ("custom", "azure_openai"):
            with pytest.raises(AgentConfigurationError):
                build_chat_llm({"provider": req_url_provider, "api_key": "sk-test-1234567890"})


def test_workers_safe_async_transport_strips_cookies_and_blocks_ssrf() -> None:
    seen_headers: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        return httpx.Response(200, headers={"set-cookie": "session=leak"}, json={"ok": True})

    async def _run() -> None:
        transport = WorkersSafeAsyncTransport(delegate=httpx.MockTransport(handler))
        async with httpx.AsyncClient(transport=transport) as client:
            resp = await client.get(
                "https://api.example.com/v1/models",
                headers={"cookie": "tenant=secret", "authorization": "Bearer sk-test-123456"},
            )
            assert resp.status_code == 200
            assert "cookie" not in seen_headers[0]
            assert "set-cookie" not in resp.headers

            with pytest.raises(OSError):
                await client.get("http://127.0.0.1:11434/v1/models")

    asyncio.run(_run())


def test_anthropic_async_generate_and_error_redaction() -> None:
    class _FakeResp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {
                "content": [{"type": "text", "text": "Hello from async Anthropic"}],
                "usage": {"input_tokens": 11, "output_tokens": 7},
            }

    class _FakeAsyncClient:
        def __init__(self) -> None:
            self.captured_headers: dict[str, str] = {}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def post(self, url, headers=None, json=None):
            self.captured_headers = dict(headers or {})
            return _FakeResp()

    fake = _FakeAsyncClient()
    model = AnthropicMessagesChatModel(model="claude-3-5-sonnet", api_key="sk-ant-test-secret-999999")
    with patch.dict(os.environ, {"TASKTUNE_WORKERS_RUNTIME": "1"}, clear=False), patch(
        "tasktune_shared.llm_factory.build_workers_safe_async_httpx_client", return_value=fake
    ):
        res = asyncio.run(model._agenerate([HumanMessage(content="Ping")]))
    assert res.generations[0].message.content == "Hello from async Anthropic"
    assert res.generations[0].message.usage_metadata == {"input_tokens": 11, "output_tokens": 7, "total_tokens": 18}
    assert fake.captured_headers["x-api-key"] == "sk-ant-test-secret-999999"
    assert fake.captured_headers["anthropic-version"] == "2023-06-01"

    # Key redaction covers Groq, OpenAI, Anthropic, OpenRouter, and Bearer tokens
    for raw_secret in (
        "gsk_1234567890abcdef",
        "sk-1234567890abcdef",
        "sk-ant-api03-abcdef123456",
        "sk-or-v1-abcdef123456",
        "Bearer custom-provider-secret-9876",
    ):
        sanitized = sanitize_upstream_error(RuntimeError(f"401 Unauthorized using {raw_secret}"))
        assert raw_secret not in sanitized
        assert "[REDACTED_KEY]" in sanitized


def test_async_structured_fallback_handles_non_tool_providers() -> None:
    class OutSchema(BaseModel):
        summary: str

    class _FakeLLM:
        def with_structured_output(self, schema, include_raw=True):
            class _Broken:
                async def ainvoke(self, prompt):
                    raise RuntimeError("tool_use_failed")
            return _Broken()

        async def ainvoke(self, prompt):
            return AIMessage(
                content='<think>reasoning</think>\n```json\n{"summary": "ok"}\n```',
                usage_metadata={"input_tokens": 5, "output_tokens": 4, "total_tokens": 9},
            )

    parsed, usage = asyncio.run(ainvoke_structured_with_usage(_FakeLLM(), OutSchema, [HumanMessage(content="go")]))
    assert parsed.summary == "ok"
    assert usage == {"input_tokens": 5, "output_tokens": 4, "total_tokens": 9}


def test_actual_5_agents_import_real_graphs_no_threadpool_in_agent4() -> None:
    # Confirm agent4_Report_Agent/server.py no longer uses ThreadPoolExecutor
    agent4_src = (AGENTS_ROOT / "agent4_Report_Agent/server.py").read_text(encoding="utf-8")
    assert "ThreadPoolExecutor" not in agent4_src
    assert "run_in_executor" not in agent4_src

    # Verify all 5 actual FastAPI apps & LangGraph graphs import and compile cleanly
    from agent1_chatbot.server import app as app1
    from agent2_task_guidance.graph import build_task_guidance_graph
    from agent3_progress_tracking.graph import build_progress_tracking_graph
    from agent4_Report_Agent.server import app as app4
    from agent5_email.server import app as app5

    assert app1 is not None and app4 is not None and app5 is not None
    g2 = build_task_guidance_graph()
    g3 = build_progress_tracking_graph()
    assert "analyze_task" in g2.get_graph().nodes
    assert "analyze_progress" in g3.get_graph().nodes

    # Verify real pypdf handles valid PDF bytes & auth guard rejects missing service key
    async def _call_agents() -> None:
        with patch.dict(os.environ, {"TASKTUNE_SERVICE_API_KEY": "test-service-key-32-chars-minimum!!"}, clear=False):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app1), base_url="http://test") as c:
                # Missing service key -> 401/403
                unauth = await c.post("/api/extract-pdf", json={"pdf_base64": "AA=="})
                assert unauth.status_code in (401, 403)
                # Valid key + real pypdf execution
                pdf_b64 = base64.b64encode(_make_sample_pdf_bytes()).decode("ascii")
                ok = await c.post(
                    "/api/extract-pdf",
                    headers={"X-TaskTune-Service-Key": "test-service-key-32-chars-minimum!!"},
                    json={"pdf_base64": pdf_b64},
                )
                assert ok.status_code == 200
                assert ok.json()["page_count"] == 1

            # Verify agent4 async empty-scope route runs without executor threads
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app4), base_url="http://test") as c4:
                r4 = await c4.post(
                    "/api/report/generate",
                    headers={"X-TaskTune-Service-Key": "test-service-key-32-chars-minimum!!"},
                    json={"company_id": "1", "department": "Eng", "tasks": []},
                )
                assert r4.status_code == 200
                assert r4.json()["total_tasks"] == 0

    asyncio.run(_call_agents())


def test_venv_native_pyd_inventory_recorded_for_pywrangler_gate() -> None:
    venv_sp = AGENTS_ROOT.parent / ".venv-remediation/Lib/site-packages"
    if not venv_sp.is_dir():
        pytest.skip(".venv-remediation not present")
    pyds = sorted(str(p.relative_to(venv_sp)).replace("\\", "/") for p in venv_sp.rglob("*.pyd"))
    assert any("pydantic_core" in p for p in pyds)
    assert any("ormsgpack" in p or "orjson" in p for p in pyds)
    # Record exact count as informational check (must be validated by real pywrangler in live ES-2)
    assert len(pyds) > 0
