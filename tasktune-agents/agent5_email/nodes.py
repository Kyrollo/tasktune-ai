"""Node functions for Agent 5 email recommendations."""

from __future__ import annotations

import os

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from tasktune_shared import UNTRUSTED_DATA_POLICY, build_chat_llm, wrap_untrusted
from usage_metadata import invoke_structured_with_usage

from .state import EmailRecommendationState

MODEL_NAME = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")


class EmailRecommendationResult(BaseModel):
    subject: str
    body: str
    cc: list[str] = Field(default_factory=list)
    send_to: list[str] = Field(default_factory=list)
    rationale: str = ""


def _get_llm(request):
    config = request.agent_config if isinstance(request.agent_config, dict) else {}
    return build_chat_llm(
        config,
        default_model=MODEL_NAME,
        default_temperature=0.3,
    )


def generate_recommendation(state: EmailRecommendationState) -> dict:
    request = state["input"]
    recipients = [recipient.model_dump() for recipient in request.recipients]
    template = request.template.model_dump() if request.template else None

    system_prompt = (
        "You are TaskTune Agent 5, an internal email recommendation assistant.\n"
        f"{UNTRUSTED_DATA_POLICY}\n"
        "Create professional internal communications using ONLY the provided recipients and template context.\n"
        "Return only structured data."
    )
    user_prompt = (
        f"Recipient type: {request.recipient_type}\n"
        f"Communication type: {request.communication_type}\n\n"
        f"{wrap_untrusted('sender', request.sender.model_dump())}\n\n"
        f"{wrap_untrusted('recipients', recipients)}\n\n"
        f"{wrap_untrusted('template', template)}\n\n"
        f"{wrap_untrusted('current_subject', request.current_subject, max_len=500)}\n\n"
        f"{wrap_untrusted('current_body', request.current_body, max_len=6000)}\n\n"
        f"{wrap_untrusted('instructions', request.prompt, max_len=4000)}\n\n"
        "Return subject, body, cc, send_to, and a short rationale."
    )

    result, token_usage = invoke_structured_with_usage(_get_llm(request), EmailRecommendationResult, [
        SystemMessage(content=system_prompt),
        HumanMessage(content=user_prompt),
    ])

    send_to = result.send_to or [recipient.email for recipient in request.recipients if recipient.email]
    cc = [email for email in result.cc if email and email not in send_to]

    return {
        "subject": result.subject.strip(),
        "body": result.body.strip(),
        "cc": cc,
        "send_to": send_to,
        "rationale": result.rationale.strip(),
        "token_usage": token_usage,
    }
