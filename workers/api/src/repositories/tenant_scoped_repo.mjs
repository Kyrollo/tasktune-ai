// Fail-closed TenantScopedD1Repository for ES-3/ES-5 vertical slice.
// Enforces composite (company_id, id) ownership on every query (D1 has no RLS).

export class TenantScopedD1Repository {
  constructor(db, tenantContext) {
    if (!db) throw new Error("D1 database binding is required.");
    const companyId = Number(tenantContext?.companyId);
    const userId = Number(tenantContext?.userId);
    if (!Number.isInteger(companyId) || companyId <= 0) {
      throw new Error("TenantContext requires a positive integer companyId (fail closed).");
    }
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new Error("TenantContext requires a positive integer userId (fail closed).");
    }
    this.db = db;
    this.companyId = companyId;
    this.userId = userId;
  }

  async getProject(projectId) {
    return this.db
      .prepare(
        "SELECT company_id, id, name, status, budget_minor_units, version, created_at, updated_at FROM projects WHERE company_id = ? AND id = ?"
      )
      .bind(this.companyId, projectId)
      .first();
  }

  async listProjects(limit = 20, afterId = 0) {
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    return this.db
      .prepare(
        "SELECT company_id, id, name, status, budget_minor_units, version FROM projects WHERE company_id = ? AND id > ? ORDER BY id ASC LIMIT ?"
      )
      .bind(this.companyId, afterId, safeLimit)
      .all();
  }

  async createProjectWithAudit({ id, name, budgetMinorUnits = 0, correlationId }) {
    const now = new Date().toISOString();
    const out = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO projects (company_id, id, name, status, budget_minor_units, version, created_at, updated_at) VALUES (?, ?, ?, 'Active', ?, 1, ?, ?)"
        )
        .bind(this.companyId, id, name, budgetMinorUnits, now, now),
      this.db
        .prepare(
          "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, ?, 'project.create', 'project', ?, ?, ?, ?)"
        )
        .bind(this.companyId, this.userId, String(id), correlationId || "none", JSON.stringify({ name }), now),
    ]);
    return { created: out[0]?.meta?.changes === 1, id, companyId: this.companyId, version: 1 };
  }

  async listAuditLogs(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    return this.db
      .prepare(
        "SELECT id, company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at FROM audit_logs WHERE company_id = ? ORDER BY created_at DESC, id DESC LIMIT ?"
      )
      .bind(this.companyId, safeLimit)
      .all();
  }

  async listPendingOutbox(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    return this.db
      .prepare(
        "SELECT id, company_id, event_type, aggregate_type, aggregate_id, status, attempts, created_at FROM outbox_events WHERE company_id = ? AND status = 'Pending' ORDER BY created_at ASC, id ASC LIMIT ?"
      )
      .bind(this.companyId, safeLimit)
      .all();
  }

  async getTask(taskId) {
    return this.db
      .prepare(
        "SELECT company_id, id, project_id, title, description, status, priority, assignee_user_id, due_date, version, created_at, updated_at FROM tasks WHERE company_id = ? AND id = ?"
      )
      .bind(this.companyId, taskId)
      .first();
  }

  async listTasks({ status = null, limit = 20, afterId = 0 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    if (status) {
      return this.db
        .prepare(
          "SELECT company_id, id, project_id, title, status, priority, version FROM tasks WHERE company_id = ? AND status = ? AND id > ? ORDER BY id ASC LIMIT ?"
        )
        .bind(this.companyId, status, afterId, safeLimit)
        .all();
    }
    return this.db
      .prepare(
        "SELECT company_id, id, project_id, title, status, priority, version FROM tasks WHERE company_id = ? AND id > ? ORDER BY id ASC LIMIT ?"
      )
      .bind(this.companyId, afterId, safeLimit)
      .all();
  }

  async createTaskWithOutbox({ id, projectId, title, description = "", priority = "Medium", correlationId }) {
    const now = new Date().toISOString();
    const out = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO tasks (company_id, id, project_id, title, description, status, priority, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Open', ?, 1, ?, ?)"
        )
        .bind(this.companyId, id, projectId, title, description, priority, now, now),
      this.db
        .prepare(
          "INSERT INTO outbox_events (company_id, event_type, aggregate_type, aggregate_id, payload_json, status, attempts, created_at) VALUES (?, 'task.created', 'task', ?, ?, 'Pending', 0, ?)"
        )
        .bind(this.companyId, id, JSON.stringify({ companyId: this.companyId, taskId: id, title, correlationId }), now),
      this.db
        .prepare(
          "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, ?, 'task.create', 'task', ?, ?, '{}', ?)"
        )
        .bind(this.companyId, this.userId, String(id), correlationId || "none", now),
    ]);
    return { created: out[0]?.meta?.changes === 1, id, companyId: this.companyId, version: 1 };
  }

  async updateTaskStatusOptimistic({ id, expectedVersion, status, correlationId }) {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        "UPDATE tasks SET status = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ? AND version = ?"
      )
      .bind(status, now, this.companyId, id, expectedVersion)
      .run();
    if (res.meta.changes === 0) {
      return { updated: false, conflict: true };
    }
    await this.db
      .prepare(
        "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, ?, 'task.status_update', 'task', ?, ?, ?, ?)"
      )
      .bind(this.companyId, this.userId, String(id), correlationId || "none", JSON.stringify({ status }), now)
      .run();
    return { updated: true, conflict: false, version: expectedVersion + 1 };
  }

  async nextSequence(sequenceName) {
    const out = await this.db.batch([
      this.db
        .prepare(
          "UPDATE sequences SET next_value = next_value + 1 WHERE company_id = ? AND sequence_name = ? RETURNING next_value"
        )
        .bind(this.companyId, sequenceName),
    ]);
    const val = out?.[0]?.results?.[0]?.next_value;
    if (val === undefined || val === null) {
      throw new Error(`Sequence '${sequenceName}' not initialized for companyId=${this.companyId}.`);
    }
    return Number(val);
  }

  async listTaskComments(taskId, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    return this.db
      .prepare(
        "SELECT company_id, id, task_id, author_user_id, body, created_at FROM task_comments WHERE company_id = ? AND task_id = ? ORDER BY id ASC LIMIT ?"
      )
      .bind(this.companyId, taskId, safeLimit)
      .all();
  }

  async addTaskCommentWithAudit({ id, taskId, body, correlationId }) {
    const now = new Date().toISOString();
    const out = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO task_comments (company_id, id, task_id, author_user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(this.companyId, id, taskId, this.userId, body, now),
      this.db
        .prepare(
          "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, ?, 'comment.create', 'task_comment', ?, ?, ?, ?)"
        )
        .bind(this.companyId, this.userId, String(id), correlationId || "none", JSON.stringify({ taskId }), now),
    ]);
    return { created: out[0]?.meta?.changes === 1, id, taskId, companyId: this.companyId };
  }

  async listUsersSafe(limit = 50) {
    // Explicit column allow-list: NEVER select or return password_hash!
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    return this.db
      .prepare(
        "SELECT company_id, id, email, display_name, role, mfa_enabled, version, created_at FROM users WHERE company_id = ? ORDER BY id ASC LIMIT ?"
      )
      .bind(this.companyId, safeLimit)
      .all();
  }

  async listAiConfigsMasked() {
    // Never return encrypted_api_key or plaintext secret to API callers.
    return this.db
      .prepare(
        "SELECT company_id, agent_key, provider, model, base_url, is_enabled, version, updated_at, (LENGTH(encrypted_api_key) > 0) AS has_api_key FROM ai_configurations WHERE company_id = ? ORDER BY agent_key ASC"
      )
      .bind(this.companyId)
      .all();
  }

  async upsertAiConfig({ agentKey, provider, model, baseUrl = null, encryptedApiKey, isEnabled = 1, correlationId }) {
    const now = new Date().toISOString();
    if (!encryptedApiKey || (!encryptedApiKey.startsWith("enc:v1:") && !encryptedApiKey.startsWith("enc:v2:"))) {
      throw new Error("Refusing to persist unencrypted BYOK API key.");
    }
    const out = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO ai_configurations (company_id, agent_key, provider, model, base_url, encrypted_api_key, is_enabled, version, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(company_id, agent_key) DO UPDATE SET
             provider = excluded.provider,
             model = excluded.model,
             base_url = excluded.base_url,
             encrypted_api_key = excluded.encrypted_api_key,
             is_enabled = excluded.is_enabled,
             version = ai_configurations.version + 1,
             updated_at = excluded.updated_at`
        )
        .bind(this.companyId, agentKey, provider, model, baseUrl, encryptedApiKey, isEnabled ? 1 : 0, now),
      this.db
        .prepare(
          "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, ?, 'ai_config.upsert', 'ai_configuration', ?, ?, ?, ?)"
        )
        .bind(this.companyId, this.userId, agentKey, correlationId || "none", JSON.stringify({ provider, model }), now),
    ]);
    return { saved: out[0]?.meta?.changes >= 1, companyId: this.companyId, agentKey, provider, model };
  }

  async listSubtasks(taskId, limit = 100) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 100);
    return this.db
      .prepare(
        "SELECT company_id, id, task_id, title, is_completed, sort_order, version, created_at, updated_at FROM subtasks WHERE company_id = ? AND task_id = ? ORDER BY sort_order ASC, id ASC LIMIT ?"
      )
      .bind(this.companyId, taskId, safeLimit)
      .all();
  }

  async createSubtask({ id, taskId, title, sortOrder = 0, correlationId }) {
    const now = new Date().toISOString();
    const out = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO subtasks (company_id, id, task_id, title, is_completed, sort_order, version, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, 1, ?, ?)"
        )
        .bind(this.companyId, id, taskId, title, sortOrder, now, now),
      this.db
        .prepare(
          "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, ?, 'subtask.create', 'subtask', ?, ?, ?, ?)"
        )
        .bind(this.companyId, this.userId, String(id), correlationId || "none", JSON.stringify({ taskId }), now),
    ]);
    return { created: out[0]?.meta?.changes === 1, id, taskId, companyId: this.companyId, version: 1 };
  }

  async toggleSubtaskOptimistic({ id, expectedVersion, isCompleted }) {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        "UPDATE subtasks SET is_completed = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ? AND version = ?"
      )
      .bind(isCompleted ? 1 : 0, now, this.companyId, id, expectedVersion)
      .run();
    if (res.meta.changes === 0) return { updated: false, conflict: true };
    return { updated: true, conflict: false, version: expectedVersion + 1, isCompleted: Boolean(isCompleted) };
  }

  async listConversations(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
    return this.db
      .prepare(
        "SELECT company_id, id, user_id, agent_key, title, created_at, updated_at FROM ai_conversations WHERE company_id = ? AND user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?"
      )
      .bind(this.companyId, this.userId, safeLimit)
      .all();
  }

  async createConversation({ id, agentKey, title = "" }) {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        "INSERT INTO ai_conversations (company_id, id, user_id, agent_key, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(this.companyId, id, this.userId, agentKey, title, now, now)
      .run();
    return { created: res.meta.changes === 1, id, companyId: this.companyId, userId: this.userId, agentKey };
  }

  async listConversationMessages(conversationId, limit = 100) {
    // Enforce both company_id AND owning user_id via join on ai_conversations
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 100);
    return this.db
      .prepare(
        `SELECT m.company_id, m.id, m.conversation_id, m.role, m.content, m.provider, m.model,
                m.input_tokens, m.output_tokens, m.estimated_cost_microusd, m.created_at
         FROM ai_messages m
         INNER JOIN ai_conversations c ON c.company_id = m.company_id AND c.id = m.conversation_id
         WHERE m.company_id = ? AND m.conversation_id = ? AND c.user_id = ?
         ORDER BY m.id ASC LIMIT ?`
      )
      .bind(this.companyId, conversationId, this.userId, safeLimit)
      .all();
  }

  async appendConversationMessage({
    id,
    conversationId,
    role,
    content,
    provider = null,
    model = null,
    inputTokens = 0,
    outputTokens = 0,
    estimatedCostMicrousd = 0,
  }) {
    const owned = await this.db
      .prepare("SELECT id FROM ai_conversations WHERE company_id = ? AND id = ? AND user_id = ?")
      .bind(this.companyId, conversationId, this.userId)
      .first();
    if (!owned) return { created: false, notFound: true };
    const now = new Date().toISOString();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO ai_messages (company_id, id, conversation_id, role, content, provider, model, input_tokens, output_tokens, estimated_cost_microusd, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(this.companyId, id, conversationId, role, content, provider, model, inputTokens, outputTokens, estimatedCostMicrousd, now),
      this.db
        .prepare("UPDATE ai_conversations SET updated_at = ? WHERE company_id = ? AND id = ? AND user_id = ?")
        .bind(now, this.companyId, conversationId, this.userId),
    ]);
    return { created: true, id, conversationId, companyId: this.companyId };
  }

  async createKnowledgeCollection({ id, name, description = "", maxChunks = 500 }) {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        "INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(this.companyId, id, name, description, maxChunks, now, now)
      .run();
    return { created: res.meta.changes === 1, id, companyId: this.companyId, name };
  }

  async ingestKnowledgeChunks({ collectionId, sourceTitle, language, chunks, startId }) {
    const now = new Date().toISOString();
    const stmts = chunks.map((content, idx) =>
      this.db
        .prepare(
          "INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)"
        )
        .bind(this.companyId, startId + idx, collectionId, sourceTitle, language, content, now)
    );
    if (stmts.length === 0) return { ingested: 0 };
    await this.db.batch(stmts);
    return { ingested: stmts.length, companyId: this.companyId, collectionId };
  }

  async listTenantKnowledgeChunks({ collectionId = null, limit = 200 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
    if (collectionId !== null) {
      return this.db
        .prepare(
          "SELECT company_id, id, collection_id, source_title, language, content FROM knowledge_chunks WHERE company_id = ? AND collection_id = ? ORDER BY id ASC LIMIT ?"
        )
        .bind(this.companyId, collectionId, safeLimit)
        .all();
    }
    return this.db
      .prepare(
        "SELECT company_id, id, collection_id, source_title, language, content FROM knowledge_chunks WHERE company_id = ? ORDER BY id ASC LIMIT ?"
      )
      .bind(this.companyId, safeLimit)
      .all();
  }
}
