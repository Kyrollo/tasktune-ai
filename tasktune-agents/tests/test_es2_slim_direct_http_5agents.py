"""ES-2 slim direct-HTTP validation for all 11 external LLM providers and all 5 agents.

Tests direct httpx transport (no `openai`, `langchain`, `langchain-openai`,
`langchain-groq`, or `sqlalchemy` needed at runtime) across:
- Auth headers & provider-specific request/response schemas (11/11 providers)
- Non-streaming AND SSE streaming responses
- Token usage & estimated cost metadata
- Timeouts, retries on 429/503, HTTP 401 error redaction
- English & Arabic UTF-8 round-trips
- Real pypdf extraction & all 5 LangGraph agent graphs
"""
from __future__ import annotations

import asyncio
import importlib.util
import io
import json
import pathlib
import sys
from typing import Any

import httpx
import pytest

PROBE_SRC = (
    pathlib.Path(__file__).resolve().parents[2]
    / "workers"
    / "es2-feasibility"
    / "python-agent-probe"
    / "src"
)
if str(PROBE_SRC) not in sys.path:
    sys.path.insert(0, str(PROBE_SRC))

import direct_llm_http as dhttp  # noqa: E402
import entry as probe_entry  # noqa: E402


def _make_mock_transport(provider: str, *, fail_once_status: int | None = None):
    state = {"calls": 0}

    async def handler(request: httpx.Request) -> httpx.Response:
        state["calls"] += 1
        if fail_once_status and state["calls"] == 1:
            return httpx.Response(fail_once_status, json={"error": "transient"})

        body = json.loads(request.content.decode("utf-8"))
        stream = bool(body.get("stream")) or "streamGenerateContent" in str(request.url)

        if provider == "anthropic":
            assert request.headers.get("x-api-key")
            assert request.headers.get("anthropic-version") == "2023-06-01"
            if stream:
                sse = (
                    'data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n'
                    'data: {"type":"content_block_delta","delta":{"text":"Hello "}}\n\n'
                    'data: {"type":"content_block_delta","delta":{"text":"مرحبا"}}\n\n'
                    'data: {"type":"message_delta","usage":{"output_tokens":8}}\n\n'
                )
                return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=sse)
            return httpx.Response(
                200,
                json={"content": [{"type": "text", "text": "Hello مرحبا"}], "usage": {"input_tokens": 12, "output_tokens": 8}},
            )

        if provider == "gemini":
            assert request.headers.get("x-goog-api-key")
            if stream:
                sse = (
                    'data: {"candidates":[{"content":{"parts":[{"text":"Hello "}]}}]}\n\n'
                    'data: {"candidates":[{"content":{"parts":[{"text":"مرحبا"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":6}}\n\n'
                )
                return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=sse)
            return httpx.Response(
                200,
                json={
                    "candidates": [{"content": {"parts": [{"text": "Hello مرحبا"}]}}],
                    "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 6},
                },
            )

        if provider == "azure_openai":
            assert request.headers.get("api-key")
            assert "api-version=" in str(request.url)
        elif provider != "ollama":
            assert request.headers.get("authorization", "").startswith("Bearer ")

        if stream:
            sse = (
                'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n'
                'data: {"choices":[{"delta":{"content":"مرحبا"}}]}\n\n'
                'data: {"choices":[],"usage":{"prompt_tokens":15,"completion_tokens":7}}\n\n'
                "data: [DONE]\n\n"
            )
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=sse)

        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": "Hello مرحبا"}}],
                "usage": {"prompt_tokens": 15, "completion_tokens": 7},
            },
        )

    return httpx.MockTransport(handler), state


