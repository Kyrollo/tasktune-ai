from __future__ import annotations

from tasktune_shared.pure_state_runner import END as PURE_END, PureAsyncStateRunner

from .models import EmailRecommendationRequest
from .nodes import generate_recommendation


def build_email_pure_runner() -> PureAsyncStateRunner:
    """Build Email Recommendation workflow on PureAsyncStateRunner (zero langgraph; Cloudflare-safe)."""
    return (
        PureAsyncStateRunner()
        .add_node("generate_recommendation", generate_recommendation)
        .set_entry_point("generate_recommendation")
        .add_edge("generate_recommendation", PURE_END)
    )


def run_email_recommendation(request: EmailRecommendationRequest) -> dict:
    state = {"input": request}
    return generate_recommendation(state)


async def arun_email_recommendation(request: EmailRecommendationRequest) -> dict:
    """Async entrypoint wrapper for Cloudflare Python Workers (non-breaking)."""
    return run_email_recommendation(request)


async def arun_email_recommendation_pure(request: EmailRecommendationRequest) -> dict:
    """Async entrypoint using PureAsyncStateRunner (zero langgraph; exact return contract)."""
    result = await build_email_pure_runner().ainvoke({"input": request})
    return {k: v for k, v in result.items() if k != "input"}
