// Test-only in-memory route handler for isolated unit tests (`createR42Gateway({ useInMemory: true })`).
// NEVER reachable in deployed Cloudflare Workers (production always routes through D1).
import { GatewayError, jsonResponse, readBoundedJson } from "./errors.mjs";
import { assertBodyTenantMatches, requireRole } from "./rbac.mjs";
import { TenantScopedRepository } from "./d1_repo.mjs";
import { serializePermissionMatrix } from "./permission_matrix.mjs";
import { runAgent1Ts } from "../agents/agent1_ts.mjs";
import {
  runAgent2TaskGuidanceTs,
  runAgent3ProgressTrackingTs,
  runAgent4ReportTs,
  runAgent5EmailTs,
} from "../agents/agents_2_to_5_ts.mjs";

export async function handleInMemoryTestRoute({ request, env, path, url, tenant, correlationId, quotaHeaders, rl, store, audit }) {
  const repo = new TenantScopedRepository(store, tenant, audit);

  if (path === "/api/security/permission-matrix" && request.method === "GET") {
    if (!["CEO", "Admin"].includes(tenant.role)) {
      throw new GatewayError(403, "FORBIDDEN", "Only CEO or Admin may view the server permission matrix.");
    }
    return jsonResponse(serializePermissionMatrix(), 200, correlationId, quotaHeaders);
  }
  if (path === "/api/audit-logs" && request.method === "GET") {
    requireRole(tenant, "Admin");
    return jsonResponse({ items: await audit.listByTenant(tenant.companyId, url.searchParams.get("limit")) }, 200, correlationId);
  }

  if (path === "/api/projects" && request.method === "GET") {
    return jsonResponse({ items: await repo.listProjects(url.searchParams.get("limit")) }, 200, correlationId);
  }
  if (path === "/api/projects" && request.method === "POST") {
    requireRole(tenant, "Manager");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    if (!body?.name || String(body.name).trim().length < 2) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Project name (>=2 chars) required.");
    }
    const created = await repo.createProject({ name: body.name, description: body.description || "", correlationId });
    return jsonResponse(created, 201, correlationId);
  }
  const projMatch = path.match(/^\/api\/projects\/(\d+)$/);
  if (projMatch && request.method === "GET") {
    const row = await repo.getProject(projMatch[1]);
    if (!row) throw new GatewayError(404, "NOT_FOUND", "Project not found.");
    return jsonResponse(row, 200, correlationId);
  }

  if (path === "/api/tasks" && request.method === "GET") {
    return jsonResponse({ items: await repo.listTasks({ status: url.searchParams.get("status"), limit: url.searchParams.get("limit") }) }, 200, correlationId);
  }
  if (path === "/api/tasks" && request.method === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    if (!body?.title || String(body.title).trim().length < 2) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Task title (>=2 chars) required.");
    }
    const created = await repo.createTask({
      projectId: body.projectId ?? null,
      title: body.title,
      description: body.description || "",
      status: body.status || "Todo",
      correlationId,
    });
    return jsonResponse(created, 201, correlationId);
  }
  const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
  if (taskMatch && request.method === "GET") {
    const row = await repo.getTask(taskMatch[1]);
    if (!row) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    return jsonResponse(row, 200, correlationId);
  }
  if (taskMatch && request.method === "PATCH") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    if (!body?.status || !Number.isInteger(Number(body?.expectedVersion))) {
      throw new GatewayError(400, "VALIDATION_ERROR", "status and expectedVersion (int) required.");
    }
    return jsonResponse(await repo.updateTaskStatusOptimistic(taskMatch[1], { status: body.status, expectedVersion: body.expectedVersion, correlationId }), 200, correlationId);
  }
  const commentMatch = path.match(/^\/api\/tasks\/(\d+)\/comments$/);
  if (commentMatch && request.method === "GET") {
    return jsonResponse({ items: await repo.listTaskComments(commentMatch[1]) }, 200, correlationId);
  }
  if (commentMatch && request.method === "POST") {
    const body = await readBoundedJson(request);
    if (!body?.content || !String(body.content).trim()) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Comment content required.");
    }
    return jsonResponse(await repo.addTaskComment(commentMatch[1], { content: body.content, correlationId }), 201, correlationId);
  }
  const subListMatch = path.match(/^\/api\/tasks\/(\d+)\/subtasks$/);
  if (subListMatch && request.method === "GET") {
    return jsonResponse({ items: await repo.listSubtasks(subListMatch[1]) }, 200, correlationId);
  }
  if (subListMatch && request.method === "POST") {
    const body = await readBoundedJson(request);
    if (!body?.title || !String(body.title).trim()) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Subtask title required.");
    }
    return jsonResponse(await repo.createSubtask(subListMatch[1], { title: body.title }), 201, correlationId);
  }
  const subMatch = path.match(/^\/api\/subtasks\/(\d+)$/);
  if (subMatch && request.method === "PATCH") {
    const body = await readBoundedJson(request);
    if (typeof body?.isCompleted !== "boolean" || !Number.isInteger(Number(body?.expectedVersion))) {
      throw new GatewayError(400, "VALIDATION_ERROR", "isCompleted (bool) and expectedVersion (int) required.");
    }
    return jsonResponse(await repo.toggleSubtaskOptimistic(subMatch[1], { expectedVersion: body.expectedVersion, isCompleted: body.isCompleted }), 200, correlationId);
  }

  if (path === "/api/users" && request.method === "GET") {
    requireRole(tenant, "Admin");
    return jsonResponse({ items: await repo.listUsersSafe() }, 200, correlationId);
  }
  if (path === "/api/ai-configs" && request.method === "GET") {
    requireRole(tenant, "Admin");
    return jsonResponse({ items: await repo.listAiConfigsMasked() }, 200, correlationId);
  }
  const aiMatch = path.match(/^\/api\/ai-configs\/([a-z0-9_-]{2,64})$/i);
  if (aiMatch && request.method === "PUT") {
    requireRole(tenant, "Admin");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    if (!body?.provider || !body?.model) {
      throw new GatewayError(400, "VALIDATION_ERROR", "provider and model required.");
    }
    return jsonResponse(
      await repo.upsertAiConfig({
        agentKey: aiMatch[1],
        provider: body.provider,
        model: body.model,
        baseUrl: body.baseUrl || "",
        isEnabled: body.isEnabled !== false,
        correlationId,
      }),
      200,
      correlationId,
    );
  }

  if (path === "/api/tenant/usage" && request.method === "GET") {
    return jsonResponse({ companyId: tenant.companyId, rateLimitRemaining: rl.remaining }, 200, correlationId);
  }

  const agentMatch = path.match(/^\/api\/agents\/([a-z0-9_]+)\/invoke$/i);
  if (agentMatch && request.method === "POST") {
    if (env?.ENVIRONMENT === "staging" || env?.ENVIRONMENT === "production") {
      throw new GatewayError(503, "AI_RESERVATION_UNAVAILABLE", "In-memory agent dispatch is forbidden outside unit tests.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const dryRun = body?.dryRun !== false;
    if (!dryRun) {
      throw new GatewayError(503, "AI_RESERVATION_UNAVAILABLE", "Live invocation requires an atomic quota reservation.");
    }
    const payload = body?.input ?? body;
    const key = agentMatch[1];
    let result;
    if (key === "agent1_chatbot") result = await runAgent1Ts(payload, { dryRun });
    else if (key === "agent2_task_guidance") result = await runAgent2TaskGuidanceTs(payload, { dryRun });
    else if (key === "agent3_progress_tracking") result = await runAgent3ProgressTrackingTs(payload, { dryRun });
    else if (key === "agent4_Report_Agent") result = await runAgent4ReportTs(payload, { dryRun });
    else if (key === "agent5_email") result = await runAgent5EmailTs(payload, { dryRun });
    else throw new GatewayError(404, "UNKNOWN_AGENT", `Unknown agent: ${key}`);
    return jsonResponse({ ...result, companyId: tenant.companyId }, 200, correlationId, quotaHeaders);
  }

  throw new GatewayError(404, "NOT_FOUND", `Route not migrated or unknown: ${path}`);
}
