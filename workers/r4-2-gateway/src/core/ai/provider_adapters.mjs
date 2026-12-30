// Revision 4 Phase R1 — Provider Protocol Adapters (OpenAI-Compatible, Native, & Local Deterministic Fake)
// Adding a new OpenAI-compatible provider requires ZERO business-logic changes.

import { GatewayError } from "../errors.mjs";
import { executeHardenedAiEgress } from "./egress_guard.mjs";
import { assertValidCapability } from "./capabilities.mjs";

function cleanBase(baseUrl) {
  return String(baseUrl || "").replace(/\/+$/, "");
}

/**
 * Level 1: OpenAI-Compatible Provider Adapter
 * Supports configurable Base URL, custom endpoint paths, custom headers, and independent capabilities.
 */
export class OpenAiCompatibleAdapter {
  constructor() {
    this.protocol = "openai_compat";
  }

  buildRequest({ baseUrl, apiKey, modelId, capability, input = {}, endpointConfig = {} }) {
    const cap = assertValidCapability(capability);
    const base = cleanBase(baseUrl);
    const extraHeaders = endpointConfig?.headers && typeof endpointConfig.headers === "object" ? endpointConfig.headers : {};
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    };

    if (cap === "chat" || cap === "tools" || cap === "json_schema" || cap === "vision") {
      const path = endpointConfig?.chatPath || "/chat/completions";
      const body = {
        model: modelId,
        messages: Array.isArray(input.messages) ? input.messages : [{ role: "user", content: String(input.prompt || "") }],
        max_tokens: Number(input.maxTokens || 512),
      };
      if (cap === "tools" && Array.isArray(input.tools)) body.tools = input.tools;
      if (cap === "json_schema" && input.responseFormat) body.response_format = input.responseFormat;
      return { url: `${base}${path}`, headers, body };
    }
    if (cap === "embeddings") {
      const path = endpointConfig?.embeddingsPath || "/embeddings";
      return {
        url: `${base}${path}`,
        headers,
        body: { model: modelId, input: input.texts || input.input || "" },
      };
    }
    if (cap === "rerank") {
      const path = endpointConfig?.rerankPath || "/rerank";
      return {
        url: `${base}${path}`,
        headers,
        body: { model: modelId, query: String(input.query || ""), documents: Array.isArray(input.documents) ? input.documents : [] },
      };
    }
    if (cap === "image_generation") {
      const path = endpointConfig?.imagesPath || "/images/generations";
      return { url: `${base}${path}`, headers, body: { model: modelId, prompt: String(input.prompt || "") } };
    }
    if (cap === "tts") {
      const path = endpointConfig?.ttsPath || "/audio/speech";
      return { url: `${base}${path}`, headers, body: { model: modelId, input: String(input.text || ""), voice: input.voice || "alloy" } };
    }
    if (cap === "stt") {
      const path = endpointConfig?.sttPath || "/audio/transcriptions";
      return { url: `${base}${path}`, headers, body: { model: modelId, audioBase64: String(input.audioBase64 || "") } };
    }
    throw new GatewayError(400, "AI_CAPABILITY_NOT_SUPPORTED", `Capability '${cap}' not supported by openai_compat adapter.`);
  }

  normalizeResponse(capability, data) {
    if (capability === "embeddings") {
      const vectors = (data?.data || []).map((d) => d.embedding);
      return {
        embeddings: vectors,
        inputTokens: Number(data?.usage?.prompt_tokens || 0),
        outputTokens: 0,
      };
    }
    if (capability === "rerank") {
      return {
        results: Array.isArray(data?.results) ? data.results : [],
        inputTokens: Number(data?.usage?.prompt_tokens || 0),
        outputTokens: 0,
      };
    }
    const msg = data?.choices?.[0]?.message || {};
    return {
      content: String(msg.content ?? data?.output ?? ""),
      toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
      inputTokens: Number(data?.usage?.prompt_tokens || 0),
      outputTokens: Number(data?.usage?.completion_tokens || 0),
    };
  }
}

/**
 * Level 2a: Native Anthropic Messages Protocol Adapter
 */
export class AnthropicNativeAdapter {
  constructor() {
    this.protocol = "anthropic_native";
  }

