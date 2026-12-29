// CF-04 P2 Collaboration, Communications & Reports Repository
// Authoritative .NET controllers:
//   - CommunicationsController.cs (10 actions)
//   - ReportsController.cs (6 actions)
//   (NotificationsController 4/4 & BugsController 4/4 already verified in d1_sql_repo.mjs)

import { GatewayError } from "./errors.mjs";

const COMM_TYPE_NAMES = {
  0: "Announcement",
  1: "Email",
  2: "Memo",
  3: "Alert",
};

const REPORT_TYPE_NAMES = {
  1: "Performance",
  2: "Department",
  3: "Project",
  4: "User",
  5: "Custom",
};

const DEFAULT_TEMPLATES = [
  { key: "weekly_update", label: "Weekly Status Update", subject: "Weekly Team Update", body: "Hello team,\n\nHere is our weekly update." },
  { key: "policy_notice", label: "Policy Notice", subject: "Important Policy Update", body: "Hello everyone,\n\nPlease review the updated policy." },
  { key: "deadline_reminder", label: "Deadline Reminder", subject: "Upcoming Task Deadline", body: "Reminder: please update your task progress before the due date." },
];

function nowIso() {
  return new Date().toISOString();
}

// ── CommunicationsController (10 actions) ────────────────────────────────

