"""Provider-reported token usage helpers for LangChain message responses."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from typing import Any


def extract_token_usage(raw_message: Any) -> dict[str, int] | None:
    """Extract actual provider usage; return None when the provider omitted it."""
    if raw_message is None:
        return None
    usage = getattr(raw_message, "usage_metadata", None)
    if not isinstance(usage, Mapping):
        metadata = getattr(raw_message, "response_metadata", None)
        if isinstance(metadata, Mapping):
            usage = metadata.get("token_usage") or metadata.get("usage")
    if not isinstance(usage, Mapping):
        return None

    def valid_count(value: Any) -> int | None:
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            return None
        return value

    input_tokens = valid_count(usage.get("input_tokens", usage.get("prompt_tokens")))
    output_tokens = valid_count(usage.get("output_tokens", usage.get("completion_tokens")))
    total_tokens = valid_count(usage.get("total_tokens"))
    if input_tokens is None or output_tokens is None:
        return None
    if total_tokens is None:
        total_tokens = input_tokens + output_tokens
    return {
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
    }


def merge_token_usage(
    current: Mapping[str, int] | None,
    incoming: Mapping[str, int] | None,
) -> dict[str, int]:
    """Sum token counts from multiple LLM calls."""
    if not current and not incoming:
        return {}
    current = current or {}
    incoming = incoming or {}
    keys = ("input_tokens", "output_tokens", "total_tokens")
    return {key: int(current.get(key, 0)) + int(incoming.get(key, 0)) for key in keys}


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extract a JSON object from LLM output, stripping <think> blocks and markdown fences."""
    cleaned = re.sub(r"<think>.*?</think>", "", str(raw_text or ""), flags=re.DOTALL | re.IGNORECASE).strip()
    fence_match = re.search(r"```(?:json)?\s*(.*?)```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        parsed = json.loads(cleaned[start : end + 1])
        if isinstance(parsed, dict):
            return parsed

    raise ValueError("LLM response did not contain a valid JSON object.")


def sanitize_upstream_error(exc: Exception) -> str:
    """Redact potential API key substrings from upstream error messages across all 11 providers."""
    text = str(exc)
    text = re.sub(
        r"\b(gsk_[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|sk-or-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,})\b",
        "[REDACTED_KEY]",
        text,
    )
    text = re.sub(r"(?i)\bBearer\s+[A-Za-z0-9._\-]{8,}", "Bearer [REDACTED_KEY]", text)
    text = " ".join(text.split())
    return text[:300] if len(text) > 300 else text


def invoke_structured_with_usage(llm: Any, schema: Any, prompt: Any) -> tuple[Any, dict[str, int] | None]:
    """Invoke structured output with automatic JSON-mode fallback on tool-calling/parsing failure."""
    try:
        response = llm.with_structured_output(schema, include_raw=True).invoke(prompt)
        if isinstance(response, Mapping) and response.get("parsed") is not None:
            return response["parsed"], extract_token_usage(response.get("raw"))
        error = response.get("parsing_error") if isinstance(response, Mapping) else None
        if error is not None:
            raise error
    except Exception:
        # Fallback for providers/models that fail strict tool calling (e.g., Groq tool_use_failed or reasoning tags)
        schema_json = json.dumps(schema.model_json_schema(), ensure_ascii=False)
        instruction = (
            f"\n\nRespond ONLY with a valid JSON object strictly matching this JSON schema:\n{schema_json}"
        )
        if isinstance(prompt, list):
            from langchain_core.messages import HumanMessage

            fallback_prompt = [*prompt, HumanMessage(content=instruction)]
        else:
            fallback_prompt = f"{prompt}{instruction}"

        raw_msg = llm.invoke(fallback_prompt)
        data = extract_json_object(str(getattr(raw_msg, "content", raw_msg)))
        parsed = schema.model_validate(data)
        return parsed, extract_token_usage(raw_msg)

    raise ValueError("Structured LLM response could not be parsed.")


async def ainvoke_structured_with_usage(llm: Any, schema: Any, prompt: Any) -> tuple[Any, dict[str, int] | None]:
    """Async counterpart for Cloudflare Python Workers (avoids blocking threads in async routes)."""
    try:
        response = await llm.with_structured_output(schema, include_raw=True).ainvoke(prompt)
        if isinstance(response, Mapping) and response.get("parsed") is not None:
            return response["parsed"], extract_token_usage(response.get("raw"))
        error = response.get("parsing_error") if isinstance(response, Mapping) else None
        if error is not None:
            raise error
    except Exception:
        schema_json = json.dumps(schema.model_json_schema(), ensure_ascii=False)
        instruction = (
            f"\n\nRespond ONLY with a valid JSON object strictly matching this JSON schema:\n{schema_json}"
        )
        if isinstance(prompt, list):
            from langchain_core.messages import HumanMessage

            fallback_prompt = [*prompt, HumanMessage(content=instruction)]
        else:
            fallback_prompt = f"{prompt}{instruction}"

        raw_msg = await llm.ainvoke(fallback_prompt)
        data = extract_json_object(str(getattr(raw_msg, "content", raw_msg)))
        parsed = schema.model_validate(data)
        return parsed, extract_token_usage(raw_msg)

    raise ValueError("Structured LLM response could not be parsed.")