  buildRequest({ baseUrl, apiKey, modelId, capability, input = {} }) {
    const cap = assertValidCapability(capability);
    if (!["chat", "tools", "json_schema", "vision"].includes(cap)) {
      throw new GatewayError(400, "AI_CAPABILITY_NOT_SUPPORTED", `Anthropic native protocol does not support '${cap}'.`);
    }
    const rawMsgs = Array.isArray(input.messages) ? input.messages : [{ role: "user", content: String(input.prompt || "") }];
    const systemMsgs = rawMsgs.filter((m) => m.role === "system").map((m) => m.content).join("\n");
    const nonSystem = rawMsgs.filter((m) => m.role !== "system");
    return {
      url: `${cleanBase(baseUrl)}/messages`,
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: {
        model: modelId,
        max_tokens: Number(input.maxTokens || 512),
        ...(systemMsgs ? { system: systemMsgs } : {}),
        messages: nonSystem.length ? nonSystem : [{ role: "user", content: "" }],
        ...(cap === "tools" && Array.isArray(input.tools) ? { tools: input.tools } : {}),
      },
    };
  }

  normalizeResponse(_capability, data) {
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const text = blocks.filter((b) => b?.type === "text").map((b) => b.text || "").join("\n");
    const toolCalls = blocks.filter((b) => b?.type === "tool_use");
    return {
      content: text,
      toolCalls,
      inputTokens: Number(data?.usage?.input_tokens || 0),
      outputTokens: Number(data?.usage?.output_tokens || 0),
    };
  }
}

/**
 * Level 2b: Native Google Gemini Protocol Adapter
 */
export class GeminiNativeAdapter {
  constructor() {
    this.protocol = "gemini_native";
  }

  buildRequest({ baseUrl, apiKey, modelId, capability, input = {} }) {
    const cap = assertValidCapability(capability);
    const headers = {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    };
    if (cap === "embeddings") {
      return {
        url: `${cleanBase(baseUrl)}/models/${encodeURIComponent(modelId)}:embedContent`,
        headers,
        body: { content: { parts: [{ text: String(input.input || input.texts?.[0] || "") }] } },
      };
    }
    if (!["chat", "tools", "json_schema", "vision"].includes(cap)) {
      throw new GatewayError(400, "AI_CAPABILITY_NOT_SUPPORTED", `Gemini native protocol does not support '${cap}'.`);
    }
    const msgs = Array.isArray(input.messages) ? input.messages : [{ role: "user", content: String(input.prompt || "") }];
    return {
      url: `${cleanBase(baseUrl)}/models/${encodeURIComponent(modelId)}:generateContent`,
      headers,
      body: {
        contents: msgs.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] })),
      },
    };
  }

  normalizeResponse(capability, data) {
    if (capability === "embeddings") {
      return {
        embeddings: data?.embedding?.values ? [data.embedding.values] : [],
        inputTokens: 0,
        outputTokens: 0,
      };
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return {
      content: parts.map((p) => p?.text || "").join("\n"),
      toolCalls: [],
      inputTokens: Number(data?.usageMetadata?.promptTokenCount || 0),
      outputTokens: Number(data?.usageMetadata?.candidatesTokenCount || 0),
    };
  }
}

/**
 * Level 2c: Native Cohere Protocol Adapter (Rerank / Embeddings / Chat)
 */
export class CohereNativeAdapter {
  constructor() {
    this.protocol = "cohere_native";
  }

  buildRequest({ baseUrl, apiKey, modelId, capability, input = {} }) {
    const cap = assertValidCapability(capability);
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    };
    if (cap === "rerank") {
      return {
        url: `${cleanBase(baseUrl)}/rerank`,
        headers,
        body: { model: modelId, query: String(input.query || ""), documents: Array.isArray(input.documents) ? input.documents : [] },
      };
    }
    if (cap === "embeddings") {
      return {
        url: `${cleanBase(baseUrl)}/embed`,
        headers,
        body: { model: modelId, texts: Array.isArray(input.texts) ? input.texts : [String(input.input || "")] },
      };
    }
    if (cap === "chat") {
      return {
        url: `${cleanBase(baseUrl)}/chat`,
        headers,
        body: { model: modelId, message: String(input.prompt || input.messages?.at?.(-1)?.content || "") },
      };
    }
    throw new GatewayError(400, "AI_CAPABILITY_NOT_SUPPORTED", `Cohere native protocol does not support '${cap}'.`);
  }

  normalizeResponse(capability, data) {
    if (capability === "rerank") {
      return { results: Array.isArray(data?.results) ? data.results : [], inputTokens: 0, outputTokens: 0 };
    }
    if (capability === "embeddings") {
      return { embeddings: Array.isArray(data?.embeddings) ? data.embeddings : [], inputTokens: 0, outputTokens: 0 };
    }
    return {
      content: String(data?.text || ""),
      toolCalls: [],
      inputTokens: Number(data?.meta?.tokens?.input_tokens || 0),
      outputTokens: Number(data?.meta?.tokens?.output_tokens || 0),
    };
  }
}

