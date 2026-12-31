// Phase 2 — Transactional Email Delivery, Resend Free Adapter, Priority Outbox,
// Quota Enforcement (3,000/mo, 100/day, 80% Operator Alert), Tenant Domain DNS Verification,
// and Public Contact Inquiries.
//
// Security invariants:
//   - Provider API keys (`RESEND_API_KEY`) are NEVER stored in D1, NEVER accepted via HTTP JSON,
//     and NEVER returned/logged.
//   - When `EMAIL_PROVIDER` is `"disabled"` (or `RESEND_API_KEY` is missing), messages stay `"Queued"`
//     honestly — never faked as `"Sent"`.
//   - Password resets carry priority 10 and always drain ahead of verification (30), invitations (40),
//     and contact inquiries (50).
//   - Tenant outbox list NEVER exposes `html_body` or `text_body` (prevents one-time token leakage).

import { GatewayError, jsonResponse } from "./errors.mjs";
import { sha256Hex } from "./password_policy.mjs";
import { requireAuditReason, requirePlatformWriteRole } from "./platform_auth.mjs";
import { resolveEmailProviderMode } from "./vendor_adapters.mjs";
import { buildFromHeader, normalizeLocale, renderTransactionalEmail, sanitizeHeaderValue } from "./email_templates.mjs";

export const EMAIL_PRIORITY = Object.freeze({
  password_reset: 10,
  operator_quota_alert: 20,
  email_verification: 30,
  invitation: 40,
  contact_inquiry: 50,
});

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/;
const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IP_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$|^\[.*\]$/;

function nowIso() {
  return new Date().toISOString();
}

function dayPeriodKey(ts = nowIso()) {
  return `day:${ts.slice(0, 10)}`;
}

function monthPeriodKey(ts = nowIso()) {
  return `month:${ts.slice(0, 7)}`;
}

function nextUtcMidnightIso(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 5)).toISOString();
}

function nextUtcMonthStartIso(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 5)).toISOString();
}

function isMissingTableError(err) {
  return /no such table:\s*(transactional_email_outbox|platform_email_settings|tenant_email_settings|email_quota_counters|contact_inquiries)/i.test(
    String(err?.message || ""),
  );
}

function isValidEmail(value) {
  const s = String(value || "").trim().toLowerCase();
  return s.length >= 5 && s.length <= 254 && !/[\r\n]/.test(s) && EMAIL_RE.test(s);
}

function isValidDomain(value) {
  const s = String(value || "").trim().toLowerCase();
  if (!s || IP_LITERAL_RE.test(s) || /[:/\\\s\r\n]/.test(s)) return false;
  return DOMAIN_RE.test(s);
}

function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

export function resolveAppBaseUrl(request, env = {}) {
  const configured = typeof env?.APP_BASE_URL === "string" ? env.APP_BASE_URL.trim() : "";
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === "https:" || (u.protocol === "http:" && isLoopbackHost(u.hostname))) {
        return u.origin;
      }
    } catch { /* fall back to request origin */ }
  }
  if (request?.url) {
    try {
      const u = new URL(request.url);
      if (u.protocol === "https:" || (u.protocol === "http:" && isLoopbackHost(u.hostname))) {
        return u.origin;
      }
    } catch { /* ignore */ }
  }
  return "http://127.0.0.1";
}

export function resolveRequestLocale(request, body = null, fallback = "en") {
  if (body && typeof body.locale === "string" && body.locale.trim()) {
    return normalizeLocale(body.locale);
  }
  const acceptLang = request?.headers?.get?.("accept-language") || "";
  if (acceptLang.trim()) {
    const first = acceptLang.split(",")[0].trim();
    if (first.toLowerCase().startsWith("ar")) return "ar";
    if (first.toLowerCase().startsWith("en")) return "en";
  }
  return normalizeLocale(fallback);
}

function resolveResendEndpoint(env = {}) {
  const envName = String(env?.ENVIRONMENT || "local").trim().toLowerCase();
  const isProdOrStaging = envName === "staging" || envName === "production";
  const configured = typeof env?.RESEND_API_BASE_URL === "string" ? env.RESEND_API_BASE_URL.trim() : "";
  if (!configured) return "https://api.resend.com/emails";
  let parsed;
  try {
    parsed = new URL(configured);
  } catch {
    throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "Invalid RESEND_API_BASE_URL configuration.");
  }
  if (isProdOrStaging) {
    if (parsed.protocol !== "https:" || parsed.hostname !== "api.resend.com") {
      throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "Custom RESEND_API_BASE_URL is forbidden in staging/production.");
    }
  } else if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))) {
    throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "Local RESEND_API_BASE_URL must use HTTPS or loopback HTTP.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}/emails`;
}

function resolveDohUrl(env = {}) {
  const envName = String(env?.ENVIRONMENT || "local").trim().toLowerCase();
  const isProdOrStaging = envName === "staging" || envName === "production";
  const configured = typeof env?.DNS_DOH_URL === "string" ? env.DNS_DOH_URL.trim() : "";
  if (!configured) return "https://cloudflare-dns.com/dns-query";
  let parsed;
  try {
    parsed = new URL(configured);
  } catch {
    throw new GatewayError(503, "DNS_VERIFIER_MISCONFIGURED", "Invalid DNS_DOH_URL configuration.");
  }
  if (isProdOrStaging) {
    if (parsed.protocol !== "https:") {
      throw new GatewayError(503, "DNS_VERIFIER_MISCONFIGURED", "DNS_DOH_URL must use HTTPS in staging/production.");
    }
  } else if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHost(parsed.hostname))) {
    throw new GatewayError(503, "DNS_VERIFIER_MISCONFIGURED", "Local DNS_DOH_URL must use HTTPS or loopback HTTP.");
  }
  return parsed.toString();
}

