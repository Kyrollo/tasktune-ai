// Lightweight strict DTO validation helpers for ES-3 Core API vertical slices.

const VALID_TASK_STATUSES = new Set(["Open", "InProgress", "Blocked", "Done"]);
const VALID_PRIORITIES = new Set(["Low", "Medium", "High", "Critical"]);

export function validateCreateProject(body) {
  const id = Number(body?.id);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const budgetMinorUnits = Number(body?.budgetMinorUnits ?? 0);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id must be a positive integer." };
  if (name.length < 2 || name.length > 160) return { ok: false, error: "name must be 2–160 characters." };
  if (!Number.isInteger(budgetMinorUnits) || budgetMinorUnits < 0) {
    return { ok: false, error: "budgetMinorUnits must be a non-negative integer." };
  }
  return { ok: true, value: { id, name, budgetMinorUnits } };
}

export function validateCreateTask(body) {
  const id = Number(body?.id);
  const projectId = Number(body?.projectId);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description = typeof body?.description === "string" ? body.description.slice(0, 4000) : "";
  const priority = body?.priority ? String(body.priority) : "Medium";
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id must be a positive integer." };
  if (!Number.isInteger(projectId) || projectId <= 0) return { ok: false, error: "projectId must be a positive integer." };
  if (title.length < 1 || title.length > 200) return { ok: false, error: "title must be 1–200 characters." };
  if (!VALID_PRIORITIES.has(priority)) return { ok: false, error: "Invalid priority." };
  return { ok: true, value: { id, projectId, title, description, priority } };
}

export function validateUpdateTaskStatus(body) {
  const expectedVersion = Number(body?.expectedVersion);
  const status = String(body?.status || "");
  if (!Number.isInteger(expectedVersion) || expectedVersion <= 0) {
    return { ok: false, error: "expectedVersion must be a positive integer." };
  }
  if (!VALID_TASK_STATUSES.has(status)) return { ok: false, error: "Invalid status." };
  return { ok: true, value: { expectedVersion, status } };
}

const VALID_PROVIDERS = new Set([
  "groq", "openai", "anthropic", "gemini", "mistral",
  "openrouter", "together", "deepseek", "azure_openai", "ollama", "custom",
]);

export function validateCreateComment(body) {
  const id = Number(body?.id);
  const text = typeof body?.body === "string" ? body.body.trim() : "";
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id must be a positive integer." };
  if (text.length < 1 || text.length > 4000) return { ok: false, error: "body must be 1–4000 characters." };
  return { ok: true, value: { id, body: text } };
}

export function validateUpsertAiConfig(body) {
  const provider = String(body?.provider || "").trim().toLowerCase();
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  const baseUrl = body?.baseUrl ? String(body.baseUrl).trim() : null;
  if (!VALID_PROVIDERS.has(provider)) return { ok: false, error: `Unsupported provider: ${provider}` };
  if (model.length < 1 || model.length > 160) return { ok: false, error: "model must be 1–160 characters." };
  if (apiKey.length < 1 && provider !== "ollama") return { ok: false, error: "apiKey is required." };
  if (baseUrl && !baseUrl.startsWith("https://") && provider !== "ollama") {
    return { ok: false, error: "baseUrl must use https://." };
  }
  return { ok: true, value: { provider, model, apiKey, baseUrl, isEnabled: body?.isEnabled !== false } };
}

export function validateCreateSubtask(body) {
  const id = Number(body?.id);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const sortOrder = Number(body?.sortOrder ?? 0);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id must be a positive integer." };
  if (title.length < 1 || title.length > 200) return { ok: false, error: "title must be 1–200 characters." };
  if (!Number.isInteger(sortOrder) || sortOrder < 0) return { ok: false, error: "sortOrder must be a non-negative integer." };
  return { ok: true, value: { id, title, sortOrder } };
}

export function validateCreateConversation(body) {
  const id = Number(body?.id);
  const agentKey = typeof body?.agentKey === "string" ? body.agentKey.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 160) : "";
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id must be a positive integer." };
  if (!/^[a-z0-9_-]{2,64}$/i.test(agentKey)) return { ok: false, error: "Invalid agentKey." };
  return { ok: true, value: { id, agentKey, title } };
}

const VALID_MSG_ROLES = new Set(["system", "user", "assistant", "tool"]);

export function validateAppendMessage(body) {
  const id = Number(body?.id);
  const role = String(body?.role || "");
  const content = typeof body?.content === "string" ? body.content : "";
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id must be a positive integer." };
  if (!VALID_MSG_ROLES.has(role)) return { ok: false, error: "Invalid message role." };
  if (content.length < 1 || content.length > 16000) return { ok: false, error: "content must be 1–16000 characters." };
  return {
    ok: true,
    value: {
      id,
      role,
      content,
      provider: body?.provider ? String(body.provider).toLowerCase() : null,
      model: body?.model ? String(body.model).slice(0, 160) : null,
      inputTokens: Math.max(0, Number(body?.inputTokens || 0) | 0),
      outputTokens: Math.max(0, Number(body?.outputTokens || 0) | 0),
      estimatedCostMicrousd: Math.max(0, Number(body?.estimatedCostMicrousd || 0) | 0),
    },
  };
}
