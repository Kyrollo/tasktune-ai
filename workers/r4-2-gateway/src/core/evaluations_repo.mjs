// Phase 4 — Tenant-Scoped Task Reviews & Evaluations Repository
// Pure D1-binding safe SQL: zero node:* imports, zero BEGIN/COMMIT/ROLLBACK.
// Every query explicitly filters by company_id.

import { GatewayError } from "./errors.mjs";
import { taskStatusToCode } from "./p0_dto_mappers.mjs";
import { HR_ADMIN_ROLES, getVisibleEmployeeIds } from "./hr_scope.mjs";

const REVIEWER_ROLES = new Set(["Supervisor", "Manager", "CEO", "Admin"]);
const COMPANY_EVAL_READERS = new Set(["Admin", "CEO", "HR", "Manager"]);

function nowIso() {
  return new Date().toISOString();
}

function assertScore(val, label) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new GatewayError(400, "VALIDATION_ERROR", `${label} must be between 0 and 100.`);
  }
  return Math.round(n * 100) / 100;
}

function mapEvaluationRow(r, type = undefined) {
  const base = {
    evaluationId: Number(r.id),
    taskId: Number(r.task_id),
    taskName: r.task_name ?? "",
    evaluatedUserId: Number(r.evaluated_user_id),
    evaluatedUserName: r.evaluated_user_name ?? "",
    evaluatorId: Number(r.evaluator_id),
    evaluatorName: r.evaluator_name ?? "",
    overallScore: Number(r.overall_score),
    qualityScore: Number(r.quality_score),
    timelinessScore: Number(r.timeliness_score),
    collaborationScore: Number(r.collaboration_score),
    riskLevel: Number(r.risk_level ?? 0),
    decision: r.decision ?? null,
    manualFeedback: r.manual_feedback ?? null,
    aiGeneratedFeedback: r.ai_generated_feedback ?? null,
    status: Number(r.status ?? 1),
    submittedAt: r.submitted_at,
    createdAt: r.created_at,
  };
  if (type !== undefined) base.type = type;
  return base;
}