export async function sendViaResendHttp({ from, to, replyTo = null, subject, html, text, idempotencyKey, env = {} }) {
  const apiKey = typeof env?.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  if (!apiKey) {
    throw new GatewayError(503, "EMAIL_PROVIDER_MISCONFIGURED", "RESEND_API_KEY secret is not configured.");
  }
  const endpoint = resolveResendEndpoint(env);
  const fetchImpl = env?.EMAIL_FETCH || (typeof fetch === "function" ? fetch : null);
  if (typeof fetchImpl !== "function") {
    throw new GatewayError(503, "EMAIL_PROVIDER_UNAVAILABLE", "Fetch API unavailable for email dispatch.");
  }
  const ctrl = new AbortController();
  const timeoutMs = Number(env?.EMAIL_HTTP_TIMEOUT_MS || 5000);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": String(idempotencyKey || crypto.randomUUID()),
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
        text,
      }),
      redirect: "manual",
      signal: ctrl.signal,
    });
    const raw = await resp.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* ignore */ }
    if (!resp.ok) {
      const err = new Error(`Resend HTTP ${resp.status}: ${parsed?.message || parsed?.name || raw.slice(0, 180)}`);
      err.httpStatus = resp.status;
      throw err;
    }
    return {
      provider: "resend",
      messageId: String(parsed?.id || `resend-${crypto.randomUUID()}`),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ── Platform Email Settings & Quota Status ───────────────────────────────

export async function getPlatformEmailSettings(db) {
  let row = null;
  try {
    row = await db
      .prepare(
        `SELECT sender_email, sender_name, sender_domain, support_email, daily_limit, monthly_limit, alert_threshold_pct, updated_by_admin_id, updated_at
         FROM platform_email_settings
         WHERE id = 1`,
      )
      .first();
  } catch (err) {
    if (isMissingTableError(err)) row = null;
    else throw err;
  }
  if (!row) {
    return {
      senderEmail: "",
      senderName: "TaskTune AI",
      senderDomain: "",
      supportEmail: "",
      dailyLimit: 100,
      monthlyLimit: 3000,
      alertThresholdPct: 80,
      updatedByAdminId: null,
      updatedAt: null,
    };
  }
  return {
    senderEmail: row.sender_email || "",
    senderName: row.sender_name || "TaskTune AI",
    senderDomain: row.sender_domain || "",
    supportEmail: row.support_email || "",
    dailyLimit: Number(row.daily_limit || 100),
    monthlyLimit: Number(row.monthly_limit || 3000),
    alertThresholdPct: Number(row.alert_threshold_pct || 80),
    updatedByAdminId: row.updated_by_admin_id !== null ? Number(row.updated_by_admin_id) : null,
    updatedAt: row.updated_at || null,
  };
}

export async function updatePlatformEmailSettings(db, platformCtx, body, correlationId = "") {
  requirePlatformWriteRole(platformCtx);
  const reason = requireAuditReason(body);

  // Secret-storage invariant: NEVER accept API keys in database-backed settings payloads.
  for (const forbidden of ["apiKey", "api_key", "resendApiKey", "resend_api_key", "providerApiKey", "secret", "smtpPassword"]) {
    if (body && Object.prototype.hasOwnProperty.call(body, forbidden) && body[forbidden]) {
      throw new GatewayError(400, "SECRET_IN_BODY_FORBIDDEN", "Email provider API keys must be stored as Worker secrets (RESEND_API_KEY), never in platform settings.");
    }
  }

  const senderEmail = String(body?.senderEmail ?? "").trim().toLowerCase();
  const senderName = sanitizeHeaderValue(body?.senderName ?? "TaskTune AI", 80);
  const senderDomain = String(body?.senderDomain ?? "").trim().toLowerCase();
  const supportEmail = String(body?.supportEmail ?? "").trim().toLowerCase();
  const dailyLimit = Math.trunc(Number(body?.dailyLimit ?? 100));
  const monthlyLimit = Math.trunc(Number(body?.monthlyLimit ?? 3000));
  const alertThresholdPct = Math.trunc(Number(body?.alertThresholdPct ?? 80));

  if (senderEmail && !isValidEmail(senderEmail)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "senderEmail must be a valid email address.");
  }
  if (!senderName) {
    throw new GatewayError(400, "VALIDATION_ERROR", "senderName is required.");
  }
  if (senderDomain && !isValidDomain(senderDomain)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "senderDomain must be a valid domain hostname (no scheme or path).");
  }
  if (supportEmail && !isValidEmail(supportEmail)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "supportEmail must be a valid email address.");
  }
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "dailyLimit must be an integer between 1 and 100000.");
  }
  if (!Number.isInteger(monthlyLimit) || monthlyLimit < 1 || monthlyLimit > 3000000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "monthlyLimit must be an integer between 1 and 3000000.");
  }
  if (!Number.isInteger(alertThresholdPct) || alertThresholdPct < 50 || alertThresholdPct > 99) {
    throw new GatewayError(400, "VALIDATION_ERROR", "alertThresholdPct must be between 50 and 99.");
  }

  const ts = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO platform_email_settings (id, sender_email, sender_name, sender_domain, support_email, daily_limit, monthly_limit, alert_threshold_pct, updated_by_admin_id, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           sender_email = excluded.sender_email,
           sender_name = excluded.sender_name,
           sender_domain = excluded.sender_domain,
           support_email = excluded.support_email,
           daily_limit = excluded.daily_limit,
           monthly_limit = excluded.monthly_limit,
           alert_threshold_pct = excluded.alert_threshold_pct,
           updated_by_admin_id = excluded.updated_by_admin_id,
           updated_at = excluded.updated_at`,
      )
      .bind(senderEmail, senderName, senderDomain, supportEmail, dailyLimit, monthlyLimit, alertThresholdPct, platformCtx.platformAdminId, ts),
    db
      .prepare(
        `INSERT INTO platform_audit_logs (platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at)
         VALUES (?, ?, 'UPDATE_PLATFORM_EMAIL_SETTINGS', NULL, 'PlatformEmailSettings', '1', ?, ?, ?, ?)`,
      )
      .bind(
        platformCtx.platformAdminId,
        platformCtx.email,
        reason,
        JSON.stringify({ senderEmail, senderName, senderDomain, supportEmail, dailyLimit, monthlyLimit, alertThresholdPct }),
        correlationId,
        ts,
      ),
  ]);
  return getPlatformEmailSettings(db);
}

export async function getPlatformEmailStatus(db, env = {}) {
  const settings = await getPlatformEmailSettings(db);
  const providerMode = resolveEmailProviderMode(env);
  const apiKeyConfigured = Boolean(env?.RESEND_API_KEY && String(env.RESEND_API_KEY).trim().length > 0);
  const liveEmailEnabled = providerMode === "resend" && apiKeyConfigured && Boolean(settings.senderEmail);
  const ts = nowIso();
  const dKey = dayPeriodKey(ts);
  const mKey = monthPeriodKey(ts);

  let dayRow = null;
  let monthRow = null;
  let outboxRows = [];
  let recentInquiries = 0;
  try {
    [dayRow, monthRow] = await Promise.all([
      db.prepare("SELECT sent_count, alert_sent_at FROM email_quota_counters WHERE period_key = ?").bind(dKey).first(),
      db.prepare("SELECT sent_count, alert_sent_at FROM email_quota_counters WHERE period_key = ?").bind(mKey).first(),
    ]);
    const grp = await db.prepare("SELECT status, COUNT(*) AS cnt FROM transactional_email_outbox GROUP BY status").all();
    outboxRows = grp?.results || [];
    const inq = await db.prepare("SELECT COUNT(*) AS cnt FROM contact_inquiries").first();
    recentInquiries = Number(inq?.cnt || 0);
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  const dailySent = Number(dayRow?.sent_count || 0);
  const monthlySent = Number(monthRow?.sent_count || 0);
  const outboxCounts = {};
  for (const r of outboxRows) outboxCounts[r.status] = Number(r.cnt || 0);

  return {
    settings,
    providerMode,
    apiKeyConfigured,
    liveEmailEnabled,
    quotas: {
      daily: {
        periodKey: dKey,
        sent: dailySent,
        limit: settings.dailyLimit,
        percentage: settings.dailyLimit > 0 ? Number(((dailySent / settings.dailyLimit) * 100).toFixed(1)) : 0,
        alertSentAt: dayRow?.alert_sent_at || null,
      },
      monthly: {
        periodKey: mKey,
        sent: monthlySent,
        limit: settings.monthlyLimit,
        percentage: settings.monthlyLimit > 0 ? Number(((monthlySent / settings.monthlyLimit) * 100).toFixed(1)) : 0,
        alertSentAt: monthRow?.alert_sent_at || null,
      },
    },
    outboxCounts,
    contactInquiriesCount: recentInquiries,
  };
}

export async function listContactInquiries(db, { page = 1, pageSize = 25 } = {}) {
  const safePage = Math.max(1, Math.trunc(Number(page) || 1));
  const safeSize = Math.min(100, Math.max(1, Math.trunc(Number(pageSize) || 25)));
  const offset = (safePage - 1) * safeSize;
  const [totalRow, rows] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS cnt FROM contact_inquiries").first(),
    db
      .prepare(
        `SELECT id, name, email, company_name, subject, message, locale, outbox_id, status, correlation_id, created_at
         FROM contact_inquiries
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(safeSize, offset)
      .all(),
  ]);
  return {
    items: (rows?.results || []).map((r) => ({
      id: Number(r.id),
      name: r.name,
      email: r.email,
      companyName: r.company_name,
      subject: r.subject,
      message: r.message,
      locale: r.locale,
      outboxId: r.outbox_id !== null ? Number(r.outbox_id) : null,
      status: r.status,
      correlationId: r.correlation_id,
      createdAt: r.created_at,
    })),
    total: Number(totalRow?.cnt || 0),
    page: safePage,
    pageSize: safeSize,
  };
}

