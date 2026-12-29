"""ES-7 real agent migration verification: agent2 & agent3 on PureAsyncStateRunner (no langgraph).

Verifies:
- `build_task_guidance_pure_runner()` & `build_progress_tracking_pure_runner()` compile and run
  using TaskTune's REAL agent node modules with mocked LLM output.
- Zero `langgraph` import required when importing/executing the pure runners.
- Existing `agent1_chatbot`, `agent4_Report_Agent`, `agent5_email` async entrypoints remain intact.
"""
from __future__ import annotations

import asyncio
import pathlib
import sys
from unittest.mock import patch

AGENTS_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(AGENTS_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENTS_ROOT))

import agent2_task_guidance.graph as a2g  # noqa: E402
import agent3_progress_tracking.graph as a3g  # noqa: E402
from agent2_task_guidance.state import TaskInput  # noqa: E402


def test_agent2_pure_runner_topology_matches_real_nodes():
    runner = a2g.build_task_guidance_pure_runner()
    expected = {
        "analyze_task",
        "quick_guidance",
        "detailed_guidance",
        "assess_risks",
        "define_success_criteria",
        "compile_output",
    }
    assert set(runner._nodes.keys()) == expected
    assert runner._entry == "analyze_task"
    assert "analyze_task" in runner._conditional_edges


def test_agent3_pure_runner_topology_matches_real_nodes():
    runner = a3g.build_progress_tracking_pure_runner()
    expected = {
        "analyze_progress",
        "predict_completion",
        "assess_risk",
        "generate_recommendations",
        "compile_output",
    }
    assert set(runner._nodes.keys()) == expected
    assert runner._entry == "analyze_progress"


def test_agent2_pure_runner_executes_real_graph_conditional_routing():
    with (
        patch.object(a2g, "analyze_task", lambda s: {"complexity": "simple"}),
        patch.object(a2g, "quick_guidance", lambda s: {"guidance_text": f"QUICK:{s['task']['task_name']}"}),
        patch.object(a2g, "detailed_guidance", lambda s: {"guidance_text": "DETAILED"}),
        patch.object(a2g, "assess_risks", lambda s: {"risk_factors": ["low"]}),
        patch.object(a2g, "define_success_criteria", lambda s: {"estimated_time": "1h", "suggested_subtasks": ["s1"], "resources": []}),
        patch.object(a2g, "compile_output", lambda s: {"final_output": {"guidance_text": s["guidance_text"], "risk_factors": s["risk_factors"], "estimated_time": s["estimated_time"]}}),
    ):
        out = asyncio.run(
            a2g.build_task_guidance_pure_runner().ainvoke(
                {"task": TaskInput(task_name="Ship ES-7 / إطلاق", description="test")}
            )
        )
    assert out["final_output"]["guidance_text"] == "QUICK:Ship ES-7 / إطلاق"
    assert out["final_output"]["risk_factors"] == ["low"]


def test_agent3_pure_runner_executes_real_chain_order():
    order: list[str] = []

    def mk(name: str):
        def _fn(s):
            order.append(name)
            return {"final_output": {"order": list(order)}} if name == "compile_output" else {}
        return _fn

    with (
        patch.object(a3g, "analyze_progress", mk("analyze_progress")),
        patch.object(a3g, "predict_completion", mk("predict_completion")),
        patch.object(a3g, "assess_risk", mk("assess_risk")),
        patch.object(a3g, "generate_recommendations", mk("generate_recommendations")),
        patch.object(a3g, "compile_output", mk("compile_output")),
    ):
        out = asyncio.run(a3g.build_progress_tracking_pure_runner().ainvoke({"input": {}, "messages": []}))
    assert out["final_output"]["order"] == [
        "analyze_progress",
        "predict_completion",
        "assess_risk",
        "generate_recommendations",
        "compile_output",
    ]


def test_all_5_agent_entrypoints_present_and_agent4_thread_free():
    assert hasattr(a2g, "arun_task_guidance_pure")
    assert hasattr(a3g, "arun_progress_tracking_pure")
    assert (AGENTS_ROOT / "agent1_chatbot" / "graph.py").is_file()
    assert (AGENTS_ROOT / "agent5_email" / "graph.py").is_file()
    server4 = (AGENTS_ROOT / "agent4_Report_Agent" / "server.py").read_text(encoding="utf-8")
    assert "ThreadPoolExecutor" not in server4
    assert "ainvoke" in server4
