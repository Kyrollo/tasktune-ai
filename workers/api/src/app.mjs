// TaskTune AI — ES-3 Core API Vertical Slices (zero external runtime deps, prep only)
// Slices: Health, Projects, Tasks (optimistic concurrency + outbox/audit db.batch),
//         Admin Audit/Outbox reads, explicit 501 deferred $0-pilot endpoints,
//         and decoupled PasswordHasherPort (no password creation until approved).
import { TenantScopedD1Repository } from "./repositories/tenant_scoped_repo.mjs";
import { requireRole } from "./middleware/auth.mjs";
import {
  validateCreateProject,
  validateCreateTask,
  validateUpdateTaskStatus,
  validateCreateComment,
  validateUpsertAiConfig,
  validateCreateSubtask,
  validateCreateConversation,
  validateAppendMessage,
} from "./validation/dtos.mjs";
import { protectSecretV2 } from "../../es2-feasibility/src/byok_keyring_crypto.mjs";
import { chunkDocument, detectLanguage, rankChunksHybrid } from "./services/rag_engine.mjs";
import { evaluateQuotaDecision } from "./middleware/quota_guard.mjs";

function json(body, status = 200, correlationId = "", extraHeaders = {}) {
  const headers = { "content-type": "application/json; charset=utf-8", ...extraHeaders };
  if (correlationId) headers["x-correlation-id"] = correlationId;
  return new Response(JSON.stringify(body), { status, headers });
}