// ── Tenant Email Settings & DNS TXT Verification ─────────────────────────

export async function getTenantEmailSettings(db, companyId) {
  const cid = Number(companyId);
  let row = null;
  try {
    row = await db
      .prepare(
        `SELECT company_id, email_domain, reply_to_email, verification_token, verification_status,
                verified_at, last_check_at, last_check_error, default_locale, updated_at
         FROM tenant_email_settings
         WHERE company_id = ?`,
      )
      .bind(cid)
      .first();
  } catch (err) {
    if (isMissingTableError(err)) row = null;
    else throw err;
  }
  const platform = await getPlatformEmailSettings(db);
  if (!row) {
    return {
      companyId: cid,
      emailDomain: "",
      replyToEmail: "",
      verificationStatus: "unconfigured",
      verificationRecordHost: "",
      verificationRecordValue: "",
      verifiedAt: null,
      lastCheckAt: null,
      lastCheckError: null,
      defaultLocale: "en",
      platformSenderEmail: platform.senderEmail,
      platformSenderName: platform.senderName,
      updatedAt: null,
    };
  }
  return {
    companyId: cid,
    emailDomain: row.email_domain || "",
    replyToEmail: row.reply_to_email || "",
    verificationStatus: row.verification_status || "unconfigured",
    verificationRecordHost: row.email_domain ? `_tasktune-verify.${row.email_domain}` : "",
    verificationRecordValue: row.verification_token || "",
    verifiedAt: row.verified_at || null,
    lastCheckAt: row.last_check_at || null,
    lastCheckError: row.last_check_error || null,
    defaultLocale: row.default_locale || "en",
    platformSenderEmail: platform.senderEmail,
    platformSenderName: platform.senderName,
    updatedAt: row.updated_at || null,
  };
}

