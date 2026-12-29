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
  if (!(await repo.getTask(taskId))) throw new GatewayError(404, "NOT_FOUND", "Task not found.");

  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 4000) : "";
  const blockers = typeof body?.blockers === "string" ? body.blockers.trim().slice(0, 4000) : "";
  const id = await repo.allocateId("task_progress_updates");
  const now = new Date().toISOString();
  const auditDetail = JSON.stringify({ taskId, completionPercentage: pct, notes, blockers });

  await db.batch([
    db.prepare(`INSERT INTO task_progress_updates (company_id, id, task_id, user_id, completion_percentage, notes, blockers, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(companyId, id, taskId, tenant.userId, pct, notes, blockers, now),
    db.prepare(`INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
      VALUES (?, ?, 'CREATE', 'Task_Progress', ?, ?, ?, ?)`)
      .bind(companyId, tenant.userId, String(taskId), tenant.correlationId ?? "", auditDetail, now),
  ]);

  return { message: "Progress submitted.", progressId: id, taskId, completionPercentage: pct, notes, blockers, createdAt: now };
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
