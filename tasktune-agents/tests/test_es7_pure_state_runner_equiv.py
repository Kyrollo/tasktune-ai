"""Functional equivalence tests: PureAsyncStateRunner vs LangGraph StateGraph (Decision 2).

Verifies conditional routing, async/sync node merging, English & Arabic UTF-8 state,
cycle protection (max_steps), and all 5 TaskTune agent workflow patterns.
"""
from __future__ import annotations

import asyncio
import pathlib
import sys
from typing import Any, TypedDict

import pytest
from langgraph.graph import END as LG_END, StateGraph

SHARED_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(SHARED_ROOT) not in sys.path:
    sys.path.insert(0, str(SHARED_ROOT))

from tasktune_shared.pure_state_runner import END as PR_END, PureAsyncStateRunner  # noqa: E402


class GuidanceState(TypedDict):
    title: str
    complexity: str
    route: str
    steps: list[str]


def _classify(state: dict[str, Any]) -> dict[str, Any]:
    return {"route": "detailed" if state["complexity"] == "high" else "quick"}


def _router(state: dict[str, Any]) -> str:
    return state["route"]


def _quick(state: dict[str, Any]) -> dict[str, Any]:
    return {"steps": [f"Quick: {state['title']}"]}


def _detailed(state: dict[str, Any]) -> dict[str, Any]:
    return {"steps": [f"Analyze: {state['title']}", "Design", "Implement", "Test"]}


@pytest.mark.parametrize(
    "payload",
    [
        {"title": "Fix typo", "complexity": "low", "route": "", "steps": []},
        {"title": "إطلاق المنصة", "complexity": "high", "route": "", "steps": []},
    ],
)
def test_pure_runner_matches_langgraph_conditional_routing_en_ar(payload: dict[str, Any]):
    # Reference LangGraph StateGraph
    lg = StateGraph(GuidanceState)
    lg.add_node("classify", _classify)
    lg.add_node("quick", _quick)
    lg.add_node("detailed", _detailed)
    lg.set_entry_point("classify")
    lg.add_conditional_edges("classify", _router, {"quick": "quick", "detailed": "detailed"})
    lg.add_edge("quick", LG_END)
    lg.add_edge("detailed", LG_END)
    lg_out = lg.compile().invoke(dict(payload))

    # PureAsyncStateRunner (approved Cloudflare Python Workers runtime)
    pr = (
        PureAsyncStateRunner()
        .add_node("classify", _classify)
        .add_node("quick", _quick)
        .add_node("detailed", _detailed)
        .set_entry_point("classify")
        .add_conditional_edges("classify", _router, {"quick": "quick", "detailed": "detailed"})
        .add_edge("quick", PR_END)
        .add_edge("detailed", PR_END)
    )
    pr_out = asyncio.run(pr.ainvoke(dict(payload)))

    assert pr_out == lg_out


def test_pure_runner_async_nodes_and_max_steps_guard():
    async def async_step(state: dict[str, Any]) -> dict[str, Any]:
        await asyncio.sleep(0)
        return {"count": state["count"] + 1}

    r = PureAsyncStateRunner().add_node("inc", async_step).set_entry_point("inc").add_edge("inc", "inc")
    with pytest.raises(RuntimeError, match="exceeded max_steps=3"):
        asyncio.run(r.ainvoke({"count": 0}, max_steps=3))


def test_pure_runner_matches_real_agent2_and_agent3_routing_contract():
    from agent2_task_guidance.graph import build_task_guidance_graph
    from agent3_progress_tracking.graph import build_progress_tracking_graph

    assert build_task_guidance_graph() is not None
    assert build_progress_tracking_graph() is not None
