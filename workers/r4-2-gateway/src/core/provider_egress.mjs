// R4-2 Foundation: Centralized Provider Egress, SSRF Guard, Redaction & Retry
// Reuses the verified R4-1 definitions for all 11 external BYOK LLM providers.
export {
  DEFAULT_BASE_URLS,
  SUPPORTED_PROVIDERS,
  UNTRUSTED_DATA_POLICY,
  buildProviderRequest,
  redactSecrets,
  sanitizeUntrustedText,
  validateWorkersEgressUrl,
  wrapUntrusted,
} from "../../../r4-1-bench/src/agent1_ts.mjs";

import { redactSecrets } from "../../../r4-1-bench/src/agent1_ts.mjs";

export async function callProviderWithRetry(
  providerReq,
  { fetchImpl = fetch, timeoutMs = 30_000, maxRetries = 2, explicitSecret = "" } = {},
) {
  let lastErr = null;
  let subrequests = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    subrequests++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(providerReq.endpoint, {
        method: "POST",
        headers: providerReq.headers,
        body: JSON.stringify(providerReq.body),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const data = await resp.json();
        const isAnthropic = providerReq.provider === "anthropic";
        const content = isAnthropic
          ? (data?.content || []).filter((b) => b?.type === "text").map((b) => b?.text || "").join("\n").trim()
          : String(data?.choices?.[0]?.message?.content ?? "").trim();
        const inTok = Number(isAnthropic ? data?.usage?.input_tokens : data?.usage?.prompt_tokens) || 0;
        const outTok = Number(isAnthropic ? data?.usage?.output_tokens : data?.usage?.completion_tokens) || 0;
        return {
          content,
          usage: { input_tokens: inTok, output_tokens: outTok, total_tokens: inTok + outTok },
          subrequests,
        };
      }
      if (resp.status !== 429 && resp.status < 500) {
        const msg = redactSecrets(await resp.text(), explicitSecret);
        throw new Error(`Provider HTTP ${resp.status}: ${msg.slice(0, 200)}`);
      }
      lastErr = new Error(`Provider HTTP ${resp.status}`);
    } catch (err) {
      clearTimeout(timer);
      lastErr = new Error(redactSecrets(err?.message || String(err), explicitSecret));
    }
  }
  throw lastErr || new Error("Provider request failed.");
}