export async function listCommunications(repo, { page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 50)), 100);
  const countRow = await repo.db
    .prepare("SELECT COUNT(*) AS cnt FROM communications WHERE company_id = ?")
    .bind(repo.companyId)
    .first();
  const totalCount = Number(countRow?.cnt || 0);

  const { results } = await repo.db
    .prepare(
      `SELECT c.id, c.company_id, c.sent_by, u.display_name AS sent_by_name,
              c.recipient_type, c.recipient_label, c.recipient_department_id,
              d.department_name AS recipient_department_name,
              c.communication_type, c.subject, c.body, c.status, c.sent_at
       FROM communications c
       LEFT JOIN users u ON u.company_id = c.company_id AND u.id = c.sent_by
       LEFT JOIN departments d ON d.company_id = c.company_id AND d.id = c.recipient_department_id
       WHERE c.company_id = ?
       ORDER BY c.sent_at DESC, c.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(repo.companyId, ps, (p - 1) * ps)
    .all();

  return {
    items: (results || []).map((c) => ({
      communicationId: Number(c.id),
      id: Number(c.id),
      companyId: Number(c.company_id),
      sentBy: Number(c.sent_by),
      sentByName: c.sent_by_name ?? null,
      recipientDepartmentId: c.recipient_department_id !== null ? Number(c.recipient_department_id) : null,
      recipientDepartmentName: c.recipient_department_name ?? null,
      communicationType: Number(c.communication_type),
      type: COMM_TYPE_NAMES[Number(c.communication_type)] ?? "Email",
      recipientType: c.recipient_type,
      recipient: c.recipient_label ?? c.recipient_department_name ?? "All Employees",
      subject: c.subject,
      message: c.body,
      body: c.body,
      status: c.status,
      sentAt: c.sent_at,
      date: c.sent_at,
    })),
    totalCount,
  };
}

export async function getCommunicationsOverview(repo) {
  const [usersRes, deptsRes, statsRow] = await Promise.all([
    repo.db
      .prepare(
        `SELECT u.id, u.display_name, u.email, u.role_code, d.department_name, pos.position_title
         FROM users u
         LEFT JOIN user_org_assignments oa ON oa.company_id = u.company_id AND oa.user_id = u.id
         LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
         LEFT JOIN positions pos ON pos.company_id = oa.company_id AND pos.id = oa.position_id
         WHERE u.company_id = ? AND u.is_active = 1
         ORDER BY u.display_name ASC`,
      )
      .bind(repo.companyId)
      .all(),
    repo.db
      .prepare(
        `SELECT d.id, d.department_name,
                (SELECT COUNT(*) FROM user_org_assignments oa
                 JOIN users u ON u.company_id = oa.company_id AND u.id = oa.user_id
                 WHERE oa.company_id = d.company_id AND oa.department_id = d.id AND u.is_active = 1) AS employee_count
         FROM departments d
         WHERE d.company_id = ?
         ORDER BY d.department_name ASC`,
      )
      .bind(repo.companyId)
      .all(),
    repo.db
      .prepare(
        `SELECT COUNT(*) AS total_sent, MAX(sent_at) AS last_sent_at
         FROM communications WHERE company_id = ?`,
      )
      .bind(repo.companyId)
      .first(),
  ]);

  return {
    agent: {
      name: "Email Assistant",
      enabled: false,
      mode: "webhook_outbox",
      managedEndpoint: true,
    },
    users: (usersRes.results || []).map((u) => ({
      userId: Number(u.id),
      fullName: u.display_name,
      email: u.email,
      departmentName: u.department_name ?? null,
      positionTitle: u.position_title ?? null,
      role: Number(u.role_code ?? 0),
    })),
    departments: (deptsRes.results || []).map((d) => ({
      departmentId: Number(d.id),
      departmentName: d.department_name,
      employeeCount: Number(d.employee_count ?? 0),
    })),
    templates: DEFAULT_TEMPLATES,
    stats: {
      totalSent: Number(statsRow?.total_sent ?? 0),
      scheduled: 0,
      lastSentAt: statsRow?.last_sent_at ?? null,
    },
  };
}

export async function createCommunication(repo, body, correlationId = "") {
  const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
  const content = typeof (body?.body ?? body?.message) === "string" ? String(body.body ?? body.message).trim() : "";
  if (!subject || subject.length > 255 || !content || content.length > 20000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Subject (1..255) and body (1..20000) are required.");
  }
  const recipientType = ["Individual", "Department", "Company"].includes(body?.recipientType)
    ? body.recipientType
    : "Company";
  const commType = Number.isInteger(body?.communicationType) && body.communicationType >= 1 && body.communicationType <= 3
    ? body.communicationType
    : 1;
  const suppliedKey = typeof body?.idempotencyKey === "string" && body.idempotencyKey.trim()
    ? body.idempotencyKey.trim()
    : null;
  const idempotencyKey = suppliedKey || crypto.randomUUID();

  if (suppliedKey) {
    const existing = await repo.db
      .prepare("SELECT id, subject, body, status, sent_at, recipient_type FROM communications WHERE company_id = ? AND idempotency_key = ?")
      .bind(repo.companyId, idempotencyKey)
      .first();
    if (existing) {
      return {
        communicationId: Number(existing.id),
        subject: existing.subject,
        body: existing.body,
        status: existing.status,
        recipientType: existing.recipient_type,
        sentAt: existing.sent_at,
        idempotentReplay: true,
      };
    }
  }

  let recipientDeptId = null;
  if (recipientType === "Department") {
    recipientDeptId = Number(body?.recipientDepartmentId);
    const dept = await repo.db
      .prepare("SELECT id FROM departments WHERE company_id = ? AND id = ?")
      .bind(repo.companyId, recipientDeptId)
      .first();
    if (!dept) throw new GatewayError(400, "VALIDATION_ERROR", "Recipient department must belong to your company.");
  }

  // Validate explicit recipients enforcing XOR (recipientUserId XOR recipientEmail)
  const recipientsInput = Array.isArray(body?.recipients) ? body.recipients : [];
  if (body?.recipientUserId && recipientsInput.length === 0) {
    recipientsInput.push({ recipientUserId: body.recipientUserId });
  } else if (body?.recipientEmail && recipientsInput.length === 0) {
    recipientsInput.push({ recipientEmail: body.recipientEmail });
  }
  for (const r of recipientsInput) {
    const hasUid = r?.recipientUserId !== null && r?.recipientUserId !== undefined;
    const hasEmail = typeof r?.recipientEmail === "string" && r.recipientEmail.trim().length > 0;
    if (hasUid === hasEmail) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Each recipient must specify exactly one of recipientUserId or recipientEmail.");
    }
    if (hasUid) {
      const u = await repo.db
        .prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1")
        .bind(repo.companyId, Number(r.recipientUserId))
        .first();
      if (!u) throw new GatewayError(400, "VALIDATION_ERROR", "Recipient user must be active and belong to your company.");
    }
  }

  const requiresApproval = Boolean(body?.requiresApproval);
  const status = requiresApproval ? "PendingApproval" : "Recorded";
  const commId = await repo.allocateId("communications");
  const ts = nowIso();

  const stmts = [
    repo.db
      .prepare(
        `INSERT INTO communications (company_id, id, idempotency_key, sent_by, recipient_type, recipient_label, recipient_department_id, communication_type, cc_emails_json, recommendation_used, subject, body, status, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        repo.companyId,
        commId,
        idempotencyKey,
        repo.tenant.userId,
        recipientType,
        body?.recipientLabel ?? null,
        recipientDeptId,
        commType,
        JSON.stringify(Array.isArray(body?.ccEmails) ? body.ccEmails : []),
        body?.recommendationUsed ? 1 : 0,
        subject,
        content,
        status,
        ts,
      ),
  ];

  for (const r of recipientsInput) {
    const recId = await repo.allocateId("communication_recipients");
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO communication_recipients (company_id, id, communication_id, recipient_user_id, recipient_email, delivery_status)
           VALUES (?, ?, ?, ?, ?, 'Pending')`,
        )
        .bind(
          repo.companyId,
          recId,
          commId,
          r.recipientUserId !== undefined && r.recipientUserId !== null ? Number(r.recipientUserId) : null,
          r.recipientEmail ? r.recipientEmail.trim().toLowerCase() : null,
        ),
    );
  }

  let approvalId = null;
  if (requiresApproval) {
    approvalId = await repo.allocateId("communication_approvals");
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO communication_approvals (company_id, id, communication_id, requested_by, decision, version, requested_at)
           VALUES (?, ?, ?, ?, 'Pending', 1, ?)`,
        )
        .bind(repo.companyId, approvalId, commId, repo.tenant.userId, ts),
    );
  } else {
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO outbox_events (company_id, event_type, aggregate_type, aggregate_id, payload_json, status, created_at)
           VALUES (?, 'COMMUNICATION_SEND', 'communication', ?, ?, 'Pending', ?)`,
        )
        .bind(repo.companyId, commId, JSON.stringify({ communicationId: commId, subject, recipientType }), ts),
    );
  }

  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "CREATE",
      entityType: "Communication",
      entityId: commId,
      correlationId,
      metadata: { recipientType, status, requiresApproval },
    }),
  );

  await repo.db.batch(stmts);
  return {
    communicationId: commId,
    approvalId,
    subject,
    body: content,
    status,
    recipientType,
    sentAt: ts,
  };
}

export async function listCommunicationApprovals(repo, { status = null, page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 50)), 100);
  const conds = ["a.company_id = ?"];
  const binds = [repo.companyId];
  if (status && ["Pending", "Approved", "Rejected"].includes(status)) {
    conds.push("a.decision = ?");
    binds.push(status);
  }
  const where = conds.join(" AND ");
  const countRow = await repo.db
    .prepare(`SELECT COUNT(*) AS cnt FROM communication_approvals a WHERE ${where}`)
    .bind(...binds)
    .first();
  const { results } = await repo.db
    .prepare(
      `SELECT a.id, a.communication_id, a.requested_by, a.decided_by, a.decision, a.reason,
              a.version, a.requested_at, a.decided_at, c.subject, c.recipient_type
       FROM communication_approvals a
       JOIN communications c ON c.company_id = a.company_id AND c.id = a.communication_id
       WHERE ${where}
       ORDER BY a.requested_at DESC, a.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...binds, ps, (p - 1) * ps)
    .all();

  return {
    items: (results || []).map((r) => ({
      approvalId: Number(r.id),
      communicationId: Number(r.communication_id),
      requestedBy: Number(r.requested_by),
      decidedBy: r.decided_by !== null ? Number(r.decided_by) : null,
      decision: r.decision,
      reason: r.reason ?? null,
      version: Number(r.version),
      requestedAt: r.requested_at,
      decidedAt: r.decided_at ?? null,
      subject: r.subject,
      recipientType: r.recipient_type,
    })),
    totalCount: Number(countRow?.cnt || 0),
  };
}

