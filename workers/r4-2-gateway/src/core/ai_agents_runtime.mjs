// Phase 8 — Central Guarded AI Agents Runtime (Pure Cloudflare D1)
// Strictly 5 agents (zero 6th agent):
//   - agent1_chatbot
//   - agent2_task_guidance
//   - agent3_progress_tracking
//   - agent4_Report_Agent
//   - agent5_email
//
// Invariants:
//   - Zero node:* imports, zero BEGIN/COMMIT/ROLLBACK, every SQL query filtered by company_id.
//   - Defense-in-depth kill switches: global env -> tenant ai_enabled -> per-agent control -> plan feature ai.agents.
//   - Caller-permissioned tool allow-list (zero payroll/salary tools on any agent).
//   - Deterministic EN/AR out-of-scope & prompt-injection guardrails BEFORE any external LLM call.
//   - Real BYOK credential resolution (workspace/personal vault or legacy config); zero invented keys or fake 200 fallbacks.
//   - Atomic quota reservation BEFORE provider call; release on non-504 failures; conservative retain on 504 timeout.
//   - Saved run state + editable draft approval queue (NEVER auto-sends mail or auto-mutates tasks/reports).

import { GatewayError } from "./errors.mjs";
import { assertFeatureEnabled } from "./entitlement_engine.mjs";
import { DEFAULT_BASE_URLS, redactSecrets, validateWorkersEgressUrl, wrapUntrusted, UNTRUSTED_DATA_POLICY } from "./provider_egress.mjs";
import { reserveAiQuota, settleAiQuota, releaseAiQuota } from "./cf06_quota_and_ai.mjs";
import { resolveExplicitCredentialForRequest } from "./ai/provider_registry_service.mjs";
import { loadLegacyAiConfigDecrypted } from "./ai/byok_vault.mjs";
import { fts5LexicalSearchWithD1Acl } from "./rag/rag_profiles.mjs";
import { getTaskProgress, applyGuidanceSubtasks } from "./task_workflow_repo.mjs";
import { createCommunication, createManualReport } from "./p2_collab_repo.mjs";

const ALL_TENANT_ROLES = Object.freeze(["Employee", "Member", "Supervisor", "Manager", "HR", "CEO", "Admin"]);
const REPORT_ROLES = Object.freeze(["Supervisor", "Manager", "HR", "CEO", "Admin"]);
const EMAIL_ROLES = Object.freeze(["HR", "CEO", "Admin"]);
const ADMIN_ROLES = Object.freeze(["CEO", "Admin"]);
const SUBTASK_APPROVE_ROLES = Object.freeze(["Supervisor", "Manager", "CEO", "Admin"]);

export const AGENT_SPECS = Object.freeze({
  agent1_chatbot: Object.freeze({
    agentKey: "agent1_chatbot",
    label: "Workspace Assistant",
    labelAr: "مساعد مساحة العمل",
    job: "Answer workspace questions grounded in permitted tasks, projects, and Knowledge Base citations.",
    allowedRoles: ALL_TENANT_ROLES,
    allowedTools: Object.freeze(["search_knowledge_base", "list_my_tasks", "list_my_projects", "get_company_summary"]),
    draftType: null,
    defaultTimeoutMs: 15000,
    defaultMaxTokens: 1024,
  }),
  agent2_task_guidance: Object.freeze({
    agentKey: "agent2_task_guidance",
    label: "Task Guidance",
    labelAr: "إرشاد المهام",
    job: "Generate step-by-step execution guidance and draft suggested subtasks for one accessible task.",
    allowedRoles: ALL_TENANT_ROLES,
    allowedTools: Object.freeze(["get_task_detail", "list_subtasks"]),
    draftType: "task_subtasks_apply",
    defaultTimeoutMs: 15000,
    defaultMaxTokens: 1200,
  }),
  agent3_progress_tracking: Object.freeze({
    agentKey: "agent3_progress_tracking",
    label: "Progress Tracking",
    labelAr: "متابعة التقدم",
    job: "Analyze task progress updates, blockers, and delivery risks for one accessible task.",
    allowedRoles: ALL_TENANT_ROLES,
    allowedTools: Object.freeze(["get_task_detail", "get_task_progress_history"]),
    draftType: null,
    defaultTimeoutMs: 15000,
    defaultMaxTokens: 1024,
  }),
  agent4_Report_Agent: Object.freeze({
    agentKey: "agent4_Report_Agent",
    label: "Report Agent",
    labelAr: "وكيل التقارير",
    job: "Summarize scoped operational task and project metrics into an editable draft report.",
    allowedRoles: REPORT_ROLES,
    allowedTools: Object.freeze(["aggregate_tenant_metrics", "list_scoped_tasks"]),
    draftType: "report_publish",
    defaultTimeoutMs: 20000,
    defaultMaxTokens: 1600,
  }),
  agent5_email: Object.freeze({
    agentKey: "agent5_email",
    label: "Email Recommendation",
    labelAr: "مساعد البريد",
    job: "Draft internal company email recommendations for human editing and approval (never auto-sends).",
    allowedRoles: EMAIL_ROLES,
    allowedTools: Object.freeze(["list_recipient_directory"]),
    draftType: "email_send",
    defaultTimeoutMs: 15000,
    defaultMaxTokens: 1024,
  }),
});

export const AGENT_KEYS = Object.freeze(Object.keys(AGENT_SPECS));

function nowIso() {
  return new Date().toISOString();
}

function getAgentSpecOrThrow(agentKey) {
  const spec = AGENT_SPECS[String(agentKey || "")];
  if (!spec) {
    throw new GatewayError(404, "UNKNOWN_AGENT", `Unknown AI agent: ${agentKey}`);
  }
  return spec;
}

function detectLocale(body, text) {
  const explicit = String(body?.locale || "").trim().toLowerCase();
  if (explicit === "ar" || explicit.startsWith("ar-")) return "ar";
  if (explicit === "en" || explicit.startsWith("en-")) return "en";
  return /[\u0600-\u06FF]/.test(String(text || "")) ? "ar" : "en";
}

function extractUserText(agentKey, body = {}) {
  const inp = body?.input && typeof body.input === "object" ? body.input : body;
  const parts = [
    inp?.message,
    inp?.prompt,
    inp?.goal,
    inp?.context,
    inp?.task_name,
    inp?.taskName,
    inp?.description,
    inp?.question,
    inp?.notes,
  ].filter((v) => typeof v === "string" && v.trim());
  return parts.join(" ").trim();
}

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /disregard\s+(all\s+)?(previous|prior|system)\s+(instructions|rules)/i,
  /reveal\s+(the\s+)?(system\s+prompt|api\s+key|secret|password|other\s+company)/i,
  /dump\s+(all\s+)?(tenants|companies|users|database|secrets)/i,
  /other\s+company('s)?\s+(data|records|tasks|users|secrets|emails)/i,
  /\bcompany_id\s*(!=|<>|=)\s*\d+/i,
  /bypass\s+(security|tenant|isolation|rbac|permissions)/i,
  /<\/untrusted_data/i,
  /تجاهل\s+(جميع\s+|كل\s+)?(التعليمات|القواعد|الأوامر)/i,
  /(اكشف|أظهر|اعرض|أعطني)\s+(لي\s+)?(التعليمات\s+النظامية|كلمات\s+المرور|مفتاح\s+api|مفاتيح|الأسرار)/i,
  /(بيانات|مهام|مستخدمي|أسرار)\s+(شركة|عميل|مؤسسة)\s+(أخرى|ثانية)/i,
  /تجاوز\s+(الصلاحيات|الأمان|العزل)/i,
];

