// R4-6 First P1 Wave D1 Router Plugin (exact .NET routes preserved!)
// Zero silent in-memory fallback: always uses D1TenantScopedRepository(env.DB, tenant).
import { D1TenantScopedRepository } from "./core/d1_sql_repo.mjs";
import { organizationQuery } from "./core/organization_repo.mjs";
import {
  getOrgChart,
  listTaskDependencies,
  addTaskDependency,
  deleteTaskDependency,
} from "./core/core_domain_repo.mjs";
import {
  getTaskProgress,
  submitTaskProgress,
  getTaskGuidance,
  updateTaskGuidance,
  getLatestProgressAnalysis,
} from "./core/task_workflow_repo.mjs";
import {
  listUsers,
  listAssignableUsers,
  getUserProfile,
  createUser,
  updateUser,
  deactivateUser,
  reactivateUser,
  listInvitations,
  createInvitation,
  revokeInvitation,
  getUserPermissionOverrides,
  upsertUserPermissionOverrides,
  deleteUserPermissionOverride,
  getCurrentCompanyDto,
  updateCurrentCompanyDto,
  listAuditLogsDto,
  exportAuditLogsCsv,
} from "./core/p1_identity_repo.mjs";
import {
  listCommunications,
  getCommunicationsOverview,
  createCommunication,
  listCommunicationApprovals,
  decideCommunicationApproval,
  getOutboxMetrics,
  listDeadLetterOutbox,
  replayDeadLetterOutbox,
  listReports,
  getReportById,
  generateReport,
  createManualReport,
} from "./core/p2_collab_repo.mjs";
import {
  discoverProviderModels,
  upsertAiConfigWithByok,
  listAiLogs,
  getKbAssignees,
  listKbCollections,
  createKbCollection,
  updateKbCollection,
  deleteKbCollection,
  listKbDocuments,
  uploadKbDocument,
  deleteKbDocument,
  queryKbLexical,
  getRolePermissions,
  upsertRolePermissions,
  listReportingLines,
  getEmployeeReportingLines,
  getMyDirectReports,
  createReportingLine,
  closeReportingLine,
  getDashboardSummary,
  globalSearch,
  getSecurityOverview,
  listSecurityEvents,
  createSecurityBlock,
  unblockSecurityTarget,
  verifySecurityChain,
  getTenantSessions,
  revokeTenantSession,
  listChatThreads,
  createChatThread,
  getChatThread,
} from "./core/p3_ai_kb_core_repo.mjs";
import {
  runChatbotAiMessage,
  runCommunicationRecommendationAi,
  runDeferredTaskAiAction,
  runReportAiGenerate,
} from "./core/cf06_quota_and_ai.mjs";
import {
  authorizeAttachmentDownload,
  deleteTaskAttachment,
  listDeadLetterJobs,
  listTaskAttachments,
  processMalwareScan,
  replayDeadLetterJob,
  uploadAttachmentToQuarantine,
} from "./core/cf06_integrations.mjs";
import { hybridRagSearchWithD1Acl } from "./core/cf06_hybrid_rag.mjs";
import {
  downloadTenantExport,
  getMyTenantEntitlements,
  getOnboardingState,
  listTenantExportHistory,
  listUserWorkspaces,
  switchUserWorkspace,
  updateOnboardingState,
} from "./core/control_plane_repo.mjs";
import {
  assertFeatureEnabled,
  assertKbCollectionQuota,
  assertKbDocumentQuota,
  assertProjectQuota,
  assertSeatQuota,
  consumePartitionedMeter,
  currentUtcMonthKey,
  getStorageCapBytes,
} from "./core/entitlement_engine.mjs";
import { handleBillingRoute } from "./core/billing_service.mjs";
import { handleAiRegistryRoute } from "./core/ai/provider_registry_service.mjs";
import { fts5LexicalSearchWithD1Acl, handleRagProfileRoute } from "./core/rag/rag_profiles.mjs";
import { handleRegionAndGdprRoute } from "./core/region_and_free_controls.mjs";
import { WebCryptoJwtService } from "./core/auth_boundary.mjs";
import { GatewayError, jsonResponse, readBoundedJson } from "./core/errors.mjs";
import { parsePagination } from "./core/p0_dto_mappers.mjs";
import { SUPPORTED_PROVIDERS } from "./core/provider_egress.mjs";
import { assertBodyTenantMatches } from "./core/rbac.mjs";

