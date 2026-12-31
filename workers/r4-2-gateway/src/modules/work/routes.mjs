// Phase 3 Domain Module: Companies, Projects, Tasks, Subtasks, Comments, Dependencies, Bugs, Notifications & Attachments
// Zero direct SQL — delegates strictly to allowlisted repositories.

import {
  listTaskDependencies,
  addTaskDependency,
  deleteTaskDependency,
} from "../../core/core_domain_repo.mjs";
import {
  getTaskProgress,
  submitTaskProgress,
  getTaskGuidance,
  updateTaskGuidance,
  applyGuidanceSubtasks,
  getLatestProgressAnalysis,
} from "../../core/task_workflow_repo.mjs";
import {
  createEvaluation,
  getEvaluationById,
  listTaskEvaluations,
  listUserEvaluations,
  listMyEvaluations,
  listEmployeeReviews,
  createEmployeeReview,
  updateEmployeeReview,
  acknowledgeEmployeeReview,
} from "../../core/evaluations_repo.mjs";
import { getCurrentCompanyDto, updateCurrentCompanyDto } from "../../core/p1_identity_repo.mjs";
import { runDeferredTaskAiAction } from "../../core/cf06_quota_and_ai.mjs";
import {
  authorizeAttachmentDownload,
  deleteTaskAttachment,
  listTaskAttachments,
  processMalwareScan,
  uploadAttachmentToQuarantine,
} from "../../core/cf06_integrations.mjs";
import { assertFeatureEnabled, assertProjectQuota, getStorageCapBytes } from "../../core/entitlement_engine.mjs";
import { GatewayError, jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { parsePagination } from "../../core/p0_dto_mappers.mjs";
import { assertBodyTenantMatches } from "../../core/rbac.mjs";

const taskEditors = new Set(["Supervisor", "Manager", "CEO", "Admin"]);

function requireCompanyAdmin(tenant) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Company administration permission required.");
  }
}

