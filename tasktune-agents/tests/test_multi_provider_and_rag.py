from __future__ import annotations

import asyncio
import base64
import io
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from pypdf import PdfWriter

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from agent1_chatbot.models import ChatbotAgentConfig, ChatbotRequest, ChatbotThread, ChatbotUser
from agent1_chatbot.nodes import _build_scope_snapshot
from agent1_chatbot.server import app as chatbot_app
from agent_security import add_agent_security
from tasktune_shared.llm_factory import AnthropicMessagesChatModel, build_chat_llm
from tasktune_shared.provider_egress import SafeAsyncNetworkBackend, SafeSyncNetworkBackend


class MultiProviderAndRagTests(unittest.TestCase):
    def setUp(self) -> None:
        self._old_key = os.environ.get("TASKTUNE_SERVICE_API_KEY")
        os.environ["TASKTUNE_SERVICE_API_KEY"] = "test-service-key-at-least-32-chars-long!!"

    def tearDown(self) -> None:
        if self._old_key is None:
            os.environ.pop("TASKTUNE_SERVICE_API_KEY", None)
        else:
            os.environ["TASKTUNE_SERVICE_API_KEY"] = self._old_key

    def test_build_chat_llm_supports_all_configured_providers(self) -> None:
        anthropic_llm = build_chat_llm(
            SimpleNamespace(provider="anthropic", model="claude-3-7-sonnet-latest", api_key="sk-ant-test-key", temperature=0.2, max_tokens=512)
        )
        self.assertIsInstance(anthropic_llm, AnthropicMessagesChatModel)

        custom_llm = build_chat_llm(
            SimpleNamespace(
                provider="custom",
                model="my-vllm-model",
                api_key="tok-custom",
                provider_base_url="https://llm.example.com/v1",
                temperature=0.2,
                max_tokens=512,
            )
        )
        self.assertIsNotNone(custom_llm)
        sync_transport = custom_llm.root_client._client._transport.delegate
        async_transport = custom_llm.root_async_client._client._transport.delegate
        self.assertIsInstance(sync_transport._pool._network_backend, SafeSyncNetworkBackend)
        self.assertIsInstance(async_transport._pool._network_backend, SafeAsyncNetworkBackend)

        custom_llm_again = build_chat_llm(
            SimpleNamespace(
                provider="custom",
                model="my-vllm-model",
                api_key="tok-custom",
                provider_base_url="https://llm.example.com/v1",
                temperature=0.2,
                max_tokens=512,
            )
        )
        self.assertIs(custom_llm.http_client, custom_llm_again.http_client)
        self.assertIs(custom_llm.http_async_client, custom_llm_again.http_async_client)

        for prov, model in [
            ("groq", "openai/gpt-oss-120b"),
            ("openai", "gpt-4o-mini"),
            ("gemini", "gemini-2.5-flash"),
            ("mistral", "mistral-large-latest"),
            ("openrouter", "openai/gpt-4o"),
            ("together", "meta-llama/Llama-3.3-70B-Instruct-Turbo"),
            ("deepseek", "deepseek-chat"),
            ("ollama", "llama3.2"),
        ]:
            llm = build_chat_llm(SimpleNamespace(provider=prov, model=model, api_key="key-test", temperature=0.2, max_tokens=512))
            self.assertIsNotNone(llm)

    def test_chatbot_scope_snapshot_includes_company_documents(self) -> None:
        req = ChatbotRequest(
            message="What is our travel budget?",
            user=ChatbotUser(id=1, name="Mona", role="Employee"),
            thread=ChatbotThread(id=10, title="Policy Q&A"),
            agent_config=ChatbotAgentConfig(provider="custom", model="my-model", provider_base_url="https://api.example.com/v1"),
            scope={
                "companyDocuments": [
                    {"fileName": "travel.pdf", "pageLabel": "Page 1", "content": "Hotels capped at $200/night."}
                ]
            },
        )
        snap = _build_scope_snapshot(req)
        self.assertEqual(len(snap["company_documents"]), 1)
        self.assertEqual(snap["company_documents"][0]["fileName"], "travel.pdf")

    def test_extract_pdf_endpoint_requires_service_key_and_parses_pdf(self) -> None:
        client = TestClient(chatbot_app)

        # Unauthenticated request rejected with 401
        unauth = client.post("/api/extract-pdf", json={"pdf_base64": ""})
        self.assertEqual(unauth.status_code, 401)

        # Build a valid single-page PDF in memory
        writer = PdfWriter()
        writer.add_blank_page(width=200, height=200)
        buf = io.BytesIO()
        writer.write(buf)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")

        res = client.post(
            "/api/extract-pdf",
            headers={"X-TaskTune-Service-Key": os.environ["TASKTUNE_SERVICE_API_KEY"]},
            json={"pdf_base64": b64},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers.get("X-Content-Type-Options"), "nosniff")
        body = res.json()
        self.assertEqual(body["page_count"], 1)
        self.assertEqual(len(body["pages"]), 1)

        # Oversized Content-Length header rejected with 413
        too_big = client.post(
            "/api/extract-pdf",
            headers={
                "X-TaskTune-Service-Key": os.environ["TASKTUNE_SERVICE_API_KEY"],
                "Content-Length": str(50 * 1024 * 1024),
            },
            content=b"{}",
        )
        self.assertEqual(too_big.status_code, 413)

    def test_chunked_request_without_content_length_is_rejected_when_body_exceeds_limit(self) -> None:
        previous_limit = os.environ.get("AGENT_MAX_BODY_BYTES")
        os.environ["AGENT_MAX_BODY_BYTES"] = "1024"
        try:
            app = FastAPI()
            add_agent_security(app)

            @app.post("/echo")
            async def echo(request: Request):
                return {"size": len(await request.body())}

            client = TestClient(app)
            response = client.post(
                "/echo",
                headers={"X-TaskTune-Service-Key": os.environ["TASKTUNE_SERVICE_API_KEY"]},
                content=iter([b"a" * 512, b"b" * 513]),
            )
        finally:
            if previous_limit is None:
                os.environ.pop("AGENT_MAX_BODY_BYTES", None)
            else:
                os.environ["AGENT_MAX_BODY_BYTES"] = previous_limit

        self.assertEqual(response.status_code, 413)

    def test_chunked_oversized_body_is_rejected_before_early_endpoint_response(self) -> None:
        previous_limit = os.environ.get("AGENT_MAX_BODY_BYTES")
        os.environ["AGENT_MAX_BODY_BYTES"] = "1024"
        try:
            app = FastAPI()
            add_agent_security(app)

            @app.post("/early")
            async def early_response():
                return {"accepted": True}

            client = TestClient(app)
            response = client.post(
                "/early",
                headers={"X-TaskTune-Service-Key": os.environ["TASKTUNE_SERVICE_API_KEY"]},
                content=iter([b"a" * 512, b"b" * 513]),
            )
        finally:
            if previous_limit is None:
                os.environ.pop("AGENT_MAX_BODY_BYTES", None)
            else:
                os.environ["AGENT_MAX_BODY_BYTES"] = previous_limit

        self.assertEqual(response.status_code, 413)

    def test_public_health_route_still_obeys_streamed_body_limit(self) -> None:
        previous_limit = os.environ.get("AGENT_MAX_BODY_BYTES")
        os.environ["AGENT_MAX_BODY_BYTES"] = "1024"
        try:
            app = FastAPI()
            add_agent_security(app)

            @app.get("/health")
            async def health():
                return {"status": "ok"}

            response = TestClient(app).request(
                "GET",
                "/health",
                content=iter([b"a" * 512, b"b" * 513]),
            )
        finally:
            if previous_limit is None:
                os.environ.pop("AGENT_MAX_BODY_BYTES", None)
            else:
                os.environ["AGENT_MAX_BODY_BYTES"] = previous_limit

        self.assertEqual(response.status_code, 413)

    def test_slow_request_body_times_out_and_releases_concurrency_slot(self) -> None:
        async def run_test() -> None:
            previous = {
                name: os.environ.get(name)
                for name in (
                    "AGENT_MAX_BODY_BYTES",
                    "AGENT_MAX_CONCURRENCY",
                    "AGENT_BODY_READ_TIMEOUT_SECONDS",
                )
            }
            os.environ["AGENT_MAX_BODY_BYTES"] = "1024"
            os.environ["AGENT_MAX_CONCURRENCY"] = "1"
            os.environ["AGENT_BODY_READ_TIMEOUT_SECONDS"] = "0.05"
            try:
                app = FastAPI()
                add_agent_security(app)

                @app.post("/body")
                async def body(request: Request):
                    return {"size": len(await request.body())}

                def request_scope():
                    return {
                        "type": "http",
                        "asgi": {"version": "3.0", "spec_version": "2.3"},
                        "http_version": "1.1",
                        "method": "POST",
                        "scheme": "http",
                        "path": "/body",
                        "raw_path": b"/body",
                        "query_string": b"",
                        "root_path": "",
                        "headers": [(b"x-tasktune-service-key", os.environ["TASKTUNE_SERVICE_API_KEY"].encode())],
                        "server": ("testserver", 80),
                        "client": ("127.0.0.1", 12345),
                        "state": {},
                    }

                async def slow_receive():
                    await asyncio.Event().wait()

                timed_out_messages = []

                async def collect_timeout(message):
                    timed_out_messages.append(message)

                try:
                    await asyncio.wait_for(app(request_scope(), slow_receive, collect_timeout), timeout=0.5)
                except TimeoutError:
                    timeout_status = None
                else:
                    timeout_status = next(
                        message["status"]
                        for message in timed_out_messages
                        if message["type"] == "http.response.start"
                    )

                async def immediate_receive():
                    return {"type": "http.request", "body": b"ok", "more_body": False}

                next_messages = []

                async def collect_next(message):
                    next_messages.append(message)

                await app(request_scope(), immediate_receive, collect_next)
                next_status = next(
                    message["status"]
                    for message in next_messages
                    if message["type"] == "http.response.start"
                )
                self.assertEqual(timeout_status, 408)
                self.assertEqual(next_status, 200)
            finally:
                for name, value in previous.items():
                    if value is None:
                        os.environ.pop(name, None)
                    else:
                        os.environ[name] = value

        asyncio.run(run_test())


if __name__ == "__main__":
    unittest.main()
