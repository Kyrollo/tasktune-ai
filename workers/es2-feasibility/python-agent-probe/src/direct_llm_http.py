"""Zero-bloat direct httpx LLM client for Cloudflare Python Workers (slim bundle).

Supports all 11 TaskTune external LLM providers without `openai`, `langchain`,
`langchain-openai`, `langchain-groq`, or `sqlalchemy` (avoiding Cloudflare API
error 10021: multipart message too large).
"""
from __future__ import annotations

import asyncio
import ipaddress
import json
import re
from dataclasses import dataclass, field
from typing import Any, AsyncIterator
from urllib.parse import urlparse

import httpx

SUPPORTED_PROVIDERS = (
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
)

DEFAULT_BASE_URLS: dict[str, str] = {
    "groq": "https://api.groq.com/openai/v1",
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
    "mistral": "https://api.mistral.ai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "together": "https://api.together.xyz/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "azure_openai": "",  # tenant-specific https://<resource>.openai.azure.com
    "ollama": "http://localhost:11434/v1",  # blocked on Cloudflare edge unless tunneled over HTTPS
    "custom": "",  # tenant-specific OpenAI-compatible base URL
}

# Approximate per-1M token USD reference rates (for cost metadata estimation only; tenant-billed)
REF_PRICING_PER_1M: dict[str, tuple[float, float]] = {
    "groq": (0.05, 0.08),
    "openai": (0.15, 0.60),
    "anthropic": (3.00, 15.00),
    "gemini": (0.10, 0.40),
    "mistral": (0.20, 0.60),
    "openrouter": (0.20, 0.60),
    "together": (0.20, 0.60),
    "deepseek": (0.14, 0.28),
    "azure_openai": (0.15, 0.60),
    "ollama": (0.0, 0.0),
    "custom": (0.0, 0.0),
}

_REDACT_PATTERNS = (
    re.compile(r"Bearer\s+[A-Za-z0-9._\-+/=]{8,}", re.IGNORECASE),
    re.compile(r"\b(gsk_[A-Za-z0-9_\-]{8,})\b"),
    re.compile(r"\b(sk-ant-[A-Za-z0-9_\-]{8,})\b"),
    re.compile(r"\b(sk-or-[A-Za-z0-9_\-]{8,})\b"),
    re.compile(r"\b(sk-[A-Za-z0-9_\-]{8,})\b"),
    re.compile(r"\b(AIza[A-Za-z0-9_\-]{12,})\b"),
)


def redact_secrets(text: str, explicit_key: str | None = None) -> str:
    """Redact API keys and bearer tokens from logs and upstream error strings."""
    out = text or ""
    if explicit_key and len(explicit_key) >= 6:
        out = out.replace(explicit_key, "[REDACTED]")
    for pat in _REDACT_PATTERNS:
        out = pat.sub("[REDACTED]", out)
    return out


def validate_workers_egress_url(url: str) -> None:
    """Reject non-HTTPS, loopback, private LAN, and cloud-metadata hosts on Workers edge."""
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError(f"Blocked non-HTTPS URL on Cloudflare Workers edge: {parsed.scheme!r}")
    host = (parsed.hostname or "").strip().lower()
    if not host or host in {"localhost", "::1"} or host.endswith(".local"):
        raise ValueError(f"Blocked loopback/local host on Cloudflare Workers edge: {host!r}")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_unspecified:
            raise ValueError(f"Blocked private/reserved IP on Cloudflare Workers edge: {host!r}")
    except ValueError as exc:
        if "Blocked private" in str(exc):
            raise
        # Hostname (not an IP literal) — allowed.


@dataclass
class LLMConfig:
    provider: str
    model: str
    api_key: str
    base_url: str | None = None
    api_version: str = "2024-10-21"
    timeout_seconds: float = 30.0
    max_retries: int = 2
    enforce_workers_egress: bool = True


@dataclass
class LLMResult:
    provider: str
    model: str
    content: str
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_cost_usd: float = 0.0
    streamed: bool = False
    raw_meta: dict[str, Any] = field(default_factory=dict)


def estimate_cost_usd(provider: str, input_tokens: int, output_tokens: int) -> float:
    in_rate, out_rate = REF_PRICING_PER_1M.get(provider, (0.0, 0.0))
    return round((input_tokens / 1_000_000.0) * in_rate + (output_tokens / 1_000_000.0) * out_rate, 8)


