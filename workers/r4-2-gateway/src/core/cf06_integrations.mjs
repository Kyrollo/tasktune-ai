// CF-06 R2 Quarantine Storage, Fail-Closed HTTPS Malware Scanner, Email Outbox & Idempotent Async Jobs
// Zero local filesystem or raw TCP dependencies; all external I/O via injected adapters.

import { GatewayError } from "./errors.mjs";
import { sha256Hex, constantTimeEqualBytes } from "./password_policy.mjs";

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

// ── R2 File Storage & Quarantine + Fail-Closed Scanner ───────────────────

export async function uploadAttachmentToQuarantine(repo, r2Bucket, { taskId, fileName, contentType, contentBytes, correlationId = "" }) {
  if (!await repo.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const safeName = String(fileName || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  if (!safeName) throw new GatewayError(400, "VALIDATION_ERROR", "Valid fileName is required.");
  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new GatewayError(400, "UNSUPPORTED_MEDIA_TYPE", `Disallowed content type: ${contentType}`);
  }
  const bytes = contentBytes instanceof Uint8Array ? contentBytes : new TextEncoder().encode(String(contentBytes || ""));
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new GatewayError(400, "FILE_SIZE_INVALID", "File size must be between 1 byte and 10 MB.");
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

export async function processMalwareScan(repo, { attachmentId, scannerAdapter, correlationId = "" }) {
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
    const verdict = await scannerAdapter({ companyId: repo.companyId, objectKey: att.r2_object_key, sha256: att.content_sha256 });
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
    return { attachmentId: Number(attachmentId), scanStatus: nextStatus, scannedAt: ts };
  } catch {
    await repo.db
      .prepare("UPDATE task_attachments SET scan_status = 'Error', scanned_at = ? WHERE company_id = ? AND id = ?")
      .bind(nowIso(), repo.companyId, Number(attachmentId))
      .run();
    throw new GatewayError(503, "SCANNER_ERROR", "Malware scan failed; file remains quarantined.");
  }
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
  const key = idempotencyKey || await sha256Hex(`${repo.companyId}:${recipientEmail}:${subject}`);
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
      .bind(repo.companyId, id, key, recipientEmail, subject, ts, ts)
      .run();
  }
  try {
    const res = await emailAdapter({ to: recipientEmail, subject, body, idempotencyKey: key });
    await repo.db
      .prepare("UPDATE email_delivery_log SET status = 'Sent', provider_message_id = ?, attempts = attempts + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(res?.messageId || "mock-msg-id", nowIso(), repo.companyId, id)
      .run();
    return { deliveryId: id, status: "Sent", providerMessageId: res?.messageId || "mock-msg-id", idempotentReplay: false };
  } catch (err) {
    await repo.db
      .prepare("UPDATE email_delivery_log SET status = 'Failed', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(String(err?.message || "send failed").slice(0, 300), nowIso(), repo.companyId, id)
      .run();
    throw new GatewayError(502, "EMAIL_SEND_FAILED", "Email provider failed to send message.");
  }
}

// ── Idempotent Async Job Queue / Workflow Processor ──────────────────────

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

export async function processAsyncJob(repo, jobId, handler) {
  const job = await repo.db
    .prepare("SELECT id, job_type, status, attempts, max_attempts, payload_json FROM async_jobs WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(jobId))
    .first();
  if (!job) throw new GatewayError(404, "NOT_FOUND", "Job not found.");
  if (job.status === "Completed") return { jobId: Number(job.id), status: "Completed", idempotentReplay: true };
  if (job.status === "DeadLetter") return { jobId: Number(job.id), status: "DeadLetter", idempotentReplay: true };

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