export async function updateTenantEmailSettings(db, tenant, body, correlationId = "") {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Workspace Admin or CEO can update company email settings.");
  }
  const cid = Number(tenant.companyId);
  const emailDomain = String(body?.emailDomain ?? "").trim().toLowerCase();
  const replyToEmail = String(body?.replyToEmail ?? "").trim().toLowerCase();
  const defaultLocale = normalizeLocale(body?.defaultLocale || "en");

  if (emailDomain && !isValidDomain(emailDomain)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "emailDomain must be a valid hostname (no protocol, path, or IP).");
  }
  if (replyToEmail && !isValidEmail(replyToEmail)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "replyToEmail must be a valid email address.");
  }

  const existing = await db
    .prepare("SELECT email_domain, verification_token, verification_status, verified_at, created_at FROM tenant_email_settings WHERE company_id = ?")
    .bind(cid)
    .first();

  let verificationToken = existing?.verification_token || null;
  let verificationStatus = existing?.verification_status || "unconfigured";
  let verifiedAt = existing?.verified_at || null;
  let lastCheckError = null;

  if (!emailDomain) {
    verificationToken = null;
    verificationStatus = "unconfigured";
    verifiedAt = null;
  } else if (!existing || existing.email_domain !== emailDomain || !verificationToken) {
    const rand = crypto.randomUUID().replace(/-/g, "");
    verificationToken = `tasktune-verify=${rand}`;
    verificationStatus = "pending";
    verifiedAt = null;
  }

  const ts = nowIso();
  await db.batch([
    db
      .prepare(
        `INSERT INTO tenant_email_settings (company_id, email_domain, reply_to_email, verification_token, verification_status, verified_at, last_check_at, last_check_error, default_locale, updated_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
         ON CONFLICT (company_id) DO UPDATE SET
           email_domain = excluded.email_domain,
           reply_to_email = excluded.reply_to_email,
           verification_token = excluded.verification_token,
           verification_status = excluded.verification_status,
           verified_at = excluded.verified_at,
           last_check_error = excluded.last_check_error,
           default_locale = excluded.default_locale,
           updated_by_user_id = excluded.updated_by_user_id,
           updated_at = excluded.updated_at`,
      )
      .bind(cid, emailDomain || null, replyToEmail || null, verificationToken, verificationStatus, verifiedAt, lastCheckError, defaultLocale, Number(tenant.userId), existing?.created_at || ts, ts),
    db
      .prepare(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
         VALUES (?, ?, 'UPDATE_TENANT_EMAIL_SETTINGS', 'TenantEmailSettings', ?, ?, ?, ?)`,
      )
      .bind(cid, Number(tenant.userId), String(cid), correlationId, JSON.stringify({ emailDomain, replyToEmail, defaultLocale, verificationStatus }), ts),
  ]);
  return getTenantEmailSettings(db, cid);
}

async function queryDohTxtRecords(dohUrl, name, fetchImpl) {
  const u = new URL(dohUrl);
  u.searchParams.set("name", name);
  u.searchParams.set("type", "TXT");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  try {
    const resp = await fetchImpl(u.toString(), {
      method: "GET",
      headers: { Accept: "application/dns-json" },
      redirect: "manual",
      signal: ctrl.signal,
    });
    if (!resp.ok) throw new Error(`DoH HTTP ${resp.status}`);
    const data = await resp.json();
    const answers = Array.isArray(data?.Answer) ? data.Answer : [];
    return answers
      .filter((a) => Number(a?.type) === 16 && typeof a?.data === "string")
      .map((a) => a.data.replace(/^"|"$/g, "").replace(/"\s*"/g, "").trim());
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyTenantEmailDomain(db, tenant, env = {}, correlationId = "") {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Workspace Admin or CEO can verify the company email domain.");
  }
  const cid = Number(tenant.companyId);
  const row = await db
    .prepare("SELECT email_domain, verification_token FROM tenant_email_settings WHERE company_id = ?")
    .bind(cid)
    .first();
  if (!row || !row.email_domain || !row.verification_token) {
    throw new GatewayError(400, "DOMAIN_NOT_CONFIGURED", "Save a company email domain before running DNS verification.");
  }

  const dohUrl = resolveDohUrl(env);
  const fetchImpl = env?.DNS_RESOLVER_FETCH || (typeof fetch === "function" ? fetch : null);
  if (typeof fetchImpl !== "function") {
    throw new GatewayError(503, "DNS_VERIFIER_UNAVAILABLE", "DNS lookup adapter is unavailable.");
  }

  const ts = nowIso();
  const host = `_tasktune-verify.${row.email_domain}`;
  let matched = false;
  let errMsg = null;
  try {
    const primary = await queryDohTxtRecords(dohUrl, host, fetchImpl);
    matched = primary.some((txt) => txt === row.verification_token || txt.includes(row.verification_token));
    if (!matched) {
      const rootTxt = await queryDohTxtRecords(dohUrl, row.email_domain, fetchImpl);
      matched = rootTxt.some((txt) => txt === row.verification_token || txt.includes(row.verification_token));
    }
    if (!matched) {
      errMsg = `TXT record '${row.verification_token}' not found at ${host} or ${row.email_domain}.`;
    }
  } catch (err) {
    errMsg = `DNS verification lookup failed: ${String(err?.message || "unknown").slice(0, 180)}`;
  }

  const status = matched ? "verified" : "failed";
  await db.batch([
    db
      .prepare(
        `UPDATE tenant_email_settings
         SET verification_status = ?, verified_at = ?, last_check_at = ?, last_check_error = ?, updated_at = ?
         WHERE company_id = ?`,
      )
      .bind(status, matched ? ts : null, ts, errMsg, ts, cid),
    db
      .prepare(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'TenantEmailSettings', ?, ?, ?, ?)`,
      )
      .bind(cid, Number(tenant.userId), matched ? "EMAIL_DOMAIN_VERIFIED" : "EMAIL_DOMAIN_VERIFY_FAILED", String(cid), correlationId, JSON.stringify({ domain: row.email_domain, status }), ts),
  ]);
  return getTenantEmailSettings(db, cid);
}