export async function decideCommunicationApproval(repo, approvalId, { decision, reason = null, correlationId = "" }) {
  const existing = await repo.db
    .prepare("SELECT id, communication_id, decision, version FROM communication_approvals WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(approvalId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Approval request not found.");
  if (existing.decision !== "Pending") {
    throw new GatewayError(409, "ALREADY_DECIDED", `Approval request is already ${existing.decision}.`);
  }
  const ts = nowIso();
  const nextCommStatus = decision === "Approved" ? "Approved" : "Rejected";
  const upd = await repo.db
    .prepare(
      `UPDATE communication_approvals
       SET decision = ?, decided_by = ?, decided_at = ?, reason = ?, version = version + 1
       WHERE company_id = ? AND id = ? AND decision = 'Pending' AND version = ?`,
    )
    .bind(decision, repo.tenant.userId, ts, reason, repo.companyId, Number(approvalId), Number(existing.version))
    .run();
  if (!upd?.meta?.changes) {
    throw new GatewayError(409, "VERSION_CONFLICT", "Approval was concurrently decided.");
  }

  const stmts = [
    repo.db
      .prepare("UPDATE communications SET status = ? WHERE company_id = ? AND id = ?")
      .bind(nextCommStatus, repo.companyId, Number(existing.communication_id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: decision.toUpperCase(),
      entityType: "CommunicationApproval",
      entityId: approvalId,
      correlationId,
      metadata: { communicationId: existing.communication_id, decision, reason },
    }),
  ];
  if (decision === "Approved") {
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO outbox_events (company_id, event_type, aggregate_type, aggregate_id, payload_json, status, created_at)
           VALUES (?, 'COMMUNICATION_SEND', 'communication', ?, ?, 'Pending', ?)`,
        )
        .bind(repo.companyId, Number(existing.communication_id), JSON.stringify({ communicationId: existing.communication_id, approvedBy: repo.tenant.userId }), ts),
    );
  }
  await repo.db.batch(stmts);
  return {
    approvalId: Number(approvalId),
    communicationId: Number(existing.communication_id),
    decision,
    decidedBy: repo.tenant.userId,
    decidedAt: ts,
    reason,
  };
}

export async function getOutboxMetrics(repo) {
  const { results } = await repo.db
    .prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM outbox_events
       WHERE company_id = ? AND aggregate_type = 'communication'
       GROUP BY status`,
    )
    .bind(repo.companyId)
    .all();
  const counts = { pending: 0, processed: 0, failed: 0, deadLetter: 0 };
  for (const r of results || []) {
    const s = String(r.status || "").toLowerCase();
    if (s === "pending") counts.pending += Number(r.cnt);
    else if (s === "sent" || s === "processed" || s === "published") counts.processed += Number(r.cnt);
    else if (s === "failed" || s === "deadletter") {
      counts.failed += Number(r.cnt);
      counts.deadLetter += Number(r.cnt);
    }
  }
  return counts;
}

