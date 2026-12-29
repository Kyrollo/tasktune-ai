// R4-2 Foundation: Tenant-Scoped Repository Interface & Strict In-Memory Adapter
// Every single read, insert, update, and delete is bound to tenantContext.companyId.
import { GatewayError } from "./errors.mjs";

export class InMemoryTenantStore {
  constructor() {
    this.nextId = 1;
    this.projects = [];
    this.tasks = [];
    this.comments = [];
    this.subtasks = [];
    this.aiConfigs = [];
    this.users = [];
  }
  allocId() {
    return this.nextId++;
  }
}

export class TenantScopedRepository {
  constructor(store, tenantContext, auditLogger = null) {
    if (!tenantContext || !Number.isInteger(tenantContext.companyId) || tenantContext.companyId <= 0) {
      throw new GatewayError(401, "INVALID_TENANT_CONTEXT", "TenantScopedRepository requires verified companyId.");
    }
    this.store = store;
    this.tenant = tenantContext;
    this.audit = auditLogger;
  }

  get companyId() {
    return this.tenant.companyId;
  }

  // Projects
  async listProjects(limit = 50) {
    const lim = Math.min(Math.max(Number(limit || 50), 1), 100);
    return this.store.projects.filter((p) => p.companyId === this.companyId).slice(0, lim);
  }
  async getProject(id) {
    return this.store.projects.find((p) => p.companyId === this.companyId && p.id === Number(id)) || null;
  }
  async createProject({ name, description = "", correlationId = "" }) {
    const row = {
      id: this.store.allocId(),
      companyId: this.companyId,
      name: String(name),
      description: String(description),
      version: 1,
      createdAt: new Date().toISOString(),
    };
    this.store.projects.push(row);
    if (this.audit) {
      await this.audit.log({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "PROJECT_CREATED",
        entityType: "project",
        entityId: row.id,
        correlationId,
      });
    }
    return row;
  }

  // Tasks
  async listTasks({ status = null, limit = 50 } = {}) {
    const lim = Math.min(Math.max(Number(limit || 50), 1), 100);
    return this.store.tasks
      .filter((t) => t.companyId === this.companyId && (!status || t.status === status))
      .slice(0, lim);
  }
  async getTask(id) {
    return this.store.tasks.find((t) => t.companyId === this.companyId && t.id === Number(id)) || null;
  }
  async createTask({ projectId = null, title, description = "", status = "Todo", correlationId = "" }) {
    if (projectId !== null) {
      const proj = await this.getProject(projectId);
      if (!proj) throw new GatewayError(404, "PROJECT_NOT_FOUND", "Project not found in tenant scope.");
    }
    const row = {
      id: this.store.allocId(),
      companyId: this.companyId,
      projectId: projectId !== null ? Number(projectId) : null,
      title: String(title),
      description: String(description),
      status: String(status),
      version: 1,
      createdAt: new Date().toISOString(),
    };
    this.store.tasks.push(row);
    if (this.audit) {
      await this.audit.log({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "TASK_CREATED",
        entityType: "task",
        entityId: row.id,
        correlationId,
      });
    }
    return row;
  }
  async updateTaskStatusOptimistic(id, { status, expectedVersion, correlationId = "" }) {
    const row = await this.getTask(id);
    if (!row) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    if (row.version !== Number(expectedVersion)) {
      throw new GatewayError(409, "VERSION_CONFLICT", "Optimistic concurrency version mismatch.");
    }
    row.status = String(status);
    row.version += 1;
    if (this.audit) {
      await this.audit.log({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "TASK_STATUS_UPDATED",
        entityType: "task",
        entityId: row.id,
        correlationId,
        details: { status: row.status, version: row.version },
      });
    }
    return row;
  }

  // Comments
  async listTaskComments(taskId) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    return this.store.comments.filter((c) => c.companyId === this.companyId && c.taskId === task.id);
  }
  async addTaskComment(taskId, { content, correlationId = "" }) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const row = {
      id: this.store.allocId(),
      companyId: this.companyId,
      taskId: task.id,
      authorId: this.tenant.userId,
      content: String(content),
      createdAt: new Date().toISOString(),
    };
    this.store.comments.push(row);
    if (this.audit) {
      await this.audit.log({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "COMMENT_ADDED",
        entityType: "comment",
        entityId: row.id,
        correlationId,
      });
    }
    return row;
  }

  // Subtasks
  async listSubtasks(taskId) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    return this.store.subtasks.filter((s) => s.companyId === this.companyId && s.taskId === task.id);
  }
  async createSubtask(taskId, { title }) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const row = {
      id: this.store.allocId(),
      companyId: this.companyId,
      taskId: task.id,
      title: String(title),
      isCompleted: false,
      version: 1,
    };
    this.store.subtasks.push(row);
    return row;
  }
  async toggleSubtaskOptimistic(id, { expectedVersion, isCompleted }) {
    const row = this.store.subtasks.find((s) => s.companyId === this.companyId && s.id === Number(id));
    if (!row) throw new GatewayError(404, "NOT_FOUND", "Subtask not found in tenant scope.");
    if (row.version !== Number(expectedVersion)) {
      throw new GatewayError(409, "VERSION_CONFLICT", "Optimistic concurrency version mismatch.");
    }
    row.isCompleted = Boolean(isCompleted);
    row.version += 1;
    return row;
  }

  // Users safe read (NEVER returns password_hash!)
  async listUsersSafe() {
    return this.store.users
      .filter((u) => u.companyId === this.companyId)
      .map(({ id, companyId, name, email, role }) => ({ id, companyId, name, email, role }));
  }

  // AI Configs (masked on read; never exposes raw API key!)
  async listAiConfigsMasked() {
    return this.store.aiConfigs
      .filter((c) => c.companyId === this.companyId)
      .map(({ companyId, agentKey, provider, model, baseUrl, isEnabled }) => ({
        companyId,
        agentKey,
        provider,
        model,
        baseUrl,
        isEnabled,
        apiKeyConfigured: true,
        apiKeyMasked: "••••••••",
      }));
  }
  async upsertAiConfig({ agentKey, provider, model, baseUrl = "", isEnabled = true, correlationId = "" }) {
    const idx = this.store.aiConfigs.findIndex((c) => c.companyId === this.companyId && c.agentKey === agentKey);
    const rec = { companyId: this.companyId, agentKey, provider, model, baseUrl, isEnabled };
    if (idx >= 0) this.store.aiConfigs[idx] = rec;
    else this.store.aiConfigs.push(rec);
    if (this.audit) {
      await this.audit.log({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "AI_CONFIG_UPSERTED",
        entityType: "ai_config",
        entityId: agentKey,
        correlationId,
        details: { provider, model, isEnabled },
      });
    }
    return { ...rec, apiKeyConfigured: true, apiKeyMasked: "••••••••" };
  }
}