export async function listTenantEmailOutbox(db, tenant, { page = 1, pageSize = 25 } = {}) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Workspace Admin or CEO can view company email delivery logs.");
  }
  const cid = Number(tenant.companyId);
  const safePage = Math.max(1, Math.trunc(Number(page) || 1));
  const safeSize = Math.min(100, Math.max(1, Math.trunc(Number(pageSize) || 25)));
  const offset = (safePage - 1) * safeSize;

  // NEVER select html_body or text_body — protects one-time auth/invite tokens!
  const [totalRow, rows] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS cnt FROM transactional_email_outbox WHERE company_id = ?").bind(cid).first(),
    db
      .prepare(
        `SELECT id, template_key, priority, locale, recipient_email, from_header, reply_to_email,
                subject, status, attempts, max_attempts, provider, provider_message_id, last_error, created_at, updated_at, sent_at
         FROM transactional_email_outbox
         WHERE company_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(cid, safeSize, offset)
      .all(),
  ]);

  return {
    items: (rows?.results || []).map((r) => ({
      id: Number(r.id),
      templateKey: r.template_key,
      priority: Number(r.priority),
      locale: r.locale,
      recipientEmail: r.recipient_email,
      fromHeader: r.from_header,
      replyToEmail: r.reply_to_email,
      subject: r.subject,
      status: r.status,
      attempts: Number(r.attempts),
      maxAttempts: Number(r.max_attempts),
      provider: r.provider,
      providerMessageId: r.provider_message_id,
      lastError: r.last_error,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      sentAt: r.sent_at,
    })),
    total: Number(totalRow?.cnt || 0),
    page: safePage,
    pageSize: safeSize,
  };
}

// ── Outbox Enqueue, Quota Accounting, 80% Operator Alert & Priority Drain ─

async function checkAndIncrementQuotaAlert(db, env, settings, ts) {
  const dKey = dayPeriodKey(ts);
  const mKey = monthPeriodKey(ts);
  const periods = [
    { key: dKey, limit: settings.dailyLimit },
    { key: mKey, limit: settings.monthlyLimit },
  ];

  for (const p of periods) {
    await db
      .prepare(
        `INSERT INTO email_quota_counters (period_key, sent_count, alert_sent_at, updated_at)
         VALUES (?, 1, NULL, ?)
         ON CONFLICT (period_key) DO UPDATE SET
           sent_count = sent_count + 1,
           updated_at = excluded.updated_at`,
      )
      .bind(p.key, ts)
      .run();

    const row = await db
      .prepare("SELECT sent_count, alert_sent_at FROM email_quota_counters WHERE period_key = ?")
      .bind(p.key)
      .first();
    const sent = Number(row?.sent_count || 0);
    if (!row?.alert_sent_at && p.limit > 0 && sent * 100 >= p.limit * settings.alertThresholdPct) {
      const claim = await db
        .prepare("UPDATE email_quota_counters SET alert_sent_at = ?, updated_at = ? WHERE period_key = ? AND alert_sent_at IS NULL")
        .bind(ts, ts, p.key)
        .run();
      if (claim?.meta?.changes) {
        const pct = Number(((sent / p.limit) * 100).toFixed(1));
        await db
          .prepare(
            `INSERT INTO platform_audit_logs (platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at)
             VALUES (NULL, 'system', 'EMAIL_QUOTA_80_PCT_ALERT', NULL, 'EmailQuota', ?, ?, ?, '', ?)`,
          )
          .bind(
            p.key,
            `Email quota reached ${pct}% for ${p.key}`,
            JSON.stringify({ periodKey: p.key, sentCount: sent, limit: p.limit, percentage: pct, thresholdPct: settings.alertThresholdPct }),
            ts,
          )
          .run()
          .catch(() => {});

        const alertRecipient = settings.supportEmail || settings.senderEmail;
        if (alertRecipient && isValidEmail(alertRecipient)) {
          await enqueueTransactionalEmail(db, env, {
            companyId: 0,
            templateKey: "operator_quota_alert",
            recipientEmail: alertRecipient,
            locale: "en",
            vars: { periodKey: p.key, sentCount: sent, limit: p.limit, percentage: pct },
            idempotencyKey: `quota-alert:${p.key}`,
            dispatchNow: false,
          }).catch(() => {});
        }
      }
    }
  }
}

async function hasAvailableQuota(db, settings, ts) {
  const dKey = dayPeriodKey(ts);
  const mKey = monthPeriodKey(ts);
  const [dayRow, monthRow] = await Promise.all([
    db.prepare("SELECT sent_count FROM email_quota_counters WHERE period_key = ?").bind(dKey).first(),
    db.prepare("SELECT sent_count FROM email_quota_counters WHERE period_key = ?").bind(mKey).first(),
  ]);
  if (Number(dayRow?.sent_count || 0) >= settings.dailyLimit) {
    return { allowed: false, reason: "DAILY_QUOTA_REACHED", retryAt: nextUtcMidnightIso(Date.parse(ts)) };
  }
  if (Number(monthRow?.sent_count || 0) >= settings.monthlyLimit) {
    return { allowed: false, reason: "MONTHLY_QUOTA_REACHED", retryAt: nextUtcMonthStartIso(Date.parse(ts)) };
  }
  return { allowed: true };
}

async function dispatchSingleOutboxRow(db, env, row, settings) {
  const mode = resolveEmailProviderMode(env);
  const ts = nowIso();

  if (mode === "disabled") {
    await db
      .prepare("UPDATE transactional_email_outbox SET status = 'Queued', provider = 'disabled', last_error = 'EMAIL_PROVIDER_DISABLED', updated_at = ? WHERE id = ?")
      .bind(ts, row.id)
      .run();
    return { id: Number(row.id), status: "Queued", reason: "EMAIL_PROVIDER_DISABLED" };
  }

  // Operator quota alerts bypass cap so the operator actually receives the 80% warning!
  if (row.template_key !== "operator_quota_alert") {
    const quota = await hasAvailableQuota(db, settings, ts);
    if (!quota.allowed) {
      await db
        .prepare("UPDATE transactional_email_outbox SET status = 'DeferredQuota', next_attempt_at = ?, last_error = ?, updated_at = ? WHERE id = ?")
        .bind(quota.retryAt, quota.reason, ts, row.id)
        .run();
      return { id: Number(row.id), status: "DeferredQuota", reason: quota.reason, nextAttemptAt: quota.retryAt };
    }
  }

  const claim = await db
    .prepare("UPDATE transactional_email_outbox SET status = 'Sending', updated_at = ? WHERE id = ? AND status IN ('Queued', 'DeferredQuota', 'Failed')")
    .bind(ts, row.id)
    .run();
  if (!claim?.meta?.changes) {
    return { id: Number(row.id), skipped: true };
  }

  const attempts = Number(row.attempts || 0) + 1;
  try {
    let sendRes;
    if (mode === "local_fake") {
      if (typeof env?.LOCAL_FAKE_EMAIL_ADAPTER === "function") {
        sendRes = await env.LOCAL_FAKE_EMAIL_ADAPTER({
          from: row.from_header,
          to: row.recipient_email,
          replyTo: row.reply_to_email || undefined,
          subject: row.subject,
          html: row.html_body,
          text: row.text_body,
          idempotencyKey: row.idempotency_key,
          templateKey: row.template_key,
        });
      } else {
        sendRes = { provider: "local_fake", messageId: `local-fake-${row.id}-${row.idempotency_key.slice(0, 8)}` };
      }
    } else if (mode === "resend") {
      if (!settings.senderEmail) {
        throw new GatewayError(503, "EMAIL_SENDER_NOT_CONFIGURED", "Platform sender_email must be configured before sending via Resend.");
      }
      sendRes = await sendViaResendHttp({
        from: row.from_header,
        to: row.recipient_email,
        replyTo: row.reply_to_email || null,
        subject: row.subject,
        html: row.html_body,
        text: row.text_body,
        idempotencyKey: row.idempotency_key,
        env,
      });
    } else {
      throw new GatewayError(503, "EMAIL_PROVIDER_DISABLED", "Unsupported email provider mode.");
    }

    const doneTs = nowIso();
    await db
      .prepare(
        `UPDATE transactional_email_outbox
         SET status = 'Sent', provider = ?, provider_message_id = ?, attempts = ?, last_error = NULL, sent_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(sendRes.provider || mode, sendRes.messageId || `msg-${row.id}`, attempts, doneTs, doneTs, row.id)
      .run();

    // Mirror into tenant-scoped email_delivery_log for tenant messages
    if (Number(row.company_id) > 0) {
      try {
        const seq = await db
          .prepare(
            `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'email_delivery_log', 1)
             ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
             RETURNING next_value`,
          )
          .bind(Number(row.company_id))
          .first();
        await db
          .prepare(
            `INSERT OR IGNORE INTO email_delivery_log (company_id, id, outbox_event_id, idempotency_key, recipient_email, subject, provider, provider_message_id, status, attempts, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Sent', ?, ?, ?)`,
          )
          .bind(
            Number(row.company_id),
            Number(seq.next_value),
            Number(row.id),
            row.idempotency_key,
            row.recipient_email,
            row.subject,
            sendRes.provider || mode,
            sendRes.messageId || `msg-${row.id}`,
            attempts,
            doneTs,
            doneTs,
          )
          .run();
      } catch { /* non-fatal mirror */ }
    }

    if (row.template_key !== "operator_quota_alert") {
      await checkAndIncrementQuotaAlert(db, env, settings, doneTs);
    }

    return { id: Number(row.id), status: "Sent", providerMessageId: sendRes.messageId };
  } catch (err) {
    const failTs = nowIso();
    const isAmbiguousTimeout = err?.name === "AbortError" || /timeout/i.test(String(err?.message || ""));
    if (isAmbiguousTimeout) {
      await db
        .prepare("UPDATE transactional_email_outbox SET status = 'Queued', attempts = ?, last_error = 'AmbiguousTimeout: reconciliation required', updated_at = ? WHERE id = ?")
        .bind(attempts, failTs, row.id)
        .run();
      return { id: Number(row.id), status: "Queued", ambiguousTimeout: true };
    }
    const httpStatus = Number(err?.httpStatus || 0);
    const isHard4xx = httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429;
    const isConfigMissing = err instanceof GatewayError && err.status === 503;
    const maxAttempts = Number(row.max_attempts || 5);
    const nextStatus = isConfigMissing
      ? "Queued"
      : isHard4xx || attempts >= maxAttempts
        ? "DeadLetter"
        : "Failed";
    const backoffSec = Math.min(3600, 60 * Math.pow(2, Math.max(0, attempts - 1)));
    const nextAttemptAt = new Date(Date.now() + backoffSec * 1000).toISOString();
    await db
      .prepare("UPDATE transactional_email_outbox SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ? WHERE id = ?")
      .bind(nextStatus, attempts, nextAttemptAt, String(err?.code || err?.message || "send failed").slice(0, 300), failTs, row.id)
      .run();
    return { id: Number(row.id), status: nextStatus, error: String(err?.code || err?.message || "send failed").slice(0, 160) };
  }
}

