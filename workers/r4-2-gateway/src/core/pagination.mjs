// Shared keyset/cursor pagination utilities (zero SQL, Cloudflare Workers safe).
import { GatewayError } from "./errors.mjs";

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

export function parsePageLimit(raw, fallback = DEFAULT_PAGE_LIMIT, max = MAX_PAGE_LIMIT) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.max(Math.trunc(n), 1), max);
}

export function encodeCursor(payload) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeCursor(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const padded = trimmed.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((trimmed.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (parsed.id !== undefined && (!Number.isInteger(Number(parsed.id)) || Number(parsed.id) < 0)) {
      throw new GatewayError(400, "INVALID_CURSOR", "Malformed pagination cursor.");
    }
    return parsed;
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    throw new GatewayError(400, "INVALID_CURSOR", "Malformed pagination cursor.");
  }
}

export function buildCursorPage(rows, limit, cursorExtractor) {
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore && slice.length > 0 ? encodeCursor(cursorExtractor(slice[slice.length - 1])) : null;
  return { slice, hasMore, nextCursor };
}
