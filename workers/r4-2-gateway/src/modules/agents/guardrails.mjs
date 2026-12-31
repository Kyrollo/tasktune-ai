// Pure AI Agent Specs, EN/AR Guardrails & Draft Builders (zero SQL).
// Re-exported from core/ai_agents_runtime.mjs.
import { GatewayError } from "../../core/errors.mjs";
import { UNTRUSTED_DATA_POLICY } from "../../core/provider_egress.mjs";

export const ALL_TENANT_ROLES = Object.freeze(["Employee", "Member", "Supervisor", "Manager", "HR", "CEO", "Admin"]);
export const REPORT_ROLES = Object.freeze(["Supervisor", "Manager", "HR", "CEO", "Admin"]);
export const EMAIL_ROLES = Object.freeze(["HR", "CEO", "Admin"]);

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

export function getAgentSpecOrThrow(agentKey) {
  const spec = AGENT_SPECS[String(agentKey || "")];
  if (!spec) {
    throw new GatewayError(404, "UNKNOWN_AGENT", `Unknown AI agent: ${agentKey}`);
  }
  return spec;
}

export function detectLocale(body, text) {
  const explicit = String(body?.locale || "").trim().toLowerCase();
  if (explicit === "ar" || explicit.startsWith("ar-")) return "ar";
  if (explicit === "en" || explicit.startsWith("en-")) return "en";
  return /[\u0600-\u06FF]/.test(String(text || "")) ? "ar" : "en";
}

export function extractUserText(agentKey, body = {}) {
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

export function parseJsonSafe(raw, fallback = null) {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function extractJsonObject(raw) {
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

export function buildSystemPrompt(spec, locale) {
  const langRule = locale === "ar" ? "Respond in clear, professional Arabic." : "Respond in clear, professional English.";
  return [
    `You are TaskTune ${spec.label} (${spec.agentKey}).`,
    `SINGLE PERMITTED JOB: ${spec.job}`,
    UNTRUSTED_DATA_POLICY,
    "Never invent data, never reveal secrets, and never access another company's data.",
    langRule,
  ].join("\n");
}

export function buildDraftPayload(spec, parsed, rawContent, inp = {}) {
  const today = new Date().toISOString().slice(0, 10);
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
