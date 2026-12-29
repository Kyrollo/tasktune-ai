from __future__ import annotations

from tasktune_shared.pure_state_runner import END as PURE_END, PureAsyncStateRunner

from .models import ChatbotRequest
from .nodes import generate_reply


def build_chatbot_pure_runner() -> PureAsyncStateRunner:
    """Build Chatbot workflow on PureAsyncStateRunner (zero langgraph; Cloudflare-safe)."""
    return (
        PureAsyncStateRunner()
        .add_node("generate_reply", generate_reply)
        .set_entry_point("generate_reply")
        .add_edge("generate_reply", PURE_END)
    )


def run_chatbot(request: ChatbotRequest) -> dict[str, str]:
    state = {"input": request}
    return generate_reply(state)


async def arun_chatbot(request: ChatbotRequest) -> dict[str, str]:
    """Async entrypoint wrapper for Cloudflare Python Workers (non-breaking)."""
    return run_chatbot(request)


async def arun_chatbot_pure(request: ChatbotRequest) -> dict[str, str]:
    """Async entrypoint using PureAsyncStateRunner (zero langgraph; exact return contract)."""
    result = await build_chatbot_pure_runner().ainvoke({"input": request})
    return {k: v for k, v in result.items() if k != "input"}