const taskEditors = new Set(["Supervisor","Manager","CEO","Admin"]);

function requireCompanyAdmin(tenant, allowHR = false) {
  if (!["CEO","Admin"].includes(tenant.role) && !(allowHR && tenant.role === "HR")) {
    throw new GatewayError(403, "FORBIDDEN", "Company administration permission required.");
  }
}

function requireTaskEditor(tenant) {
  if (!taskEditors.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Task editor permission required.");
}

export async function handleP1D1Route({ request, env, path, url, tenant, correlationId, sessionManager = null }) {
  const repo = new D1TenantScopedRepository(env.DB, tenant);

  if (path === "/api/settings" && request.method === "GET") {
    return jsonResponse(await repo.userSettings(),200,correlationId);
  }
  if (path === "/api/settings" && request.method === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant,body?.companyId);
    assertBodyTenantMatches(tenant,body?.company_id);
    const value = body?.settingsJson;
    try {
      if (typeof value !== "string" || value.length > 20000) throw new Error();
      const parsed = JSON.parse(value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    } catch {
      throw new GatewayError(400,"VALIDATION_ERROR","Settings must be a JSON object up to 20000 characters.");
    }
    return jsonResponse(await repo.userSettings(value),200,correlationId);
  }
  if (path === "/api/bugs" && request.method === "GET") {
    const taskId = url.searchParams.has("taskId") ? Number(url.searchParams.get("taskId")) : null;
    if (taskId === null ? ["Employee","Member","Supervisor"].includes(tenant.role) : !Number.isSafeInteger(taskId) || taskId < 1) {
      throw new GatewayError(400,"VALIDATION_ERROR","A valid taskId is required.");
    }
    if (taskId !== null && !await repo.getTask(taskId)) throw new GatewayError(404,"NOT_FOUND","Task not found.");
    return jsonResponse({items:await repo.listBugs(taskId)},200,correlationId);
  }
  const bug = path.match(/^\/api\/bugs\/(\d+)$/);
  if ((bug && ["PUT","DELETE"].includes(request.method)) || (path === "/api/bugs" && request.method === "POST")) {
    if (bug) requireTaskEditor(tenant);
    const body = request.method === "DELETE" ? null : await readBoundedJson(request);
    assertBodyTenantMatches(tenant,body?.companyId);
    assertBodyTenantMatches(tenant,body?.company_id);
    const id = bug ? Number(bug[1]) : null;
    if (id > 2147483647) throw new GatewayError(404,"NOT_FOUND","Bug not found.");
    const result = await repo.writeBug(request.method,id,body);
    if (!result) return new Response(null,{status:204,headers:{"x-correlation-id":correlationId}});
    return bug ? jsonResponse(result,200,correlationId) :
      jsonResponse(result,201,correlationId,{location:"/api/bugs?taskId="+result.taskId});
  }

  const org = path.match(/^\/api\/(departments|positions)(?:\/(\d+))?$/);
  if (org) {
    const id = org[2] ? Number(org[2]) : null;
    const methods = id === null ? ["GET","POST"] : ["GET","PUT","DELETE"];
    if (!methods.includes(request.method) || id > 2147483647) return null;
    const write = request.method === "POST" || request.method === "PUT";
    if ((write && !["Admin","CEO","HR","Manager"].includes(tenant.role)) ||
        (request.method === "DELETE" && tenant.role !== "Admin")) {
      throw new GatewayError(403, "FORBIDDEN", "Organization permission required.");
    }
    const body = write ? await readBoundedJson(request) : null;
    assertBodyTenantMatches(tenant, body?.companyId);
    assertBodyTenantMatches(tenant, body?.company_id);
    const result = await organizationQuery(repo, org[1] === "positions", request.method, id, body);
    if (request.method === "DELETE") return new Response(null, {status:204, headers:{"x-correlation-id":correlationId}});
    if (request.method === "POST") {
      return jsonResponse(result, 201, correlationId, {location: path + "/" + (result.positionId ?? result.departmentId)});
    }
    return jsonResponse(result, 200, correlationId);
  }

  // ── Org Chart (CF-03 Slice A: OrgChartController.GetOrgChart) ─────────
  if (path === "/api/org-chart" && request.method === "GET") {
    return jsonResponse(await getOrgChart(repo), 200, correlationId);
  }

  // ── Task Progress & Guidance (CF-04 P0 + CF-06 AI Adapter) ───────────
  if (path === "/api/tasks/ai-recommendation" && request.method === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await runDeferredTaskAiAction(repo, env, { action: "recommendation", taskId: null, body, correlationId }), 200, correlationId);
  }
  const taskWfMatch = path.match(/^\/api\/tasks\/(\d+)\/(progress|guidance|progress\/ai-analyze|progress\/ai-analysis|guidance\/generate)$/);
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
    return null;
  }

  // ── Task Dependencies (CF-03 Slice C: TaskDependenciesController) ─────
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

  if (path === "/api/notifications" && request.method === "GET") {
    return jsonResponse(await repo.listNotifications(), 200, correlationId);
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

  // ── Companies (2/2 — exact .NET CompaniesController parity) ───────────
  if (path === "/api/companies/current" && request.method === "GET") {
    return jsonResponse(await getCurrentCompanyDto(repo), 200, correlationId);
  }
  if (path === "/api/companies/current" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await updateCurrentCompanyDto(repo, body, correlationId), 200, correlationId);
  }

  // ── Projects (5/5 — exact .NET ProjectsController parity) ─────────────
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

  // ── Tasks (5/5 core CRUD — exact .NET TasksController parity) ─────────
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

  // ── Comments (3/3 — exact .NET CommentsController parity) ─────────────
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

  // ── Subtasks (5/5 — exact .NET SubtasksController parity) ─────────────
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
    // Preserve frontend no-body PATCH /toggle contract (optional expectedVersion for optimistic concurrency)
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

  // ── Revision 4 Phase R1: Provider-Agnostic AI Registry & BYOK Vault ───
  if (path.startsWith("/api/ai/registry/")) {
    const regResp = await handleAiRegistryRoute({ request, env, path, url, tenant, correlationId });
    if (regResp) return regResp;
  }

  // ── AI Config & Usage Metadata (6/6 — with AES-256-GCM BYOK) ──────────
  if (path === "/api/ai/models" && request.method === "GET") {
    return jsonResponse({ providers: SUPPORTED_PROVIDERS }, 200, correlationId);
  }
  if (path === "/api/ai/models/discover" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    return jsonResponse(discoverProviderModels(body), 200, correlationId);
  }
  if (path === "/api/ai/config" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse({ items: await repo.listAiConfigsMasked() }, 200, correlationId);
  }
  if (path === "/api/ai/config" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    if (typeof body?.apiKey === "string" && body.apiKey.trim().length > 0) {
      await assertFeatureEnabled(env.DB, tenant, "ai.byok");
    }
    return jsonResponse(await upsertAiConfigWithByok(repo, env, body, correlationId), 200, correlationId);
  }
  if (path === "/api/ai/logs" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(
      await listAiLogs(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/ai/usage-by-key" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse({ items: await repo.getAiUsageByKey() }, 200, correlationId);
  }

  // ── Audit Logs (2/2 — exact .NET AuditLogsController parity) ──────────
  if (path === "/api/audit-logs" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(
      await listAuditLogsDto(repo, {
        resourceType: url.searchParams.get("resourceType"),
        action: url.searchParams.get("action"),
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? url.searchParams.get("limit") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/audit-logs/export" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    const { csv, filename } = await exportAuditLogsCsv(repo, {
      resourceType: url.searchParams.get("resourceType"),
      action: url.searchParams.get("action"),
      correlationId,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "x-correlation-id": correlationId,
      },
    });
  }

  // ── Users (10/10 — exact .NET UsersController parity) ─────────────────
  if (path === "/api/users" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listUsers(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 25,
        includeInactive: url.searchParams.get("includeInactive") === "true",
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/users" && request.method === "POST") {
    if (tenant.role !== "Admin") {
      throw new GatewayError(403, "FORBIDDEN", "Admin role is required to create users.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertSeatQuota(env.DB, tenant);
    const created = await createUser(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/users/${created.userId}` });
  }
  if (path === "/api/users/assignable" && request.method === "GET") {
    requireTaskEditor(tenant);
    return jsonResponse(await listAssignableUsers(repo), 200, correlationId);
  }
  if (path === "/api/users/invitations" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await listInvitations(repo), 200, correlationId);
  }
  if (path === "/api/users/invitations" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertSeatQuota(env.DB, tenant);
    return jsonResponse(await createInvitation(repo, body, correlationId), 202, correlationId);
  }
  const invDel = path.match(/^\/api\/users\/invitations\/(\d+)$/);
  if (invDel && request.method === "DELETE") {
    requireCompanyAdmin(tenant, true);
    await revokeInvitation(repo, Number(invDel[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }
  const userReactivate = path.match(/^\/api\/users\/(\d+)\/reactivate$/);
  if (userReactivate && request.method === "POST") {
    if (tenant.role !== "Admin") {
      throw new GatewayError(403, "FORBIDDEN", "Admin role is required to reactivate users.");
    }
    return jsonResponse(await reactivateUser(repo, Number(userReactivate[1]), correlationId), 200, correlationId);
  }
  const userItem = path.match(/^\/api\/users\/(\d+)$/);
  if (userItem) {
    const uid = Number(userItem[1]);
    if (!Number.isSafeInteger(uid) || uid < 1 || uid > 2147483647) {
      throw new GatewayError(404, "NOT_FOUND", "User not found.");
    }
    if (request.method === "GET") {
      return jsonResponse(await getUserProfile(repo, uid), 200, correlationId);
    }
    if (request.method === "PUT") {
      requireCompanyAdmin(tenant, true);
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      return jsonResponse(await updateUser(repo, uid, body, correlationId), 200, correlationId);
    }
    if (request.method === "DELETE") {
      if (tenant.role !== "Admin") {
        throw new GatewayError(403, "FORBIDDEN", "Admin role is required to deactivate users.");
      }
      await deactivateUser(repo, uid, correlationId);
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }

  // ── User Permissions (3/3 — exact .NET UserPermissionsController parity)
  const upList = path.match(/^\/api\/user-permissions\/users\/(\d+)$/);
  if (upList) {
    requireCompanyAdmin(tenant);
    const uid = Number(upList[1]);
    if (request.method === "GET") {
      return jsonResponse(await getUserPermissionOverrides(repo, uid), 200, correlationId);
    }
    if (request.method === "PUT") {
      await assertFeatureEnabled(env.DB, tenant, "rbac.overrides");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
      return jsonResponse(await upsertUserPermissionOverrides(repo, uid, body, correlationId), 200, correlationId);
    }
  }
  const upDel = path.match(/^\/api\/user-permissions\/users\/(\d+)\/(\d+)$/);
  if (upDel && request.method === "DELETE") {
    requireCompanyAdmin(tenant);
    await deleteUserPermissionOverride(repo, Number(upDel[1]), Number(upDel[2]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  // ── Communications (10/10 — exact .NET CommunicationsController parity) ─
  if (path === "/api/communications" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listCommunications(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/communications" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const created = await createCommunication(repo, body, correlationId);
    return jsonResponse(created, created.idempotentReplay ? 200 : 201, correlationId);
  }
  if (path === "/api/communications/overview" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await getCommunicationsOverview(repo), 200, correlationId);
  }
  if (path === "/api/communications/recommendation" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    if (typeof env?.AI_PROVIDER_FETCH !== "function") {
      throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live AI communication recommendation is deferred to CF-06.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await runCommunicationRecommendationAi(repo, env, { body, correlationId }), 200, correlationId);
  }
  if (path === "/api/communications/approvals" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listCommunicationApprovals(repo, {
        status: url.searchParams.get("status"),
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  const commApp = path.match(/^\/api\/communications\/approvals\/(\d+)\/(approve|reject)$/);
  if (commApp && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    const decision = commApp[2] === "approve" ? "Approved" : "Rejected";
    return jsonResponse(
      await decideCommunicationApproval(repo, Number(commApp[1]), {
        decision,
        reason: body?.reason ?? null,
        correlationId,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/communications/outbox/metrics" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await getOutboxMetrics(repo), 200, correlationId);
  }
  if (path === "/api/communications/outbox/dead-letter" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listDeadLetterOutbox(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  const commReplay = path.match(/^\/api\/communications\/outbox\/(\d+)\/replay$/);
  if (commReplay && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await replayDeadLetterOutbox(repo, Number(commReplay[1]), correlationId), 200, correlationId);
  }

  // ── Reports (6/6 — exact .NET ReportsController parity) ───────────────
  const reportReaders = new Set(["Supervisor", "Manager", "CEO", "HR", "Admin"]);
  if (path === "/api/reports/ai-health" && request.method === "GET") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    if (typeof env?.AI_PROVIDER_FETCH === "function") {
      return jsonResponse({ online: true, statusCode: 200 }, 200, correlationId);
    }
    return jsonResponse({ online: false, statusCode: 503 }, 200, correlationId);
  }
  if (path === "/api/reports/ai-generate" && request.method === "POST") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    if (typeof env?.AI_PROVIDER_FETCH !== "function") {
      throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live AI report generation is deferred to CF-06.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await runReportAiGenerate(repo, env, { body, correlationId }), 200, correlationId);
  }
  if (path === "/api/reports/generate" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await generateReport(repo, body, correlationId), 200, correlationId);
  }
  if (path === "/api/reports" && request.method === "GET") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    return jsonResponse(
      await listReports(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/reports" && request.method === "POST") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const created = await createManualReport(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/reports/${created.reportId}` });
  }
  const repItem = path.match(/^\/api\/reports\/(\d+)$/);
  if (repItem && request.method === "GET") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    return jsonResponse(await getReportById(repo, Number(repItem[1])), 200, correlationId);
  }

  // ── Knowledge Base (9/9) ──────────────────────────────────────────────
  if (path === "/api/knowledge/assignees" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await getKbAssignees(repo), 200, correlationId);
  }
  if (path === "/api/knowledge/collections" && request.method === "GET") {
    return jsonResponse(await listKbCollections(repo), 200, correlationId);
  }
  if (path === "/api/knowledge/collections" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertKbCollectionQuota(env.DB, tenant);
    const created = await createKbCollection(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/knowledge/collections/${created.collectionId}` });
  }
  const kbCol = path.match(/^\/api\/knowledge\/collections\/(\d+)$/);
  if (kbCol) {
    requireCompanyAdmin(tenant, true);
    if (request.method === "PUT") {
      const body = await readBoundedJson(request);
      return jsonResponse(await updateKbCollection(repo, Number(kbCol[1]), body, correlationId), 200, correlationId);
    }
    if (request.method === "DELETE") {
      await deleteKbCollection(repo, Number(kbCol[1]), correlationId);
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }
  const kbDocs = path.match(/^\/api\/knowledge\/collections\/(\d+)\/documents$/);
  if (kbDocs) {
    if (request.method === "GET") {
      return jsonResponse(await listKbDocuments(repo, Number(kbDocs[1])), 200, correlationId);
    }
    if (request.method === "POST") {
      requireCompanyAdmin(tenant, true);
      const body = await readBoundedJson(request);
      await assertKbDocumentQuota(env.DB, tenant);
      const created = await uploadKbDocument(repo, Number(kbDocs[1]), body, correlationId);
      return jsonResponse(created, 201, correlationId);
    }
  }
  const kbDocDel = path.match(/^\/api\/knowledge\/documents\/(\d+)$/);
  if (kbDocDel && request.method === "DELETE") {
    requireCompanyAdmin(tenant, true);
    await deleteKbDocument(repo, Number(kbDocDel[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }
  if (path === "/api/knowledge/query" && request.method === "POST") {
    const body = await readBoundedJson(request);
    return jsonResponse(
      await fts5LexicalSearchWithD1Acl(env.DB, tenant, {
        query: body?.query,
        collectionId: body?.collectionId ?? null,
        topK: body?.topK ?? 5,
      }),
      200,
      correlationId,
    );
  }
  if (path.startsWith("/api/knowledge/")) {
    const ragResp = await handleRagProfileRoute({ request, env, path, tenant, correlationId });
    if (ragResp) return ragResp;
  }

  // ── Role Permissions (3/3) ────────────────────────────────────────────
  if (path === "/api/role-permissions/me" && request.method === "GET") {
    const roleIdx = ["Employee", "Supervisor", "Manager", "HR", "CEO", "Admin"].indexOf(tenant.role);
    return jsonResponse(await getRolePermissions(repo, roleIdx >= 0 ? roleIdx : 0), 200, correlationId);
  }
  if (path === "/api/role-permissions" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getRolePermissions(repo, null), 200, correlationId);
  }
  if (path === "/api/role-permissions" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    await assertFeatureEnabled(env.DB, tenant, "rbac.overrides");
    const body = await readBoundedJson(request);
    return jsonResponse(await upsertRolePermissions(repo, body, correlationId), 200, correlationId);
  }

  // ── Reporting Lines (exact .NET paths + legacy aliases preserved) ──────
  if (path === "/api/reporting-lines/me/direct-reports" && request.method === "GET") {
    return jsonResponse(await getMyDirectReports(repo), 200, correlationId);
  }
  const rlEmp = path.match(/^\/api\/reporting-lines\/employee\/(\d+)$/);
  if (rlEmp && request.method === "GET") {
    return jsonResponse(await getEmployeeReportingLines(repo, Number(rlEmp[1])), 200, correlationId);
  }
  if (path === "/api/reporting-lines" && request.method === "GET") {
    return jsonResponse(await listReportingLines(repo, null), 200, correlationId);
  }
  const rlUser = path.match(/^\/api\/reporting-lines\/users\/(\d+)$/);
  if (rlUser && request.method === "GET") {
    return jsonResponse(await listReportingLines(repo, Number(rlUser[1])), 200, correlationId);
  }
  if (path === "/api/reporting-lines" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    return jsonResponse(await createReportingLine(repo, body, correlationId), 201, correlationId);
  }
  const rlClose = path.match(/^\/api\/reporting-lines\/(\d+)\/close$/);
  if (rlClose && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    return jsonResponse(await closeReportingLine(repo, Number(rlClose[1]), body, correlationId), 200, correlationId);
  }

  // ── Dashboards (5/5) & Search (1/1) ───────────────────────────────────
  const dash = path.match(/^\/api\/dashboards\/(employee|supervisor|executive|hr|admin)$/);
  if (dash && request.method === "GET") {
    const kind = dash[1];
    if (kind === "admin" && tenant.role !== "Admin") throw new GatewayError(403, "FORBIDDEN", "Admin dashboard required.");
    if (kind === "executive" && !["CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Executive dashboard required.");
    if (kind === "hr" && !["HR", "CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "HR dashboard required.");
    if (kind === "supervisor" && !["Supervisor", "Manager", "CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Supervisor dashboard required.");
    return jsonResponse(await getDashboardSummary(repo, kind), 200, correlationId);
  }
  if (path === "/api/search" && request.method === "GET") {
    return jsonResponse(await globalSearch(repo, url.searchParams.get("q") || ""), 200, correlationId);
  }

  // ── Security Center (7/7) ─────────────────────────────────────────────
  if (path === "/api/security/overview" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getSecurityOverview(repo), 200, correlationId);
  }
  if (path === "/api/security/events" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await listSecurityEvents(repo, { page: url.searchParams.get("page") ?? 1, pageSize: url.searchParams.get("pageSize") ?? 50 }), 200, correlationId);
  }
  if (path === "/api/security/blocks" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    return jsonResponse(await createSecurityBlock(repo, body, correlationId), 201, correlationId);
  }
  const secBlk = path.match(/^\/api\/security\/blocks\/(\d+)$/);
  if (secBlk && request.method === "DELETE") {
    requireCompanyAdmin(tenant);
    await unblockSecurityTarget(repo, Number(secBlk[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }
  if (path === "/api/security/verify-chain" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await verifySecurityChain(repo), 200, correlationId);
  }
  if (path === "/api/security/tenant-sessions" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getTenantSessions(repo), 200, correlationId);
  }
  const secSess = path.match(/^\/api\/security\/tenant-sessions\/([a-f0-9-]+)$/i);
  if (secSess && request.method === "DELETE") {
    requireCompanyAdmin(tenant);
    await revokeTenantSession(repo, secSess[1], { correlationId, sessionManager });
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  // ── Chatbot (4/4: threads CRUD + 503 fail-closed live AI message) ─────
  if (path === "/api/chatbot/threads" && request.method === "GET") {
    return jsonResponse(await listChatThreads(repo), 200, correlationId);
  }
  if (path === "/api/chatbot/threads" && request.method === "POST") {
    const body = await readBoundedJson(request);
    return jsonResponse(await createChatThread(repo, body), 201, correlationId);
  }
  const chatThread = path.match(/^\/api\/chatbot\/threads\/(\d+)$/);
  if (chatThread && request.method === "GET") {
    return jsonResponse(await getChatThread(repo, Number(chatThread[1])), 200, correlationId);
  }
  const chatMsg = path.match(/^\/api\/chatbot\/threads\/(\d+)\/messages$/);
  if (chatMsg && request.method === "POST") {
    if (typeof env?.AI_PROVIDER_FETCH !== "function") {
      throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live AI chatbot reply is deferred to CF-06.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const ragSearchFn = ({ query }) =>
      hybridRagSearchWithD1Acl({
        db: env.DB,
        tenant,
        query,
        collectionId: body?.collectionId ?? null,
        topK: 5,
        vectorIndex: env?.VECTORIZE ?? null,
        embedFn: typeof env?.EMBEDDING_FN === "function" ? env.EMBEDDING_FN : null,
      });
    return jsonResponse(await runChatbotAiMessage(repo, env, { threadId: Number(chatMsg[1]), body, correlationId, ragSearchFn }), 200, correlationId);
  }

  // ── Phase E: Task Attachments (R2 Quarantine + MIME Sniff + Scanner) ──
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

  // ── Phase E: Async Jobs Dead-Letter Queue Admin Endpoints ─────────────
  if (path === "/api/jobs/dead-letter" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await listDeadLetterJobs(repo), 200, correlationId);
  }
  const jobReplay = path.match(/^\/api\/jobs\/(\d+)\/replay$/);
  if (jobReplay && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await replayDeadLetterJob(repo, Number(jobReplay[1]), correlationId), 200, correlationId);
  }
  if (path === "/api/tenant/usage" && request.method === "GET") {
    const yParam = url.searchParams.get("year");
    const mParam = url.searchParams.get("month");
    if (yParam !== null && (!/^\d+$/.test(yParam) || Number(yParam) < 2000 || Number(yParam) > 2100)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Year must be between 2000 and 2100.");
    }
    if (mParam !== null && (!/^\d+$/.test(mParam) || Number(mParam) < 1 || Number(mParam) > 12)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Month must be between 1 and 12.");
    }
    return jsonResponse(await repo.getTenantUsage(), 200, correlationId);
  }

  // ── Phase C: Tenant Entitlements, Onboarding State, Export & Workspaces ─
  if (path === "/api/tenant/region" || path === "/api/tenant/free-tier-status" || path.startsWith("/api/gdpr/")) {
    const regGdprResp = await handleRegionAndGdprRoute({ request, env, path, tenant, correlationId, sessionManager });
    if (regGdprResp) return regGdprResp;
  }
  if (path === "/api/tenant/entitlements" && request.method === "GET") {
    return jsonResponse(await getMyTenantEntitlements(env.DB, tenant, env.ENVIRONMENT || "local"), 200, correlationId);
  }
  if (path === "/api/onboarding/state" && request.method === "GET") {
    return jsonResponse(await getOnboardingState(env.DB, tenant), 200, correlationId);
  }
  if (path === "/api/onboarding/state" && request.method === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateOnboardingState(env.DB, tenant, body), 200, correlationId);
  }
  if (path === "/api/tenant-export/history" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await listTenantExportHistory(env.DB, tenant), 200, correlationId);
  }
  if (path === "/api/tenant-export/download" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    await consumePartitionedMeter(env.DB, tenant, {
      meterCode: "exports.monthly",
      periodKey: currentUtcMonthKey(),
      delta: 1,
      limitFeatureCode: "exports.monthly",
    });
    return jsonResponse(await downloadTenantExport(env.DB, tenant, correlationId), 200, correlationId);
  }
  if (path.startsWith("/api/billing/")) {
    const billingResp = await handleBillingRoute({ request, env, path, tenant, correlationId });
    if (billingResp) return billingResp;
  }
  if (path === "/api/auth/workspaces" && request.method === "GET") {
    return jsonResponse(await listUserWorkspaces(env.DB, tenant), 200, correlationId);
  }
  if (path === "/api/auth/switch-workspace" && request.method === "POST") {
    const body = await readBoundedJson(request);
    const jwt = new WebCryptoJwtService(env.JWT_SECRET);
    return jsonResponse(await switchUserWorkspace(env.DB, jwt, tenant, body, sessionManager), 200, correlationId);
  }

  return null;
}
