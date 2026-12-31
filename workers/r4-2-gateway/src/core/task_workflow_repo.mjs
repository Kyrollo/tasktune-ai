// CF-04 P0 Task Progress, Guidance & AI Artifact Repository Helpers
// Pure D1-binding safe SQL: zero node:* imports, zero BEGIN/COMMIT/ROLLBACK.
import { GatewayError } from "./errors.mjs";

const cleanStrings = (arr) =>
  Array.isArray(arr)
    ? arr.filter((x) => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : [];

export async function getTaskProgress(repo, taskId) {
  const { db, companyId } = repo;
  if (!(await repo.getTask(taskId))) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const rows = (await db
    .prepare(`SELECT id AS progressId, task_id AS taskId, user_id AS userId,
        completion_percentage AS completionPercentage, notes, blockers, created_at AS createdAt
      FROM task_progress_updates
      WHERE company_id = ? AND task_id = ?
      ORDER BY created_at DESC, id DESC`)
    .bind(companyId, taskId)
    .all()).results ?? [];
  return { items: rows, latest: rows[0] ?? null };
}

export async function submitTaskProgress(repo, taskId, body) {
  const { db, companyId, tenant } = repo;
  const pct = Number(body?.completionPercentage ?? body?.completion_percentage);
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Completion percentage must be between 0 and 100.");
  }
  const task = await repo.getTask(taskId);
  if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");

  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 4000) : "";
  const blockers = typeof body?.blockers === "string" ? body.blockers.trim().slice(0, 4000) : "";
  const id = await repo.allocateId("task_progress_updates");
  const now = new Date().toISOString();
  const auditDetail = JSON.stringify({ taskId, completionPercentage: pct, notes, blockers });

  const stmts = [
    db.prepare(`INSERT INTO task_progress_updates (company_id, id, task_id, user_id, completion_percentage, notes, blockers, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(companyId, id, taskId, tenant.userId, pct, notes, blockers, now),
    db.prepare(`INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
      VALUES (?, ?, 'CREATE', 'Task_Progress', ?, ?, ?, ?)`)
      .bind(companyId, tenant.userId, String(taskId), tenant.correlationId ?? "", auditDetail, now),
  ];

  // Transition task status cleanly without violating 0001 CHECK ('Open','InProgress','Blocked','Done')
  // code 3 ('Blocked') maps to 'In Review' in the frontend alongside review_status = 'PendingReview'
  let nextStatus = task.status;
  let nextReviewStatus = task.review_status ?? "None";
  if (pct >= 100) {
    nextStatus = "Blocked";
    nextReviewStatus = "PendingReview";
    stmts.push(
      db.prepare(`UPDATE tasks SET status = 'Blocked', review_status = 'PendingReview', version = version + 1, updated_at = ?
        WHERE company_id = ? AND id = ?`).bind(now, companyId, taskId),
    );
  } else if (pct > 0 && task.status === "Open") {
    nextStatus = "InProgress";
    stmts.push(
      db.prepare(`UPDATE tasks SET status = 'InProgress', version = version + 1, updated_at = ?
        WHERE company_id = ? AND id = ?`).bind(now, companyId, taskId),
    );
  }

  // Notify task creator or project manager (same company_id, excluding actor)
  let reviewerId = task.created_by ? Number(task.created_by) : null;
  if (!reviewerId) {
    const proj = await db.prepare("SELECT manager_id FROM projects WHERE company_id = ? AND id = ?")
      .bind(companyId, Number(task.project_id)).first();
    if (proj?.manager_id) reviewerId = Number(proj.manager_id);
  }
  if (reviewerId && reviewerId !== Number(tenant.userId)) {
    const notifId = await repo.allocateNotificationId();
    const notifTitle = pct >= 100 ? "Task Ready for Review" : "Task Progress Updated";
    const notifMsg = pct >= 100
      ? `Task "${task.title}" reached 100% and is waiting for your review.`
      : `Task "${task.title}" progress updated to ${pct}%.`;
    stmts.push(
      db.prepare(`INSERT INTO notifications
        (company_id, id, user_id, notification_type, title, message, related_task_id, related_project_id, is_read, sent_at)
        VALUES (?, ?, ?, 'task', ?, ?, ?, ?, 0, ?)`)
        .bind(companyId, notifId, reviewerId, notifTitle, notifMsg, taskId, Number(task.project_id), now),
    );
  }

  await db.batch(stmts);

  return {
    message: "Progress submitted.",
    progressId: id,
    taskId,
    completionPercentage: pct,
    notes,
    blockers,
    taskStatus: nextStatus,
    reviewStatus: nextReviewStatus,
    createdAt: now,
  };
}

export async function applyGuidanceSubtasks(repo, taskId, body) {
  if (!(await repo.getTask(taskId))) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const raw = Array.isArray(body?.subtasks) ? body.subtasks : null;
  if (!raw || raw.length === 0 || raw.length > 50) {
    throw new GatewayError(400, "VALIDATION_ERROR", "subtasks must be a non-empty array of up to 50 items.");
  }
  const items = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    const title = typeof entry === "string"
      ? entry.trim()
      : String(entry?.subtaskName ?? entry?.title ?? "").trim();
    if (!title || title.length > 200) continue;
    const description = typeof entry === "object" && entry !== null ? (entry.description ?? null) : null;
    const created = await repo.createSubtask(taskId, { title, description, status: 0, sortOrder: i });
    items.push(created.dto);
  }
  if (items.length === 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "No valid subtask titles provided.");
  }
  return { items, createdCount: items.length };
}

export async function getTaskGuidance(repo, taskId) {
  const { db, companyId } = repo;
  if (!(await repo.getTask(taskId))) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const row = await db
    .prepare(`SELECT payload_json AS payloadJson FROM task_ai_artifacts
      WHERE company_id = ? AND task_id = ? AND artifact_type = 1
      ORDER BY created_at DESC, id DESC LIMIT 1`)
    .bind(companyId, taskId)
    .first();
  if (!row?.payloadJson) return { guidance_text: "", suggested_subtasks: [] };
  try { return JSON.parse(row.payloadJson); } catch { return { guidance_text: "", suggested_subtasks: [] }; }
}

export async function updateTaskGuidance(repo, taskId, body) {
  const { db, companyId, tenant } = repo;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Guidance payload is required.");
  }
  if (!(await repo.getTask(taskId))) throw new GatewayError(404, "NOT_FOUND", "Task not found.");

  const rawBreakdown = Array.isArray(body.taskBreakdown ?? body.task_breakdown) ? (body.taskBreakdown ?? body.task_breakdown) : [];
  const task_breakdown = rawBreakdown
    .map((p) => ({
      task: typeof p?.task === "string" ? p.task.trim() : "",
      priority: typeof p?.priority === "string" && p.priority.trim() ? p.priority.trim().toLowerCase() : "medium",
      subtasks: cleanStrings(p?.subtasks),
    }))
    .filter((p) => p.task.length > 0);

  const sc = body.successCriteria ?? body.success_criteria ?? {};
  const normalized = {
    guidance_text: typeof (body.guidanceText ?? body.guidance_text) === "string" ? (body.guidanceText ?? body.guidance_text).trim() : "",
    estimated_time: typeof (body.estimatedTime ?? body.estimated_time) === "string" ? (body.estimatedTime ?? body.estimated_time).trim() : "",
    definition_of_done: typeof (body.definitionOfDone ?? body.definition_of_done) === "string" ? (body.definitionOfDone ?? body.definition_of_done).trim() : "",
    suggested_subtasks: cleanStrings(body.suggestedSubtasks ?? body.suggested_subtasks),
    task_breakdown,
    risk_factors: cleanStrings(body.riskFactors ?? body.risk_factors),
    resources: cleanStrings(body.resources),
    success_criteria: {
      deliverables: cleanStrings(sc?.deliverables),
      quality_indicators: cleanStrings(sc?.quality_indicators ?? sc?.qualityIndicators),
      completion_checklist: cleanStrings(sc?.completion_checklist ?? sc?.completionChecklist),
    },
    edited_by_user: true,
  };

  const id = await repo.allocateId("task_ai_artifacts");
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO task_ai_artifacts (company_id, id, task_id, artifact_type, payload_json, model_version, created_by_user_id, created_at)
      VALUES (?, ?, ?, 1, ?, 'user_edited', ?, ?)`)
      .bind(companyId, id, taskId, JSON.stringify(normalized), tenant.userId ?? null, now),
    db.prepare(`UPDATE tasks SET updated_at = ? WHERE company_id = ? AND id = ?`)
      .bind(now, companyId, taskId),
  ]);
  return normalized;
}

export async function getLatestProgressAnalysis(repo, taskId) {
  const { db, companyId } = repo;
  if (!(await repo.getTask(taskId))) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
  const row = await db
    .prepare(`SELECT payload_json AS payloadJson, model_version AS modelVersion, created_at AS createdAt
      FROM task_ai_artifacts
      WHERE company_id = ? AND task_id = ? AND artifact_type = 2
      ORDER BY created_at DESC, id DESC LIMIT 1`)
    .bind(companyId, taskId)
    .first();
  if (!row?.payloadJson) return { analysis: null };
  try {
    return { analysis: JSON.parse(row.payloadJson), modelVersion: row.modelVersion, createdAt: row.createdAt };
  } catch {
    return { analysis: null };
  }
}
