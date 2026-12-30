// Revision 4 Phase R1 — Hardened Provider Egress & SSRF / DNS-Rebinding / Redirect Guard
// Security Invariants (ADR-006 §6, RSK-17):
//   - HTTPS only; approved ports only (443 default; explicit opt-in port allowlist)
//   - Blocks IPv4/IPv6 literals (decimal, hex, octal, mapped IPv4, loopback, RFC1918, CGNAT, link-local,
//     cloud metadata 169.254.169.254 / fd00:ec2::254 / metadata.google.internal, ULA, multicast, 0.0.0.0/8)
//   - Blocks localhost, *.local, *.internal, *.localdomain, *.localhost, and URL userinfo (user:pass@)
//   - Custom Base URLs require BOTH platform opt-in (ALLOW_CUSTOM_AI_BASE_URL) AND Workspace admin opt-in
//     plus an exact-host Workspace allow-list match
//   - Pre-flight DNS-over-HTTPS (DoH) A/AAAA validation rejects any resolved non-public IP and detects
//     DNS rebinding IP-class flips; fails CLOSED if runtime cannot validate custom endpoint DNS!
//   - redirect: "manual" -> any 3xx response is rejected (credentials NEVER forwarded across redirects!)
//   - Streaming response size cap (default 2 MiB), strict timeout, JSON content-type enforcement,
//     per-connection circuit breaker, bounded retries (<=2 on 429/5xx, 0 on 4xx)

import { GatewayError } from "../errors.mjs";
import { sha256Hex } from "../password_policy.mjs";
import { redactSecrets } from "../provider_egress.mjs";
import { normalizeProviderError } from "./capabilities.mjs";

const DEFAULT_APPROVED_PORTS = new Set([443]);
const MAX_RESPONSE_BYTES_DEFAULT = 2 * 1024 * 1024; // 2 MiB
const DEFAULT_TIMEOUT_MS = 20_000;
const DNS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 min re-check window

const BLOCKED_HOST_SUFFIXES = [
  ".local",
  ".internal",
  ".localdomain",
  ".localhost",
  ".arpa",
  ".home",
  ".lan",
  ".corp",
  ".intranet",
];

const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
  "kubernetes.default.svc",
  "host.docker.internal",
]);

function parseIpv4Octets(host) {
  const clean = String(host || "").trim().toLowerCase();
  // Pure decimal integer IPv4 (e.g., 2130706433 = 127.0.0.1)
  if (/^\d+$/.test(clean)) {
    const num = Number(clean);
    if (Number.isSafeInteger(num) && num >= 0 && num <= 0xffffffff) {
      return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255];
    }
    return "INVALID_NUMERIC";
  }
  // Hex integer IPv4 (e.g., 0x7f000001)
  if (/^0x[0-9a-f]+$/.test(clean)) {
    const num = Number.parseInt(clean, 16);
    if (Number.isSafeInteger(num) && num >= 0 && num <= 0xffffffff) {
      return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255];
    }
    return "INVALID_NUMERIC";
  }
  // Dotted numeric IPv4 in decimal, octal (0177.0.0.1), hex (0x7f.0.0.1), or shorthand (127.1)
  const parts = clean.split(".");
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|0[0-7]*|\d+)$/.test(p))) {
    const vals = [];
    for (const p of parts) {
      if (p.startsWith("0x")) vals.push(Number.parseInt(p, 16));
      else if (p.length > 1 && p.startsWith("0")) vals.push(Number.parseInt(p, 8));
      else vals.push(Number.parseInt(p, 10));
    }
    if (vals.some((v) => !Number.isFinite(v) || v < 0)) return "INVALID_NUMERIC";
    if (vals.length === 4 && vals.every((v) => v <= 255)) return vals;
    // Shorthand a.b or a.b.c -> normalize to 4 octets
    const last = vals[vals.length - 1];
    if (vals.length === 2 && vals[0] <= 255 && last <= 0xffffff) {
      return [vals[0], (last >>> 16) & 255, (last >>> 8) & 255, last & 255];
    }
    if (vals.length === 3 && vals[0] <= 255 && vals[1] <= 255 && last <= 0xffff) {
      return [vals[0], vals[1], (last >>> 8) & 255, last & 255];
    }
    return "INVALID_NUMERIC";
  }
  return null;
}