export async function listDeadLetterOutbox(repo, { page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 50)), 100);
  const { results } = await repo.db
    .prepare(
      `SELECT id, event_type, aggregate_id, payload_json, status, created_at
       FROM outbox_events
       WHERE company_id = ? AND aggregate_type = 'communication' AND status IN ('Failed', 'DeadLetter')
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(repo.companyId, ps, (p - 1) * ps)
    .all();
  return {
    items: (results || []).map((r) => ({
      outboxId: Number(r.id),
      eventType: r.event_type,
      communicationId: Number(r.aggregate_id),
      payloadJson: r.payload_json,
      status: r.status,
      createdAt: r.created_at,
    })),
  };
}

export async function replayDeadLetterOutbox(repo, outboxId, correlationId = "") {
  const existing = await repo.db
    .prepare(
      `SELECT id, status FROM outbox_events
       WHERE company_id = ? AND id = ? AND aggregate_type = 'communication'`,
    )
    .bind(repo.companyId, Number(outboxId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Outbox item not found.");
  if (!["Failed", "DeadLetter"].includes(existing.status)) {
    throw new GatewayError(409, "INVALID_STATE", "Only Failed/DeadLetter outbox items can be replayed.");
  }
  await repo.db.batch([
    repo.db
      .prepare("UPDATE outbox_events SET status = 'Pending' WHERE company_id = ? AND id = ?")
      .bind(repo.companyId, Number(outboxId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "REPLAY_OUTBOX",
      entityType: "OutboxEvent",
      entityId: outboxId,
      correlationId,
    }),
  ]);
  return { outboxId: Number(outboxId), status: "Pending", replayed: true };
}

// ── ReportsController (6 actions) ────────────────────────────────────────

function extractMetaField(metadataJson, key) {
  try {
    const parsed = JSON.parse(metadataJson || "{}");
    return parsed?.[key] ?? null;
  } catch {
    return null;
  }
}

export async function listReports(repo, { page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 50)), 100);
  const scopedOwn = ["Supervisor", "Manager"].includes(repo.tenant.role);
  const where = scopedOwn ? "r.company_id = ? AND r.generated_by = ?" : "r.company_id = ?";
  const binds = scopedOwn ? [repo.companyId, repo.tenant.userId] : [repo.companyId];

  const countRow = await repo.db
    .prepare(`SELECT COUNT(*) AS cnt FROM reports r WHERE ${where}`)
    .bind(...binds)
    .first();
  const { results } = await repo.db
    .prepare(
      `SELECT r.id, r.company_id, r.generated_by, u.display_name AS generated_by_name,
              r.report_type, r.period_start, r.period_end, r.file_path, r.metadata_json, r.created_at
       FROM reports r
       LEFT JOIN users u ON u.company_id = r.company_id AND u.id = r.generated_by
       WHERE ${where}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...binds, ps, (p - 1) * ps)
    .all();

  return {
    items: (results || []).map((r) => {
      const typeName = REPORT_TYPE_NAMES[Number(r.report_type)] ?? "Custom";
      return {
        reportId: Number(r.id),
        companyId: Number(r.company_id),
        generatedBy: Number(r.generated_by),
        generatedByName: r.generated_by_name ?? null,
        reportType: Number(r.report_type),
        reportTypeName: typeName,
        reportPeriodStart: r.period_start,
        reportPeriodEnd: r.period_end,
        filePath: r.file_path ?? null,
        metadataJson: r.metadata_json ?? "{}",
        generatedAt: r.created_at,
        title: extractMetaField(r.metadata_json, "title") ?? `${typeName} Report`,
        summary: extractMetaField(r.metadata_json, "summary"),
      };
    }),
    totalCount: Number(countRow?.cnt || 0),
  };
}