function requireTaskEditor(tenant) {
  if (!taskEditors.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Task editor permission required.");
}

export async function handleWorkRoutes({ request, env, path, url, tenant, repo, correlationId }) {
  // ── Bugs ───────────────────────────────────────────────────────────────
  if (path === "/api/bugs" && request.method === "GET") {
    const taskId = url.searchParams.has("taskId") ? Number(url.searchParams.get("taskId")) : null;
    if (taskId === null ? ["Employee", "Member", "Supervisor"].includes(tenant.role) : !Number.isSafeInteger(taskId) || taskId < 1) {
      throw new GatewayError(400, "VALIDATION_ERROR", "A valid taskId is required.");
    }
    if (taskId !== null && !await repo.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    return jsonResponse({ items: await repo.listBugs(taskId) }, 200, correlationId);
  }
  const bug = path.match(/^\/api\/bugs\/(\d+)$/);
  if ((bug && ["PUT", "DELETE"].includes(request.method)) || (path === "/api/bugs" && request.method === "POST")) {
    if (bug) requireTaskEditor(tenant);
    const body = request.method === "DELETE" ? null : await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId);
    assertBodyTenantMatches(tenant, body?.company_id);
    const id = bug ? Number(bug[1]) : null;
    if (id > 2147483647) throw new GatewayError(404, "NOT_FOUND", "Bug not found.");
    const result = await repo.writeBug(request.method, id, body);
    if (!result) return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    return bug
      ? jsonResponse(result, 200, correlationId)
      : jsonResponse(result, 201, correlationId, { location: "/api/bugs?taskId=" + result.taskId });
  }

  // ── Task Progress & Guidance ───────────────────────────────────────────
  if (path === "/api/tasks/ai-recommendation" && request.method === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await runDeferredTaskAiAction(repo, env, { action: "recommendation", taskId: null, body, correlationId }), 200, correlationId);
  }
  const taskWfMatch = path.match(/^\/api\/tasks\/(\d+)\/(progress|guidance|progress\/ai-analyze|progress\/ai-analysis|guidance\/generate|guidance\/apply-subtasks)$/);
  if (taskWfMatch) {
    const taskId = Number(taskWfMatch[1]);
    const sub = taskWfMatch[2];
    if (!Number.isSafeInteger(taskId) || taskId < 1 || taskId > 2147483647) return null;
    if (sub === "progress" && request.method === "GET") {
      return jsonResponse(await getTaskProgress(repo, taskId), 200, correlationId);
    }
    if (sub === "progress" && request.method === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId);
      assertBodyTenantMatches(tenant, body?.company_id);
      return jsonResponse(await submitTaskProgress(repo, taskId, body), 200, correlationId);
    }
    if (sub === "guidance" && request.method === "GET") {
      return jsonResponse(await getTaskGuidance(repo, taskId), 200, correlationId);
    }
    if (sub === "guidance" && request.method === "PUT") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId);
      assertBodyTenantMatches(tenant, body?.company_id);
      return jsonResponse(await updateTaskGuidance(repo, taskId, body), 200, correlationId);
    }
    if (sub === "progress/ai-analysis" && request.method === "GET") {
      return jsonResponse(await getLatestProgressAnalysis(repo, taskId), 200, correlationId);
    }
    if (sub === "guidance/generate" && request.method === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await runDeferredTaskAiAction(repo, env, { action: "guidance", taskId, body, correlationId }), 200, correlationId);
    }
    if (sub === "progress/ai-analyze" && request.method === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await runDeferredTaskAiAction(repo, env, { action: "analyze", taskId, body, correlationId }), 200, correlationId);
    }
    if (sub === "guidance/apply-subtasks" && request.method === "POST") {
      requireTaskEditor(tenant);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await applyGuidanceSubtasks(repo, taskId, body), 201, correlationId);
    }
    return null;
  }

  // ── Phase 6: Periodic Employee Reviews (gated by hr.modules) ───────────
  if (path === "/api/evaluations/employee-reviews" && request.method === "GET") {
    await assertFeatureEnabled(env.DB, tenant, "hr.modules");
    return jsonResponse(await listEmployeeReviews(repo, { employeeUserId: url.searchParams.get("employeeUserId") }), 200, correlationId);
  }
  if (path === "/api/evaluations/employee-reviews" && request.method === "POST") {
    await assertFeatureEnabled(env.DB, tenant, "hr.modules");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    const created = await createEmployeeReview(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/evaluations/employee-reviews/${created.reviewId}` });
  }
  const empRevAck = path.match(/^\/api\/evaluations\/employee-reviews\/(\d+)\/acknowledge$/);
  if (empRevAck && request.method === "POST") {
    await assertFeatureEnabled(env.DB, tenant, "hr.modules");
    return jsonResponse(await acknowledgeEmployeeReview(repo, Number(empRevAck[1]), correlationId), 200, correlationId);
  }
  const empRevId = path.match(/^\/api\/evaluations\/employee-reviews\/(\d+)$/);
  if (empRevId && request.method === "PUT") {
    await assertFeatureEnabled(env.DB, tenant, "hr.modules");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateEmployeeReview(repo, Number(empRevId[1]), body, correlationId), 200, correlationId);
  }

  // ── Task Reviews & Evaluations ─────────────────────────────────────────
  if (path === "/api/evaluations" && request.method === "POST") {
    requireTaskEditor(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    const created = await createEvaluation(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/evaluations/${created.evaluationId}` });
  }
  if (path === "/api/evaluations/my" && request.method === "GET") {
    return jsonResponse(await listMyEvaluations(repo), 200, correlationId);
  }
  const evalTaskMatch = path.match(/^\/api\/evaluations\/task\/(\d+)$/);
  if (evalTaskMatch && request.method === "GET") {
    const page = url.searchParams.get("page") ?? 1;
    const pageSize = url.searchParams.get("pageSize") ?? 25;
    return jsonResponse(await listTaskEvaluations(repo, Number(evalTaskMatch[1]), { page, pageSize }), 200, correlationId);
  }
  const evalUserMatch = path.match(/^\/api\/evaluations\/user\/(\d+)$/);
  if (evalUserMatch && request.method === "GET") {
    return jsonResponse(await listUserEvaluations(repo, Number(evalUserMatch[1])), 200, correlationId);
  }
  const evalIdMatch = path.match(/^\/api\/evaluations\/(\d+)$/);
  if (evalIdMatch && request.method === "GET") {
    return jsonResponse(await getEvaluationById(repo, Number(evalIdMatch[1])), 200, correlationId);
  }

  // ── Task Dependencies ──────────────────────────────────────────────────
  const depMatch = path.match(/^\/api\/tasks\/(\d+)\/dependencies(?:\/(\d+))?$/);
  if (depMatch) {
    const taskId = Number(depMatch[1]);
    const depId = depMatch[2] ? Number(depMatch[2]) : null;
    if (!Number.isSafeInteger(taskId) || taskId < 1 || taskId > 2147483647) return null;
    if (depId !== null && (!Number.isSafeInteger(depId) || depId < 1 || depId > 2147483647)) return null;
    if (depId === null && request.method === "GET") {
      return jsonResponse(await listTaskDependencies(repo, taskId), 200, correlationId);
    }
    if (depId === null && request.method === "POST") {
      requireTaskEditor(tenant);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId);
      assertBodyTenantMatches(tenant, body?.company_id);
      const created = await addTaskDependency(repo, taskId, body);
      return jsonResponse(created, 201, correlationId, { location: `${path}/${created.dependencyId}` });
    }
    if (depId !== null && request.method === "DELETE") {
      requireTaskEditor(tenant);
      await deleteTaskDependency(repo, taskId, depId);
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
    return null;
  }

  // ── Notifications ──────────────────────────────────────────────────────
  if (path === "/api/notifications" && request.method === "GET") {
    const hasPagination = url.searchParams.has("page") || url.searchParams.has("pageSize");
    const opts = hasPagination
      ? { page: Number(url.searchParams.get("page") || 1), pageSize: Number(url.searchParams.get("pageSize") || 25) }
      : undefined;
    return jsonResponse(await repo.listNotifications(opts), 200, correlationId);
  }
  if (path === "/api/notifications/mark-all-read" && request.method === "POST") {
    await repo.markNotificationsRead();
    return jsonResponse({ message: "All marked as read." }, 200, correlationId);
  }
  const notification = path.match(/^\/api\/notifications\/(\d+)(\/mark-read)?$/);
  if (notification && Number(notification[1]) <= 2147483647) {
    const id = Number(notification[1]);
    if (notification[2] && request.method === "PUT") {
      await repo.markNotificationsRead(id);
      return jsonResponse({ message: "Marked as read." }, 200, correlationId);
    }
    if (!notification[2] && request.method === "DELETE") {
      await repo.deleteNotification(id);
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  // ── Companies ──────────────────────────────────────────────────────────
  if (path === "/api/companies/current" && request.method === "GET") {
    return jsonResponse(await getCurrentCompanyDto(repo), 200, correlationId);
  }
  if (path === "/api/companies/current" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await updateCurrentCompanyDto(repo, body, correlationId), 200, correlationId);
  }

  // ── Projects ───────────────────────────────────────────────────────────
  if (path === "/api/projects" && request.method === "GET") {
    const pagination = parsePagination(url.searchParams, { defaultPageSize: 10, maxPageSize: 100 });
    return jsonResponse(await repo.listProjects(pagination), 200, correlationId);
  }
  if (path === "/api/projects" && request.method === "POST") {
    requireTaskEditor(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertProjectQuota(env.DB, tenant);
    const projectName = body?.projectName ?? body?.name;
    if (typeof projectName !== "string" || !projectName.trim() || projectName.trim().length > 255) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Project name is required and must not exceed 255 characters.");
    }
    const created = await repo.createProject({
      name: projectName,
      description: body.description ?? null,
      managerId: body.managerId ?? body.manager_id ?? null,
      startDate: body.startDate ?? body.start_date ?? null,
      endDate: body.endDate ?? body.end_date ?? null,
      status: body.status !== undefined ? body.status : 1,
      budgetMinorUnits: body.budgetMinorUnits ?? body.budget_minor_units ?? 0,
      correlationId,
    });
    return jsonResponse(created.dto, 201, correlationId, {
      location: `/api/projects/${created.dto.projectId}`,
      etag: `"v${created.version}"`,
    });
  }
  const projMatch = path.match(/^\/api\/projects\/(\d+)$/);
  if (projMatch) {
    const pid = Number(projMatch[1]);
    if (!Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647) {
      throw new GatewayError(404, "NOT_FOUND", "Project not found.");
    }
    if (request.method === "GET") {
      const detail = await repo.getProjectDetail(pid);
      if (!detail) throw new GatewayError(404, "NOT_FOUND", "Project not found.");
      return jsonResponse(detail.dto, 200, correlationId, { etag: `"v${detail.version}"` });
    }
    if (request.method === "PUT") {
      requireTaskEditor(tenant);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      const projectName = body?.projectName ?? body?.name;
      if (projectName !== undefined && (typeof projectName !== "string" || !projectName.trim() || projectName.trim().length > 255)) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Project name is required and must not exceed 255 characters.");
      }
      const updated = await repo.updateProject(pid, {
        name: projectName,
        description: body.description,
        managerId: body.managerId ?? body.manager_id,
        startDate: body.startDate ?? body.start_date,
        endDate: body.endDate ?? body.end_date,
        status: body.status,
        budgetMinorUnits: body.budgetMinorUnits ?? body.budget_minor_units,
        expectedVersion: body.expectedVersion,
        correlationId,
      });
      return jsonResponse(updated.dto, 200, correlationId, { etag: `"v${updated.version}"` });
    }
    if (request.method === "DELETE") {
      requireTaskEditor(tenant);
      await repo.deleteProject(pid, { correlationId });
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  // ── Tasks ──────────────────────────────────────────────────────────────
  if (path === "/api/tasks" && request.method === "GET") {
    const pagination = parsePagination(url.searchParams, { defaultPageSize: 25, maxPageSize: 100 });
    return jsonResponse(
      await repo.listTasks({
        status: url.searchParams.get("status"),
        projectId: url.searchParams.get("projectId"),
        pagination,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/tasks" && request.method === "POST") {
    requireTaskEditor(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const taskName = body?.taskName ?? body?.title;
    if (typeof taskName !== "string" || !taskName.trim() || taskName.trim().length > 255) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Task name is required and must not exceed 255 characters.");
    }
    const created = await repo.createTask({
      projectId: body.projectId ?? body.project_id,
      title: taskName,
      description: body.description ?? "",
      status: body.status !== undefined ? body.status : 0,
      priority: body.priority !== undefined ? body.priority : 1,
      assigneeUserId: body.assignedTo ?? body.assigneeUserId ?? body.assignee_user_id ?? null,
      startDate: body.startDate ?? body.start_date ?? null,
      dueDate: body.dueDate ?? body.due_date ?? null,
      submitMethod: body.submitMethod ?? null,
      definitionOfDone: body.definitionOfDone ?? null,
      subtasks: body.subtasks ?? null,
      aiRecommendation: body.aiRecommendation ?? null,
      correlationId,
    });
    return jsonResponse(created.dto, 201, correlationId, {
      location: `/api/tasks/${created.dto.taskId}`,
      etag: `"v${created.version}"`,
    });
  }
  const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
  if (taskMatch) {
    const tid = Number(taskMatch[1]);
    if (!Number.isSafeInteger(tid) || tid < 1 || tid > 2147483647) {
      throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    }
    if (request.method === "GET") {
      const detail = await repo.getTaskDto(tid);
      if (!detail) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
      return jsonResponse(detail.dto, 200, correlationId, { etag: `"v${detail.version}"` });
    }
    if (request.method === "PUT" || request.method === "PATCH") {
      requireTaskEditor(tenant);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      const taskName = body?.taskName ?? body?.title;
      if (taskName !== undefined && (typeof taskName !== "string" || !taskName.trim() || taskName.trim().length > 255)) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Task name is required and must not exceed 255 characters.");
      }
      const updated = await repo.updateTask(tid, {
        projectId: body.projectId ?? body.project_id,
        title: taskName,
        description: body.description,
        status: body.status,
        priority: body.priority,
        assigneeUserId: body.assignedTo !== undefined ? body.assignedTo : (body.assigneeUserId ?? body.assignee_user_id),
        startDate: body.startDate ?? body.start_date,
        dueDate: body.dueDate ?? body.due_date,
        submitMethod: body.submitMethod,
        definitionOfDone: body.definitionOfDone,
        aiRecommendation: body.aiRecommendation,
        expectedVersion: body.expectedVersion,
        correlationId,
      });
      return jsonResponse(updated.dto, 200, correlationId, { etag: `"v${updated.version}"` });
    }
    if (request.method === "DELETE") {
      requireTaskEditor(tenant);
      await repo.deleteTask(tid, { correlationId });
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  // ── Comments ───────────────────────────────────────────────────────────
  const cList = path.match(/^\/api\/tasks\/(\d+)\/comments$/);
  if (cList) {
    const taskId = Number(cList[1]);
    if (!Number.isSafeInteger(taskId) || taskId < 1 || taskId > 2147483647) {
      throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    }
    if (request.method === "GET") {
      return jsonResponse({ items: await repo.listComments(taskId) }, 200, correlationId);
    }
    if (request.method === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      const text = body?.content ?? body?.body;
      if (typeof text !== "string" || !text.trim() || text.length > 2000) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Comment content must be between 1 and 2000 characters.");
      }
      const created = await repo.createComment(taskId, { body: text, correlationId });
      return jsonResponse(created, 201, correlationId, { location: `/api/tasks/${taskId}/comments` });
    }
  }
  const cDel = path.match(/^\/api\/tasks\/(\d+)\/comments\/(\d+)$/);
  if (cDel && request.method === "DELETE") {
    const canModerate = taskEditors.has(tenant.role);
    await repo.deleteComment(Number(cDel[1]), Number(cDel[2]), { correlationId, canModerate });
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  // ── Subtasks ───────────────────────────────────────────────────────────
  const sList = path.match(/^\/api\/tasks\/(\d+)\/subtasks$/);
  if (sList) {
    const taskId = Number(sList[1]);
    if (!Number.isSafeInteger(taskId) || taskId < 1 || taskId > 2147483647) {
      throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    }
    if (request.method === "GET") {
      return jsonResponse({ items: await repo.listSubtasks(taskId) }, 200, correlationId);
    }
    if (request.method === "POST") {
      requireTaskEditor(tenant);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      const title = body?.subtaskName ?? body?.title;
      if (typeof title !== "string" || !title.trim() || title.length > 200) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Subtask name is required and must not exceed 200 characters.");
      }
      const created = await repo.createSubtask(taskId, {
        title,
        description: body.description ?? null,
        status: body.status ?? 0,
        sortOrder: body.orderIndex !== undefined ? body.orderIndex : (body.sortOrder ?? body.sort_order),
      });
      return jsonResponse(created.dto, 201, correlationId, {
        location: `/api/tasks/${taskId}/subtasks`,
        etag: `"v${created.version}"`,
      });
    }
  }
  const sToggle = path.match(/^\/api\/tasks\/(\d+)\/subtasks\/(\d+)\/toggle$/);
  if (sToggle && request.method === "PATCH") {
    const body = await readBoundedJson(request);
    const toggled = await repo.toggleSubtask(Number(sToggle[1]), Number(sToggle[2]), {
      expectedVersion: body?.expectedVersion ?? null,
    });
    return jsonResponse(toggled.dto, 200, correlationId, { etag: `"v${toggled.version}"` });
  }
  const sItem = path.match(/^\/api\/tasks\/(\d+)\/subtasks\/(\d+)$/);
  if (sItem) {
    if (request.method === "PUT") {
      requireTaskEditor(tenant);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      const title = body?.subtaskName ?? body?.title;
      if (title !== undefined && (typeof title !== "string" || !title.trim() || title.length > 200)) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Subtask name or status is invalid.");
      }
      const updated = await repo.updateSubtask(Number(sItem[1]), Number(sItem[2]), {
        title,
        description: body.description,
        status: body.status,
        sortOrder: body.orderIndex !== undefined ? body.orderIndex : (body.sortOrder ?? body.sort_order),
        expectedVersion: body.expectedVersion,
      });
      return jsonResponse(updated.dto, 200, correlationId, { etag: `"v${updated.version}"` });
    }
    if (request.method === "DELETE") {
      requireTaskEditor(tenant);
      await repo.deleteSubtask(Number(sItem[1]), Number(sItem[2]));
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  // ── Task Attachments (when ENABLE_ATTACHMENTS === "true") ──────────────
  const attList = path.match(/^\/api\/tasks\/(\d+)\/attachments$/);
  if (attList && env?.ENABLE_ATTACHMENTS === "true") {
    const taskId = Number(attList[1]);
    if (request.method === "GET") {
      return jsonResponse(await listTaskAttachments(repo, taskId), 200, correlationId);
    }
    if (request.method === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      const { maxFileBytes, maxStorageBytes } = await getStorageCapBytes(env.DB, tenant);
      let rawBytes;
      if (typeof body?.contentBase64 === "string") {
        rawBytes = Uint8Array.from(atob(body.contentBase64), (c) => c.charCodeAt(0));
      } else {
        rawBytes = new TextEncoder().encode(String(body?.content ?? ""));
      }
      if (env?.REQUIRE_SYNC_SCAN === "true" && typeof env?.SCANNER_ADAPTER !== "function") {
        throw new GatewayError(503, "SCANNER_UNAVAILABLE", "Malware scanner adapter is required for uploads.");
      }
      const uploaded = await uploadAttachmentToQuarantine(repo, env?.R2_BUCKET ?? null, {
        taskId,
        fileName: body?.fileName,
        contentType: body?.contentType,
        contentBytes: rawBytes,
        correlationId,
        enforceMimeSniff: true,
        maxFileBytes,
        maxStorageBytes,
      });
      if (typeof env?.SCANNER_ADAPTER === "function") {
        const scanRes = await processMalwareScan(repo, {
          attachmentId: uploaded.attachmentId,
          scannerAdapter: env.SCANNER_ADAPTER,
          contentBytes: rawBytes,
          correlationId,
        });
        if (scanRes.scanStatus === "Infected") {
          if (env?.R2_BUCKET && typeof env.R2_BUCKET.delete === "function") {
            await env.R2_BUCKET.delete(uploaded.r2ObjectKey);
          }
          throw new GatewayError(422, "MALWARE_DETECTED", "Attachment rejected by malware scan policy.");
        }
        return jsonResponse({ ...uploaded, scanStatus: scanRes.scanStatus }, 201, correlationId);
      }
      return jsonResponse(uploaded, 201, correlationId);
    }
  }
  const attItem = path.match(/^\/api\/tasks\/(\d+)\/attachments\/(\d+)$/);
  if (attItem && env?.ENABLE_ATTACHMENTS === "true") {
    const taskId = Number(attItem[1]);
    const attId = Number(attItem[2]);
    if (request.method === "GET") {
      const authz = await authorizeAttachmentDownload(repo, attId);
      if (env?.R2_BUCKET && typeof env.R2_BUCKET.get === "function") {
        const obj = await env.R2_BUCKET.get(authz.r2ObjectKey);
        if (!obj) throw new GatewayError(404, "NOT_FOUND", "Attachment object missing from storage.");
        const data = obj instanceof Uint8Array ? obj : (typeof obj.arrayBuffer === "function" ? new Uint8Array(await obj.arrayBuffer()) : obj.body);
        return new Response(data, {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": `attachment; filename="${String(authz.fileName).replace(/["\r\n]/g, "_")}"`,
            "x-content-type-options": "nosniff",
            "x-correlation-id": correlationId,
          },
        });
      }
      return jsonResponse(authz, 200, correlationId, { "x-content-type-options": "nosniff" });
    }
    if (request.method === "DELETE") {
      await deleteTaskAttachment(repo, env?.R2_BUCKET ?? null, { taskId, attachmentId: attId, correlationId });
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  return null;
}