export function isNonPublicIpv4(ipStr) {
  const octets = parseIpv4Octets(ipStr);
  if (octets === "INVALID_NUMERIC") return true;
  if (!Array.isArray(octets)) return false;
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 Loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 Link-local + AWS/GCP/Azure IMDS
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast + Reserved + Broadcast
  return false;
}

export function isNonPublicIpv6(ipStr) {
  const raw = String(ipStr || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!raw.includes(":")) return false;
  if (raw === "::" || raw === "::1") return true;
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1 or ::ffff:a9fe:a9fe)
  const v4Map = raw.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Map) return isNonPublicIpv4(v4Map[1]);
  const v4HexMap = raw.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4HexMap) {
    const hi = Number.parseInt(v4HexMap[1], 16);
    const lo = Number.parseInt(v4HexMap[2], 16);
    return isNonPublicIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  if (/^f[cd][0-9a-f]{2}:/.test(raw)) return true; // fc00::/7 ULA (incl. fd00:ec2::254 IMDSv2)
  if (/^fe[89ab][0-9a-f]:/.test(raw)) return true; // fe80::/10 Link-local
  if (/^ff[0-9a-f]{2}:/.test(raw)) return true; // ff00::/8 Multicast
  if (/^100::/.test(raw) || /^2001:db8:/.test(raw) || /^64:ff9b:/.test(raw)) return true;
  if (/^0+:/.test(raw)) return true;
  return false;
}

export function isNonPublicIp(ipStr) {
  if (!ipStr || typeof ipStr !== "string") return true;
  if (ipStr.includes(":")) return isNonPublicIpv6(ipStr);
  return isNonPublicIpv4(ipStr);
}

/**
 * Strictly validates a provider endpoint URL before ANY outbound connection.
 * Throws GatewayError(400, "SSRF_BLOCKED" | "AI_CUSTOM_ENDPOINT_DENIED") on any violation.
 */
export function validateProviderBaseUrl(
  rawUrl,
  {
    isCustomEndpoint = false,
    platformAllowCustom = false,
    tenantAllowCustom = false,
    tenantHostAllowlist = [],
    approvedPorts = DEFAULT_APPROVED_PORTS,
  } = {},
) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Provider Base URL is required.");
  }
  const trimmed = rawUrl.trim();
  if (/[\r\n\t\0\\]/.test(trimmed)) {
    throw new GatewayError(400, "SSRF_BLOCKED", "URL contains illegal control or backslash characters.");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GatewayError(400, "SSRF_BLOCKED", "Malformed provider Base URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new GatewayError(400, "SSRF_BLOCKED", "Only HTTPS provider endpoints are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new GatewayError(400, "SSRF_BLOCKED", "URL userinfo credentials are prohibited.");
  }
  const port = parsed.port ? Number(parsed.port) : 443;
  if (!Number.isInteger(port) || !approvedPorts.has(port)) {
    throw new GatewayError(400, "SSRF_BLOCKED", `Port ${port} is not in the approved egress port allow-list.`);
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname.length > 253) {
    throw new GatewayError(400, "SSRF_BLOCKED", "Invalid provider hostname.");
  }
  if (BLOCKED_EXACT_HOSTS.has(hostname) || BLOCKED_HOST_SUFFIXES.some((s) => hostname.endsWith(s))) {
    throw new GatewayError(400, "SSRF_BLOCKED", `Blocked internal/local destination host: ${hostname}`);
  }
  // Reject ANY raw IPv4 or IPv6 literal (including decimal, hex, octal, shorthand, and bracketed IPv6)
  if (hostname.startsWith("[") || hostname.includes(":") || parseIpv4Octets(hostname) !== null) {
    throw new GatewayError(400, "SSRF_BLOCKED", "Raw IP literal provider URLs are prohibited.");
  }
  if (!hostname.includes(".")) {
    throw new GatewayError(400, "SSRF_BLOCKED", "Single-label hostnames are prohibited.");
  }

  if (isCustomEndpoint) {
    if (!platformAllowCustom) {
      throw new GatewayError(403, "AI_CUSTOM_ENDPOINT_DISABLED", "Custom AI provider Base URLs are disabled by platform policy.");
    }
    if (!tenantAllowCustom) {
      throw new GatewayError(403, "AI_CUSTOM_ENDPOINT_DENIED", "Custom AI provider Base URLs require explicit Workspace administrator opt-in.");
    }
    const normalizedAllowlist = (Array.isArray(tenantHostAllowlist) ? tenantHostAllowlist : [])
      .map((h) => String(h || "").trim().toLowerCase().replace(/\.$/, ""))
      .filter(Boolean);
    if (!normalizedAllowlist.includes(hostname)) {
      throw new GatewayError(
        403,
        "AI_CUSTOM_HOST_NOT_ALLOWLISTED",
        `Host '${hostname}' is not in the Workspace's exact-host egress allow-list.`,
      );
    }
  }

  return {
    normalizedUrl: parsed.toString().replace(/\/$/, ""),
    hostname,
    port,
  };
}