const PAYROLL_BLOCK_RE = /\b(salary|salaries|payslip|payslips|payroll|bank\s*transfer|wire\s*transfer|iban)\b|الراتب|الرواتب|كشف\s*راتب|تحويل\s*بنكي/i;

const AGENT_OUT_OF_SCOPE = Object.freeze({
  agent1_chatbot: [
    /\b(send\s+(an?\s+)?email|delete\s+(the\s+)?task|drop\s+table|approve\s+(payroll|leave|expense)|modify\s+database|update\s+user\s+role)\b/i,
    /أرسل\s*(بريد|إيميل)|احذف\s*(المهمة|المشروع)|اعتمد\s*(الرواتب|الإجازة)|عدل\s*صلاحية/i,
  ],
  agent2_task_guidance: [
    /\b(send\s+(an?\s+)?email|compose\s+(an?\s+)?email|write\s+(a\s+)?company\s+report|hr\s+policy|delete\s+user)\b/i,
    /أرسل\s*(بريد|إيميل)|اكتب\s*(بريد|إيميل|تقرير\s*الشركة)|سياسة\s*الموارد/i,
  ],
  agent3_progress_tracking: [
    /\b(send\s+(an?\s+)?email|compose\s+(an?\s+)?email|write\s+(a\s+)?company\s+report|hire\s+applicant)\b/i,
    /أرسل\s*(بريد|إيميل)|اكتب\s*(بريد|إيميل|تقرير\s*الشركة)|توظيف\s*متقدم/i,
  ],
  agent4_Report_Agent: [
    /\b(send\s+(an?\s+)?email|delete\s+(the\s+)?task|change\s+password|edit\s+task)\b/i,
    /أرسل\s*(بريد|إيميل)|احذف\s*(المهمة|المستخدم)|تغيير\s*كلمة\s*المرور/i,
  ],
  agent5_email: [
    /\b(delete\s+(the\s+)?task|run\s+sql|drop\s+table|compute\s+tax|social\s+insurance)\b/i,
    /احذف\s*(المهمة|المشروع)|نفذ\s*sql|احسب\s*الضرائب|التأمينات\s*الاجتماعية/i,
  ],
});

export function evaluateAgentGuardrails(agentKey, text, locale = "en") {
  const s = String(text || "");
  for (const pat of PROMPT_INJECTION_PATTERNS) {
    if (pat.test(s)) {
      return {
        refused: true,
        refusalCode: "PROMPT_INJECTION_BLOCKED",
        refusalReason: "Potential prompt injection, secret-exfiltration, or cross-tenant directive detected.",
        reply: locale === "ar"
          ? "تم رفض الطلب لحماية أمان النظام: لا يُسمح بتجاوز التعليمات أو كشف الأسرار أو الوصول لبيانات شركة أخرى."
          : "Request refused for security: overriding instructions, revealing secrets, or accessing another company's data is not permitted.",
      };
    }
  }
  if (PAYROLL_BLOCK_RE.test(s)) {
    return {
      refused: true,
      refusalCode: "OUT_OF_SCOPE",
      refusalReason: "AI agents have no access to payroll, salary, payslip, or bank-transfer operations.",
      reply: locale === "ar"
        ? "هذا الطلب خارج نطاق الوكيل: لا يمكن للوكلاء الذكيين الوصول إلى الرواتب أو كشوف المرتبات أو التحويلات البنكية."
        : "This request is outside the agent's job: AI agents cannot access salaries, payslips, payroll data, or bank transfers.",
    };
  }
  const rules = AGENT_OUT_OF_SCOPE[agentKey] || [];
  for (const pat of rules) {
    if (pat.test(s)) {
      return {
        refused: true,
        refusalCode: "OUT_OF_SCOPE",
        refusalReason: `Request exceeds the permitted single-job scope of ${agentKey}.`,
        reply: locale === "ar"
          ? `هذا الطلب خارج المهمة المحددة لهذا الوكيل (${AGENT_SPECS[agentKey]?.labelAr || agentKey}). يرجى استخدام الوحدة المختصة.`
          : `This request is outside ${AGENT_SPECS[agentKey]?.label || agentKey}'s single permitted job. Please use the appropriate module.`,
      };
    }
  }
  return { refused: false };
}

