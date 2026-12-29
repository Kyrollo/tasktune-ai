// R4-2 Foundation: Structured errors, correlation IDs, and bounded body reader
import { buildSecurityHeaders } from "./observability.mjs";

export const MAX_BODY_BYTES = 256 * 1024; // 256 KiB hard request size cap

export class GatewayError extends Error {
  constructor(status, code, message, extraHeaders = {}) {
    super(message);
    this.name = "GatewayError";
    this.status = status;
    this.code = code;
    this.extraHeaders = extraHeaders;
  }
}

export function getCorrelationId(request) {
  const incoming = request.headers.get("x-correlation-id");
  if (incoming && /^[A-Za-z0-9._:-]{1,128}$/.test(incoming)) return incoming;
  return crypto.randomUUID();
}

export function jsonResponse(body, status = 200, correlationId = "", extraHeaders = {}) {
  const headers = buildSecurityHeaders({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  if (correlationId) headers["x-correlation-id"] = correlationId;
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(err, correlationId = "") {
  if (err instanceof GatewayError) {
    return jsonResponse(
      { ok: false, error: err.code, message: err.message, correlationId },
      err.status,
      correlationId,
      err.extraHeaders,
    );
  }
  return jsonResponse(
    { ok: false, error: "INTERNAL_ERROR", message: "Unexpected gateway error.", correlationId },
    500,
    correlationId,
  );
}

export async function readBoundedBody(request, maxBytes = MAX_BODY_BYTES) {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > maxBytes) {
    throw new GatewayError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${maxBytes} bytes.`);
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    throw new GatewayError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${maxBytes} bytes.`);
  }
  return new Uint8Array(buf);
}

export async function readBoundedJson(request, maxBytes = MAX_BODY_BYTES) {
  const raw = await readBoundedBody(request, maxBytes);
  if (raw.byteLength === 0) return {};
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw new GatewayError(400, "INVALID_JSON", "Request body must be valid UTF-8 JSON.");
  }
}
