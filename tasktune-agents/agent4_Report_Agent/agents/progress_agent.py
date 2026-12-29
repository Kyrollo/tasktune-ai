from tasktune_shared.pure_state_runner import END as PURE_END, PureAsyncStateRunner

from agent4_Report_Agent.models.state import ProgressReportState
from agent4_Report_Agent.agents.nodes.fetch_data import fetch_data
from agent4_Report_Agent.agents.nodes.validate import validate_data, should_continue
from agent4_Report_Agent.agents.nodes.analyze import analyze_with_ai
from agent4_Report_Agent.agents.nodes.build_report import build_report


async def log_error(state: ProgressReportState) -> ProgressReportState:
    return state


def build_progress_agent_pure_runner() -> PureAsyncStateRunner:
    """Build Report Agent workflow on PureAsyncStateRunner (zero langgraph; Cloudflare-safe)."""
    return (
        PureAsyncStateRunner()
        .add_node("fetch_data", fetch_data)
        .add_node("validate_data", validate_data)
        .add_node("analyze_with_ai", analyze_with_ai)
        .add_node("build_report", build_report)
        .add_node("log_error", log_error)
        .set_entry_point("fetch_data")
        .add_edge("fetch_data", "validate_data")
        .add_conditional_edges(
            "validate_data",
            should_continue,
            {
                "analyze_with_ai": "analyze_with_ai",
                "log_error": "log_error",
            },
        )
        .add_edge("analyze_with_ai", "build_report")
        .add_edge("build_report", PURE_END)
        .add_edge("log_error", PURE_END)
    )


async def arun_progress_agent_pure(initial_state: ProgressReportState) -> ProgressReportState:
    """Async entrypoint using PureAsyncStateRunner (zero langgraph)."""
    return await build_progress_agent_pure_runner().ainvoke(initial_state)


def build_progress_agent():
    """Construct and compile Report Agent LangGraph (CPython backward-compat)."""
    from langgraph.graph import StateGraph, END

    graph = StateGraph(ProgressReportState)

    graph.add_node("fetch_data", fetch_data)
    graph.add_node("validate_data", validate_data)
    graph.add_node("analyze_with_ai", analyze_with_ai)
    graph.add_node("build_report", build_report)
    graph.add_node("log_error", log_error)

    graph.set_entry_point("fetch_data")
    graph.add_edge("fetch_data", "validate_data")
    graph.add_conditional_edges(
        "validate_data",
        should_continue,
        {
            "analyze_with_ai": "analyze_with_ai",
            "log_error": "log_error",
        },
    )
    graph.add_edge("analyze_with_ai", "build_report")
    graph.add_edge("build_report", END)
    graph.add_edge("log_error", END)

    return graph.compile()