export function createCoreApiApp({
  resolveTenantContext,
  passwordHasher,
  agentGatewayClient = null,
  quotaCheckFn = null,
}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const path = url.pathname;
      const correlationId = request.headers.get("x-correlation-id") || crypto.randomUUID();

      if (path === "/api/health/live" && request.method === "GET") {
        return json({ status: "live", service: "tasktune-api-es3-slice" }, 200, correlationId);
      }

      if (path === "/api/health/ready" && request.method === "GET") {
        return json(
          { status: env.DB ? "ready" : "degraded", hasD1: Boolean(env.DB) },
          env.DB ? 200 : 503,
          correlationId
        );
      }

      // Deferred $0 pilot capabilities — explicit 501 (never fake 200!)
      if (path.startsWith("/api/attachments") && request.method === "POST") {
        return json(
          {
            error: "FEATURE_DISABLED_ZERO_COST_PILOT",
            message: "Binary file uploads are deferred in the $0 Cloudflare-only pilot (R2 excluded; no server-side ClamAV).",
          },
          501,
          correlationId
        );
      }
      if (path === "/api/auth/forgot-password" && request.method === "POST") {
        return json(
          {
            error: "ADMIN_ASSISTED_RECOVERY_ONLY",
            message: "Outbound reset email is deferred on Free plan; contact your tenant admin for MFA/audit-logged recovery.",
          },
          501,
          correlationId
        );
      }

      if (path === "/api/internal/password-policy-status" && request.method === "GET") {
        return json(
          {
            portWired: Boolean(passwordHasher),
            migrationStarted: false,
            status: "AWAITING_OWNER_DECISION",
          },
          200,
          correlationId
        );
      }

      // All domain routes below require a validated TenantContext (fail closed!)
      if (
        path.startsWith("/api/projects") ||
        path.startsWith("/api/tasks") ||
        path.startsWith("/api/subtasks") ||
        path.startsWith("/api/conversations") ||
        path.startsWith("/api/knowledge/") ||
        path.startsWith("/api/agents/") ||
        path.startsWith("/api/users") ||
        path.startsWith("/api/ai-configs") ||
        path.startsWith("/api/audit-logs") ||
        path.startsWith("/api/outbox")
      ) {
        let tenant;
        try {
          tenant = await resolveTenantContext(request, env);
        } catch (err) {
          return json({ error: "UNAUTHORIZED", message: err?.message || "Unauthorized" }, 401, correlationId);
        }

        // ES-10 live request quota enforcement (70% warn, 85% shed non-critical, 95% 503 Retry-After)
        let quotaHeaders = {};
        if (quotaCheckFn) {
          const isCritical = !path.startsWith("/api/knowledge/") && !path.startsWith("/api/agents/");
          const q = await quotaCheckFn(tenant, { path, method: request.method, isCritical });
          const decision = evaluateQuotaDecision({ used: q.used, limit: q.limit, isCritical });
          if (decision.warningHeader) quotaHeaders["x-tasktune-quota-status"] = decision.warningHeader;
          if (decision.action === "shed" || decision.action === "reject") {
            return json(
              { error: decision.action === "reject" ? "QUOTA_EXHAUSTED" : "QUOTA_SHED_NON_CRITICAL", ratio: decision.ratio },
              decision.status,
              correlationId,
              { ...quotaHeaders, "retry-after": String(decision.retryAfterSec) }
            );
          }
        }
        const repo = new TenantScopedD1Repository(env.DB, tenant);

        try {
          // Projects slice
          if (path === "/api/projects" && request.method === "GET") {
            const data = await repo.listProjects(
              url.searchParams.get("limit") || 20,
              Number(url.searchParams.get("afterId") || 0)
            );
            return json({ items: data.results }, 200, correlationId);
          }

          if (path === "/api/projects" && request.method === "POST") {
            requireRole(tenant, "Manager");
            const check = validateCreateProject(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const created = await repo.createProjectWithAudit({ ...check.value, correlationId });
            return json(created, 201, correlationId);
          }

          const projMatch = path.match(/^\/api\/projects\/(\d+)$/);
          if (projMatch && request.method === "GET") {
            const row = await repo.getProject(Number(projMatch[1]));
            if (!row) return json({ error: "NOT_FOUND" }, 404, correlationId);
            return json(row, 200, correlationId);
          }

          // Tasks slice
          if (path === "/api/tasks" && request.method === "GET") {
            const data = await repo.listTasks({
              status: url.searchParams.get("status"),
              limit: url.searchParams.get("limit") || 20,
              afterId: Number(url.searchParams.get("afterId") || 0),
            });
            return json({ items: data.results }, 200, correlationId, quotaHeaders);
          }

          if (path === "/api/tasks" && request.method === "POST") {
            const check = validateCreateTask(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const created = await repo.createTaskWithOutbox({ ...check.value, correlationId });
            return json(created, 201, correlationId);
          }

          const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
          if (taskMatch && request.method === "GET") {
            const row = await repo.getTask(Number(taskMatch[1]));
            if (!row) return json({ error: "NOT_FOUND" }, 404, correlationId);
            return json(row, 200, correlationId);
          }

          if (taskMatch && request.method === "PATCH") {
            const check = validateUpdateTaskStatus(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const res = await repo.updateTaskStatusOptimistic({
              id: Number(taskMatch[1]),
              ...check.value,
              correlationId,
            });
            if (res.conflict) return json({ error: "VERSION_CONFLICT_OR_NOT_FOUND" }, 409, correlationId);
            return json(res, 200, correlationId);
          }

          // Task comments slice
          const commentMatch = path.match(/^\/api\/tasks\/(\d+)\/comments$/);
          if (commentMatch && request.method === "GET") {
            const data = await repo.listTaskComments(Number(commentMatch[1]), url.searchParams.get("limit") || 50);
            return json({ items: data.results }, 200, correlationId);
          }
          if (commentMatch && request.method === "POST") {
            const check = validateCreateComment(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const created = await repo.addTaskCommentWithAudit({
              ...check.value,
              taskId: Number(commentMatch[1]),
              correlationId,
            });
            return json(created, 201, correlationId);
          }

          // Subtasks slice
          const subtaskListMatch = path.match(/^\/api\/tasks\/(\d+)\/subtasks$/);
          if (subtaskListMatch && request.method === "GET") {
            const data = await repo.listSubtasks(Number(subtaskListMatch[1]), url.searchParams.get("limit") || 100);
            return json({ items: data.results }, 200, correlationId);
          }
          if (subtaskListMatch && request.method === "POST") {
            const check = validateCreateSubtask(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const created = await repo.createSubtask({
              ...check.value,
              taskId: Number(subtaskListMatch[1]),
              correlationId,
            });
            return json(created, 201, correlationId);
          }
          const subtaskMatch = path.match(/^\/api\/subtasks\/(\d+)$/);
          if (subtaskMatch && request.method === "PATCH") {
            const body = await request.json();
            const expectedVersion = Number(body?.expectedVersion);
            if (!Number.isInteger(expectedVersion) || expectedVersion <= 0 || typeof body?.isCompleted !== "boolean") {
              return json({ error: "VALIDATION_ERROR", message: "expectedVersion (int>0) and isCompleted (bool) required." }, 400, correlationId);
            }
            const res = await repo.toggleSubtaskOptimistic({
              id: Number(subtaskMatch[1]),
              expectedVersion,
              isCompleted: body.isCompleted,
            });
            if (res.conflict) return json({ error: "VERSION_CONFLICT_OR_NOT_FOUND" }, 409, correlationId);
            return json(res, 200, correlationId);
          }

          // AI Conversations & Messages slice (tenant + owning-user isolated)
          if (path === "/api/conversations" && request.method === "GET") {
            const data = await repo.listConversations(url.searchParams.get("limit") || 50);
            return json({ items: data.results }, 200, correlationId);
          }
          if (path === "/api/conversations" && request.method === "POST") {
            const check = validateCreateConversation(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const created = await repo.createConversation(check.value);
            return json(created, 201, correlationId);
          }
          const convMsgMatch = path.match(/^\/api\/conversations\/(\d+)\/messages$/);
          if (convMsgMatch && request.method === "GET") {
            const data = await repo.listConversationMessages(Number(convMsgMatch[1]), url.searchParams.get("limit") || 100);
            return json({ items: data.results }, 200, correlationId);
          }
          if (convMsgMatch && request.method === "POST") {
            const check = validateAppendMessage(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const res = await repo.appendConversationMessage({
              ...check.value,
              conversationId: Number(convMsgMatch[1]),
            });
            if (res.notFound) return json({ error: "NOT_FOUND" }, 404, correlationId);
            return json(res, 201, correlationId);
          }

          // ES-8 Tenant-Scoped Knowledge RAG (direct text ingestion + EN/AR hybrid search + citations)
          if (path === "/api/knowledge/collections" && request.method === "POST") {
            const body = await request.json();
            const id = Number(body?.id);
            const name = typeof body?.name === "string" ? body.name.trim() : "";
            if (!Number.isInteger(id) || id <= 0 || name.length < 1) {
              return json({ error: "VALIDATION_ERROR", message: "id and name are required." }, 400, correlationId, quotaHeaders);
            }
            const created = await repo.createKnowledgeCollection({
              id,
              name,
              description: String(body?.description || ""),
              maxChunks: Math.min(Math.max(Number(body?.maxChunks || 500), 1), 2000),
            });
            return json(created, 201, correlationId, quotaHeaders);
          }

          const ingestMatch = path.match(/^\/api\/knowledge\/collections\/(\d+)\/ingest$/);
          if (ingestMatch && request.method === "POST") {
            const body = await request.json();
            const sourceTitle = typeof body?.sourceTitle === "string" ? body.sourceTitle.trim() : "";
            const text = typeof body?.text === "string" ? body.text : "";
            const startId = Number(body?.startId || 1);
            if (!sourceTitle || !text.trim()) {
              return json({ error: "VALIDATION_ERROR", message: "sourceTitle and text are required." }, 400, correlationId, quotaHeaders);
            }
            const chunks = chunkDocument(text, {
              chunkSize: Number(body?.chunkSize || 400),
              overlap: Number(body?.overlap || 60),
            });
            const language = detectLanguage(text);
            const out = await repo.ingestKnowledgeChunks({
              collectionId: Number(ingestMatch[1]),
              sourceTitle,
              language,
              chunks,
              startId,
            });
            return json({ ...out, language, chunks }, 201, correlationId, quotaHeaders);
          }

          if (path === "/api/knowledge/search" && request.method === "POST") {
            const body = await request.json();
            const query = typeof body?.query === "string" ? body.query.trim() : "";
            if (!query) {
              return json({ error: "VALIDATION_ERROR", message: "query is required." }, 400, correlationId, quotaHeaders);
            }
            const collectionId = body?.collectionId !== undefined && body?.collectionId !== null ? Number(body.collectionId) : null;
            const rows = await repo.listTenantKnowledgeChunks({ collectionId, limit: 500 });
            const hits = rankChunksHybrid({
              query,
              chunks: rows.results,
              tenantCompanyId: tenant.companyId,
              topK: Number(body?.topK || 5),
            });
            return json({ query, companyId: tenant.companyId, count: hits.length, citations: hits }, 200, correlationId, quotaHeaders);
          }

          // Internal Option 2 Agent Gateway proxy (HMAC-signed envelope; never trusts client company_id)
          const agentInvokeMatch = path.match(/^\/api\/agents\/([a-z0-9_]+)\/invoke$/i);
          if (agentInvokeMatch && request.method === "POST") {
            if (!agentGatewayClient) {
              return json({ error: "AGENT_GATEWAY_NOT_CONFIGURED" }, 503, correlationId);
            }
            const body = await request.json().catch(() => ({}));
            const out = await agentGatewayClient.invokeAgent({
              agentKey: agentInvokeMatch[1],
              tenantContext: tenant,
              inputPayload: body?.input ?? body,
              correlationId,
            });
            return json(out.data ?? { error: out.error || "AGENT_GATEWAY_ERROR" }, out.status || 502, correlationId);
          }

          // Users safe read slice (Admin+, NEVER exposes password_hash)
          if (path === "/api/users" && request.method === "GET") {
            requireRole(tenant, "Admin");
            const data = await repo.listUsersSafe(url.searchParams.get("limit") || 50);
            return json({ items: data.results }, 200, correlationId);
          }

          // AI Configurations BYOK slice (Admin+, AES-GCM enc:v2 at rest, masked on GET)
          if (path === "/api/ai-configs" && request.method === "GET") {
            requireRole(tenant, "Admin");
            const data = await repo.listAiConfigsMasked();
            return json({ items: data.results }, 200, correlationId);
          }
          const aiMatch = path.match(/^\/api\/ai-configs\/([a-z0-9_-]{2,64})$/i);
          if (aiMatch && request.method === "PUT") {
            requireRole(tenant, "Admin");
            const check = validateUpsertAiConfig(await request.json());
            if (!check.ok) return json({ error: "VALIDATION_ERROR", message: check.error }, 400, correlationId);
            const encryptedApiKey = await protectSecretV2(check.value.apiKey || "ollama-local", env);
            const saved = await repo.upsertAiConfig({
              agentKey: aiMatch[1],
              provider: check.value.provider,
              model: check.value.model,
              baseUrl: check.value.baseUrl,
              encryptedApiKey,
              isEnabled: check.value.isEnabled,
              correlationId,
            });
            return json(saved, 200, correlationId);
          }

          // Audit & Outbox (Admin+ only)
          if (path === "/api/audit-logs" && request.method === "GET") {
            requireRole(tenant, "Admin");
            const data = await repo.listAuditLogs(url.searchParams.get("limit") || 50);
            return json({ items: data.results }, 200, correlationId);
          }

          if (path === "/api/outbox/pending" && request.method === "GET") {
            requireRole(tenant, "Admin");
            const data = await repo.listPendingOutbox(url.searchParams.get("limit") || 50);
            return json({ items: data.results }, 200, correlationId);
          }
        } catch (err) {
          if (err?.status === 403) {
            return json({ error: "FORBIDDEN", message: err.message }, 403, correlationId);
          }
          return json({ error: "CONFLICT_OR_CONSTRAINT", message: err?.message || "Operation failed" }, 409, correlationId);
        }
      }

      return json({ error: "NOT_FOUND", path }, 404, correlationId);
    },
  };
}
