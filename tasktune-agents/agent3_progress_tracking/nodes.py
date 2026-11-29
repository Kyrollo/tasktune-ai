"""LangGraph node functions for the Progress Tracking Agent."""

from __future__ import annotations

import json
import logging
from typing import Any

from tasktune_shared import build_chat_llm, sanitize_untrusted_text
from usage_metadata import extract_json_object, extract_token_usage, merge_token_usage

from .prompts import (
    ANALYZE_PROGRESS_PROMPT,
    PREDICT_COMPLETION_PROMPT,
    RECOMMENDATIONS_PROMPT,
    RISK_ASSESSMENT_PROMPT,
)
from .state import ProgressTrackingState

logger = logging.getLogger(__name__)

import os
MODEL_NAME = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")


def _get_agent_config(state: ProgressTrackingState) -> dict[str, Any]:
    config = state.get("input", {}).get("agent_config", {})
    return config if isinstance(config, dict) else {}


def _get_llm(state: ProgressTrackingState, temperature: float = 0.2):
    config = _get_agent_config(state)
    return build_chat_llm(
        config,
        default_model=MODEL_NAME,
        default_temperature=temperature,
    )


def _parse_json_response(text: str) -> dict[str, Any]:
    return extract_json_object(text)


def _input_vars(state: ProgressTrackingState) -> dict[str, str]:
    inp = state.get("input", {})
    return {
        "task_id": sanitize_untrusted_text(inp.get("task_id", "N/A"), 64),
        "task_title": sanitize_untrusted_text(inp.get("task_title", ""), 300),
        "task_description": sanitize_untrusted_text(inp.get("task_description", ""), 4000),
        "current_completion_percentage": str(inp.get("current_completion_percentage", 0)),
        "start_date": sanitize_untrusted_text(inp.get("start_date", "N/A"), 64),
        "due_date": sanitize_untrusted_text(inp.get("due_date", "N/A"), 64),
        "progress_updates": sanitize_untrusted_text(
            json.dumps(inp.get("progress_updates", []), ensure_ascii=False, indent=2),
            6000,
        ),
        "current_blockers": sanitize_untrusted_text(", ".join(inp.get("current_blockers", [])) or "None", 2000),
        "user_performance_history": sanitize_untrusted_text(
            json.dumps(inp.get("user_performance_history", []), ensure_ascii=False, indent=2),
            4000,
        ),
    }


def analyze_progress(state: ProgressTrackingState) -> dict:
    llm = _get_llm(state, temperature=0.2)
    chain = ANALYZE_PROGRESS_PROMPT | llm
    response = chain.invoke(_input_vars(state))
    token_usage = extract_token_usage(response) or {}

    result = _parse_json_response(str(response.content))
    summary = result.get("progress_summary", "At risk")
    reason = result.get("reason", "")
    if summary not in {"On track", "At risk", "Delayed"}:
        summary = "At risk"

    return {
        "token_usage": token_usage,
        "progress_summary": summary,
        "messages": [f"[analyze_progress] Summary: {summary} — {reason}"],
    }


def predict_completion(state: ProgressTrackingState) -> dict:
    llm = _get_llm(state, temperature=0.3)
    variables = {
        **_input_vars(state),
        "progress_summary": state.get("progress_summary", "Unknown"),
    }
    chain = PREDICT_COMPLETION_PROMPT | llm
    response = chain.invoke(variables)
    token_usage = merge_token_usage(state.get("token_usage"), extract_token_usage(response))

    result = _parse_json_response(str(response.content))
    prediction = result.get("completion_prediction")
    reasoning = result.get("reasoning", "")
    if prediction and str(prediction).lower() in {"null", "none", "n/a", ""}:
        prediction = None

    return {
        "token_usage": token_usage,
        "completion_prediction": prediction,
        "messages": [f"[predict_completion] Prediction: {prediction} — {reasoning}"],
    }


def assess_risk(state: ProgressTrackingState) -> dict:
    llm = _get_llm(state, temperature=0.3)
    variables = {
        **_input_vars(state),
        "progress_summary": state.get("progress_summary", "Unknown"),
        "completion_prediction": state.get("completion_prediction") or "N/A",
    }
    chain = RISK_ASSESSMENT_PROMPT | llm
    response = chain.invoke(variables)
    token_usage = merge_token_usage(state.get("token_usage"), extract_token_usage(response))

    result = _parse_json_response(str(response.content))
    risk_level = str(result.get("risk_level", "medium")).lower()
    blockers_analysis = result.get("blockers_analysis", "No blocker analysis generated.")
    risk_factors = result.get("risk_factors", [])
    if risk_level not in {"low", "medium", "high"}:
        risk_level = "medium"

    return {
        "token_usage": token_usage,
        "risk_level": risk_level,
        "blockers_analysis": blockers_analysis,
        "messages": [f"[assess_risk] Risk: {risk_level} | Factors: {risk_factors}"],
    }


def generate_recommendations(state: ProgressTrackingState) -> dict:
    llm = _get_llm(state, temperature=0.4)
    variables = {
        **_input_vars(state),
        "progress_summary": state.get("progress_summary", "Unknown"),
        "completion_prediction": state.get("completion_prediction") or "N/A",
        "risk_level": state.get("risk_level", "medium"),
        "blockers_analysis": state.get("blockers_analysis", ""),
    }
    chain = RECOMMENDATIONS_PROMPT | llm
    response = chain.invoke(variables)
    token_usage = merge_token_usage(state.get("token_usage"), extract_token_usage(response))

    result = _parse_json_response(str(response.content))
    recommendations = result.get("recommendations", [])
    if not isinstance(recommendations, list):
        recommendations = [str(recommendations)]
    if not recommendations:
        recommendations = ["Review current blockers and escalate if needed."]

    return {
        "token_usage": token_usage,
        "recommendations": recommendations,
        "messages": [f"[generate_recommendations] {len(recommendations)} recommendation(s) generated"],
    }


def compile_output(state: ProgressTrackingState) -> dict:
    summary = state.get("progress_summary", "At risk")
    valid_summaries = {"On track", "At risk", "Delayed"}
    if summary not in valid_summaries:
        summary = "At risk"

    risk = str(state.get("risk_level", "medium")).strip().lower()
    if risk not in {"low", "medium", "high"}:
        risk = "medium"

    final: dict[str, Any] = {
        "progress_summary": summary,
        "completion_prediction": state.get("completion_prediction"),
        "blockers_analysis": state.get("blockers_analysis", ""),
        "recommendations": state.get("recommendations", []),
        "risk_level": risk,
        "token_usage": state.get("token_usage") or None,
    }

    return {
        "final_output": final,
        "messages": ["[compile_output] Final output assembled."],
    }