export async function createEvaluation(repo, body, correlationId = "") {
  const { db, companyId, tenant } = repo;
  const taskId = Number(body?.taskId ?? body?.task_id);
  const evaluatedUserId = Number(body?.evaluatedUserId ?? body?.evaluated_user_id);
  if (!Number.isSafeInteger(taskId) || taskId < 1 || taskId > 2147483647) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid taskId is required.");
  }
  if (!Number.isSafeInteger(evaluatedUserId) || evaluatedUserId < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid evaluatedUserId is required.");
  }

  const overallScore = assertScore(body?.overallScore ?? body?.overall_score, "overallScore");
  const qualityScore = (body?.qualityScore ?? body?.quality_score) !== undefined && (body?.qualityScore ?? body?.quality_score) !== null
    ? assertScore(body?.qualityScore ?? body?.quality_score, "qualityScore")
    : overallScore;
  const timelinessScore = (body?.timelinessScore ?? body?.timeliness_score) !== undefined && (body?.timelinessScore ?? body?.timeliness_score) !== null
    ? assertScore(body?.timelinessScore ?? body?.timeliness_score, "timelinessScore")
    : overallScore;
  const collaborationScore = (body?.collaborationScore ?? body?.collaboration_score) !== undefined && (body?.collaborationScore ?? body?.collaboration_score) !== null
    ? assertScore(body?.collaborationScore ?? body?.collaboration_score, "collaborationScore")
    : overallScore;

  const riskLevel = Number(body?.riskLevel ?? body?.risk_level ?? 0);
  if (!Number.isInteger(riskLevel) || riskLevel < 0 || riskLevel > 5) {
    throw new GatewayError(400, "VALIDATION_ERROR", "riskLevel must be an integer between 0 and 5.");
  }

  let decision = null;
  if (body?.decision !== undefined && body?.decision !== null && String(body.decision).trim() !== "") {
    const rawDec = String(body.decision).trim();
    if (rawDec.toLowerCase() === "approved") decision = "Approved";
    else if (rawDec.toLowerCase() === "reworkrequested") decision = "ReworkRequested";
    else throw new GatewayError(400, "VALIDATION_ERROR", "Decision must be Approved or ReworkRequested.");
  }

  const task = await repo.getTask(taskId);
  if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  if (Number(task.assignee_user_id) !== evaluatedUserId) {
    throw new GatewayError(400, "VALIDATION_ERROR", "The evaluated employee must be the assignee of the selected task.");
  }

  const manualFeedback = typeof (body?.manualFeedback ?? body?.manual_feedback) === "string"
    ? String(body.manualFeedback ?? body.manual_feedback).trim().slice(0, 4000) || null
    : null;
  const aiGeneratedFeedback = typeof (body?.aiGeneratedFeedback ?? body?.ai_generated_feedback) === "string"
    ? String(body.aiGeneratedFeedback ?? body.ai_generated_feedback).trim().slice(0, 8000) || null
    : null;

  const evalId = await repo.allocateId("task_evaluations");
  const notifId = await repo.allocateNotificationId();
  const ts = nowIso();
  const stmts = [
    db.prepare(
      `INSERT INTO task_evaluations
         (company_id, id, task_id, evaluated_user_id, evaluator_id, overall_score, quality_score,
          timeliness_score, collaboration_score, risk_level, decision, manual_feedback,
          ai_generated_feedback, status, version, submitted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
    ).bind(
      companyId, evalId, taskId, evaluatedUserId, tenant.userId,
      overallScore, qualityScore, timelinessScore, collaborationScore,
      riskLevel, decision, manualFeedback, aiGeneratedFeedback, ts, ts, ts,
    ),
  ];

  let nextTaskStatus = task.status;
  if (decision === "Approved") {
    nextTaskStatus = "Done";
    stmts.push(
      db.prepare(
        `UPDATE tasks SET status = 'Done', review_status = 'Approved', version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ?`,
      ).bind(ts, companyId, taskId),
    );
    if (Number(task.completion_percentage ?? 0) < 100) {
      const progId = await repo.allocateId("task_progress_updates");
      stmts.push(
        db.prepare(
          `INSERT INTO task_progress_updates (company_id, id, task_id, user_id, completion_percentage, notes, blockers, created_at)
           VALUES (?, ?, ?, ?, 100, 'Approved during review.', '', ?)`,
        ).bind(companyId, progId, taskId, tenant.userId, ts),
      );
    }
  } else if (decision === "ReworkRequested") {
    nextTaskStatus = "InProgress";
    stmts.push(
      db.prepare(
        `UPDATE tasks SET status = 'InProgress', review_status = 'ReworkRequested', version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ?`,
      ).bind(ts, companyId, taskId),
    );
    if (Number(task.completion_percentage ?? 0) >= 100) {
      const progId = await repo.allocateId("task_progress_updates");
      stmts.push(
        db.prepare(
          `INSERT INTO task_progress_updates (company_id, id, task_id, user_id, completion_percentage, notes, blockers, created_at)
           VALUES (?, ?, ?, ?, 80, 'Rework requested', '', ?)`,
        ).bind(companyId, progId, taskId, tenant.userId, ts),
      );
    }
  }

  const notifTitle = decision === "Approved"
    ? "Task Approved"
    : decision === "ReworkRequested"
      ? "Rework Requested"
      : "Task Evaluated";
  const notifMessage = decision === "Approved"
    ? `Your task "${task.title}" was approved with score ${overallScore}/100.`
    : decision === "ReworkRequested"
      ? `Rework was requested for task "${task.title}". Score: ${overallScore}/100.`
      : `Your task "${task.title}" received an evaluation score of ${overallScore}/100.`;

  stmts.push(
    db.prepare(
      `INSERT INTO notifications
         (company_id, id, user_id, notification_type, title, message, related_task_id, related_project_id, is_read, sent_at)
       VALUES (?, ?, ?, 'evaluation', ?, ?, ?, ?, 0, ?)`,
    ).bind(companyId, notifId, evaluatedUserId, notifTitle, notifMessage, taskId, Number(task.project_id), ts),
    repo.audit.prepareInsert({
      companyId,
      actorUserId: tenant.userId,
      action: "CREATE",
      entityType: "Evaluation",
      entityId: evalId,
      correlationId,
      metadata: { taskId, evaluatedUserId, overallScore, decision },
    }),
  );

  await db.batch(stmts);

  return {
    evaluationId: evalId,
    taskId,
    evaluatedUserId,
    evaluatorId: tenant.userId,
    overallScore,
    qualityScore,
    timelinessScore,
    collaborationScore,
    riskLevel,
    decision,
    manualFeedback,
    aiGeneratedFeedback,
    taskStatus: taskStatusToCode(nextTaskStatus),
    reviewStatus: decision ?? task.review_status ?? "None",
    createdAt: ts,
  };
}

export async function getEvaluationById(repo, id) {
  const { db, companyId, tenant } = repo;
  const evalId = Number(id);
  if (!Number.isSafeInteger(evalId) || evalId < 1 || evalId > 2147483647) {
    throw new GatewayError(404, "NOT_FOUND", "Evaluation not found.");
  }
  const row = await db
    .prepare(
      `SELECT e.id, e.task_id, t.title AS task_name, e.evaluated_user_id, e.evaluator_id,
              COALESCE(ue.display_name, '') AS evaluated_user_name,
              COALESCE(ur.display_name, '') AS evaluator_name,
              e.overall_score, e.quality_score, e.timeliness_score, e.collaboration_score,
              e.risk_level, e.decision, e.manual_feedback, e.ai_generated_feedback,
              e.status, e.submitted_at, e.created_at
       FROM task_evaluations e
       LEFT JOIN tasks t ON t.company_id = e.company_id AND t.id = e.task_id
       LEFT JOIN users ue ON ue.company_id = e.company_id AND ue.id = e.evaluated_user_id
       LEFT JOIN users ur ON ur.company_id = e.company_id AND ur.id = e.evaluator_id
       WHERE e.company_id = ? AND e.id = ?`,
    )
    .bind(companyId, evalId)
    .first();
  if (!row) throw new GatewayError(404, "NOT_FOUND", "Evaluation not found.");

  const canRead =
    COMPANY_EVAL_READERS.has(tenant.role) ||
    Number(row.evaluated_user_id) === Number(tenant.userId) ||
    Number(row.evaluator_id) === Number(tenant.userId) ||
    Boolean(await repo.getTask(Number(row.task_id)));
  if (!canRead) throw new GatewayError(404, "NOT_FOUND", "Evaluation not found.");

  return mapEvaluationRow(row);
}

export async function listTaskEvaluations(repo, taskId, { page = 1, pageSize = 25 } = {}) {
  const { db, companyId } = repo;
  const tid = Number(taskId);
  if (!Number.isSafeInteger(tid) || tid < 1 || tid > 2147483647) {
    throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  }
  if (!(await repo.getTask(tid))) {
    throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  }
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 25)), 100);
  const countRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM task_evaluations WHERE company_id = ? AND task_id = ?")
    .bind(companyId, tid)
    .first();
  const { results } = await db
    .prepare(
      `SELECT e.id, e.task_id, t.title AS task_name, e.evaluated_user_id, e.evaluator_id,
              COALESCE(ue.display_name, '') AS evaluated_user_name,
              COALESCE(ur.display_name, '') AS evaluator_name,
              e.overall_score, e.quality_score, e.timeliness_score, e.collaboration_score,
              e.risk_level, e.decision, e.manual_feedback, e.ai_generated_feedback,
              e.status, e.submitted_at, e.created_at
       FROM task_evaluations e
       LEFT JOIN tasks t ON t.company_id = e.company_id AND t.id = e.task_id
       LEFT JOIN users ue ON ue.company_id = e.company_id AND ue.id = e.evaluated_user_id
       LEFT JOIN users ur ON ur.company_id = e.company_id AND ur.id = e.evaluator_id
       WHERE e.company_id = ? AND e.task_id = ?
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(companyId, tid, ps, (p - 1) * ps)
    .all();

  return {
    items: (results || []).map((r) => mapEvaluationRow(r)),
    totalCount: Number(countRow?.cnt || 0),
  };
}

export async function listUserEvaluations(repo, userId) {
  const { db, companyId, tenant } = repo;
  const targetId = Number(userId);
  if (!Number.isSafeInteger(targetId) || targetId < 1) {
    throw new GatewayError(404, "NOT_FOUND", "User not found.");
  }

  if (targetId !== Number(tenant.userId) && !COMPANY_EVAL_READERS.has(tenant.role)) {
    if (tenant.role !== "Supervisor") {
      throw new GatewayError(403, "FORBIDDEN", "Not permitted to view this user's evaluations.");
    }
    const sharedDept = await db
      .prepare(
        `SELECT 1 FROM user_org_assignments a
         JOIN user_org_assignments b ON a.company_id = b.company_id AND a.department_id = b.department_id
         WHERE a.company_id = ? AND a.user_id = ? AND b.user_id = ? LIMIT 1`,
      )
      .bind(companyId, tenant.userId, targetId)
      .first();
    if (!sharedDept) {
      throw new GatewayError(403, "FORBIDDEN", "Not permitted to view this user's evaluations.");
    }
  }

  const { results } = await db
    .prepare(
      `SELECT e.id, e.task_id, t.title AS task_name, e.evaluated_user_id, e.evaluator_id,
              COALESCE(ue.display_name, '') AS evaluated_user_name,
              COALESCE(ur.display_name, '') AS evaluator_name,
              e.overall_score, e.quality_score, e.timeliness_score, e.collaboration_score,
              e.risk_level, e.decision, e.manual_feedback, e.ai_generated_feedback,
              e.status, e.submitted_at, e.created_at
       FROM task_evaluations e
       LEFT JOIN tasks t ON t.company_id = e.company_id AND t.id = e.task_id
       LEFT JOIN users ue ON ue.company_id = e.company_id AND ue.id = e.evaluated_user_id
       LEFT JOIN users ur ON ur.company_id = e.company_id AND ur.id = e.evaluator_id
       WHERE e.company_id = ? AND e.evaluated_user_id = ?
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT 100`,
    )
    .bind(companyId, targetId)
    .all();

  return (results || []).map((r) => mapEvaluationRow(r));
}

export async function listMyEvaluations(repo) {
  const { db, companyId, tenant } = repo;
  if (!REVIEWER_ROLES.has(tenant.role)) {
    const { results } = await db
      .prepare(
        `SELECT e.id, e.task_id, t.title AS task_name, e.evaluated_user_id, e.evaluator_id,
                COALESCE(ue.display_name, '') AS evaluated_user_name,
                COALESCE(ur.display_name, '') AS evaluator_name,
                e.overall_score, e.quality_score, e.timeliness_score, e.collaboration_score,
                e.risk_level, e.decision, e.manual_feedback, e.ai_generated_feedback,
                e.status, e.submitted_at, e.created_at
         FROM task_evaluations e
         LEFT JOIN tasks t ON t.company_id = e.company_id AND t.id = e.task_id
         LEFT JOIN users ue ON ue.company_id = e.company_id AND ue.id = e.evaluated_user_id
         LEFT JOIN users ur ON ur.company_id = e.company_id AND ur.id = e.evaluator_id
         WHERE e.company_id = ? AND e.evaluated_user_id = ?
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT 100`,
      )
      .bind(companyId, tenant.userId)
      .all();
    return (results || []).map((r) => mapEvaluationRow(r, "employee"));
  }

  const scope = repo.taskScope();
  const candidatesRes = await db
    .prepare(
      `SELECT tasks.id AS task_id, tasks.title AS task_name, tasks.project_id,
              tasks.assignee_user_id, tasks.status, tasks.review_status, tasks.updated_at,
              COALESCE(u.display_name, '') AS employee_name,
              COALESCE(d.department_name, 'Unassigned') AS department_name,
              COALESCE((SELECT tp.completion_percentage FROM task_progress_updates tp
                        WHERE tp.company_id = tasks.company_id AND tp.task_id = tasks.id
                        ORDER BY tp.created_at DESC, tp.id DESC LIMIT 1),
                       CASE WHEN tasks.status = 'Done' THEN 100 ELSE 0 END) AS completion_percentage
       FROM tasks
       LEFT JOIN users u ON u.company_id = tasks.company_id AND u.id = tasks.assignee_user_id
       LEFT JOIN user_org_assignments oa ON oa.company_id = tasks.company_id AND oa.user_id = tasks.assignee_user_id
       LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
       WHERE tasks.company_id = ? AND ${scope.sql}
         AND (
           tasks.review_status = 'PendingReview'
           OR tasks.status IN ('Blocked', 'Done')
           OR COALESCE((SELECT tp2.completion_percentage FROM task_progress_updates tp2
                        WHERE tp2.company_id = tasks.company_id AND tp2.task_id = tasks.id
                        ORDER BY tp2.created_at DESC, tp2.id DESC LIMIT 1), 0) >= 100
         )
       ORDER BY tasks.updated_at DESC, tasks.id DESC
       LIMIT 100`,
    )
    .bind(companyId, ...scope.binds)
    .all();
  const candidates = candidatesRes.results || [];

  const evalsRes = await db
    .prepare(
      `SELECT e.id, e.task_id, t.title AS task_name, e.evaluated_user_id, e.evaluator_id,
              COALESCE(ue.display_name, '') AS employee_name,
              COALESCE(d.department_name, 'Unassigned') AS department_name,
              e.overall_score, e.quality_score, e.timeliness_score, e.collaboration_score,
              e.risk_level, e.decision, e.manual_feedback, e.ai_generated_feedback,
              e.created_at
       FROM task_evaluations e
       LEFT JOIN tasks t ON t.company_id = e.company_id AND t.id = e.task_id
       LEFT JOIN users ue ON ue.company_id = e.company_id AND ue.id = e.evaluated_user_id
       LEFT JOIN user_org_assignments oa ON oa.company_id = e.company_id AND oa.user_id = e.evaluated_user_id
       LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
       WHERE e.company_id = ? AND e.evaluator_id = ?
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT 100`,
    )
    .bind(companyId, tenant.userId)
    .all();
  const evalRows = evalsRes.results || [];

  // A task with PendingReview is still pending even if previously evaluated (e.g., reworked and resubmitted)
  const pending = candidates
    .filter((t) => {
      if (t.review_status === "PendingReview") return true;
      return !evalRows.some((e) => Number(e.task_id) === Number(t.task_id));
    })
    .map((t) => ({
      type: "reviewer",
      reviewState: "Pending Review",
      needsReview: true,
      evaluationId: null,
      taskId: Number(t.task_id),
      taskName: t.task_name ?? "",
      evaluatedUserId: t.assignee_user_id !== null && t.assignee_user_id !== undefined ? Number(t.assignee_user_id) : null,
      employeeName: t.employee_name ?? "",
      departmentName: t.department_name ?? "Unassigned",
      overallScore: null,
      qualityScore: null,
      timelinessScore: null,
      collaborationScore: null,
      manualFeedback: null,
      aiGeneratedFeedback: null,
      completionPercentage: Number(t.completion_percentage ?? 0),
      createdAt: t.updated_at,
    }));

  const reviewed = evalRows.map((e) => ({
    type: "reviewer",
    reviewState: "Reviewed",
    needsReview: false,
    evaluationId: Number(e.id),
    taskId: Number(e.task_id),
    taskName: e.task_name ?? "",
    evaluatedUserId: Number(e.evaluated_user_id),
    employeeName: e.employee_name ?? "",
    departmentName: e.department_name ?? "Unassigned",
    overallScore: Number(e.overall_score),
    qualityScore: Number(e.quality_score),
    timelinessScore: Number(e.timeliness_score),
    collaborationScore: Number(e.collaboration_score),
    decision: e.decision ?? null,
    manualFeedback: e.manual_feedback ?? null,
    aiGeneratedFeedback: e.ai_generated_feedback ?? null,
    createdAt: e.created_at,
  }));

  return [...pending, ...reviewed].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// ── Phase 6: Periodic Employee Reviews ────────────────────────────────────
const PERIODIC_REVIEWERS = new Set(["Supervisor", "Manager", "HR", "CEO", "Admin"]);

function mapEmployeeReview(r) {
  return {
    reviewId: Number(r.id),
    employeeUserId: Number(r.employee_user_id),
    employeeName: r.employee_name ?? "",
    reviewerUserId: Number(r.reviewer_user_id),
    reviewerName: r.reviewer_name ?? "",
    reviewPeriod: r.review_period,
    overallScore: Number(r.overall_score),
    qualityScore: Number(r.quality_score),
    timelinessScore: Number(r.timeliness_score),
    collaborationScore: Number(r.collaboration_score),
    strengths: r.strengths ?? null,
    improvements: r.improvements ?? null,
    summary: r.summary ?? null,
    status: r.status,
    acknowledgedAt: r.acknowledged_at ?? null,
    version: Number(r.version ?? 1),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function listEmployeeReviews(repo, { employeeUserId = null } = {}) {
  const { db, companyId, tenant } = repo;
  const target = employeeUserId ? Number(employeeUserId) : null;
  if (target !== null && (!Number.isSafeInteger(target) || target < 1)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Invalid employeeUserId.");
  }
  const canSeeCompany = COMPANY_EVAL_READERS.has(tenant.role);
  const visible = canSeeCompany ? null : await getVisibleEmployeeIds(db, companyId, tenant.userId, tenant.role);
  if (target !== null && visible && !visible.has(target)) {
    throw new GatewayError(404, "NOT_FOUND", "Employee reviews not found.");
  }
  const res = await db
    .prepare(
      `SELECT er.*, eu.display_name AS employee_name, ru.display_name AS reviewer_name
       FROM employee_reviews er
       JOIN users eu ON eu.company_id = er.company_id AND eu.id = er.employee_user_id
       JOIN users ru ON ru.company_id = er.company_id AND ru.id = er.reviewer_user_id
       WHERE er.company_id = ?
       ORDER BY er.created_at DESC`,
    )
    .bind(companyId)
    .all();
  const items = (res.results || [])
    .filter((r) => {
      const empId = Number(r.employee_user_id);
      if (target !== null && empId !== target) return false;
      if (visible) return visible.has(empId);
      return true;
    })
    .map(mapEmployeeReview);
  return { items };
}

export async function createEmployeeReview(repo, body, correlationId = "") {
  const { db, companyId, tenant } = repo;
  if (!PERIODIC_REVIEWERS.has(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Supervisor, Manager, HR, CEO, or Admin may create periodic employee reviews.");
  }
  const employeeUserId = Number(body?.employeeUserId ?? body?.employee_user_id);
  if (!Number.isSafeInteger(employeeUserId) || employeeUserId < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid employeeUserId is required.");
  }
  if (employeeUserId === Number(tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "You cannot submit a periodic review for yourself.");
  }
  if (!HR_ADMIN_ROLES.has(tenant.role)) {
    const visible = await getVisibleEmployeeIds(db, companyId, tenant.userId, tenant.role);
    if (!visible.has(employeeUserId)) {
      throw new GatewayError(403, "FORBIDDEN", "Employee is outside your review scope.");
    }
  }
  const emp = await db
    .prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1")
    .bind(companyId, employeeUserId)
    .first();
  if (!emp) throw new GatewayError(404, "NOT_FOUND", "Active employee not found in this company.");

  const reviewPeriod = String(body?.reviewPeriod ?? "").trim();
  if (!reviewPeriod || reviewPeriod.length > 64) {
    throw new GatewayError(400, "VALIDATION_ERROR", "reviewPeriod is required (max 64 chars).");
  }
  const overallScore = assertScore(body?.overallScore, "overallScore");
  const qualityScore = body?.qualityScore !== undefined && body?.qualityScore !== null ? assertScore(body.qualityScore, "qualityScore") : overallScore;
  const timelinessScore = body?.timelinessScore !== undefined && body?.timelinessScore !== null ? assertScore(body.timelinessScore, "timelinessScore") : overallScore;
  const collaborationScore = body?.collaborationScore !== undefined && body?.collaborationScore !== null ? assertScore(body.collaborationScore, "collaborationScore") : overallScore;
  const strengths = body?.strengths ? String(body.strengths).trim().slice(0, 4000) || null : null;
  const improvements = body?.improvements ? String(body.improvements).trim().slice(0, 4000) || null : null;
  const summary = body?.summary ? String(body.summary).trim().slice(0, 4000) || null : null;
  const status = body?.status === "draft" ? "draft" : "submitted";

  const id = await repo.allocateId("employee_reviews");
  const ts = nowIso();
  await db.batch([
    db.prepare(
      `INSERT INTO employee_reviews
         (company_id, id, employee_user_id, reviewer_user_id, review_period, overall_score, quality_score,
          timeliness_score, collaboration_score, strengths, improvements, summary, status, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).bind(
      companyId, id, employeeUserId, tenant.userId, reviewPeriod,
      overallScore, qualityScore, timelinessScore, collaborationScore,
      strengths, improvements, summary, status, ts, ts,
    ),
    repo.audit.prepareInsert({
      companyId, actorUserId: tenant.userId, action: "CREATE_EMPLOYEE_REVIEW",
      entityType: "EmployeeReview", entityId: id, correlationId,
      metadata: { employeeUserId, reviewPeriod, overallScore, status },
    }),
  ]);
  const created = await db
    .prepare(
      `SELECT er.*, eu.display_name AS employee_name, ru.display_name AS reviewer_name
       FROM employee_reviews er
       JOIN users eu ON eu.company_id = er.company_id AND eu.id = er.employee_user_id
       JOIN users ru ON ru.company_id = er.company_id AND ru.id = er.reviewer_user_id
       WHERE er.company_id = ? AND er.id = ?`,
    )
    .bind(companyId, id)
    .first();
  return mapEmployeeReview(created);
}

export async function updateEmployeeReview(repo, id, body, correlationId = "") {
  const { db, companyId, tenant } = repo;
  if (!PERIODIC_REVIEWERS.has(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only Supervisor, Manager, HR, CEO, or Admin may update periodic employee reviews.");
  }
  const existing = await db
    .prepare("SELECT company_id, id, employee_user_id, reviewer_user_id, review_period, overall_score, quality_score, timeliness_score, collaboration_score, strengths, improvements, summary, status, acknowledged_at, version, created_at, updated_at FROM employee_reviews WHERE company_id = ? AND id = ?")
    .bind(companyId, Number(id))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Employee review not found.");
  if (Number(existing.employee_user_id) === Number(tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "You cannot modify your own periodic review.");
  }
  if (!HR_ADMIN_ROLES.has(tenant.role) && Number(existing.reviewer_user_id) !== Number(tenant.userId)) {
    const visible = await getVisibleEmployeeIds(db, companyId, tenant.userId, tenant.role);
    if (!visible.has(Number(existing.employee_user_id))) {
      throw new GatewayError(403, "FORBIDDEN", "Employee review is outside your scope.");
    }
  }
  const expectedVersion = Number(body?.expectedVersion ?? existing.version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
  }
  const overallScore = body?.overallScore !== undefined ? assertScore(body.overallScore, "overallScore") : Number(existing.overall_score);
  const qualityScore = body?.qualityScore !== undefined ? assertScore(body.qualityScore, "qualityScore") : Number(existing.quality_score);
  const timelinessScore = body?.timelinessScore !== undefined ? assertScore(body.timelinessScore, "timelinessScore") : Number(existing.timeliness_score);
  const collaborationScore = body?.collaborationScore !== undefined ? assertScore(body.collaborationScore, "collaborationScore") : Number(existing.collaboration_score);
  const strengths = body?.strengths !== undefined ? (String(body.strengths || "").trim().slice(0, 4000) || null) : existing.strengths;
  const improvements = body?.improvements !== undefined ? (String(body.improvements || "").trim().slice(0, 4000) || null) : existing.improvements;
  const summary = body?.summary !== undefined ? (String(body.summary || "").trim().slice(0, 4000) || null) : existing.summary;
  const status = body?.status === "draft" || body?.status === "submitted" ? body.status : existing.status;
  const ts = nowIso();

  const upd = await db
    .prepare(
      `UPDATE employee_reviews
       SET overall_score = ?, quality_score = ?, timeliness_score = ?, collaboration_score = ?,
           strengths = ?, improvements = ?, summary = ?, status = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND version = ?`,
    )
    .bind(overallScore, qualityScore, timelinessScore, collaborationScore, strengths, improvements, summary, status, ts, companyId, Number(id), expectedVersion)
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "VERSION_CONFLICT", "Employee review was modified by another request. Refresh and retry.");
  }
  await repo.audit.log({
    companyId, actorUserId: tenant.userId, action: "UPDATE_EMPLOYEE_REVIEW",
    entityType: "EmployeeReview", entityId: id, correlationId,
    metadata: { overallScore, status, previousVersion: expectedVersion },
  });
  const updated = await db
    .prepare(
      `SELECT er.*, eu.display_name AS employee_name, ru.display_name AS reviewer_name
       FROM employee_reviews er
       JOIN users eu ON eu.company_id = er.company_id AND eu.id = er.employee_user_id
       JOIN users ru ON ru.company_id = er.company_id AND ru.id = er.reviewer_user_id
       WHERE er.company_id = ? AND er.id = ?`,
    )
    .bind(companyId, Number(id))
    .first();
  return mapEmployeeReview(updated);
}

export async function acknowledgeEmployeeReview(repo, id, correlationId = "") {
  const { db, companyId, tenant } = repo;
  const existing = await db
    .prepare("SELECT company_id, id, employee_user_id, reviewer_user_id, review_period, overall_score, quality_score, timeliness_score, collaboration_score, strengths, improvements, summary, status, acknowledged_at, version, created_at, updated_at FROM employee_reviews WHERE company_id = ? AND id = ?")
    .bind(companyId, Number(id))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Employee review not found.");
  if (Number(existing.employee_user_id) !== Number(tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "Only the evaluated employee may acknowledge this review.");
  }
  if (existing.status === "acknowledged") {
    throw new GatewayError(409, "CONFLICT", "This review has already been acknowledged.");
  }
  if (existing.status !== "submitted") {
    throw new GatewayError(409, "CONFLICT", "Only submitted reviews can be acknowledged.");
  }
  const ts = nowIso();
  await db.batch([
    db.prepare(
      "UPDATE employee_reviews SET status = 'acknowledged', acknowledged_at = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ? AND status = 'submitted'",
    ).bind(ts, ts, companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId, actorUserId: tenant.userId, action: "ACKNOWLEDGE_EMPLOYEE_REVIEW",
      entityType: "EmployeeReview", entityId: id, correlationId, metadata: { status: "acknowledged" },
    }),
  ]);
  return { reviewId: Number(id), status: "acknowledged", acknowledgedAt: ts };
}