export async function getReportById(repo, reportId) {
  const r = await repo.db
    .prepare(
      `SELECT r.id, r.company_id, r.generated_by, u.display_name AS generated_by_name,
              r.report_type, r.period_start, r.period_end, r.file_path, r.metadata_json, r.created_at
       FROM reports r
       LEFT JOIN users u ON u.company_id = r.company_id AND u.id = r.generated_by
       WHERE r.company_id = ? AND r.id = ?`,
    )
    .bind(repo.companyId, Number(reportId))
    .first();
  if (!r) throw new GatewayError(404, "NOT_FOUND", "Report not found.");
  if (["Supervisor", "Manager"].includes(repo.tenant.role) && Number(r.generated_by) !== Number(repo.tenant.userId)) {
    throw new GatewayError(404, "NOT_FOUND", "Report not found.");
  }
  const typeName = REPORT_TYPE_NAMES[Number(r.report_type)] ?? "Custom";
  return {
    reportId: Number(r.id),
    companyId: Number(r.company_id),
    generatedBy: Number(r.generated_by),
    generatedByName: r.generated_by_name ?? null,
    reportType: Number(r.report_type),
    reportTypeName: typeName,
    reportPeriodStart: r.period_start,
    reportPeriodEnd: r.period_end,
    filePath: r.file_path ?? null,
    metadataJson: r.metadata_json ?? "{}",
    generatedAt: r.created_at,
    title: extractMetaField(r.metadata_json, "title") ?? `${typeName} Report`,
    summary: extractMetaField(r.metadata_json, "summary"),
  };
}

