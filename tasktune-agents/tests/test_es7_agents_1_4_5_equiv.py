"""ES-7 functional equivalence tests for Agents 1, 4, and 5 (completes all 5 agents!)."""
from __future__ import annotations

import asyncio
import pathlib
import sys
from unittest.mock import patch

AGENTS_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(AGENTS_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENTS_ROOT))

import agent1_chatbot.graph as a1g  # noqa: E402
from agent1_chatbot.models import ChatbotRequest, ChatbotThread, ChatbotUser  # noqa: E402
import agent4_Report_Agent.agents.progress_agent as a4g  # noqa: E402
import agent5_email.graph as a5g  # noqa: E402
from agent5_email.models import EmailRecommendationRequest, EmailSender  # noqa: E402


def test_agent1_chatbot_pure_runner_equiv():
    req = ChatbotRequest(
        message="Hello / مرحبا",
        user=ChatbotUser(id=1, name="Alice"),
        thread=ChatbotThread(id=10, title="Pilot"),
    )
    expected = {"reply": "ok:Hello / مرحبا"}
    with patch.object(a1g, "generate_reply", lambda s: expected):
        sync_out = a1g.run_chatbot(req)
        pure_out = asyncio.run(a1g.arun_chatbot_pure(req))
    assert pure_out == sync_out


def test_agent5_email_pure_runner_equiv():
    req = EmailRecommendationRequest(
        current_subject="Sprint Update / تحديث",
        prompt="Please review deliverables.",
        sender=EmailSender(name="PM", email="pm@tasktune.test", role="Manager"),
    )
    expected = {"priority": "high", "summary": "Review deliverables"}
    with patch.object(a5g, "generate_recommendation", lambda s: expected):
        sync_out = a5g.run_email_recommendation(req)
        pure_out = asyncio.run(a5g.arun_email_recommendation_pure(req))
    assert pure_out == sync_out


def test_agent4_report_pure_runner_topology_and_conditional_routing():
    runner = a4g.build_progress_agent_pure_runner()
    assert set(runner._nodes.keys()) == {
        "fetch_data",
        "validate_data",
        "analyze_with_ai",
        "build_report",
        "log_error",
    }
    assert runner._entry == "fetch_data"
    assert "validate_data" in runner._conditional_edges

    # Valid path: fetch -> validate -> analyze_with_ai -> build_report
    with (
        patch.object(a4g, "fetch_data", lambda s: {"raw": [1]}),
        patch.object(a4g, "validate_data", lambda s: {"valid": True}),
        patch.object(a4g, "should_continue", lambda s: "analyze_with_ai" if s.get("valid") else "log_error"),
        patch.object(a4g, "analyze_with_ai", lambda s: {"analysis": "good"}),
        patch.object(a4g, "build_report", lambda s: {"report": f"OK:{s['analysis']}"}),
    ):
        ok_out = asyncio.run(a4g.arun_progress_agent_pure({}))
        assert ok_out["report"] == "OK:good"

    # Error path: fetch -> validate -> log_error
    with (
        patch.object(a4g, "fetch_data", lambda s: {"raw": []}),
        patch.object(a4g, "validate_data", lambda s: {"valid": False, "error": "empty"}),
        patch.object(a4g, "should_continue", lambda s: "analyze_with_ai" if s.get("valid") else "log_error"),
        patch.object(a4g, "log_error", lambda s: {"logged": True}),
    ):
        err_out = asyncio.run(a4g.arun_progress_agent_pure({}))
        assert err_out["logged"] is True
        assert "report" not in err_out