def build_provider_request(
    cfg: LLMConfig,
    messages: list[dict[str, str]],
    *,
    stream: bool = False,
) -> tuple[str, dict[str, str], dict[str, Any]]:
    provider = cfg.provider.strip().lower()
    if provider not in SUPPORTED_PROVIDERS:
        raise ValueError(f"Unsupported provider: {provider!r}")

    base = (cfg.base_url or DEFAULT_BASE_URLS[provider]).rstrip("/")
    if not base:
        raise ValueError(f"base_url is required for provider {provider!r}")

    if provider == "anthropic":
        url = f"{base}/messages"
        headers = {
            "x-api-key": cfg.api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        }
        system_parts = [m["content"] for m in messages if m["role"] == "system"]
        chat_msgs = [{"role": m["role"], "content": m["content"]} for m in messages if m["role"] != "system"]
        payload: dict[str, Any] = {
            "model": cfg.model,
            "max_tokens": 1024,
            "messages": chat_msgs,
            "stream": stream,
        }
        if system_parts:
            payload["system"] = "\n".join(system_parts)
    elif provider == "gemini":
        action = "streamGenerateContent?alt=sse" if stream else "generateContent"
        url = f"{base}/models/{cfg.model}:{action}"
        headers = {
            "x-goog-api-key": cfg.api_key,
            "content-type": "application/json",
        }
        contents = []
        system_parts = []
        for m in messages:
            if m["role"] == "system":
                system_parts.append(m["content"])
            else:
                role = "model" if m["role"] == "assistant" else "user"
                contents.append({"role": role, "parts": [{"text": m["content"]}]})
        payload = {"contents": contents}
        if system_parts:
            payload["systemInstruction"] = {"parts": [{"text": "\n".join(system_parts)}]}
    elif provider == "azure_openai":
        url = f"{base}/openai/deployments/{cfg.model}/chat/completions?api-version={cfg.api_version}"
        headers = {
            "api-key": cfg.api_key,
            "content-type": "application/json",
        }
        payload = {"messages": messages, "stream": stream}
        if stream:
            payload["stream_options"] = {"include_usage": True}
    else:
        # OpenAI-compatible: groq, openai, mistral, openrouter, together, deepseek, ollama, custom
        url = f"{base}/chat/completions"
        headers = {
            "authorization": f"Bearer {cfg.api_key}" if cfg.api_key else "",
            "content-type": "application/json",
        }
        if not headers["authorization"]:
            del headers["authorization"]
        payload = {"model": cfg.model, "messages": messages, "stream": stream}
        if stream:
            payload["stream_options"] = {"include_usage": True}

    if cfg.enforce_workers_egress:
        validate_workers_egress_url(url)

    return url, headers, payload


def parse_non_stream_response(provider: str, model: str, data: dict[str, Any]) -> LLMResult:
    p = provider.lower()
    if p == "anthropic":
        content = "".join(
            block.get("text", "") for block in data.get("content", []) if block.get("type") == "text"
        )
        usage = data.get("usage", {})
        in_tok = int(usage.get("input_tokens", 0))
        out_tok = int(usage.get("output_tokens", 0))
    elif p == "gemini":
        cands = data.get("candidates", [])
        parts = cands[0].get("content", {}).get("parts", []) if cands else []
        content = "".join(part.get("text", "") for part in parts)
        usage = data.get("usageMetadata", {})
        in_tok = int(usage.get("promptTokenCount", 0))
        out_tok = int(usage.get("candidatesTokenCount", 0))
    else:
        choices = data.get("choices", [])
        content = choices[0].get("message", {}).get("content", "") if choices else ""
        usage = data.get("usage", {})
        in_tok = int(usage.get("prompt_tokens", 0))
        out_tok = int(usage.get("completion_tokens", 0))

    return LLMResult(
        provider=p,
        model=model,
        content=content,
        input_tokens=in_tok,
        output_tokens=out_tok,
        estimated_cost_usd=estimate_cost_usd(p, in_tok, out_tok),
        streamed=False,
    )


