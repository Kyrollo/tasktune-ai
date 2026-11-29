"""LangGraph node functions for the Task Guidance Agent.

Each function takes the full ``TaskGuidanceState`` and returns a partial
state update dict that LangGraph merges back into the state.
"""

from __future__ import annotations

import json
from typing import Any

from tasktune_shared import build_chat_llm, sanitize_untrusted_text

from .models import (
    DetailedGuidance,
    QuickGuidance,
    RiskAssessment,
    SuccessCriteria,
    TaskComplexityAnalysis,
)
from .prompts import (
    ANALYZE_TASK_PROMPT,
    DETAILED_GUIDANCE_PROMPT,
    QUICK_GUIDANCE_PROMPT,
    RISK_ASSESSMENT_PROMPT,
    SUCCESS_CRITERIA_PROMPT,
)
from .state import TaskGuidanceState
from usage_metadata import invoke_structured_with_usage

import os
MODEL_NAME = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")


def _get_agent_config(state: TaskGuidanceState) -> dict[str, Any]:
    task = state.get("task", {})
    config = task.get("agent_config", {})
    return config if isinstance(config, dict) else {}


def _get_llm(state: TaskGuidanceState, temperature: float = 0.4):
    config = _get_agent_config(state)
    return build_chat_llm(
        config,
        default_model=MODEL_NAME,
        default_temperature=temperature,
    )


def _invoke_prompt_structured(
    state: TaskGuidanceState,
    prompt_template: Any,
    schema: Any,
    variables: dict[str, Any],
    *,
    temperature: float = 0.4,
) -> tuple[Any, dict[str, int]]:
    llm = _get_llm(state, temperature=temperature)
    messages = prompt_template.format_messages(**variables)
    parsed, usage = invoke_structured_with_usage(llm, schema, messages)
    return parsed, usage or {}


def _task_vars(state: TaskGuidanceState) -> dict[str, Any]:
    """Extract sanitized prompt variables from state, serialising lists to JSON."""
    task = state["task"]
    return {
        "task_name": sanitize_untrusted_text(task.get("task_name", "Untitled Task"), 300),
        "description": sanitize_untrusted_text(task.get("description", "No description provided."), 4000),
        "subtasks": sanitize_untrusted_text(json.dumps(task.get("subtasks", []), indent=2), 4000),
        "definition_of_done": sanitize_untrusted_text(task.get("definition_of_done", "N/A"), 2000),
        "due_date": sanitize_untrusted_text(task.get("due_date", "N/A"), 64),
        "dependencies": sanitize_untrusted_text(json.dumps(task.get("dependencies", []), indent=2), 2000),
        "industry": sanitize_untrusted_text(task.get("industry", "General"), 200),
        "user_role": sanitize_untrusted_text(task.get("user_role", "Employee"), 64),
        "completion_percentage": task.get("completion_percentage", 0),
    }


# ── Node: Analyze Task ──────────────────────────────────────────────────

def analyze_task(state: TaskGuidanceState) -> dict[str, Any]:
    """Determine whether the task is simple or complex."""
    result, usage = _invoke_prompt_structured(
        state, ANALYZE_TASK_PROMPT, TaskComplexityAnalysis, _task_vars(state), temperature=0.2
    )
    return {
        "complexity": result.complexity.lower(),
        "token_usage": usage,
        "messages": [f"[analyze] complexity={result.complexity}: {result.reasoning}"],
    }



# ── Node: Quick Guidance (simple path) ──────────────────────────────────

def quick_guidance(state: TaskGuidanceState) -> dict[str, Any]:
    """Generate concise guidance for a simple task."""
    result, usage = _invoke_prompt_structured(
        state, QUICK_GUIDANCE_PROMPT, QuickGuidance, _task_vars(state), temperature=0.4
    )
    breakdown = [item.model_dump() for item in result.task_breakdown]
    return {
        "guidance_text": result.guidance_text,
        "token_usage": usage,
        "suggested_steps": result.suggested_steps,
        "task_breakdown": breakdown,
        "estimated_time": result.estimated_time,
        "resources": result.resources,
        "messages": [f"[quick_guidance] steps={len(result.suggested_steps)}, breakdown={len(breakdown)}"],
    }



# ── Node: Detailed Guidance (complex path) ──────────────────────────────

def detailed_guidance(state: TaskGuidanceState) -> dict[str, Any]:
    """Generate in-depth guidance for a complex task."""
    result, usage = _invoke_prompt_structured(
        state, DETAILED_GUIDANCE_PROMPT, DetailedGuidance, _task_vars(state), temperature=0.5
    )
    breakdown = [item.model_dump() for item in result.task_breakdown]
    return {
        "guidance_text": result.guidance_text,
        "token_usage": usage,
        "suggested_steps": result.suggested_steps,
        "task_breakdown": breakdown,
        "estimated_time": result.estimated_time,
        "resources": result.resources,
        "messages": [f"[detailed_guidance] steps={len(result.suggested_steps)}, breakdown={len(breakdown)}"],
    }



# ── Node: Risk Assessment ───────────────────────────────────────────────

def assess_risks(state: TaskGuidanceState) -> dict[str, Any]:
    """Identify risk factors and mitigation tips."""
    variables = _task_vars(state)
    variables["complexity"] = state.get("complexity", "unknown")
    result, usage = _invoke_prompt_structured(
        state, RISK_ASSESSMENT_PROMPT, RiskAssessment, variables, temperature=0.3
    )
    combined = [
        f"{risk} — Mitigation: {tip}"
        for risk, tip in zip(result.risk_factors, result.mitigation_tips)
    ]
    if len(result.risk_factors) > len(result.mitigation_tips):
        combined.extend(result.risk_factors[len(result.mitigation_tips):])

    return {
        "risk_factors": combined,
        "token_usage": usage,
        "messages": [f"[assess_risks] found {len(result.risk_factors)} risk(s)"],
    }



# ── Node: Success Criteria ───────────────────────────────────────────────

def define_success_criteria(state: TaskGuidanceState) -> dict[str, Any]:
    """Define what to deliver and how to know the work is done well."""
    variables = _task_vars(state)
    variables["complexity"] = state.get("complexity", "unknown")
    result, usage = _invoke_prompt_structured(
        state, SUCCESS_CRITERIA_PROMPT, SuccessCriteria, variables, temperature=0.3
    )
    return {
        "success_criteria": result.model_dump(),
        "token_usage": usage,
        "messages": [
            f"[success_criteria] deliverables={len(result.deliverables)}, "
            f"checks={len(result.completion_checklist)}"
        ],
    }



# ── Node: Compile Output ────────────────────────────────────────────────

def compile_output(state: TaskGuidanceState) -> dict[str, Any]:
    """Assemble the final JSON-ready output."""
    output = {
        "guidance_text": state.get("guidance_text", ""),
        "suggested_subtasks": state.get("suggested_steps", []),
        "task_breakdown": state.get("task_breakdown", []),
        "estimated_time": state.get("estimated_time", ""),
        "resources": state.get("resources", []),
        "risk_factors": state.get("risk_factors", []),
        "success_criteria": state.get("success_criteria", {}),
        "token_usage": state.get("token_usage") or None,
    }
    return {
        "final_output": output,
        "messages": ["[compile_output] done"],
    }
