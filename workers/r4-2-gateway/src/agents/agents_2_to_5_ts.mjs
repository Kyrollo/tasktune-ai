// R4-2 Isolated TypeScript/ESM Ports for Agents 2, 3, 4, and 5
// Preserves exact node/edge order, conditional routing, state transitions, JSON fallback,
// token usage merging, provider selection, SSRF guard, and secret redaction.
// NOTE: Does NOT modify or replace tasktune-agents/*. Live LLM parity remains NOT RUN.

import {
  UNTRUSTED_DATA_POLICY,
  buildProviderRequest,
  callProviderWithRetry,
  sanitizeUntrustedText,
  wrapUntrusted,
} from "../core/provider_egress.mjs";

export function extractJsonObject(raw) {
  const txt = String(raw ?? "").trim();
  const start = txt.indexOf("{");
  const end = txt.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return {};
  try {
    const parsed = JSON.parse(txt.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function mergeTokenUsage(a = {}, b = {}) {
  const inTok = Number(a?.input_tokens || 0) + Number(b?.input_tokens || 0);
  const outTok = Number(a?.output_tokens || 0) + Number(b?.output_tokens || 0);
  return { input_tokens: inTok, output_tokens: outTok, total_tokens: inTok + outTok };
}

function redactHeaders(headers) {
  const safe = {};
  for (const [k, v] of Object.entries(headers || {})) {
    safe[k] = k === "authorization" || k === "x-api-key" || k === "api-key" ? "[REDACTED]" : v;
  }
  return safe;
}

// ── Agent 2: Task Guidance ──────────────────────────────────────────────
// analyze_task -> (quick_guidance | detailed_guidance) -> assess_risks -> define_success_criteria -> compile_output
export async function runAgent2TaskGuidanceTs(taskInput = {}, { dryRun = true, llmInvoker = null } = {}) {
  const visited = [];
  const cfg = taskInput?.agent_config && typeof taskInput.agent_config === "object" ? taskInput.agent_config : {};
  const vars = {
    task_name: sanitizeUntrustedText(taskInput.task_name ?? "Untitled Task", 300),
    description: sanitizeUntrustedText(taskInput.description ?? "No description provided.", 4000),
    subtasks: sanitizeUntrustedText(JSON.stringify(taskInput.subtasks ?? [], null, 2), 4000),
    definition_of_done: sanitizeUntrustedText(taskInput.definition_of_done ?? "N/A", 2000),
    due_date: sanitizeUntrustedText(taskInput.due_date ?? "N/A", 64),
    industry: sanitizeUntrustedText(taskInput.industry ?? "General", 200),
    user_role: sanitizeUntrustedText(taskInput.user_role ?? "Employee", 64),
  };

  let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  const invoke = async (nodeName, sys, usr, temp, fallback) => {
    visited.push(nodeName);
    const req = buildProviderRequest({ ...cfg, temperature: temp }, sys, usr);
    if (dryRun) {
      return { parsed: fallback, req: { endpoint: req.endpoint, headers: redactHeaders(req.headers) }, u: {} };
    }
    if (llmInvoker) {
      const r = await llmInvoker(nodeName, req);
      return { parsed: r.parsed ?? extractJsonObject(r.content), req: null, u: r.usage ?? {} };
    }
    const r = await callProviderWithRetry(req, { explicitSecret: cfg.api_key });
    return { parsed: extractJsonObject(r.content), req: null, u: r.usage };
  };

  const a1 = await invoke(
    "analyze_task",
    `You analyze task complexity. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("task", vars),
    0.2,
    { complexity: taskInput._mock_complexity || "simple", reasoning: "dry-run" },
  );
  usage = mergeTokenUsage(usage, a1.u);
  const complexity = String(a1.parsed?.complexity || "complex").toLowerCase();

  const branchNode = complexity === "simple" ? "quick_guidance" : "detailed_guidance";
  const a2 = await invoke(
    branchNode,
    `Provide ${branchNode.replace("_", " ")} for the task. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("task", vars),
    0.4,
    { guidance_text: "[DRY_RUN]", suggested_subtasks: [], estimated_time: "2h", resources: [] },
  );
  usage = mergeTokenUsage(usage, a2.u);

  const a3 = await invoke(
    "assess_risks",
    `Assess task risks. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("task", vars),
    0.3,
    { risk_factors: [] },
  );
  usage = mergeTokenUsage(usage, a3.u);

  const a4 = await invoke(
    "define_success_criteria",
    `Define success criteria. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("task", vars),
    0.3,
    { success_criteria: [] },
  );
  usage = mergeTokenUsage(usage, a4.u);

  visited.push("compile_output");
  return {
    ok: true,
    agent: "agent2_task_guidance",
    runtime: "ts-workers-r4-2-port",
    visited_nodes: visited,
    complexity,
    guidance_text: a2.parsed?.guidance_text ?? "",
    suggested_subtasks: a2.parsed?.suggested_subtasks ?? [],
    estimated_time: a2.parsed?.estimated_time ?? "",
    resources: a2.parsed?.resources ?? [],
    risk_factors: a3.parsed?.risk_factors ?? [],
    success_criteria: a4.parsed?.success_criteria ?? [],
    token_usage: usage,
  };
}

// ── Agent 3: Progress Tracking ──────────────────────────────────────────
// analyze_progress -> predict_completion -> assess_risk -> generate_recommendations -> compile_output
const VALID_SUMMARIES = new Set(["On track", "At risk", "Delayed"]);

export async function runAgent3ProgressTrackingTs(input = {}, { dryRun = true, llmInvoker = null } = {}) {
  const visited = [];
  const cfg = input?.agent_config && typeof input.agent_config === "object" ? input.agent_config : {};
  let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };

  const invoke = async (nodeName, sys, usr, temp, fallback) => {
    visited.push(nodeName);
    const req = buildProviderRequest({ ...cfg, temperature: temp }, sys, usr);
    if (dryRun) return { parsed: fallback, u: {} };
    if (llmInvoker) {
      const r = await llmInvoker(nodeName, req);
      return { parsed: r.parsed ?? extractJsonObject(r.content), u: r.usage ?? {} };
    }
    const r = await callProviderWithRetry(req, { explicitSecret: cfg.api_key });
    return { parsed: extractJsonObject(r.content), u: r.usage };
  };

  const a1 = await invoke(
    "analyze_progress",
    `Analyze task progress. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("progress_input", input),
    0.2,
    { progress_summary: "At risk", reason: "dry-run" },
  );
  usage = mergeTokenUsage(usage, a1.u);
  const progressSummary = VALID_SUMMARIES.has(a1.parsed?.progress_summary)
    ? a1.parsed.progress_summary
    : "At risk";

  const a2 = await invoke(
    "predict_completion",
    `Predict completion date. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("progress_summary", { summary: progressSummary }),
    0.3,
    { completion_prediction: "null" },
  );
  usage = mergeTokenUsage(usage, a2.u);
  let prediction = a2.parsed?.completion_prediction ?? null;
  if (prediction && ["null", "none", "n/a", ""].includes(String(prediction).toLowerCase())) {
    prediction = null;
  }

  const a3 = await invoke(
    "assess_risk",
    `Assess risk level. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("progress_summary", { summary: progressSummary }),
    0.2,
    { risk_level: "Medium", blockers_analysis: "" },
  );
  usage = mergeTokenUsage(usage, a3.u);

  const a4 = await invoke(
    "generate_recommendations",
    `Generate actionable recommendations. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("risk", a3.parsed),
    0.3,
    { recommendations: [] },
  );
  usage = mergeTokenUsage(usage, a4.u);

  visited.push("compile_output");
  return {
    ok: true,
    agent: "agent3_progress_tracking",
    runtime: "ts-workers-r4-2-port",
    visited_nodes: visited,
    progress_summary: progressSummary,
    completion_prediction: prediction,
    blockers_analysis: a3.parsed?.blockers_analysis ?? "",
    recommendations: a4.parsed?.recommendations ?? [],
    risk_level: a3.parsed?.risk_level ?? "Medium",
    token_usage: usage,
  };
}

// ── Agent 4: Report Agent ───────────────────────────────────────────────
// fetch_data -> validate_data -> (analyze_with_ai -> build_report | log_error)
export function buildEmployeeSummaries(tasks = [], todayIso = new Date().toISOString().slice(0, 10)) {
  const byEmp = new Map();
  for (const t of tasks) {
    if (!byEmp.has(t.employee_id)) byEmp.set(t.employee_id, []);
    byEmp.get(t.employee_id).push(t);
  }
  const out = [];
  for (const [empId, list] of byEmp.entries()) {
    const avg = list.reduce((s, t) => s + Number(t.completion_percentage || 0), 0) / list.length;
    const late = list.filter((t) => String(t.due_date || "") < todayIso && t.status !== "completed").length;
    out.push({
      employee_id: empId,
      employee_name: list[0].employee_name,
      total_tasks: list.length,
      avg_completion: Math.round(avg * 10) / 10,
      on_time_tasks: list.length - late,
      late_tasks: late,
      at_risk: avg < 50 || late > 0,
    });
  }
  return out;
}

export async function runAgent4ReportTs(state = {}, { dryRun = true, llmInvoker = null } = {}) {
  const visited = ["fetch_data", "validate_data"];
  const tasks = Array.isArray(state.tasks_data) ? state.tasks_data : [];
  if (tasks.length === 0) {
    visited.push("log_error");
    return {
      ok: false,
      agent: "agent4_Report_Agent",
      runtime: "ts-workers-r4-2-port",
      visited_nodes: visited,
      error: "NO_TASKS_DATA",
      summaries: [],
    };
  }
  const today = state.run_date || new Date().toISOString().slice(0, 10);
  const summaries = buildEmployeeSummaries(tasks, today);
  const cfg = state?.agent_config && typeof state.agent_config === "object" ? state.agent_config : {};
  const req = buildProviderRequest(
    { ...cfg, temperature: 0.2 },
    `You are TaskTune Report Agent. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("employee_summaries", summaries),
  );
  visited.push("analyze_with_ai");
  let analysis;
  let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  if (dryRun) {
    analysis = {
      summary: "[DRY_RUN]",
      at_risk_employees: summaries.filter((s) => s.at_risk).map((s) => s.employee_name),
      predictions: {},
      recommendations: [],
      overall_health: summaries.some((s) => s.at_risk) ? "warning" : "good",
    };
  } else if (llmInvoker) {
    const r = await llmInvoker("analyze_with_ai", req);
    analysis = r.parsed ?? extractJsonObject(r.content);
    usage = r.usage ?? usage;
  } else {
    const r = await callProviderWithRetry(req, { explicitSecret: cfg.api_key });
    analysis = extractJsonObject(r.content);
    usage = r.usage;
  }
  visited.push("build_report");
  return {
    ok: true,
    agent: "agent4_Report_Agent",
    runtime: "ts-workers-r4-2-port",
    visited_nodes: visited,
    summaries,
    analysis,
    token_usage: usage,
  };
}

// ── Agent 5: Email Recommendation ───────────────────────────────────────
// generate_recommendation -> END
export async function runAgent5EmailTs(request = {}, { dryRun = true, llmInvoker = null } = {}) {
  const visited = ["generate_recommendation"];
  const cfg = request?.agent_config && typeof request.agent_config === "object" ? request.agent_config : {};
  const recipients = Array.isArray(request.recipients) ? request.recipients : [];
  const req = buildProviderRequest(
    { ...cfg, temperature: 0.3 },
    `You are TaskTune Agent 5, an internal email recommendation assistant. ${UNTRUSTED_DATA_POLICY}`,
    wrapUntrusted("instructions", request.prompt ?? "", 4000),
  );
  let parsed;
  let usage = { input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  if (dryRun) {
    parsed = { subject: "[DRY_RUN]", body: "[DRY_RUN]", send_to: [], cc: ["cc@example.com"], rationale: "dry-run" };
  } else if (llmInvoker) {
    const r = await llmInvoker("generate_recommendation", req);
    parsed = r.parsed ?? extractJsonObject(r.content);
    usage = r.usage ?? usage;
  } else {
    const r = await callProviderWithRetry(req, { explicitSecret: cfg.api_key });
    parsed = extractJsonObject(r.content);
    usage = r.usage;
  }
  const sendTo =
    Array.isArray(parsed.send_to) && parsed.send_to.length > 0
      ? parsed.send_to
      : recipients.map((r) => r?.email).filter(Boolean);
  const cc = (Array.isArray(parsed.cc) ? parsed.cc : []).filter((e) => e && !sendTo.includes(e));
  return {
    ok: true,
    agent: "agent5_email",
    runtime: "ts-workers-r4-2-port",
    visited_nodes: visited,
    subject: String(parsed.subject || "").trim(),
    body: String(parsed.body || "").trim(),
    send_to: sendTo,
    cc,
    rationale: String(parsed.rationale || "").trim(),
    token_usage: usage,
  };
}