export async function generateReport(repo, body, correlationId = "") {
  const today = nowIso().slice(0, 10);
  const startDate = body?.startDate || new Date(Date.now() - 30 * 86400 * 1000).toISOString().slice(0, 10);
  const endDate = body?.endDate || today;
  if (String(startDate) > String(endDate)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Start date cannot be later than end date.");
  }
  const typeKey = String(body?.reportType || "").trim().toLowerCase();
  const typeMap = { performance: 1, department: 2, project: 3, user: 4 };
  if (!(typeKey in typeMap)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Invalid reportType. Must be: performance, department, project, or user.");
  }
  const reportTypeByte = typeMap[typeKey];

  let chartData = [];
  if (typeKey === "performance") {
    const { results } = await repo.db
      .prepare("SELECT status AS label, COUNT(*) AS value FROM tasks WHERE company_id = ? GROUP BY status ORDER BY status ASC")
      .bind(repo.companyId)
      .all();
    chartData = (results || []).map((r) => ({ label: r.label, value: Number(r.value) }));
  } else if (typeKey === "department") {
    const { results } = await repo.db
      .prepare(
        `SELECT d.department_name AS label, COUNT(oa.user_id) AS value
         FROM departments d
         LEFT JOIN user_org_assignments oa ON oa.company_id = d.company_id AND oa.department_id = d.id
         WHERE d.company_id = ?
         GROUP BY d.id, d.department_name
         ORDER BY d.department_name ASC`,
      )
      .bind(repo.companyId)
      .all();
    chartData = (results || []).map((r) => ({ label: r.label, value: Number(r.value) }));
  } else if (typeKey === "project") {
    const { results } = await repo.db
      .prepare(
        `SELECT p.name AS label, COUNT(t.id) AS value
         FROM projects p
         LEFT JOIN tasks t ON t.company_id = p.company_id AND t.project_id = p.id
         WHERE p.company_id = ?
         GROUP BY p.id, p.name
         ORDER BY p.name ASC`,
      )
      .bind(repo.companyId)
      .all();
    chartData = (results || []).map((r) => ({ label: r.label, value: Number(r.value) }));
  } else {
    const { results } = await repo.db
      .prepare(
        `SELECT u.display_name AS label, COUNT(t.id) AS value
         FROM users u
         LEFT JOIN tasks t ON t.company_id = u.company_id AND t.assignee_user_id = u.id
         WHERE u.company_id = ? AND u.is_active = 1
         GROUP BY u.id, u.display_name
         ORDER BY u.display_name ASC`,
      )
      .bind(repo.companyId)
      .all();
    chartData = (results || []).map((r) => ({ label: r.label, value: Number(r.value) }));
  }

  const reportId = await repo.allocateId("reports");
  const ts = nowIso();
  const metadataJson = JSON.stringify({ chartData });
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO reports (company_id, id, report_type, period_start, period_end, metadata_json, generated_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(repo.companyId, reportId, reportTypeByte, startDate, endDate, metadataJson, repo.tenant.userId, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "GENERATE",
      entityType: "Report",
      entityId: reportId,
      correlationId,
      metadata: { reportType: typeKey, startDate, endDate },
    }),
  ]);

  return {
    reportId,
    reportType: reportTypeByte,
    reportTypeName: typeKey,
    reportPeriodStart: startDate,
    reportPeriodEnd: endDate,
    generatedAt: ts,
    chartData,
  };
}

export async function createManualReport(repo, body, correlationId = "") {
  const reportType = Number.isInteger(body?.reportType) && body.reportType >= 1 && body.reportType <= 4
    ? body.reportType
    : 1;
  const startDate = body?.reportPeriodStart || body?.startDate || nowIso().slice(0, 10);
  const endDate = body?.reportPeriodEnd || body?.endDate || startDate;
  if (String(startDate) > String(endDate)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Start date cannot be later than end date.");
  }
  const metadataJson = typeof body?.metadataJson === "string"
    ? body.metadataJson
    : JSON.stringify({ title: body?.title ?? "Custom Report", summary: body?.summary ?? null });
  try { JSON.parse(metadataJson); } catch {
    throw new GatewayError(400, "VALIDATION_ERROR", "metadataJson must be valid JSON.");
  }

  const reportId = await repo.allocateId("reports");
  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO reports (company_id, id, report_type, period_start, period_end, file_path, metadata_json, generated_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(repo.companyId, reportId, reportType, startDate, endDate, body?.filePath ?? null, metadataJson, repo.tenant.userId, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "CREATE",
      entityType: "Report",
      entityId: reportId,
      correlationId,
    }),
  ]);
  return getReportById(repo, reportId);
}