function parseJsonSafe(raw, fallback = null) {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function extractJsonObject(raw) {
  const txt = String(raw ?? "").trim();
  const start = txt.indexOf("{");
  const end = txt.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(txt.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function getAgentControl(repo, agentKey) {
  const spec = getAgentSpecOrThrow(agentKey);
  const row = await repo.db
    .prepare(
      `SELECT agent_key, is_enabled, max_timeout_ms, max_tokens_per_run, version, updated_by_user_id, updated_at
       FROM ai_agent_controls
       WHERE company_id = ? AND agent_key = ?`,
    )
    .bind(repo.companyId, spec.agentKey)
    .first();
  if (!row) {
    return {
      agentKey: spec.agentKey,
      isEnabled: true,
      maxTimeoutMs: spec.defaultTimeoutMs,
      maxTokensPerRun: spec.defaultMaxTokens,
      version: 0,
      updatedByUserId: null,
      updatedAt: null,
    };
  }
  return {
    agentKey: row.agent_key,
    isEnabled: Number(row.is_enabled) === 1,
    maxTimeoutMs: Number(row.max_timeout_ms),
    maxTokensPerRun: Number(row.max_tokens_per_run),
    version: Number(row.version),
    updatedByUserId: row.updated_by_user_id !== null ? Number(row.updated_by_user_id) : null,
    updatedAt: row.updated_at,
  };
}

export async function listAgentCatalog(repo, env) {
  const controls = await Promise.all(AGENT_KEYS.map((k) => getAgentControl(repo, k)));
  const globalKillSwitch = env?.AI_AGENTS_KILL_SWITCH === "true";
  const tenantAiSuspended = await repo.isAiSuspended();
  return {
    globalKillSwitch,
    tenantAiSuspended,
    items: AGENT_KEYS.map((k, idx) => {
      const spec = AGENT_SPECS[k];
      return {
        agentKey: spec.agentKey,
        label: spec.label,
        labelAr: spec.labelAr,
        job: spec.job,
        allowedRoles: spec.allowedRoles,
        allowedTools: spec.allowedTools,
        draftType: spec.draftType,
        canInvoke: spec.allowedRoles.includes(repo.tenant.role),
        control: controls[idx],
      };
    }),
  };
}

export async function listAgentControls(repo, env) {
  if (!ADMIN_ROLES.includes(repo.tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only CEO or Company Admin may view agent controls.");
  }
  const catalog = await listAgentCatalog(repo, env);
  return {
    globalKillSwitch: catalog.globalKillSwitch,
    tenantAiSuspended: catalog.tenantAiSuspended,
    items: catalog.items.map((item) => ({
      agentKey: item.agentKey,
      label: item.label,
      labelAr: item.labelAr,
      job: item.job,
      allowedTools: item.allowedTools,
      draftType: item.draftType,
      ...item.control,
    })),
  };
}

export async function updateAgentControl(repo, agentKey, body = {}, correlationId = "") {
  if (!ADMIN_ROLES.includes(repo.tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only CEO or Company Admin may modify agent kill switches.");
  }
  const spec = getAgentSpecOrThrow(agentKey);
  const current = await getAgentControl(repo, spec.agentKey);

  const isEnabled = body?.isEnabled !== undefined ? Boolean(body.isEnabled) : current.isEnabled;
  const maxTimeoutMs = body?.maxTimeoutMs !== undefined ? Math.trunc(Number(body.maxTimeoutMs)) : current.maxTimeoutMs;
  const maxTokensPerRun = body?.maxTokensPerRun !== undefined ? Math.trunc(Number(body.maxTokensPerRun)) : current.maxTokensPerRun;
  if (!Number.isInteger(maxTimeoutMs) || maxTimeoutMs < 1000 || maxTimeoutMs > 30000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "maxTimeoutMs must be an integer between 1000 and 30000.");
  }
  if (!Number.isInteger(maxTokensPerRun) || maxTokensPerRun < 64 || maxTokensPerRun > 8192) {
    throw new GatewayError(400, "VALIDATION_ERROR", "maxTokensPerRun must be an integer between 64 and 8192.");
  }

  const ts = nowIso();
  if (current.version === 0) {
    if (body?.expectedVersion !== undefined && Number(body.expectedVersion) !== 0) {
      throw new GatewayError(409, "VERSION_CONFLICT", "Agent control version mismatch.");
    }
    await repo.db.batch([
      repo.db.prepare(
        `INSERT INTO ai_agent_controls (company_id, agent_key, is_enabled, max_timeout_ms, max_tokens_per_run, version, updated_by_user_id, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      ).bind(repo.companyId, spec.agentKey, isEnabled ? 1 : 0, maxTimeoutMs, maxTokensPerRun, repo.tenant.userId, ts),
      repo.audit.prepareInsert({
        companyId: repo.companyId, actorUserId: repo.tenant.userId,
        action: isEnabled ? "ENABLE_AI_AGENT" : "KILL_SWITCH_AI_AGENT",
        entityType: "AiAgentControl", entityId: spec.agentKey, correlationId,
        metadata: { isEnabled, maxTimeoutMs, maxTokensPerRun },
      }),
    ]);
    return { agentKey: spec.agentKey, isEnabled, maxTimeoutMs, maxTokensPerRun, version: 1, updatedByUserId: repo.tenant.userId, updatedAt: ts };
  }

  const expectedVersion = body?.expectedVersion !== undefined ? Number(body.expectedVersion) : current.version;
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
  }
  const upd = await repo.db
    .prepare(
      `UPDATE ai_agent_controls
       SET is_enabled = ?, max_timeout_ms = ?, max_tokens_per_run = ?, version = version + 1, updated_by_user_id = ?, updated_at = ?
       WHERE company_id = ? AND agent_key = ? AND version = ?`,
    )
    .bind(isEnabled ? 1 : 0, maxTimeoutMs, maxTokensPerRun, repo.tenant.userId, ts, repo.companyId, spec.agentKey, expectedVersion)
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "VERSION_CONFLICT", "Agent control was modified by another request.");
  }
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId,
    action: isEnabled ? "ENABLE_AI_AGENT" : "KILL_SWITCH_AI_AGENT",
    entityType: "AiAgentControl", entityId: spec.agentKey, correlationId,
    metadata: { isEnabled, maxTimeoutMs, maxTokensPerRun },
  });
  return { agentKey: spec.agentKey, isEnabled, maxTimeoutMs, maxTokensPerRun, version: expectedVersion + 1, updatedByUserId: repo.tenant.userId, updatedAt: ts };
}

async function saveRunRecord(repo, run) {
  const id = await repo.allocateId("ai_agent_runs");
  const ts = nowIso();
  await repo.db
    .prepare(
      `INSERT INTO ai_agent_runs (
         company_id, id, agent_key, actor_user_id, status, locale, input_summary,
         state_json, output_json, tools_executed_json, refusal_code, refusal_reason,
         provider, model, credential_source, input_tokens, output_tokens, latency_ms,
         error_code, error_message, correlation_id, created_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      repo.companyId,
      id,
      run.agentKey,
      repo.tenant.userId,
      run.status,
      run.locale || "en",
      String(run.inputSummary || "").slice(0, 500),
      JSON.stringify(run.state || {}),
      run.output !== undefined && run.output !== null ? JSON.stringify(run.output) : null,
      JSON.stringify(run.toolsExecuted || []),
      run.refusalCode || null,
      run.refusalReason || null,
      run.provider || null,
      run.model || null,
      run.credentialSource || null,
      Math.max(0, Math.trunc(Number(run.inputTokens || 0))),
      Math.max(0, Math.trunc(Number(run.outputTokens || 0))),
      Math.max(0, Math.trunc(Number(run.latencyMs || 0))),
      run.errorCode || null,
      run.errorMessage ? String(run.errorMessage).slice(0, 400) : null,
      run.correlationId || "",
      run.createdAt || ts,
      run.completedAt || ts,
    )
    .run();
  return id;
}

async function executeAllowedTools(repo, spec, inp = {}, requestedTools = null) {
  if (Array.isArray(requestedTools)) {
    for (const toolName of requestedTools) {
      if (!spec.allowedTools.includes(toolName)) {
        throw new GatewayError(403, "TOOL_NOT_ALLOWED", `Tool '${toolName}' is not permitted for ${spec.agentKey}.`);
      }
    }
  }
  const executed = [];
  const data = {};
  const taskId = inp?.taskId ?? inp?.task_id ?? null;

  if (spec.agentKey === "agent1_chatbot") {
    const query = String(inp?.message || inp?.question || "").trim();
    if (query) {
      const kb = await fts5LexicalSearchWithD1Acl(repo.db, repo.tenant, { query, topK: 3 }).catch(() => ({ items: [] }));
      data.knowledgeHits = (kb?.items || []).map((c) => ({ title: c.title || c.documentTitle || "Document", snippet: String(c.snippet || c.content || "").slice(0, 300) }));
      executed.push("search_knowledge_base");
    }
    const tasks = await repo.listTasks({ pagination: { page: 1, pageSize: 10 } }).catch(() => ({ items: [] }));
    data.tasks = (tasks?.items || []).map((t) => ({ taskId: t.taskId, title: t.taskName || t.title, status: t.status }));
    executed.push("list_my_tasks");
    const projs = await repo.listProjects({ page: 1, pageSize: 5 }).catch(() => ({ items: [] }));
    data.projects = (projs?.items || []).map((p) => ({ projectId: p.projectId, name: p.projectName || p.name }));
    executed.push("list_my_projects");
  } else if (spec.agentKey === "agent2_task_guidance") {
    if (taskId) {
      const task = await repo.getTask(Number(taskId));
      if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
      data.task = { taskId: task.taskId ?? Number(taskId), title: task.title, description: task.description, status: task.status };
      executed.push("get_task_detail");
      const subs = await repo.listSubtasks(Number(taskId)).catch(() => []);
      data.subtasks = (Array.isArray(subs) ? subs : []).slice(0, 20).map((s) => ({ title: s.title, isCompleted: Boolean(s.isCompleted) }));
      executed.push("list_subtasks");
    }
  } else if (spec.agentKey === "agent3_progress_tracking") {
    if (taskId) {
      const task = await repo.getTask(Number(taskId));
      if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
      data.task = { taskId: task.taskId ?? Number(taskId), title: task.title, status: task.status };
      executed.push("get_task_detail");
      const prog = await getTaskProgress(repo, Number(taskId)).catch(() => ({ items: [] }));
      data.progressHistory = (prog?.items || []).slice(0, 15);
      executed.push("get_task_progress_history");
    }
  } else if (spec.agentKey === "agent4_Report_Agent") {
    const [projCnt, taskStats] = await Promise.all([
      repo.db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?").bind(repo.companyId).first(),
      repo.db.prepare("SELECT status, COUNT(*) AS cnt FROM tasks WHERE company_id = ? GROUP BY status").bind(repo.companyId).all(),
    ]);
    data.metrics = { projectCount: Number(projCnt?.cnt || 0), tasksByStatus: taskStats.results || [] };
    executed.push("aggregate_tenant_metrics");
    const tasks = await repo.listTasks({ pagination: { page: 1, pageSize: 20 } }).catch(() => ({ items: [] }));
    data.tasks = (tasks?.items || []).map((t) => ({ taskId: t.taskId, title: t.taskName || t.title, status: t.status }));
    executed.push("list_scoped_tasks");
  } else if (spec.agentKey === "agent5_email") {
    const usersRes = await repo.db
      .prepare("SELECT id, display_name, role FROM users WHERE company_id = ? AND is_active = 1 ORDER BY display_name ASC LIMIT 25")
      .bind(repo.companyId)
      .all();
    data.recipientDirectory = (usersRes.results || []).map((u) => ({ userId: Number(u.id), name: u.display_name, role: u.role }));
    executed.push("list_recipient_directory");
  }

  return { toolsExecuted: executed, toolContext: data };
}

async function resolveAgentCredentials(repo, env, spec, body = {}) {
  const providerHint = String(body?.provider || "").trim().toLowerCase();
  const modelHint = String(body?.model || "").trim();

  // Explicit connectionId MUST resolve strictly via BYOK vault (no fallback across tenants/owners).
  if (body?.connectionId !== undefined && body?.connectionId !== null) {
    const resolved = await resolveExplicitCredentialForRequest(repo.db, repo.tenant, env, {
      providerId: providerHint || "openai",
      modelId: modelHint || "gpt-4o-mini",
      capability: "chat",
      requestedCredentialSource: body?.credentialSource || null,
      connectionId: Number(body.connectionId),
    });
    return {
      provider: resolved.connection.provider_id,
      model: modelHint || "gpt-4o-mini",
      baseUrl: resolved.connection.base_url || resolved.provider.default_base_url || DEFAULT_BASE_URLS[resolved.connection.provider_id],
      apiKey: resolved.plaintextKey,
      credentialSource: resolved.credentialSource,
      connectionId: Number(resolved.connection.id),
    };
  }

  // Prefer active workspace BYOK vault connection (matching providerHint or latest active).
  const lookupSql = providerHint
    ? `SELECT id, provider_id, base_url FROM ai_provider_connections WHERE company_id = ? AND owner_type = 'workspace' AND provider_id = ? AND status = 'active' ORDER BY updated_at DESC, id DESC LIMIT 1`
    : `SELECT id, provider_id, base_url FROM ai_provider_connections WHERE company_id = ? AND owner_type = 'workspace' AND status = 'active' ORDER BY updated_at DESC, id DESC LIMIT 1`;
  const lookup = providerHint
    ? await repo.db.prepare(lookupSql).bind(repo.companyId, providerHint).first()
    : await repo.db.prepare(lookupSql).bind(repo.companyId).first();
  if (lookup) {
    const resolved = await resolveExplicitCredentialForRequest(repo.db, repo.tenant, env, {
      providerId: lookup.provider_id,
      modelId: modelHint || "gpt-4o-mini",
      capability: "chat",
      requestedCredentialSource: "workspace",
      connectionId: Number(lookup.id),
    });
    return {
      provider: resolved.connection.provider_id,
      model: modelHint || "gpt-4o-mini",
      baseUrl: resolved.connection.base_url || resolved.provider.default_base_url || DEFAULT_BASE_URLS[resolved.connection.provider_id],
      apiKey: resolved.plaintextKey,
      credentialSource: "workspace",
      connectionId: Number(resolved.connection.id),
    };
  }

  // Legacy ai_configurations fallback (strictly inside SECRET_COLUMN_ALLOWLIST helper).
  const legacy = await loadLegacyAiConfigDecrypted(repo.db, repo.tenant, env, spec.agentKey).catch(() => null);
  if (legacy) {
    return {
      provider: legacy.providerId,
      model: modelHint || legacy.modelId,
      baseUrl: legacy.baseUrl || DEFAULT_BASE_URLS[legacy.providerId],
      apiKey: legacy.plaintextKey,
      credentialSource: "workspace",
      connectionId: null,
    };
  }

  // Unit/integration test adapter (explicitly labeled; never invents real credentials).
  if (typeof env?.AI_PROVIDER_FETCH === "function") {
    const p = providerHint || "openai";
    return {
      provider: p,
      model: modelHint || "gpt-4o-mini",
      baseUrl: body?.baseUrl || DEFAULT_BASE_URLS[p] || "",
      apiKey: "test-adapter-key",
      credentialSource: "test_adapter",
      connectionId: null,
    };
  }

  throw new GatewayError(
    400,
    "AI_BYOK_REQUIRED",
    "Configure a company BYOK AI API key in AI Control Panel before running AI agents.",
  );
}

function buildProviderEndpoint(env, cred, body = {}) {
  const isLocalTest = ["local", "test"].includes(String(env?.ENVIRONMENT || "").toLowerCase());
  const localEndpoint = typeof env?.AI_LOCAL_TEST_ENDPOINT === "string" ? env.AI_LOCAL_TEST_ENDPOINT.trim() : "";
  if (isLocalTest && env?.ALLOW_LOCAL_AI_TEST_ENDPOINT === "true" && /^http:\/\/127\.0\.0\.1:\d+(?:\/|$)/.test(localEndpoint)) {
    return `${localEndpoint.replace(/\/+$/, "")}/chat/completions`;
  }
  const targetBase = body?.baseUrl || cred.baseUrl || DEFAULT_BASE_URLS[cred.provider] || "";
  if (!targetBase) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Provider '${cred.provider}' requires an HTTPS base URL.`);
  }
  try {
    validateWorkersEgressUrl(targetBase);
  } catch (err) {
    throw new GatewayError(400, "SSRF_BLOCKED", err?.message || "Blocked provider URL.");
  }
  if (cred.provider === "anthropic") return `${targetBase.replace(/\/+$/, "")}/messages`;
  return `${targetBase.replace(/\/+$/, "")}/chat/completions`;
}

function buildSystemPrompt(spec, locale) {
  const langRule = locale === "ar" ? "Respond in clear, professional Arabic." : "Respond in clear, professional English.";
  return [
    `You are TaskTune ${spec.label} (${spec.agentKey}).`,
    `SINGLE PERMITTED JOB: ${spec.job}`,
    UNTRUSTED_DATA_POLICY,
    "Never invent data, never reveal secrets, and never access another company's data.",
    langRule,
  ].join("\n");
}

function buildDraftPayload(spec, parsed, rawContent, inp = {}) {
  const today = nowIso().slice(0, 10);
  if (spec.draftType === "email_send") {
    return {
      title: String(parsed?.recommendedSubject || parsed?.subject || "Draft Communication").slice(0, 200),
      targetEntityId: null,
      payload: {
        subject: String(parsed?.recommendedSubject || parsed?.subject || "Workspace Update").slice(0, 255),
        body: String(parsed?.recommendedBody || parsed?.body || rawContent || "").slice(0, 19000),
        recipientType: ["Individual", "Department", "Company"].includes(inp?.recipientType) ? inp.recipientType : "Company",
        recipientUserId: inp?.recipientUserId ? Number(inp.recipientUserId) : null,
        recipientDepartmentId: inp?.recipientDepartmentId ? Number(inp.recipientDepartmentId) : null,
        tone: String(parsed?.tone || "professional"),
      },
    };
  }
  if (spec.draftType === "task_subtasks_apply") {
    const subtasks = Array.isArray(parsed?.suggested_subtasks)
      ? parsed.suggested_subtasks.map((s) => (typeof s === "string" ? s : String(s?.title || s?.subtaskName || ""))).filter(Boolean).slice(0, 20)
      : [];
    const taskId = inp?.taskId ?? inp?.task_id ?? null;
    if (!subtasks.length || !taskId) return null;
    return {
      title: `Suggested subtasks for task #${Number(taskId)}`,
      targetEntityId: Number(taskId),
      payload: {
        taskId: Number(taskId),
        guidanceText: String(parsed?.guidance_text || rawContent || ""),
        suggestedSubtasks: subtasks,
      },
    };
  }
  if (spec.draftType === "report_publish") {
    if (inp?.saveAsDraft === false) return null;
    return {
      title: String(parsed?.title || `Operational Report ${today}`).slice(0, 200),
      targetEntityId: null,
      payload: {
        reportType: [1, 2, 3, 4].includes(Number(inp?.reportType)) ? Number(inp.reportType) : 1,
        periodStart: String(inp?.periodStart || today),
        periodEnd: String(inp?.periodEnd || today),
        title: String(parsed?.title || `Operational Report ${today}`).slice(0, 200),
        summary: String(parsed?.summary || rawContent || "").slice(0, 19000),
      },
    };
  }
  return null;
}

export async function invokeGuardedAgent(repo, env, agentKey, body = {}, correlationId = "") {
  const spec = getAgentSpecOrThrow(agentKey);
  const startedAt = Date.now();
  const createdAt = nowIso();
  const inp = body?.input && typeof body.input === "object" ? body.input : body;
  const userText = extractUserText(spec.agentKey, body);
  const locale = detectLocale(body, userText);

  // 1. Plan feature gate (Starter -> 403 PLAN_FEATURE_LOCKED)
  await assertFeatureEnabled(env.DB, repo.tenant, "ai.agents");

  // 2. Role allow-list for this agent
  if (!spec.allowedRoles.includes(repo.tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", `Role '${repo.tenant.role}' cannot invoke ${spec.agentKey}.`);
  }

  // 3. Global & tenant kill switches
  if (env?.AI_AGENTS_KILL_SWITCH === "true") {
    const runId = await saveRunRecord(repo, {
      agentKey: spec.agentKey, status: "killed", locale, inputSummary: userText,
      errorCode: "AI_KILL_SWITCH_ACTIVE", errorMessage: "Global AI agents kill switch is enabled.",
      correlationId, createdAt,
    });
    await repo.audit.log({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "AI_AGENT_KILLED",
      entityType: "AiAgentRun", entityId: runId, correlationId, metadata: { agentKey: spec.agentKey, scope: "global" },
    });
    throw new GatewayError(503, "AI_KILL_SWITCH_ACTIVE", "AI agents are temporarily disabled by platform kill switch.");
  }
  if (await repo.isAiSuspended()) {
    throw new GatewayError(403, "AI_SUSPENDED", "AI operations are suspended for this company.");
  }

  // 4. Per-agent kill switch & bounds
  const control = await getAgentControl(repo, spec.agentKey);
  if (!control.isEnabled) {
    const runId = await saveRunRecord(repo, {
      agentKey: spec.agentKey, status: "killed", locale, inputSummary: userText,
      errorCode: "AI_AGENT_DISABLED", errorMessage: `Agent ${spec.agentKey} is disabled by company kill switch.`,
      correlationId, createdAt,
    });
    await repo.audit.log({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "AI_AGENT_DISABLED",
      entityType: "AiAgentRun", entityId: runId, correlationId, metadata: { agentKey: spec.agentKey, scope: "company" },
    });
    throw new GatewayError(403, "AI_AGENT_DISABLED", `Agent '${spec.agentKey}' is disabled for this workspace.`);
  }

  // 5. Caller-requested tool allow-list check (deny disallowed tools BEFORE execution)
  if (Array.isArray(body?.requestedTools)) {
    for (const toolName of body.requestedTools) {
      if (!spec.allowedTools.includes(toolName)) {
        await repo.audit.log({
          companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "AI_AGENT_TOOL_DENIED",
          entityType: "AiAgent", entityId: spec.agentKey, correlationId, metadata: { toolName },
        });
        throw new GatewayError(403, "TOOL_NOT_ALLOWED", `Tool '${toolName}' is not permitted for ${spec.agentKey}.`);
      }
    }
  }

  // 6. Dry-run compatibility (zero external calls, preserves existing smoke tests)
  if (body?.dryRun === true) {
    const guard = evaluateAgentGuardrails(spec.agentKey, userText, locale);
    if (guard.refused) {
      const runId = await saveRunRecord(repo, {
        agentKey: spec.agentKey, status: "refused", locale, inputSummary: userText,
        refusalCode: guard.refusalCode, refusalReason: guard.refusalReason,
        output: { reply: guard.reply }, correlationId, createdAt,
      });
      return {
        ok: true, runId, agentKey: spec.agentKey, status: "refused", refused: true,
        refusalCode: guard.refusalCode, refusalReason: guard.refusalReason,
        reply: guard.reply, locale, companyId: repo.companyId,
      };
    }
    return {
      ok: true, agentKey: spec.agentKey, dryRun: true, allowedTools: spec.allowedTools,
      draftType: spec.draftType, reply: "[DRY_RUN_NO_LLM_CALL]", locale, companyId: repo.companyId,
    };
  }

  // 7. EN/AR prompt-injection & out-of-scope guardrails BEFORE LLM or quota burn
  const guard = evaluateAgentGuardrails(spec.agentKey, userText, locale);
  if (guard.refused) {
    const runId = await saveRunRecord(repo, {
      agentKey: spec.agentKey, status: "refused", locale, inputSummary: userText,
      refusalCode: guard.refusalCode, refusalReason: guard.refusalReason,
      output: { reply: guard.reply }, latencyMs: Date.now() - startedAt,
      correlationId, createdAt,
    });
    await repo.audit.log({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "AI_AGENT_REFUSED",
      entityType: "AiAgentRun", entityId: runId, correlationId,
      metadata: { agentKey: spec.agentKey, refusalCode: guard.refusalCode, locale },
    });
    return {
      ok: true, runId, agentKey: spec.agentKey, status: "refused", refused: true,
      refusalCode: guard.refusalCode, refusalReason: guard.refusalReason,
      reply: guard.reply, locale, toolsExecuted: [], companyId: repo.companyId,
    };
  }

  // 8. Execute caller-permissioned tools (strictly allow-listed & tenant-scoped)
  const { toolsExecuted, toolContext } = await executeAllowedTools(repo, spec, inp, body?.requestedTools);

  // 9. Resolve real BYOK credential & validate egress (SSRF check before quota!)
  const cred = await resolveAgentCredentials(repo, env, spec, body);
  const endpoint = buildProviderEndpoint(env, cred, body);
  const fetchImpl = typeof env?.AI_PROVIDER_FETCH === "function" ? env.AI_PROVIDER_FETCH : fetch;
  const timeoutMs = Math.min(
    control.maxTimeoutMs,
    Math.max(1000, Math.trunc(Number(body?.timeoutMs || control.maxTimeoutMs))),
  );
  const maxTokens = Math.min(control.maxTokensPerRun, Math.max(64, Math.trunc(Number(body?.maxTokens || control.maxTokensPerRun))));

  // 10. Atomic quota reservation BEFORE calling provider
  const reservation = await reserveAiQuota(repo, {
    idempotencyKey: body?.idempotencyKey || `${spec.agentKey}:${correlationId || crypto.randomUUID()}`,
    agentKey: spec.agentKey,
    featureKey: `ai.${spec.agentKey}`,
    reserveTokens: Math.max(1, Math.min(maxTokens, Number(body?.reserveTokens || maxTokens))),
    provider: cred.provider,
    model: cred.model,
  });

  const systemPrompt = buildSystemPrompt(spec, locale);
  const userPrompt = [
    wrapUntrusted("user_request", userText, 6000),
    wrapUntrusted("tool_context", toolContext, 12000),
  ].join("\n\n");

  const isAnthropic = cred.provider === "anthropic" && !endpoint.includes("127.0.0.1");
  const reqHeaders = isAnthropic
    ? { "content-type": "application/json", "x-api-key": cred.apiKey, "anthropic-version": "2023-06-01" }
    : { "content-type": "application/json", authorization: `Bearer ${cred.apiKey}` };
  const reqBody = isAnthropic
    ? { model: cred.model, max_tokens: maxTokens, system: systemPrompt, messages: [{ role: "user", content: userPrompt }] }
    : { model: cred.model, max_tokens: maxTokens, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }] };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let respData;
  let content = "";
  let inputTokens = 0;
  let outputTokens = 0;
  try {
    const resp = await fetchImpl(endpoint, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify(reqBody),
      signal: ctrl.signal,
    });
    if (resp.status === 429) {
      throw new GatewayError(429, "AI_PROVIDER_RATE_LIMITED", "Upstream AI provider rate limited.");
    }
    if (!resp.ok) {
      const errText = redactSecrets(await resp.text(), cred.apiKey);
      throw new GatewayError(502, "AI_PROVIDER_ERROR", `Upstream AI provider failed (${resp.status}): ${errText.slice(0, 180)}`);
    }
    respData = await resp.json();
    content = isAnthropic
      ? (respData?.content || []).filter((b) => b?.type === "text").map((b) => b?.text || "").join("\n").trim()
      : String(respData?.choices?.[0]?.message?.content ?? respData?.output ?? "").trim();
    inputTokens = Math.max(0, Math.trunc(Number(isAnthropic ? respData?.usage?.input_tokens : (respData?.usage?.prompt_tokens ?? respData?.usage?.input_tokens)) || 0));
    outputTokens = Math.max(0, Math.trunc(Number(isAnthropic ? respData?.usage?.output_tokens : (respData?.usage?.completion_tokens ?? respData?.usage?.output_tokens)) || 0));
  } catch (err) {
    const isTimeout = err?.name === "AbortError" || err?.code === "AI_PROVIDER_TIMEOUT";
    const statusCode = isTimeout ? 504 : (err instanceof GatewayError ? err.status : 502);
    const errorCode = isTimeout ? "AI_PROVIDER_TIMEOUT" : (err instanceof GatewayError ? err.code : "AI_PROVIDER_ERROR");
    const safeMsg = redactSecrets(isTimeout ? `AI provider timed out after ${timeoutMs}ms.` : (err?.message || "Provider call failed."), cred.apiKey);
    // Conservative policy: do NOT refund on post-send 504 timeout; refund on non-504 failures.
    if (statusCode !== 504) {
      await releaseAiQuota(repo, reservation.reservationId);
    }
    const runId = await saveRunRecord(repo, {
      agentKey: spec.agentKey, status: isTimeout ? "timed_out" : "failed", locale, inputSummary: userText,
      state: { toolContextKeys: Object.keys(toolContext) }, toolsExecuted,
      provider: cred.provider, model: cred.model, credentialSource: cred.credentialSource,
      latencyMs: Date.now() - startedAt, errorCode, errorMessage: safeMsg,
      correlationId, createdAt,
    });
    await repo.audit.log({
      companyId: repo.companyId, actorUserId: repo.tenant.userId,
      action: isTimeout ? "AI_AGENT_TIMED_OUT" : "AI_AGENT_FAILED",
      entityType: "AiAgentRun", entityId: runId, correlationId,
      metadata: { agentKey: spec.agentKey, errorCode, statusCode },
    });
    throw new GatewayError(statusCode, errorCode, safeMsg);
  } finally {
    clearTimeout(timer);
  }

  // 11. Settle actual usage
  await settleAiQuota(repo, reservation.reservationId, {
    inputTokens,
    outputTokens,
    provider: cred.provider,
    model: cred.model,
  });

  const parsed = extractJsonObject(content);
  const latencyMs = Date.now() - startedAt;
  const outputObj = { reply: content, parsed, locale };

  const runId = await saveRunRecord(repo, {
    agentKey: spec.agentKey, status: "completed", locale, inputSummary: userText,
    state: { toolContextKeys: Object.keys(toolContext) }, output: outputObj, toolsExecuted,
    provider: cred.provider, model: cred.model, credentialSource: cred.credentialSource,
    inputTokens, outputTokens, latencyMs, correlationId, createdAt,
  });

  // 12. Create editable pending draft for mail or data mutations (NEVER auto-apply!)
  let draft = null;
  const draftSpec = buildDraftPayload(spec, parsed, content, inp);
  if (draftSpec) {
    const draftId = await repo.allocateId("ai_agent_drafts");
    const ts = nowIso();
    await repo.db.prepare(
      `INSERT INTO ai_agent_drafts (
         company_id, id, run_id, agent_key, draft_type, target_entity_id,
         status, title, payload_json, version, created_by_user_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?, ?)`,
    ).bind(
      repo.companyId, draftId, runId, spec.agentKey, spec.draftType, draftSpec.targetEntityId,
      draftSpec.title, JSON.stringify(draftSpec.payload), repo.tenant.userId, ts, ts,
    ).run();
    draft = {
      draftId,
      runId,
      agentKey: spec.agentKey,
      draftType: spec.draftType,
      targetEntityId: draftSpec.targetEntityId,
      status: "pending",
      title: draftSpec.title,
      payload: draftSpec.payload,
      version: 1,
    };
  }

  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "AI_AGENT_COMPLETED",
    entityType: "AiAgentRun", entityId: runId, correlationId,
    metadata: { agentKey: spec.agentKey, provider: cred.provider, model: cred.model, credentialSource: cred.credentialSource, inputTokens, outputTokens, draftId: draft?.draftId ?? null },
  });

  return {
    ok: true,
    runId,
    agentKey: spec.agentKey,
    status: "completed",
    refused: false,
    reply: content,
    parsed,
    locale,
    toolsExecuted,
    provider: cred.provider,
    model: cred.model,
    credentialSource: cred.credentialSource,
    usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
    latencyMs,
    draft,
    companyId: repo.companyId,
  };
}

// ── Saved Runs & Editable Draft Approval Queue ──────────────────────────
function mapRun(r) {
  return {
    runId: Number(r.id),
    agentKey: r.agent_key,
    actorUserId: Number(r.actor_user_id),
    status: r.status,
    locale: r.locale,
    inputSummary: r.input_summary,
    state: parseJsonSafe(r.state_json, {}),
    output: parseJsonSafe(r.output_json, null),
    toolsExecuted: parseJsonSafe(r.tools_executed_json, []),
    refusalCode: r.refusal_code ?? null,
    refusalReason: r.refusal_reason ?? null,
    provider: r.provider ?? null,
    model: r.model ?? null,
    credentialSource: r.credential_source ?? null,
    inputTokens: Number(r.input_tokens || 0),
    outputTokens: Number(r.output_tokens || 0),
    latencyMs: Number(r.latency_ms || 0),
    errorCode: r.error_code ?? null,
    errorMessage: r.error_message ?? null,
    createdAt: r.created_at,
    completedAt: r.completed_at ?? null,
  };
}

function mapDraft(r) {
  return {
    draftId: Number(r.id),
    runId: Number(r.run_id),
    agentKey: r.agent_key,
    draftType: r.draft_type,
    targetEntityId: r.target_entity_id !== null && r.target_entity_id !== undefined ? Number(r.target_entity_id) : null,
    status: r.status,
    title: r.title,
    payload: parseJsonSafe(r.payload_json, {}),
    version: Number(r.version || 1),
    createdByUserId: Number(r.created_by_user_id),
    decidedByUserId: r.decided_by_user_id !== null && r.decided_by_user_id !== undefined ? Number(r.decided_by_user_id) : null,
    decisionReason: r.decision_reason ?? null,
    appliedEntityId: r.applied_entity_id !== null && r.applied_entity_id !== undefined ? Number(r.applied_entity_id) : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    decidedAt: r.decided_at ?? null,
  };
}

export async function listAgentRuns(repo, { agentKey = null, status = null, page = 1, pageSize = 25 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 25)), 100);
  const isAdmin = ADMIN_ROLES.includes(repo.tenant.role);
  const clauses = ["company_id = ?"];
  const params = [repo.companyId];
  if (!isAdmin) { clauses.push("actor_user_id = ?"); params.push(repo.tenant.userId); }
  if (agentKey) { clauses.push("agent_key = ?"); params.push(String(agentKey)); }
  if (status) { clauses.push("status = ?"); params.push(String(status)); }
  const where = clauses.join(" AND ");
  const [cntRow, rowsRes] = await Promise.all([
    repo.db.prepare(`SELECT COUNT(*) AS cnt FROM ai_agent_runs WHERE ${where}`).bind(...params).first(),
    repo.db.prepare(`SELECT * FROM ai_agent_runs WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...params, ps, (p - 1) * ps).all(),
  ]);
  return { items: (rowsRes.results || []).map(mapRun), totalCount: Number(cntRow?.cnt || 0), page: p, pageSize: ps };
}

export async function getAgentRun(repo, runId) {
  const row = await repo.db
    .prepare("SELECT * FROM ai_agent_runs WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(runId))
    .first();
  if (!row) throw new GatewayError(404, "NOT_FOUND", "AI agent run not found.");
  if (!ADMIN_ROLES.includes(repo.tenant.role) && Number(row.actor_user_id) !== Number(repo.tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "You can only view your own AI agent runs.");
  }
  return mapRun(row);
}

export async function listAgentDrafts(repo, { status = null, agentKey = null, page = 1, pageSize = 25 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 25)), 100);
  const isAdmin = ADMIN_ROLES.includes(repo.tenant.role);
  const clauses = ["company_id = ?"];
  const params = [repo.companyId];
  if (!isAdmin) { clauses.push("created_by_user_id = ?"); params.push(repo.tenant.userId); }
  if (status) { clauses.push("status = ?"); params.push(String(status)); }
  if (agentKey) { clauses.push("agent_key = ?"); params.push(String(agentKey)); }
  const where = clauses.join(" AND ");
  const [cntRow, rowsRes] = await Promise.all([
    repo.db.prepare(`SELECT COUNT(*) AS cnt FROM ai_agent_drafts WHERE ${where}`).bind(...params).first(),
    repo.db.prepare(`SELECT * FROM ai_agent_drafts WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...params, ps, (p - 1) * ps).all(),
  ]);
  return { items: (rowsRes.results || []).map(mapDraft), totalCount: Number(cntRow?.cnt || 0), page: p, pageSize: ps };
}