export async function enqueueTransactionalEmail(db, env = {}, {
  companyId = 0,
  templateKey,
  recipientEmail,
  locale = "en",
  vars = {},
  replyToEmail = null,
  companyName = "",
  idempotencyKey = null,
  correlationId = "",
  dispatchNow = true,
}) {
  const normEmail = String(recipientEmail || "").trim().toLowerCase();
  if (!isValidEmail(normEmail)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Valid recipient email is required.");
  }
  const cid = Number(companyId || 0);
  const key = (idempotencyKey && String(idempotencyKey).trim()) || `${templateKey}:${cid}:${normEmail}:${crypto.randomUUID()}`;

  // Check if schema exists (keeps pre-0021 legacy unit tests passing without breaking them)
  let settings;
  try {
    const existing = await db
      .prepare("SELECT id, status, provider_message_id FROM transactional_email_outbox WHERE idempotency_key = ?")
      .bind(key)
      .first();
    if (existing) {
      return {
        outboxId: Number(existing.id),
        status: existing.status,
        providerMessageId: existing.provider_message_id || null,
        deduplicated: true,
      };
    }
    settings = await getPlatformEmailSettings(db);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { skippedLegacySchema: true, status: "Disabled" };
    }
    throw err;
  }

  // Tenant metadata lookup (company name, reply-to, default locale)
  let resolvedCompanyName = companyName || "";
  let resolvedReplyTo = replyToEmail && isValidEmail(replyToEmail) ? replyToEmail.trim().toLowerCase() : null;
  let resolvedLocale = normalizeLocale(locale);
  if (cid > 0) {
    try {
      const [comp, tSet] = await Promise.all([
        !resolvedCompanyName ? db.prepare("SELECT name FROM companies WHERE id = ?").bind(cid).first() : null,
        db.prepare("SELECT reply_to_email, default_locale FROM tenant_email_settings WHERE company_id = ?").bind(cid).first(),
      ]);
      if (!resolvedCompanyName && comp?.name) resolvedCompanyName = comp.name;
      if (!resolvedReplyTo && tSet?.reply_to_email && isValidEmail(tSet.reply_to_email)) {
        resolvedReplyTo = tSet.reply_to_email;
      }
      if (!locale && tSet?.default_locale) resolvedLocale = normalizeLocale(tSet.default_locale);
    } catch (err) {
      if (!isMissingTableError(err)) throw err;
    }
  }

  // Bounce suppression check (skip only operator quota alert)
  let suppressed = false;
  if (templateKey !== "operator_quota_alert") {
    const bouncedTx = await db
      .prepare("SELECT id FROM transactional_email_outbox WHERE lower(recipient_email) = ? AND status = 'Bounced' LIMIT 1")
      .bind(normEmail)
      .first();
    let bouncedLegacy = null;
    if (!bouncedTx && cid > 0) {
      try {
        bouncedLegacy = await db
          .prepare("SELECT id FROM email_delivery_log WHERE company_id = ? AND lower(recipient_email) = ? AND status = 'Bounced' LIMIT 1")
          .bind(cid, normEmail)
          .first();
      } catch { /* ignore */ }
    }
    suppressed = Boolean(bouncedTx || bouncedLegacy);
  }

  const senderEmail = settings.senderEmail || (resolveEmailProviderMode(env) === "local_fake" ? "no-reply@tasktune.local.invalid" : "unconfigured@tasktune.invalid");
  const fromHeader = buildFromHeader({
    companyName: resolvedCompanyName,
    senderName: settings.senderName || "TaskTune AI",
    senderEmail,
  });

  const rendered = renderTransactionalEmail({
    templateKey,
    locale: resolvedLocale,
    vars: { ...vars, companyName: resolvedCompanyName },
  });
  const priority = EMAIL_PRIORITY[templateKey] ?? 50;
  const ts = nowIso();
  const mode = resolveEmailProviderMode(env);
  const initialStatus = suppressed ? "Suppressed" : "Queued";
  const initialError = suppressed ? "RECIPIENT_BOUNCED_SUPPRESSED" : mode === "disabled" ? "EMAIL_PROVIDER_DISABLED" : null;

  const inserted = await db
    .prepare(
      `INSERT INTO transactional_email_outbox
         (company_id, idempotency_key, template_key, priority, locale, recipient_email, from_header, reply_to_email,
          subject, html_body, text_body, status, attempts, max_attempts, next_attempt_at, provider, last_error, correlation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 5, ?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .bind(
      cid,
      key,
      templateKey,
      priority,
      resolvedLocale,
      normEmail,
      fromHeader,
      resolvedReplyTo,
      rendered.subject,
      rendered.htmlBody,
      rendered.textBody,
      initialStatus,
      ts,
      mode,
      initialError,
      correlationId || "",
      ts,
      ts,
    )
    .first();

  const outboxId = Number(inserted.id);
  if (suppressed) {
    return { outboxId, status: "Suppressed", deduplicated: false };
  }
  if (dispatchNow && mode !== "disabled") {
    const row = await db.prepare("SELECT * FROM transactional_email_outbox WHERE id = ?").bind(outboxId).first();
    const res = await dispatchSingleOutboxRow(db, env, row, settings);
    return { outboxId, ...res, deduplicated: false };
  }
  return { outboxId, status: "Queued", provider: mode, deduplicated: false };
}

export async function drainTransactionalEmailOutbox(db, env = {}, { maxBatch = 10, maxCpuMs = 6 } = {}) {
  const startedAt = performance.now();
  const mode = resolveEmailProviderMode(env);
  if (mode === "disabled") {
    return { drained: 0, mode, skippedReason: "EMAIL_PROVIDER_DISABLED" };
  }
  let settings;
  let dueRows = [];
  const ts = nowIso();
  const limit = Math.min(25, Math.max(1, Math.trunc(Number(maxBatch) || 10)));
  try {
    settings = await getPlatformEmailSettings(db);
    const res = await db
      .prepare(
        `SELECT * FROM transactional_email_outbox
         WHERE status IN ('Queued', 'DeferredQuota', 'Failed') AND next_attempt_at <= ?
         ORDER BY priority ASC, next_attempt_at ASC, id ASC
         LIMIT ?`,
      )
      .bind(ts, limit)
      .all();
    dueRows = res?.results || [];
  } catch (err) {
    if (isMissingTableError(err)) return { drained: 0, mode, skippedReason: "SCHEMA_NOT_READY" };
    throw err;
  }

  const results = [];
  for (const row of dueRows) {
    if (performance.now() - startedAt > maxCpuMs) break;
    const outcome = await dispatchSingleOutboxRow(db, env, row, settings);
    results.push(outcome);
    if (outcome.status === "DeferredQuota") break;
  }
  return {
    mode,
    drained: results.length,
    sent: results.filter((r) => r.status === "Sent").length,
    deferred: results.filter((r) => r.status === "DeferredQuota").length,
    failed: results.filter((r) => r.status === "Failed" || r.status === "DeadLetter").length,
    results,
  };
}

// ── Public Contact Inquiry Handler ───────────────────────────────────────

export async function handleContactInquiry(db, env = {}, { name = "", email = "", companyName = "", subject = "", message = "", locale = "en", ip = "local", correlationId = "" }) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanMessage = String(message || "").trim();
  const cleanName = sanitizeHeaderValue(name, 100);
  const cleanCompany = sanitizeHeaderValue(companyName, 120);
  const cleanSubject = sanitizeHeaderValue(subject, 160);
  const cleanLocale = normalizeLocale(locale);

  if (!isValidEmail(cleanEmail) || !cleanMessage || cleanMessage.length > 2000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Valid email and message (1..2000 chars) are required.");
  }

  const mode = resolveEmailProviderMode(env);
  const ts = nowIso();
  const ipHash = (await sha256Hex(`contact:${ip}`)).slice(0, 32);

  let inquiryId = null;
  let outboxId = null;
  let deliveryStatus = mode === "disabled" ? "DeliveryDisabled" : "Queued";

  try {
    const ins = await db
      .prepare(
        `INSERT INTO contact_inquiries (name, email, company_name, subject, message, locale, ip_hash, outbox_id, status, correlation_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
         RETURNING id`,
      )
      .bind(cleanName, cleanEmail, cleanCompany, cleanSubject, cleanMessage, cleanLocale, ipHash, deliveryStatus, correlationId || "", ts)
      .first();
    inquiryId = Number(ins.id);

    const settings = await getPlatformEmailSettings(db);
    const supportRecipient = settings.supportEmail || settings.senderEmail;
    if (supportRecipient && isValidEmail(supportRecipient)) {
      const enq = await enqueueTransactionalEmail(db, env, {
        companyId: 0,
        templateKey: "contact_inquiry",
        recipientEmail: supportRecipient,
        replyToEmail: cleanEmail,
        locale: cleanLocale,
        vars: {
          name: cleanName,
          email: cleanEmail,
          companyName: cleanCompany,
          subject: cleanSubject,
          message: cleanMessage,
          correlationId,
        },
        idempotencyKey: `contact:${inquiryId}`,
        correlationId,
        dispatchNow: true,
      });
      outboxId = enq.outboxId ?? null;
      if (enq.status === "Sent") deliveryStatus = "Sent";
      else if (mode === "disabled") deliveryStatus = "DeliveryDisabled";
      else deliveryStatus = "Queued";
    }
    await db
      .prepare("UPDATE contact_inquiries SET outbox_id = ?, status = ? WHERE id = ?")
      .bind(outboxId, deliveryStatus, inquiryId)
      .run();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
  }

  return {
    accepted: true,
    inquiryId,
    outboxId,
    emailDeliveryMode: mode,
    deliveryStatus,
  };
}
