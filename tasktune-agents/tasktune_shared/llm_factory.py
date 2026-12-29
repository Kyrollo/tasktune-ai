"""Unified LLM provider factory supporting Groq, OpenAI, Anthropic, Gemini, Mistral, OpenRouter, Together, DeepSeek, Azure OpenAI, Ollama, and any custom OpenAI-compatible provider."""

from __future__ import annotations

import os
from typing import Any, Mapping

from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from tasktune_shared.provider_egress import (
    build_safe_httpx_client,
    build_workers_safe_async_httpx_client,
    get_shared_safe_httpx_client,
    is_workers_runtime,
    validate_workers_egress_url,
)


class AgentConfigurationError(RuntimeError):
    """Raised when provider credentials or configuration are missing or invalid."""


OPENAI_COMPATIBLE_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "mistral": "https://api.mistral.ai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "together": "https://api.together.xyz/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "ollama": "http://localhost:11434/v1",
}

SUPPORTED_PROVIDERS: set[str] = {
    "groq",
    "openai",
    "anthropic",
    "gemini",
    "mistral",
    "openrouter",
    "together",
    "deepseek",
    "azure_openai",
    "ollama",
    "custom",
}


class AnthropicMessagesChatModel(BaseChatModel):
    """Direct Anthropic /v1/messages adapter using httpx so no extra SDK dependency is required."""

    model: str
    api_key: str
    base_url: str = "https://api.anthropic.com/v1"
    temperature: float = 0.2
    max_tokens: int = 1024

    @property
    def _llm_type(self) -> str:
        return "anthropic-messages"

    def _build_anthropic_request(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
    ) -> tuple[str, dict[str, str], dict[str, Any]]:
        system_parts: list[str] = []
        formatted_messages: list[dict[str, str]] = []
        for msg in messages:
            role = getattr(msg, "type", "human")
            text = msg.content if isinstance(msg.content, str) else str(msg.content)
            if role == "system":
                system_parts.append(text)
            elif role in ("ai", "assistant"):
                formatted_messages.append({"role": "assistant", "content": text})
            else:
                formatted_messages.append({"role": "user", "content": text})

        if not formatted_messages:
            formatted_messages.append({"role": "user", "content": "Respond cleanly."})

        endpoint = f"{self.base_url.rstrip('/')}/messages"
        payload: dict[str, Any] = {
            "model": self.model,
            "max_tokens": int(self.max_tokens or 1024),
            "temperature": float(self.temperature),
            "messages": formatted_messages,
        }
        if system_parts:
            payload["system"] = "\n\n".join(system_parts)
        if stop:
            payload["stop_sequences"] = stop
        headers = {
            "x-api-key": self.api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        }
        return endpoint, headers, payload

    def _parse_anthropic_response(self, data: Mapping[str, Any]) -> ChatResult:
        blocks = data.get("content") or []
        text_chunks = [b.get("text", "") for b in blocks if isinstance(b, Mapping) and b.get("type") == "text"]
        content = "\n".join(chunk for chunk in text_chunks if chunk).strip()

        usage_raw = data.get("usage")
        usage_metadata: dict[str, int] | None = None
        if isinstance(usage_raw, Mapping) and (
            usage_raw.get("input_tokens") is not None or usage_raw.get("output_tokens") is not None
        ):
            in_tok = int(usage_raw.get("input_tokens") or 0)
            out_tok = int(usage_raw.get("output_tokens") or 0)
            usage_metadata = {
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "total_tokens": in_tok + out_tok,
            }

        ai_msg = AIMessage(
            content=content,
            usage_metadata=usage_metadata,
            response_metadata={"provider": "anthropic", "model": self.model},
        )
        return ChatResult(generations=[ChatGeneration(message=ai_msg)])

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        endpoint, headers, payload = self._build_anthropic_request(messages, stop)
        with build_safe_httpx_client() as client:
            resp = client.post(endpoint, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        return self._parse_anthropic_response(data)

    async def _agenerate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        endpoint, headers, payload = self._build_anthropic_request(messages, stop)
        if is_workers_runtime():
            validate_workers_egress_url(endpoint)
            client = build_workers_safe_async_httpx_client()
        else:
            client = build_safe_httpx_client(asynchronous=True)
        async with client:
            resp = await client.post(endpoint, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        return self._parse_anthropic_response(data)


def _as_dict(agent_config: Any) -> Mapping[str, Any]:
    if agent_config is None:
        return {}
    if isinstance(agent_config, Mapping):
        return agent_config
    if hasattr(agent_config, "model_dump"):
        return agent_config.model_dump()
    if hasattr(agent_config, "__dict__"):
        return vars(agent_config)
    return {}


def build_chat_llm(
    agent_config: Any = None,
    *,
    default_model: str | None = None,
    default_temperature: float = 0.2,
    default_max_tokens: int | None = None,
):
    """Construct a LangChain chat model for any configured provider without silent fallbacks."""
    cfg = _as_dict(agent_config)
    provider = str(cfg.get("provider") or os.getenv("TASKTUNE_DEFAULT_PROVIDER") or "groq").strip().lower()
    if provider not in SUPPORTED_PROVIDERS:
        raise AgentConfigurationError(f"Unsupported LLM provider '{provider}'.")

    model = str(cfg.get("model") or default_model or os.getenv("GROQ_MODEL") or "openai/gpt-oss-120b").strip()
    temperature = cfg.get("temperature")
    if temperature is None:
        temperature = default_temperature
    max_tokens = cfg.get("max_tokens") or default_max_tokens
    provider_base_url = str(cfg.get("provider_base_url") or "").strip().rstrip("/") or None
    api_key = cfg.get("api_key")

    if provider == "groq":
        resolved_key = str(api_key or os.getenv("GROQ_API_KEY") or "").strip()
        if not resolved_key:
            raise AgentConfigurationError(
                "No Groq API key is configured. Enter your Groq API key in AI Control Panel or GROQ_API_KEY."
            )
        from langchain_groq import ChatGroq

        kwargs: dict[str, Any] = {
            "model": model,
            "api_key": resolved_key,
            "temperature": float(temperature),
        }
        if max_tokens:
            kwargs["max_tokens"] = int(max_tokens)
        return ChatGroq(**kwargs)

    if provider == "anthropic":
        resolved_ant_key = str(api_key or os.getenv("ANTHROPIC_API_KEY") or "").strip()
        if not resolved_ant_key:
            raise AgentConfigurationError("No Anthropic API key is configured for this agent.")
        ant_base_url = provider_base_url or "https://api.anthropic.com/v1"
        if is_workers_runtime():
            validate_workers_egress_url(ant_base_url)
        return AnthropicMessagesChatModel(
            model=model,
            api_key=resolved_ant_key,
            base_url=ant_base_url,
            temperature=float(temperature),
            max_tokens=int(max_tokens or 1200),
        )

    # All remaining providers speak OpenAI Chat Completions API cleanly
    env_key_map = {
        "openai": "OPENAI_API_KEY",
        "gemini": "GEMINI_API_KEY",
        "mistral": "MISTRAL_API_KEY",
        "openrouter": "OPENROUTER_API_KEY",
        "together": "TOGETHER_API_KEY",
        "deepseek": "DEEPSEEK_API_KEY",
        "azure_openai": "AZURE_OPENAI_API_KEY",
        "ollama": "OLLAMA_API_KEY",
        "custom": "CUSTOM_LLM_API_KEY",
    }
    resolved_key = str(api_key or os.getenv(env_key_map.get(provider, "OPENAI_API_KEY")) or "").strip()
    if provider == "ollama" and not resolved_key:
        resolved_key = "ollama"
    if not resolved_key:
        raise AgentConfigurationError(
            f"No API key is configured for provider '{provider}'. Configure it in AI Control Panel."
        )

    base_url = provider_base_url or OPENAI_COMPATIBLE_BASE_URLS.get(provider)
    if provider in ("custom", "azure_openai") and not base_url:
        raise AgentConfigurationError(f"Provider '{provider}' requires a provider_base_url.")

    try:
        from langchain_openai import ChatOpenAI
    except ImportError as exc:  # pragma: no cover
        raise AgentConfigurationError("langchain-openai package is required for OpenAI-compatible providers.") from exc

    is_reasoning_model = provider == "openai" and model.lower().startswith(("o1", "o3", "o4", "gpt-5"))
    kwargs = {
        "model": model,
        "api_key": resolved_key,
    }
    if base_url:
        kwargs["base_url"] = base_url
    if not is_reasoning_model:
        kwargs["temperature"] = float(temperature)
    if max_tokens:
        kwargs["max_completion_tokens" if is_reasoning_model else "max_tokens"] = int(max_tokens)
    if provider == "azure_openai":
        kwargs["default_headers"] = {"api-key": resolved_key}

    # The endpoint can be tenant-configured. On CPython, pin DNS answers at socket
    # connect time to prevent rebinding. On Cloudflare Python Workers (Pyodide),
    # threads and raw TCP socket backends are unavailable, so use the thread-free
    # URL/IP SSRF guard and cookie-free async transport.
    if is_workers_runtime():
        validate_workers_egress_url(base_url or "https://api.openai.com/v1")
        kwargs["http_async_client"] = build_workers_safe_async_httpx_client()
    else:
        kwargs["http_client"] = get_shared_safe_httpx_client()
        kwargs["http_async_client"] = get_shared_safe_httpx_client(asynchronous=True)

    return ChatOpenAI(**kwargs)