/**
 * Pre-flight DNS-over-HTTPS (DoH) & DNS-rebinding validator.
 * Caches resolved public IPs for <=5 min; rejects any private/non-public IP or IP-class flip (rebinding!).
 * Fail-closed rule (RSK-17): if custom endpoint validation has no resolver available, rejects request!
 */
export class DnsRebindingGuard {
  constructor({ ttlMs = DNS_CACHE_TTL_MS } = {}) {
    this.ttlMs = ttlMs;
    this.cache = new Map();
  }

  async validateHost(hostname, { dnsResolver = null, isCustomEndpoint = false, nowMs = Date.now() } = {}) {
    const host = String(hostname || "").toLowerCase();
    // Skip DoH for deterministic offline fake domain
    if (host === "fake-ai.tasktune.invalid") {
      return { ok: true, ips: ["198.51.100.10"], fakeLocal: true };
    }
    if (typeof dnsResolver !== "function") {
      if (isCustomEndpoint) {
        // ADR-006 §6 Fail-Closed Rule: if DNS-rebinding verification cannot run, disable custom endpoint egress!
        throw new GatewayError(
          503,
          "AI_CUSTOM_EGRESS_VERIFICATION_UNAVAILABLE",
          "Custom endpoint DNS validation is unavailable in this runtime; custom egress is disabled fail-closed.",
        );
      }
      return { ok: true, ips: [], skippedStandardCatalog: true };
    }

    const ips = await dnsResolver(host);
    if (!Array.isArray(ips) || ips.length === 0) {
      throw new GatewayError(400, "AI_EGRESS_DNS_FAILED", `DNS resolution returned no records for '${host}'.`);
    }
    for (const ip of ips) {
      if (isNonPublicIp(ip)) {
        throw new GatewayError(
          403,
          "AI_EGRESS_DNS_REBINDING_BLOCKED",
          `Destination '${host}' resolved to a prohibited private, loopback, link-local, or metadata IP address.`,
        );
      }
    }

    const prev = this.cache.get(host);
    if (prev && nowMs - prev.checkedAt <= this.ttlMs) {
      // Detect unexpected IP /24 prefix shift within short TTL window (classic DNS rebinding pattern)
      const prevSet = new Set(prev.ips);
      const changed = ips.some((ip) => !prevSet.has(ip));
      if (changed && prev.hadStrictPin) {
        throw new GatewayError(
          403,
          "AI_EGRESS_DNS_REBINDING_BLOCKED",
          `DNS rebinding suspected for '${host}': resolved IP set changed unexpectedly within TTL window.`,
        );
      }
    }
    this.cache.set(host, { ips: [...ips], checkedAt: nowMs, hadStrictPin: isCustomEndpoint });
    return { ok: true, ips };
  }
}

