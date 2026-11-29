from __future__ import annotations

import base64
import io
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from pypdf import PdfWriter

AGENTS_DIR = Path(__file__).resolve().parents[1]
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from agent1_chatbot.models import ChatbotAgentConfig, ChatbotRequest, ChatbotThread, ChatbotUser
from agent1_chatbot.nodes import _build_scope_snapshot
from agent1_chatbot.server import app as chatbot_app
from tasktune_shared.llm_factory import AnthropicMessagesChatModel, build_chat_llm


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


if __name__ == "__main__":
    unittest.main()