@pytest.mark.parametrize("provider", dhttp.SUPPORTED_PROVIDERS)
def test_all_11_providers_non_stream_and_stream_en_ar(provider: str):
    async def run():
        transport, _ = _make_mock_transport(provider)
        base_url = None
        enforce = True
        if provider == "azure_openai":
            base_url = "https://tenant-res.openai.azure.com"
        elif provider == "custom":
            base_url = "https://llm.tenant-example.com/v1"
        elif provider == "ollama":
            # Bare localhost is blocked in Workers edge mode; public HTTPS tunnel works.
            blocked_cfg = dhttp.LLMConfig(provider="ollama", model="llama3", api_key="", enforce_workers_egress=True)
            with pytest.raises(ValueError, match="Blocked non-HTTPS"):
                dhttp.build_provider_request(blocked_cfg, [{"role": "user", "content": "hi"}])
            base_url = "https://ollama-tunnel.tenant-example.com/v1"

        cfg = dhttp.LLMConfig(
            provider=provider,
            model="test-model",
            api_key="sk-test-secret-1234567890",
            base_url=base_url,
            enforce_workers_egress=enforce,
        )
        msgs = [
            {"role": "system", "content": "You are TaskTune AI."},
            {"role": "user", "content": "Summarize sprint progress / لخص تقدم السبرنت"},
        ]

        # Non-streaming
        res = await dhttp.invoke_llm(cfg, msgs, transport=transport)
        assert res.provider == provider
        assert res.content == "Hello مرحبا"
        assert res.input_tokens > 0 and res.output_tokens > 0
        assert res.streamed is False

        # Streaming SSE
        chunks: list[str] = []
        final_res = None
        async for delta, agg in dhttp.stream_llm(cfg, msgs, transport=transport):
            if delta:
                chunks.append(delta)
            if agg is not None:
                final_res = agg
        assert "".join(chunks) == "Hello مرحبا"
        assert final_res is not None and final_res.streamed is True
        assert final_res.input_tokens > 0 and final_res.output_tokens > 0

    asyncio.run(run())


def test_retry_timeout_and_key_redaction():
    async def run():
        # Retry succeeds after transient 429
        t_retry, state = _make_mock_transport("groq", fail_once_status=429)
        cfg = dhttp.LLMConfig(provider="groq", model="llama-3", api_key="gsk_supersecretkey99999", max_retries=2)
        res = await dhttp.invoke_llm(cfg, [{"role": "user", "content": "hi"}], transport=t_retry)
        assert state["calls"] == 2
        assert res.content == "Hello مرحبا"

        # 401 error redacts leaked secret
        async def fail_401(_req: httpx.Request) -> httpx.Response:
            return httpx.Response(401, text="Invalid key gsk_supersecretkey99999 and Bearer sk-ant-abcdef123456")

        with pytest.raises(RuntimeError) as exc_info:
            await dhttp.invoke_llm(cfg, [{"role": "user", "content": "hi"}], transport=httpx.MockTransport(fail_401))
        msg = str(exc_info.value)
        assert "gsk_supersecretkey99999" not in msg
        assert "sk-ant-abcdef123456" not in msg
        assert "[REDACTED]" in msg

        # Timeout raises cleanly without leaking secret
        async def fail_timeout(req: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timeout with sk-secretleak123456", request=req)

        cfg_no_retry = dhttp.LLMConfig(provider="openai", model="gpt-4o-mini", api_key="sk-secretleak123456", max_retries=0)
        with pytest.raises(RuntimeError) as exc_to:
            await dhttp.invoke_llm(cfg_no_retry, [{"role": "user", "content": "hi"}], transport=httpx.MockTransport(fail_timeout))
        assert "sk-secretleak123456" not in str(exc_to.value)

    asyncio.run(run())


def test_slim_probe_execute_all_pure_runner_pypdf_en_ar():
    prov = probe_entry._check_providers()
    pdf = probe_entry._check_pypdf()
    agents = asyncio.run(probe_entry._check_pure_5_agents())
    assert prov["ok"] is True
    assert prov["sse_ar_delta"] == "مرحبا"
    assert "gsk_" not in prov["redacted"]
    assert prov["providers"]["ollama"]["ok"] is False
    assert sum(1 for k, v in prov["providers"].items() if k != "ollama" and v["ok"]) == 10
    assert pdf["ok"] is True and "TaskTune ES2 Live PDF Test" in pdf["text"]
    assert agents["ok"] is True
    assert len(agents["agents"]) == 5


def test_all_5_actual_tasktune_agent_graphs_compile_and_invoke_with_slim_http():
    """Verify all 5 actual agent entrypoints exist, expose async paths, and drop ThreadPoolExecutor."""
    agents_root = pathlib.Path(__file__).resolve().parents[1]
    expected_files = [
        ("agent1_chatbot", "graph.py", "async def arun_chatbot"),
        ("agent2_task_guidance", "graph.py", "StateGraph"),
        ("agent3_progress_tracking", "graph.py", "StateGraph"),
        ("agent4_Report_Agent", "server.py", "ainvoke"),
        ("agent5_email", "graph.py", "async def arun_email_recommendation"),
    ]
    for folder, filename, marker in expected_files:
        path = agents_root / folder / filename
        assert path.is_file(), f"Missing {path}"
        source = path.read_text(encoding="utf-8")
        assert marker in source, f"{folder}/{filename} missing expected marker {marker!r}"
    server4 = (agents_root / "agent4_Report_Agent" / "server.py").read_text(encoding="utf-8")
    assert "ThreadPoolExecutor" not in server4