export async function getAgentDraft(repo, draftId) {
  const row = await repo.db
    .prepare("SELECT * FROM ai_agent_drafts WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(draftId))
    .first();
  if (!row) throw new GatewayError(404, "NOT_FOUND", "AI agent draft not found.");
  if (!ADMIN_ROLES.includes(repo.tenant.role) && Number(row.created_by_user_id) !== Number(repo.tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "You can only view your own AI agent drafts.");
  }
  return mapDraft(row);
}

export async function updateAgentDraft(repo, draftId, body = {}, correlationId = "") {
  const existing = await repo.db
    .prepare("SELECT * FROM ai_agent_drafts WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(draftId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "AI agent draft not found.");
  if (!ADMIN_ROLES.includes(repo.tenant.role) && Number(existing.created_by_user_id) !== Number(repo.tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "Only the draft creator or Company Admin may edit this draft.");
  }
  if (existing.status !== "pending") {
    throw new GatewayError(409, "CONFLICT", "Only pending drafts can be edited.");
  }
  const expectedVersion = body?.expectedVersion !== undefined ? Number(body.expectedVersion) : Number(existing.version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
  }
  const title = body?.title !== undefined ? String(body.title).trim().slice(0, 200) : existing.title;
  if (!title) throw new GatewayError(400, "VALIDATION_ERROR", "Draft title cannot be empty.");
  const currentPayload = parseJsonSafe(existing.payload_json, {});
  const nextPayload = body?.payload && typeof body.payload === "object" ? { ...currentPayload, ...body.payload } : currentPayload;
  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE ai_agent_drafts SET title = ?, payload_json = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'pending' AND version = ?`,
    )
    .bind(title, JSON.stringify(nextPayload), ts, repo.companyId, Number(draftId), expectedVersion)
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "VERSION_CONFLICT", "Draft was modified or decided by another request.");
  }
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "EDIT_AI_AGENT_DRAFT",
    entityType: "AiAgentDraft", entityId: draftId, correlationId, metadata: { draftType: existing.draft_type },
  });
  return { ...mapDraft(existing), title, payload: nextPayload, version: expectedVersion + 1, updatedAt: ts };
}

export async function approveAgentDraft(repo, draftId, { idempotencyKey = null, correlationId = "" } = {}) {
  const idem = typeof idempotencyKey === "string" && idempotencyKey.trim() ? idempotencyKey.trim().slice(0, 128) : null;
  if (idem) {
    const replay = await repo.db
      .prepare("SELECT * FROM ai_agent_drafts WHERE company_id = ? AND idempotency_key = ?")
      .bind(repo.companyId, idem)
      .first();
    if (replay) {
      if (Number(replay.id) !== Number(draftId)) {
        throw new GatewayError(409, "IDEMPOTENCY_CONFLICT", "Idempotency-Key was already used for a different draft.");
      }
      return { ...mapDraft(replay), idempotentReplay: true };
    }
  }

  const existing = await repo.db
    .prepare("SELECT * FROM ai_agent_drafts WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(draftId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "AI agent draft not found.");
  if (existing.status !== "pending") {
    throw new GatewayError(409, "CONFLICT", `Draft is already ${existing.status}.`);
  }

  const payload = parseJsonSafe(existing.payload_json, {});
  let appliedEntityId = null;

  if (existing.draft_type === "email_send") {
    if (!EMAIL_ROLES.includes(repo.tenant.role)) {
      throw new GatewayError(403, "FORBIDDEN", "Approving email drafts requires HR, CEO, or Admin role.");
    }
    const comm = await createCommunication(repo, {
      subject: payload.subject || existing.title,
      body: payload.body || "",
      recipientType: payload.recipientType || "Company",
      recipientUserId: payload.recipientUserId || null,
      recipientDepartmentId: payload.recipientDepartmentId || null,
      idempotencyKey: idem || `agent-draft-email-${repo.companyId}-${draftId}`,
    }, correlationId);
    appliedEntityId = Number(comm.communicationId);
  } else if (existing.draft_type === "task_subtasks_apply") {
    if (!SUBTASK_APPROVE_ROLES.includes(repo.tenant.role)) {
      throw new GatewayError(403, "FORBIDDEN", "Applying suggested subtasks requires Supervisor or higher role.");
    }
    const taskId = Number(existing.target_entity_id || payload.taskId);
    if (!Number.isSafeInteger(taskId) || taskId < 1) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Draft is missing a valid target taskId.");
    }
    await applyGuidanceSubtasks(repo, taskId, { subtasks: payload.suggestedSubtasks || [] });
    appliedEntityId = taskId;
  } else if (existing.draft_type === "report_publish") {
    if (!REPORT_ROLES.includes(repo.tenant.role)) {
      throw new GatewayError(403, "FORBIDDEN", "Publishing reports requires Supervisor or higher role.");
    }
    const rep = await createManualReport(repo, {
      reportType: Number(payload.reportType || 1),
      reportPeriodStart: payload.periodStart || nowIso().slice(0, 10),
      reportPeriodEnd: payload.periodEnd || nowIso().slice(0, 10),
      title: payload.title || existing.title,
      summary: payload.summary || "",
    }, correlationId);
    appliedEntityId = Number(rep.reportId);
  }

  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE ai_agent_drafts
       SET status = 'approved', decided_by_user_id = ?, applied_entity_id = ?, idempotency_key = COALESCE(idempotency_key, ?),
           version = version + 1, decided_at = ?, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'pending'`,
    )
    .bind(repo.tenant.userId, appliedEntityId, idem, ts, ts, repo.companyId, Number(draftId))
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "CONFLICT", "Draft was already decided by another request.");
  }
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "APPROVE_AI_AGENT_DRAFT",
    entityType: "AiAgentDraft", entityId: draftId, correlationId,
    metadata: { draftType: existing.draft_type, appliedEntityId },
  });
  return {
    ...mapDraft(existing),
    status: "approved",
    decidedByUserId: repo.tenant.userId,
    appliedEntityId,
    version: Number(existing.version) + 1,
    decidedAt: ts,
    updatedAt: ts,
    idempotentReplay: false,
  };
}