/**
 * Deterministic Offline Local Fake Adapter (ZERO network calls; tests all 9 capabilities)
 */
export class LocalFakeAiAdapter {
  constructor() {
    this.protocol = "local_fake";
  }

  async executeLocal({ providerId, modelId, capability, input = {}, apiKey = "" }) {
    const cap = assertValidCapability(capability);
    if (apiKey === "INVALID_KEY_SIMULATE_401") {
      throw new GatewayError(401, "AI_AUTH_FAILED", `Provider '${providerId}' rejected the selected API credential.`);
    }
    if (apiKey === "RATE_LIMIT_SIMULATE_429") {
      throw new GatewayError(429, "AI_RATE_LIMITED", `Provider '${providerId}' rate-limited the request.`, { "retry-after": "30" });
    }
    if (cap === "embeddings") {
      const texts = Array.isArray(input.texts) ? input.texts : [String(input.input || "sample")];
      return {
        embeddings: texts.map((t) => {
          const v = new Array(8).fill(0);
          for (let i = 0; i < t.length; i += 1) v[i % 8] += (t.charCodeAt(i) % 31) / 100;
          return v;
        }),
        inputTokens: texts.join(" ").length,
        outputTokens: 0,
      };
    }
    if (cap === "rerank") {
      const docs = Array.isArray(input.documents) ? input.documents : [];
      return {
        results: docs.map((d, idx) => ({ index: idx, relevance_score: Number((1 / (idx + 1)).toFixed(4)), document: d })),
        inputTokens: 12,
        outputTokens: 0,
      };
    }
    if (cap === "json_schema") {
      return {
        content: JSON.stringify({ ok: true, model: modelId, capability: cap, deterministic: true }),
        toolCalls: [],
        inputTokens: 20,
        outputTokens: 15,
      };
    }
    if (cap === "tools") {
      return {
        content: "",
        toolCalls: [{ id: "call_fake_1", type: "function", function: { name: input.tools?.[0]?.name || "noop", arguments: "{}" } }],
        inputTokens: 24,
        outputTokens: 18,
      };
    }
    return {
      content: `[local_fake:${modelId}:${cap}] deterministic response`,
      toolCalls: [],
      inputTokens: 18,
      outputTokens: 12,
    };
  }
}

const ADAPTERS = {
  openai_compat: new OpenAiCompatibleAdapter(),
  anthropic_native: new AnthropicNativeAdapter(),
  gemini_native: new GeminiNativeAdapter(),
  cohere_native: new CohereNativeAdapter(),
  local_fake: new LocalFakeAiAdapter(),
};

export function getProtocolAdapter(protocol) {
  const adapter = ADAPTERS[String(protocol || "").toLowerCase()];
  if (!adapter) {
    throw new GatewayError(400, "AI_PROTOCOL_UNSUPPORTED", `Unsupported AI protocol: ${protocol}`);
  }
  return adapter;
}

export async function invokeProtocolAdapter({
  protocol,
  providerId,
  baseUrl,
  apiKey,
  modelId,
  capability,
  input = {},
  endpointConfig = {},
  isCustomEndpoint = false,
  platformAllowCustom = false,
  tenantAllowCustom = false,
  tenantHostAllowlist = [],
  fetchImpl = null,
  dnsGuard = null,
  dnsResolver = null,
  circuitBreaker = null,
  timeoutMs = 20_000,
  maxResponseBytes = 2 * 1024 * 1024,
  onAudit = null,
}) {
  const adapter = getProtocolAdapter(protocol);
  if (adapter.protocol === "local_fake") {
    return adapter.executeLocal({ providerId, modelId, capability, input, apiKey });
  }
  const req = adapter.buildRequest({ baseUrl, apiKey, modelId, capability, input, endpointConfig });
  const { data } = await executeHardenedAiEgress({
    url: req.url,
    method: "POST",
    headers: req.headers,
    body: req.body,
    providerId,
    apiKeyForRedaction: apiKey,
    isCustomEndpoint,
    platformAllowCustom,
    tenantAllowCustom,
    tenantHostAllowlist,
    fetchImpl,
    dnsGuard,
    dnsResolver,
    circuitBreaker,
    timeoutMs,
    maxResponseBytes,
    onAudit,
  });
  return adapter.normalizeResponse(capability, data);
}