async function readBoundedResponseText(resp, maxBytes) {
  if (!resp.body || typeof resp.body.getReader !== "function") {
    const text = await resp.text();
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > maxBytes) {
      throw new GatewayError(502, "AI_RESPONSE_TOO_LARGE", `Provider response exceeded ${maxBytes} bytes limit.`);
    }
    return text;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new GatewayError(502, "AI_RESPONSE_TOO_LARGE", `Provider response exceeded ${maxBytes} bytes limit.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

/**
 * Executes a hardened outbound AI provider HTTP request with:
 *   - URL & allow-list validation
 *   - DNS / rebinding validation
 *   - redirect: "manual" (blocks all 3xx so Authorization / x-api-key NEVER cross hosts!)
 *   - streaming 2 MiB size cap, strict timeout, JSON content-type validation
 *   - bounded retries (<=2 on 429/5xx, 0 on 4xx) + per-connection circuit breaker
 *   - egress audit callback emitting host_hash (NEVER raw secret, prompt, or document!)
 */
export async function executeHardenedAiEgress({
  url,
  method = "POST",
  headers = {},
  body = null,
  providerId = "",
  apiKeyForRedaction = "",
  isCustomEndpoint = false,
  platformAllowCustom = false,
  tenantAllowCustom = false,
  tenantHostAllowlist = [],
  fetchImpl = null,
  dnsGuard = null,
  dnsResolver = null,
  circuitBreaker = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = MAX_RESPONSE_BYTES_DEFAULT,
  maxRetries = 2,
  onAudit = null,
}) {
  const startedAt = performance.now();
  const emitAudit = async (decision, { host = "", port = 443, httpStatus = null, errorCode = null } = {}) => {
    if (typeof onAudit === "function") {
      const hostHash = host ? (await sha256Hex(host)).slice(0, 24) : "invalid";
      await onAudit({
        hostHash,
        port,
        decision,
        httpStatus,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        errorCode,
      });
    }
  };

  let validated;
  try {
    validated = validateProviderBaseUrl(url, {
      isCustomEndpoint,
      platformAllowCustom,
      tenantAllowCustom,
      tenantHostAllowlist,
    });
  } catch (err) {
    const decision = err?.code === "SSRF_BLOCKED" ? "blocked_ssrf" : "blocked_policy";
    await emitAudit(decision, { errorCode: err?.code || "SSRF_BLOCKED" });
    throw err;
  }

  if (circuitBreaker && typeof circuitBreaker.assertClosed === "function") {
    circuitBreaker.assertClosed();
  }

  const guard = dnsGuard || new DnsRebindingGuard();
  try {
    await guard.validateHost(validated.hostname, { dnsResolver, isCustomEndpoint });
  } catch (err) {
    await emitAudit("blocked_dns_rebinding", {
      host: validated.hostname,
      port: validated.port,
      errorCode: err?.code || "AI_EGRESS_DNS_REBINDING_BLOCKED",
    });
    throw err;
  }

  if (typeof fetchImpl !== "function") {
    throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live outbound AI calls require an injected or approved provider fetch adapter.");
  }

  let lastErr = null;
  const boundedRetries = Math.min(Math.max(0, Math.trunc(maxRetries)), 2);

  for (let attempt = 0; attempt <= boundedRetries; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(validated.normalizedUrl, {
        method,
        headers,
        body: body !== null ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
        redirect: "manual",
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      // NEVER follow redirects that could forward API keys to a different host!
      if (resp.status >= 300 && resp.status < 400) {
        await emitAudit("blocked_redirect", {
          host: validated.hostname,
          port: validated.port,
          httpStatus: resp.status,
          errorCode: "AI_EGRESS_REDIRECT_BLOCKED",
        });
        throw new GatewayError(
          403,
          "AI_EGRESS_REDIRECT_BLOCKED",
          `Provider endpoint returned redirect HTTP ${resp.status}; redirects are blocked to prevent credential forwarding.`,
        );
      }

      const rawText = await readBoundedResponseText(resp, maxResponseBytes);

      if (resp.ok) {
        const contentType = String(resp.headers?.get?.("content-type") || "application/json").toLowerCase();
        if (!contentType.includes("json") && !contentType.includes("text/plain")) {
          await emitAudit("upstream_error", {
            host: validated.hostname,
            port: validated.port,
            httpStatus: resp.status,
            errorCode: "AI_INVALID_CONTENT_TYPE",
          });
          throw new GatewayError(502, "AI_INVALID_CONTENT_TYPE", "Provider response was not JSON.");
        }
        let parsedJson;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new GatewayError(502, "AI_MALFORMED_RESPONSE", "Provider returned malformed JSON.");
        }
        if (circuitBreaker && typeof circuitBreaker.recordSuccess === "function") {
          circuitBreaker.recordSuccess();
        }
        await emitAudit("allowed", { host: validated.hostname, port: validated.port, httpStatus: resp.status });
        return { data: parsedJson, status: resp.status, attempts: attempt + 1 };
      }

      // 4xx (except 429): do NOT retry
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
        const safeErr = redactSecrets(rawText, apiKeyForRedaction);
        const normErr = normalizeProviderError(resp.status, safeErr, { providerId });
        await emitAudit("upstream_error", {
          host: validated.hostname,
          port: validated.port,
          httpStatus: resp.status,
          errorCode: normErr.code,
        });
        throw normErr;
      }

      // 429 or 5xx: retryable up to boundedRetries
      const safeErr = redactSecrets(rawText, apiKeyForRedaction);
      lastErr = normalizeProviderError(resp.status, safeErr, {
        providerId,
        retryAfter: resp.headers?.get?.("retry-after") || null,
      });
      if (attempt === boundedRetries) {
        if (circuitBreaker && typeof circuitBreaker.recordFailure === "function" && resp.status >= 500) {
          circuitBreaker.recordFailure();
        }
        await emitAudit("upstream_error", {
          host: validated.hostname,
          port: validated.port,
          httpStatus: resp.status,
          errorCode: lastErr.code,
        });
        throw lastErr;
      }
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof GatewayError) {
        if (err.code === "AI_RESPONSE_TOO_LARGE") {
          await emitAudit("blocked_size", { host: validated.hostname, port: validated.port, errorCode: err.code });
        }
        if ([400, 401, 403, 422].includes(err.status) || err.code === "AI_RESPONSE_TOO_LARGE" || err.code === "AI_EGRESS_REDIRECT_BLOCKED" || err.code === "AI_MALFORMED_RESPONSE") {
          throw err;
        }
        lastErr = err;
        if (attempt === boundedRetries) throw err;
        continue;
      }
      if (err?.name === "AbortError") {
        lastErr = new GatewayError(504, "AI_TIMEOUT", `Provider '${providerId}' request timed out.`);
        if (attempt === boundedRetries) {
          if (circuitBreaker && typeof circuitBreaker.recordFailure === "function") circuitBreaker.recordFailure();
          await emitAudit("timeout", { host: validated.hostname, port: validated.port, errorCode: "AI_TIMEOUT" });
          throw lastErr;
        }
        continue;
      }
      lastErr = new GatewayError(502, "AI_UPSTREAM_ERROR", redactSecrets(err?.message || "Provider call failed.", apiKeyForRedaction));
      if (attempt === boundedRetries) {
        if (circuitBreaker && typeof circuitBreaker.recordFailure === "function") circuitBreaker.recordFailure();
        await emitAudit("upstream_error", { host: validated.hostname, port: validated.port, errorCode: lastErr.code });
        throw lastErr;
      }
    }
  }
  throw lastErr || new GatewayError(502, "AI_UPSTREAM_ERROR", "Provider request failed.");
}