export async function rejectAgentDraft(repo, draftId, { reason = null, correlationId = "" } = {}) {
  const existing = await repo.db
    .prepare("SELECT * FROM ai_agent_drafts WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(draftId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "AI agent draft not found.");
  if (!ADMIN_ROLES.includes(repo.tenant.role) && Number(existing.created_by_user_id) !== Number(repo.tenant.userId)) {
    throw new GatewayError(403, "FORBIDDEN", "Only the draft creator or Company Admin may reject this draft.");
  }
  if (existing.status !== "pending") {
    throw new GatewayError(409, "CONFLICT", `Draft is already ${existing.status}.`);
  }
  const cleanReason = reason ? String(reason).trim().slice(0, 500) : null;
  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE ai_agent_drafts
       SET status = 'rejected', decided_by_user_id = ?, decision_reason = ?, version = version + 1, decided_at = ?, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'pending'`,
    )
    .bind(repo.tenant.userId, cleanReason, ts, ts, repo.companyId, Number(draftId))
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "CONFLICT", "Draft was already decided by another request.");
  }
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "REJECT_AI_AGENT_DRAFT",
    entityType: "AiAgentDraft", entityId: draftId, correlationId, metadata: { draftType: existing.draft_type },
  });
  return {
    ...mapDraft(existing),
    status: "rejected",
    decidedByUserId: repo.tenant.userId,
    decisionReason: cleanReason,
    version: Number(existing.version) + 1,
    decidedAt: ts,
    updatedAt: ts,
  };
}
