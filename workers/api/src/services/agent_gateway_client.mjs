// WebCrypto HMAC-SHA256 gateway client for Cloudflare Workers -> .NET 10 / CPython internal service.
// Byte-compatible with tasktune-agents/internal_service/app.py compute_envelope_signature().

function toHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export async function signAgentEnvelope({ secret, tenantId, timestampSec, rawBodyBytes }) {
  if (!secret || secret.length < 32) {
    throw new Error("Agent HMAC secret must be at least 32 characters.");
  }
  const tenantStr = String(tenantId);
  const tsStr = String(timestampSec);
  const prefix = new TextEncoder().encode(`${tenantStr}:${tsStr}:`);
  const payload = new Uint8Array(prefix.length + rawBodyBytes.length);
  payload.set(prefix, 0);
  payload.set(rawBodyBytes, prefix.length);

  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", key, payload));
  return toHex(sig);
}

export function createAgentGatewayClient({
  gatewayBaseUrl,
  hmacSecret,
  keyId = "k1",
  timeoutMs = 30000,
  fetchFn = globalThis.fetch,
}) {
  return {
    async invokeAgent({ agentKey, tenantContext, inputPayload, correlationId }) {
      if (!gatewayBaseUrl) {
        return { ok: false, status: 503, error: "AGENT_GATEWAY_NOT_CONFIGURED" };
      }
      // Enforce tenant identity strictly from verified TenantContext — NEVER from client body.
      const bodyObj = { company_id: tenantContext.companyId, user_id: tenantContext.userId, input: inputPayload };
      const rawBody = new TextEncoder().encode(JSON.stringify(bodyObj));
      if (rawBody.length > 256 * 1024) {
        return { ok: false, status: 413, error: "AGENT_REQUEST_TOO_LARGE" };
      }
      const ts = Math.floor(Date.now() / 1000);
      const signature = await signAgentEnvelope({
        secret: hmacSecret,
        tenantId: tenantContext.companyId,
        timestampSec: ts,
        rawBodyBytes: rawBody,
      });

      const url = `${gatewayBaseUrl.replace(/\/$/, "")}/internal/agents/${encodeURIComponent(agentKey)}/run`;
      const resp = await fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tasktune-tenant-id": String(tenantContext.companyId),
          "x-tasktune-timestamp": String(ts),
          "x-tasktune-key-id": keyId,
          "x-tasktune-signature": signature,
          "x-correlation-id": correlationId || "",
        },
        body: rawBody,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await resp.json().catch(() => null);
      return { ok: resp.ok, status: resp.status, data };
    },
  };
}
