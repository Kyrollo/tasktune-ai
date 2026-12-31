// CF-06 R2 Quarantine Storage, Fail-Closed HTTPS Malware Scanner, Email Outbox & Idempotent Async Jobs
// Zero local filesystem or raw TCP dependencies; all external I/O via injected adapters.

import { GatewayError, jsonResponse, readBoundedBody } from "./errors.mjs";
import { sha256Hex, constantTimeEqualBytes } from "./password_policy.mjs";
import { isActionAllowedInLifecycle } from "./tenant_lifecycle.mjs";

const EICAR_SIGNATURE = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const CALLBACK_TOLERANCE_SEC = 300;

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/csv",
  "image/png",
  "image/jpeg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function nowIso() {
  return new Date().toISOString();
}

export async function signWebhookHmac(secret, payloadText) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payloadText)));
  return Array.from(sig).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyWebhookHmac(secret, payloadText, signatureHex) {
  if (!secret || typeof signatureHex !== "string" || !/^[a-f0-9]{64}$/i.test(signatureHex)) return false;
  const expected = await signWebhookHmac(secret, payloadText);
  const enc = new TextEncoder();
  return constantTimeEqualBytes(enc.encode(expected), enc.encode(signatureHex.toLowerCase()));
}

export function sniffMimeType(contentBytes) {
  const bytes = contentBytes instanceof Uint8Array ? contentBytes : new Uint8Array(contentBytes || []);
  if (bytes.byteLength === 0) return "empty";
  // Reject Windows PE/MZ or Linux ELF executables
  if (bytes.byteLength >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return "application/x-msdownload";
  if (bytes.byteLength >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return "application/x-elf";
  // PDF: %PDF-
  if (bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return "application/pdf";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  // JPEG: FF D8 FF
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // ZIP (DOCX / XLSX): 50 4B 03 04
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "application/zip";
  // Check plain text / CSV safety (no NUL bytes, no script/html/svg active payloads)
  for (let i = 0; i < Math.min(bytes.byteLength, 4096); i += 1) {
    if (bytes[i] === 0) return "application/octet-stream";
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 1024)).trimStart().toLowerCase();
  if (/^<!doctype\s+html|^<html|^<script|^<svg\b/.test(head)) return "text/html";
  return "text/plain";
}

export function createDeterministicMalwareScanner() {
  return async ({ contentBytes, bytes }) => {
    const raw = contentBytes ?? bytes;
    if (raw) {
      const text = new TextDecoder("utf-8", { fatal: false }).decode(raw instanceof Uint8Array ? raw : new Uint8Array(raw));
      if (text.includes(EICAR_SIGNATURE)) {
        return { status: "Infected", reference: "eicar-test-sig" };
      }
    }
    return { status: "Clean", reference: "clean-ok" };
  };
}

function isMimeMatch(declared, sniffed) {
  if (declared === "application/pdf") return sniffed === "application/pdf";
  if (declared === "image/png") return sniffed === "image/png";
  if (declared === "image/jpeg") return sniffed === "image/jpeg";
  if (declared === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      declared === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return sniffed === "application/zip";
  }
  if (declared === "text/plain" || declared === "text/csv") return sniffed === "text/plain";
  return false;
}

// ── R2 File Storage & Quarantine + Fail-Closed Scanner ───────────────────

export async function uploadAttachmentToQuarantine(
  repo,
  r2Bucket,
  { taskId, fileName, contentType, contentBytes, correlationId = "", enforceMimeSniff = false, maxFileBytes = MAX_UPLOAD_BYTES, maxStorageBytes = null },
) {
  if (!await repo.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const safeName = String(fileName || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  if (!safeName) throw new GatewayError(400, "VALIDATION_ERROR", "Valid fileName is required.");
  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new GatewayError(400, "UNSUPPORTED_MEDIA_TYPE", `Disallowed content type: ${contentType}`);
  }
  const bytes = contentBytes instanceof Uint8Array ? contentBytes : new TextEncoder().encode(String(contentBytes || ""));
  const effectiveMaxFile = Math.min(MAX_UPLOAD_BYTES, Number(maxFileBytes || MAX_UPLOAD_BYTES));
  if (bytes.byteLength === 0 || bytes.byteLength > effectiveMaxFile) {
    throw new GatewayError(400, "FILE_SIZE_INVALID", `File size must be between 1 byte and ${effectiveMaxFile} bytes.`);
  }
  if (enforceMimeSniff) {
    const sniffed = sniffMimeType(bytes);
    if (!isMimeMatch(contentType, sniffed)) {
      throw new GatewayError(400, "MIME_MISMATCH", `Declared content type '${contentType}' does not match sniffed bytes '${sniffed}'.`);
    }
  }
  if (maxStorageBytes !== null && Number.isFinite(Number(maxStorageBytes))) {
    const usedRow = await repo.db
      .prepare("SELECT COALESCE(SUM(size_bytes), 0) AS used FROM task_attachments WHERE company_id = ?")
      .bind(repo.companyId)
      .first();
    if (Number(usedRow?.used || 0) + bytes.byteLength > Number(maxStorageBytes)) {
      throw new GatewayError(402, "PLAN_LIMIT_EXCEEDED", `Tenant storage quota exceeded (limit=${maxStorageBytes} bytes).`);
    }
  }

  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  const contentSha256 = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const attId = await repo.allocateId("task_attachments");
  // Never trust user-supplied object keys — always server-derived tenant-prefixed quarantine path
  const r2ObjectKey = `quarantine/company-${repo.companyId}/task-${Number(taskId)}/${attId}-${safeName}`;
  if (r2Bucket && typeof r2Bucket.put === "function") {
    await r2Bucket.put(r2ObjectKey, bytes, { httpMetadata: { contentType }, customMetadata: { companyId: String(repo.companyId), taskId: String(taskId), sha256: contentSha256 } });
  }

  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO task_attachments (company_id, id, task_id, uploaded_by, file_name, content_type, size_bytes, content_sha256, r2_object_key, scan_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`,
      )
      .bind(repo.companyId, attId, Number(taskId), repo.tenant.userId, safeName, contentType, bytes.byteLength, contentSha256, r2ObjectKey, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "ATTACHMENT_UPLOADED_QUARANTINE",
      entityType: "TaskAttachment",
      entityId: attId,
      correlationId,
      metadata: { taskId: Number(taskId), sizeBytes: bytes.byteLength, scanStatus: "Pending" },
    }),
  ]);
  return { attachmentId: attId, taskId: Number(taskId), fileName: safeName, contentType, sizeBytes: bytes.byteLength, contentSha256, r2ObjectKey, scanStatus: "Pending", createdAt: ts };
}

export async function processMalwareScan(repo, { attachmentId, scannerAdapter, contentBytes = null, correlationId = "" }) {
  const att = await repo.db
    .prepare("SELECT id, r2_object_key, content_sha256, scan_status FROM task_attachments WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(attachmentId))
    .first();
  if (!att) throw new GatewayError(404, "NOT_FOUND", "Attachment not found.");

  // Fail closed when scanner is unavailable
  if (typeof scannerAdapter !== "function") {
    await repo.db
      .prepare("UPDATE task_attachments SET scan_status = 'Error', scanned_at = ? WHERE company_id = ? AND id = ?")
      .bind(nowIso(), repo.companyId, Number(attachmentId))
      .run();
    throw new GatewayError(503, "SCANNER_UNAVAILABLE", "Malware scanner unavailable; file remains quarantined.");
  }

  try {
    const verdict = await scannerAdapter({ companyId: repo.companyId, objectKey: att.r2_object_key, sha256: att.content_sha256, contentBytes });
    const nextStatus = verdict?.status === "Clean" ? "Clean" : verdict?.status === "Infected" ? "Infected" : "Error";
    const ts = nowIso();
    await repo.db.batch([
      repo.db
        .prepare("UPDATE task_attachments SET scan_status = ?, scan_reference = ?, scanned_at = ? WHERE company_id = ? AND id = ?")
        .bind(nextStatus, verdict?.reference || null, ts, repo.companyId, Number(attachmentId)),
      repo.audit.prepareInsert({
        companyId: repo.companyId,
        actorUserId: repo.tenant.userId,
        action: `SCAN_${nextStatus.toUpperCase()}`,
        entityType: "TaskAttachment",
        entityId: attachmentId,
        correlationId,
      }),
    ]);
    return { attachmentId: Number(attachmentId), scanStatus: nextStatus, reference: verdict?.reference || null, scannedAt: ts };
  } catch {
    await repo.db
      .prepare("UPDATE task_attachments SET scan_status = 'Error', scanned_at = ? WHERE company_id = ? AND id = ?")
      .bind(nowIso(), repo.companyId, Number(attachmentId))
      .run();
    throw new GatewayError(503, "SCANNER_ERROR", "Malware scan failed; file remains quarantined.");
  }
}

export async function listTaskAttachments(repo, taskId) {
  if (!await repo.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const { results } = await repo.db
    .prepare(
      `SELECT id, task_id, uploaded_by, file_name, content_type, size_bytes, scan_status, created_at, scanned_at
       FROM task_attachments
       WHERE company_id = ? AND task_id = ?
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(repo.companyId, Number(taskId))
    .all();
  return {
    items: (results || []).map((a) => ({
      attachmentId: Number(a.id),
      taskId: Number(a.task_id),
      uploadedBy: Number(a.uploaded_by),
      fileName: a.file_name,
      mimeType: a.content_type,
      fileSize: Number(a.size_bytes),
      scanStatus: a.scan_status,
      uploadedAt: a.created_at,
      scannedAt: a.scanned_at ?? null,
    })),
  };
}

export async function deleteTaskAttachment(repo, r2Bucket, { taskId, attachmentId, correlationId = "" }) {
  if (!await repo.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const att = await repo.db
    .prepare("SELECT id, uploaded_by, r2_object_key, file_name FROM task_attachments WHERE company_id = ? AND task_id = ? AND id = ?")
    .bind(repo.companyId, Number(taskId), Number(attachmentId))
    .first();
  if (!att) throw new GatewayError(404, "NOT_FOUND", "Attachment not found.");
  const privileged = ["Supervisor", "Manager", "CEO", "Admin"].includes(repo.tenant.role);
  if (Number(att.uploaded_by) !== Number(repo.tenant.userId) && !privileged) {
    throw new GatewayError(403, "FORBIDDEN", "Only the uploader or a manager/admin may delete this attachment.");
  }
  await repo.db.batch([
    repo.db.prepare("DELETE FROM task_attachments WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(attachmentId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "ATTACHMENT_DELETED",
      entityType: "TaskAttachment",
      entityId: attachmentId,
      correlationId,
      metadata: { taskId: Number(taskId), fileName: att.file_name },
    }),
  ]);
  if (r2Bucket && typeof r2Bucket.delete === "function") {
    await r2Bucket.delete(att.r2_object_key);
  }
  return null;
}

export async function handleSignedScanCallback({ request, db, env = {}, correlationId = "" }) {
  const secret = env?.SCAN_CALLBACK_SECRET || "";
  if (!secret || new TextEncoder().encode(secret).byteLength < 16) {
    throw new GatewayError(503, "SCAN_CALLBACK_NOT_CONFIGURED", "Scan callback secret is not configured.");
  }
  const rawBody = new TextDecoder().decode(await readBoundedBody(request, 64 * 1024));
  const sigHex = request.headers.get("x-tasktune-scan-signature") || "";
  const tsHeader = request.headers.get("x-tasktune-scan-timestamp") || "";
  const nowSec = typeof env?.__CALLBACK_NOW_SEC === "number" ? env.__CALLBACK_NOW_SEC : Math.floor(Date.now() / 1000);
  if (!/^\d+$/.test(tsHeader) || Math.abs(nowSec - Number(tsHeader)) > CALLBACK_TOLERANCE_SEC) {
    throw new GatewayError(401, "INVALID_SIGNATURE", "Scan callback timestamp expired or missing.");
  }
  const valid = await verifyWebhookHmac(secret, `${tsHeader}.${rawBody}`, sigHex);
  if (!valid) {
    throw new GatewayError(401, "INVALID_SIGNATURE", "Invalid scan callback HMAC signature.");
  }
  let payload;
  try { payload = JSON.parse(rawBody); } catch { throw new GatewayError(400, "VALIDATION_ERROR", "Malformed callback JSON."); }
  const companyId = Number(payload?.companyId);
  const attachmentId = Number(payload?.attachmentId);
  const status = payload?.status === "Clean" ? "Clean" : payload?.status === "Infected" ? "Infected" : "Error";
  if (!Number.isInteger(companyId) || companyId < 1 || !Number.isInteger(attachmentId) || attachmentId < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "companyId and attachmentId are required.");
  }
  const ts = nowIso();
  const res = await db
    .prepare("UPDATE task_attachments SET scan_status = ?, scan_reference = ?, scanned_at = ? WHERE company_id = ? AND id = ?")
    .bind(status, payload?.reference || null, ts, companyId, attachmentId)
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Attachment not found.");
  return jsonResponse({ updated: true, companyId, attachmentId, scanStatus: status }, 200, correlationId);
}

export async function authorizeAttachmentDownload(repo, attachmentId) {
  const att = await repo.db
    .prepare("SELECT id, task_id, file_name, content_type, r2_object_key, scan_status FROM task_attachments WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(attachmentId))
    .first();
  if (!att) throw new GatewayError(404, "NOT_FOUND", "Attachment not found.");
  if (!await repo.getTask(att.task_id)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  if (att.scan_status !== "Clean") {
    throw new GatewayError(403, "FILE_QUARANTINED", `Attachment cannot be downloaded while scan_status is ${att.scan_status}.`);
  }
  return { attachmentId: Number(att.id), fileName: att.file_name, contentType: att.content_type, r2ObjectKey: att.r2_object_key };
}

// ── Email Outbox Processor (idempotent, fake-adapter testable) ───────────

export async function dispatchEmailOutbox(repo, { idempotencyKey, recipientEmail, subject, body, emailAdapter }) {
  const normEmail = String(recipientEmail || "").trim().toLowerCase();
  const bounced = await repo.db
    .prepare("SELECT id FROM email_delivery_log WHERE company_id = ? AND lower(recipient_email) = ? AND status = 'Bounced' LIMIT 1")
    .bind(repo.companyId, normEmail)
    .first();
  if (bounced) {
    throw new GatewayError(422, "EMAIL_RECIPIENT_SUPPRESSED", `Recipient '${normEmail}' is suppressed due to prior bounce.`);
  }
  const key = idempotencyKey || await sha256Hex(`${repo.companyId}:${normEmail}:${subject}`);
  const existing = await repo.db
    .prepare("SELECT id, status, provider_message_id FROM email_delivery_log WHERE company_id = ? AND idempotency_key = ?")
    .bind(repo.companyId, key)
    .first();
  if (existing && existing.status === "Sent") {
    return { deliveryId: Number(existing.id), status: "Sent", providerMessageId: existing.provider_message_id, idempotentReplay: true };
  }
  if (typeof emailAdapter !== "function") {
    throw new GatewayError(503, "EMAIL_PROVIDER_UNAVAILABLE", "External email provider adapter is not configured.");
  }
  const ts = nowIso();
  const id = existing ? Number(existing.id) : await repo.allocateId("email_delivery_log");
  if (!existing) {
    await repo.db
      .prepare(
        `INSERT INTO email_delivery_log (company_id, id, idempotency_key, recipient_email, subject, provider, status, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'https_rest', 'Queued', 0, ?, ?)`,
      )
      .bind(repo.companyId, id, key, normEmail, subject, ts, ts)
      .run();
  }
  try {
    const res = await emailAdapter({ to: normEmail, subject, body, idempotencyKey: key });
    await repo.db
      .prepare("UPDATE email_delivery_log SET status = 'Sent', provider_message_id = ?, attempts = attempts + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(res?.messageId || "mock-msg-id", nowIso(), repo.companyId, id)
      .run();
    return { deliveryId: id, status: "Sent", providerMessageId: res?.messageId || "mock-msg-id", idempotentReplay: false };
  } catch (err) {
    const isAmbiguousTimeout = err?.name === "AbortError" || /timeout/i.test(String(err?.message || ""));
    if (isAmbiguousTimeout) {
      // Ambiguous timeout: do NOT mark Failed for blind retry (prevent duplicate sends!)
      await repo.db
        .prepare("UPDATE email_delivery_log SET status = 'Queued', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE company_id = ? AND id = ?")
        .bind("AmbiguousTimeout: manual reconciliation required", nowIso(), repo.companyId, id)
        .run();
      return { deliveryId: id, status: "Queued", ambiguousTimeout: true, idempotentReplay: false };
    }
    await repo.db
      .prepare("UPDATE email_delivery_log SET status = 'Failed', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(String(err?.message || "send failed").slice(0, 300), nowIso(), repo.companyId, id)
      .run();
    throw new GatewayError(502, "EMAIL_SEND_FAILED", "Email provider failed to send message.");
  }
}

export async function handleEmailDeliveryWebhook({ request, db, env = {}, correlationId = "" }) {
  const secret = env?.EMAIL_WEBHOOK_SECRET || "";
  if (!secret || new TextEncoder().encode(secret).byteLength < 16) {
    throw new GatewayError(503, "EMAIL_WEBHOOK_NOT_CONFIGURED", "Email webhook secret is not configured.");
  }
  const rawBody = new TextDecoder().decode(await readBoundedBody(request, 64 * 1024));
  const sigHex = request.headers.get("x-tasktune-email-signature") || "";
  if (!await verifyWebhookHmac(secret, rawBody, sigHex)) {
    throw new GatewayError(401, "INVALID_SIGNATURE", "Invalid email webhook HMAC signature.");
  }
  let payload;
  try { payload = JSON.parse(rawBody); } catch { throw new GatewayError(400, "VALIDATION_ERROR", "Malformed webhook JSON."); }
  const companyId = Number(payload?.companyId);
  const messageId = String(payload?.messageId || "").trim();
  const status = ["Sent", "Failed", "Bounced"].includes(payload?.status) ? payload.status : null;
  if (!Number.isInteger(companyId) || companyId < 1 || !messageId || !status) {
    throw new GatewayError(400, "VALIDATION_ERROR", "companyId, messageId, and valid status are required.");
  }
  await db
    .prepare("UPDATE email_delivery_log SET status = ?, updated_at = ? WHERE company_id = ? AND provider_message_id = ?")
    .bind(status, nowIso(), companyId, messageId)
    .run();
  try {
    await db
      .prepare("UPDATE transactional_email_outbox SET status = ?, updated_at = ? WHERE provider_message_id = ?")
      .bind(status, nowIso(), messageId)
      .run();
  } catch (err) {
    if (!/no such table:\s*transactional_email_outbox/i.test(String(err?.message || ""))) throw err;
  }
  return jsonResponse({ received: true, companyId, messageId, status }, 200, correlationId);
}

// ── Signed Queue Envelope & Idempotent Async Job / DLQ Processor ─────────

export async function signQueueEnvelope(secret, { tenantId, jobId, jobType, nonce = crypto.randomUUID(), ttlSec = 300, nowSec = Math.floor(Date.now() / 1000) }) {
  const exp = nowSec + ttlSec;
  const canonical = `${Number(tenantId)}:${Number(jobId)}:${String(jobType)}:${exp}:${String(nonce)}`;
  const sig = await signWebhookHmac(secret, canonical);
  return { tenantId: Number(tenantId), jobId: Number(jobId), jobType: String(jobType), exp, nonce: String(nonce), sig };
}

export async function verifyQueueEnvelope(secret, envelope, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !envelope || typeof envelope !== "object") return { ok: false, reason: "missing_envelope" };
  if (!Number.isInteger(envelope.tenantId) || envelope.tenantId < 1) return { ok: false, reason: "invalid_tenant" };
  if (!Number.isInteger(envelope.jobId) || envelope.jobId < 1) return { ok: false, reason: "invalid_job" };
  if (!Number.isInteger(envelope.exp) || envelope.exp < nowSec) return { ok: false, reason: "expired" };
  const canonical = `${envelope.tenantId}:${envelope.jobId}:${envelope.jobType}:${envelope.exp}:${envelope.nonce}`;
  const valid = await verifyWebhookHmac(secret, canonical, envelope.sig);
  return valid ? { ok: true } : { ok: false, reason: "invalid_signature" };
}

export async function enqueueAsyncJob(repo, { jobType, idempotencyKey, payload = {}, maxAttempts = 3, correlationId = "" }) {
  const existing = await repo.db
    .prepare("SELECT id, status, attempts FROM async_jobs WHERE company_id = ? AND job_type = ? AND idempotency_key = ?")
    .bind(repo.companyId, jobType, idempotencyKey)
    .first();
  if (existing) {
    return { jobId: Number(existing.id), status: existing.status, attempts: Number(existing.attempts), deduplicated: true };
  }
  const id = await repo.allocateId("async_jobs");
  const ts = nowIso();
  await repo.db
    .prepare(
      `INSERT INTO async_jobs (company_id, id, job_type, idempotency_key, status, attempts, max_attempts, payload_json, correlation_id, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Pending', 0, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(repo.companyId, id, jobType, idempotencyKey, Math.max(1, Math.trunc(maxAttempts)), JSON.stringify(payload), correlationId, ts, ts, ts)
    .run();
  return { jobId: id, status: "Pending", attempts: 0, deduplicated: false };
}

export async function processAsyncJob(repo, jobId, handler, { checkLifecycle = true } = {}) {
  const job = await repo.db
    .prepare("SELECT id, job_type, status, attempts, max_attempts, payload_json FROM async_jobs WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(jobId))
    .first();
  if (!job) throw new GatewayError(404, "NOT_FOUND", "Job not found.");
  if (job.status === "Completed") return { jobId: Number(job.id), status: "Completed", idempotentReplay: true };
  if (job.status === "DeadLetter") return { jobId: Number(job.id), status: "DeadLetter", idempotentReplay: true };

  // Re-check tenant lifecycle right before invoking handler (abort if suspended mid-queue!)
  if (checkLifecycle) {
    try {
      const lc = await repo.db.prepare("SELECT state FROM tenant_lifecycle WHERE company_id = ?").bind(repo.companyId).first();
      if (lc && !isActionAllowedInLifecycle(lc.state, "jobs")) {
        await repo.db
          .prepare("UPDATE async_jobs SET status = 'DeadLetter', last_error = ?, updated_at = ? WHERE company_id = ? AND id = ?")
          .bind(`TENANT_NOT_ACTIVE_FOR_JOB:${lc.state}`, nowIso(), repo.companyId, Number(jobId))
          .run();
        return { jobId: Number(job.id), status: "DeadLetter", abortedForLifecycle: true, state: lc.state };
      }
    } catch (err) {
      if (!/no such table:\s*tenant_lifecycle/i.test(String(err?.message || ""))) throw err;
    }
  }

  const cas = await repo.db
    .prepare("UPDATE async_jobs SET status = 'Running', attempts = attempts + 1, updated_at = ? WHERE company_id = ? AND id = ? AND status IN ('Pending', 'Failed')")
    .bind(nowIso(), repo.companyId, Number(jobId))
    .run();
  if (!cas?.meta?.changes) return { jobId: Number(job.id), status: job.status, idempotentReplay: true };

  const nextAttempts = Number(job.attempts) + 1;
  try {
    const result = await handler(JSON.parse(job.payload_json || "{}"));
    await repo.db
      .prepare("UPDATE async_jobs SET status = 'Completed', result_json = ?, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(JSON.stringify(result ?? {}), nowIso(), repo.companyId, Number(jobId))
      .run();
    return { jobId: Number(job.id), status: "Completed", attempts: nextAttempts, result };
  } catch (err) {
    const terminal = nextAttempts >= Number(job.max_attempts);
    const nextStatus = terminal ? "DeadLetter" : "Failed";
    await repo.db
      .prepare("UPDATE async_jobs SET status = ?, last_error = ?, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(nextStatus, String(err?.message || "job error").slice(0, 300), nowIso(), repo.companyId, Number(jobId))
      .run();
    return { jobId: Number(job.id), status: nextStatus, attempts: nextAttempts, error: String(err?.message || "job error") };
  }
}

export async function listDeadLetterJobs(repo) {
  const { results } = await repo.db
    .prepare(
      `SELECT id, job_type, idempotency_key, status, attempts, max_attempts, last_error, correlation_id, updated_at
       FROM async_jobs
       WHERE company_id = ? AND status = 'DeadLetter'
       ORDER BY updated_at DESC, id DESC
       LIMIT 100`,
    )
    .bind(repo.companyId)
    .all();
  return {
    items: (results || []).map((j) => ({
      jobId: Number(j.id),
      jobType: j.job_type,
      idempotencyKey: j.idempotency_key,
      status: j.status,
      attempts: Number(j.attempts),
      maxAttempts: Number(j.max_attempts),
      lastError: j.last_error,
      correlationId: j.correlation_id,
      updatedAt: j.updated_at,
    })),
  };
}

export async function replayDeadLetterJob(repo, jobId, correlationId = "") {
  const ts = nowIso();
  const res = await repo.db
    .prepare("UPDATE async_jobs SET status = 'Pending', attempts = 0, last_error = NULL, next_run_at = ?, updated_at = ? WHERE company_id = ? AND id = ? AND status = 'DeadLetter'")
    .bind(ts, ts, repo.companyId, Number(jobId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Dead-letter job not found.");
  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "JOB_DLQ_REPLAYED",
    entityType: "AsyncJob",
    entityId: jobId,
    correlationId,
  });
  return { jobId: Number(jobId), status: "Pending", replayedAt: ts };
}