def parse_sse_line(provider: str, line: str) -> tuple[str, int, int]:
    """Parse one SSE `data: ...` line into `(text_delta, input_tokens, output_tokens)`."""
    if not line.startswith("data:"):
        return "", 0, 0
    raw = line[5:].strip()
    if not raw or raw == "[DONE]":
        return "", 0, 0
    obj = json.loads(raw)
    p = provider.lower()
    if p == "anthropic":
        t = obj.get("type", "")
        if t == "content_block_delta":
            return obj.get("delta", {}).get("text", ""), 0, 0
        if t == "message_start":
            u = obj.get("message", {}).get("usage", {})
            return "", int(u.get("input_tokens", 0)), 0
        if t == "message_delta":
            u = obj.get("usage", {})
            return "", 0, int(u.get("output_tokens", 0))
        return "", 0, 0
    if p == "gemini":
        cands = obj.get("candidates", [])
        parts = cands[0].get("content", {}).get("parts", []) if cands else []
        delta = "".join(part.get("text", "") for part in parts)
        u = obj.get("usageMetadata", {})
        return delta, int(u.get("promptTokenCount", 0)), int(u.get("candidatesTokenCount", 0))
    # OpenAI-compatible
    delta = ""
    choices = obj.get("choices", [])
    if choices:
        delta = choices[0].get("delta", {}).get("content", "") or ""
    u = obj.get("usage") or {}
    return delta, int(u.get("prompt_tokens", 0)), int(u.get("completion_tokens", 0))


async def invoke_llm(
    cfg: LLMConfig,
    messages: list[dict[str, str]],
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> LLMResult:
    """Invoke any of the 11 providers over direct httpx with retry & secret redaction."""
    url, headers, payload = build_provider_request(cfg, messages, stream=False)
    last_err: Exception | None = None
    async with httpx.AsyncClient(timeout=cfg.timeout_seconds, transport=transport, cookies=None) as client:
        for attempt in range(cfg.max_retries + 1):
            try:
                resp = await client.post(url, headers=headers, json=payload)
                if resp.status_code in {429, 502, 503, 504} and attempt < cfg.max_retries:
                    await asyncio.sleep(0.05 * (attempt + 1))
                    continue
                if resp.status_code >= 400:
                    safe_body = redact_secrets(resp.text[:300], cfg.api_key)
                    raise RuntimeError(f"{cfg.provider} HTTP {resp.status_code}: {safe_body}")
                return parse_non_stream_response(cfg.provider, cfg.model, resp.json())
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_err = RuntimeError(
                    f"{cfg.provider} transport error: {redact_secrets(str(exc), cfg.api_key)}"
                )
                if attempt < cfg.max_retries:
                    await asyncio.sleep(0.05 * (attempt + 1))
                    continue
                raise last_err from None
    raise last_err or RuntimeError(f"{cfg.provider} failed without response")


async def stream_llm(
    cfg: LLMConfig,
    messages: list[dict[str, str]],
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> AsyncIterator[tuple[str, LLMResult | None]]:
    """Stream SSE chunks from any of the 11 providers; final yield carries aggregated LLMResult."""
    url, headers, payload = build_provider_request(cfg, messages, stream=True)
    parts: list[str] = []
    in_tok = 0
    out_tok = 0
    async with httpx.AsyncClient(timeout=cfg.timeout_seconds, transport=transport, cookies=None) as client:
        async with client.stream("POST", url, headers=headers, json=payload) as resp:
            if resp.status_code >= 400:
                body = (await resp.aread()).decode("utf-8", errors="replace")[:300]
                raise RuntimeError(f"{cfg.provider} stream HTTP {resp.status_code}: {redact_secrets(body, cfg.api_key)}")
            async for line in resp.aiter_lines():
                delta, it, ot = parse_sse_line(cfg.provider, line)
                if it:
                    in_tok = it
                if ot:
                    out_tok = ot
                if delta:
                    parts.append(delta)
                    yield delta, None
    yield "", LLMResult(
        provider=cfg.provider.lower(),
        model=cfg.model,
        content="".join(parts),
        input_tokens=in_tok,
        output_tokens=out_tok,
        estimated_cost_usd=estimate_cost_usd(cfg.provider.lower(), in_tok, out_tok),
        streamed=True,
    )
