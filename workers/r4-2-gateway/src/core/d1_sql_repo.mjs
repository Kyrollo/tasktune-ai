// R4-6 Real Cloudflare D1-Backed Tenant-Scoped Repository & Audit Logger
// SECURITY INVARIANTS:
//   - ZERO silent in-memory fallback: fails closed with 503 D1_NOT_CONFIGURED if env.DB is absent.
//   - Parameterized SQL ONLY (`?` bindings everywhere).
//   - Every SELECT/INSERT/UPDATE/DELETE explicitly scoped to verified `tenant.companyId`.
//   - Composite (company_id, id) PK/FK integrity matched verbatim to migrations 0001-0004.
//   - Optimistic concurrency (`AND version = ?`) returns 409 VERSION_CONFLICT on stale writes.
//   - Atomic `db.batch()` pairs domain writes with `audit_logs`.

import { GatewayError } from "./errors.mjs";
import { SUPPORTED_PROVIDERS, redactSecrets } from "./provider_egress.mjs";
import {
  parseProjectStatusInput,
  parseTaskPriorityInput,
  parseTaskStatusInput,
  mapProjectListItem,
  mapProjectDetail,
  mapProjectCreate,
  mapProjectUpdate,
  mapTaskResponse,
  mapCommentDto,
  mapSubtaskListItem,
  mapSubtaskCreate,
  mapSubtaskUpdate,
  mapSubtaskToggle,
} from "./p0_dto_mappers.mjs";

const ALLOWED_PROJECT_STATUSES = new Set(["Active", "Completed", "Archived"]);
const ALLOWED_TASK_STATUSES = new Set(["Open", "InProgress", "Blocked", "Done"]);
const ALLOWED_PRIORITIES = new Set(["Low", "Medium", "High", "Critical"]);
const ALLOWED_PROVIDERS = new Set(SUPPORTED_PROVIDERS);

export function requireD1(db) {
  if (!db || typeof db.prepare !== "function" || typeof db.batch !== "function") {
    throw new GatewayError(503, "D1_NOT_CONFIGURED", "Cloudflare D1 binding (DB) is required; no in-memory fallback.");
  }
  return db;
}

function nowIso() {
  return new Date().toISOString();
}

export class D1AuditLogger {
  constructor(db) {
    this.db = requireD1(db);
  }

  prepareInsert({ companyId, actorUserId, action, entityType, entityId, correlationId = "", metadata = {} }) {
    const hasMeta = metadata && typeof metadata === "object" && Object.keys(metadata).length > 0;
    const safeMeta = hasMeta ? redactSecrets(JSON.stringify(metadata)) : "{}";
    return this.db
      .prepare(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        Number(companyId),
        actorUserId !== null && actorUserId !== undefined ? Number(actorUserId) : null,
        String(action),
        String(entityType),
        String(entityId),
        String(correlationId || ""),
        safeMeta,
        nowIso(),
      );
  }

  async log(entry) {
    await this.prepareInsert(entry).run();
  }

  async listByTenant(companyId, limit = 50) {
    const lim = Math.min(Math.max(Number(limit || 50), 1), 200);
    const res = await this.db
      .prepare(
        `SELECT id, company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at
         FROM audit_logs WHERE company_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(Number(companyId), lim)
      .all();
    return res.results || [];
  }
}

export class D1TenantScopedRepository {
  constructor(db, tenantContext) {
    this.db = requireD1(db);
    if (!tenantContext || !Number.isInteger(tenantContext.companyId) || tenantContext.companyId <= 0) {
      throw new GatewayError(401, "INVALID_TENANT_CONTEXT", "Valid positive integer companyId is required.");
    }
    this.tenant = tenantContext;
    this.audit = new D1AuditLogger(this.db);
  }

  get companyId() {
    return this.tenant.companyId;
  }

  async assertActiveMembership({ allowNonActiveCompany = false } = {}) {
    const member = await this.db.prepare(
      allowNonActiveCompany
        ? `SELECT u.role, u.role_code FROM users u JOIN companies c ON c.id=u.company_id
           WHERE u.company_id=? AND u.id=? AND u.is_active=1`
        : `SELECT u.role, u.role_code FROM users u JOIN companies c ON c.id=u.company_id
           WHERE u.company_id=? AND u.id=? AND u.is_active=1 AND c.status='Active'`
    ).bind(this.companyId, this.tenant.userId).first();
    const roleNames = ["Employee","Supervisor","Manager","HR","CEO","Admin"];
    if (!member || (member.role_code === null ? member.role : roleNames[member.role_code]) !== this.tenant.role) {
      throw new GatewayError(403, "MEMBERSHIP_DENIED", "An active membership with the current role is required.");
    }
  }

  async countDailyRequest() {
    const row = await this.db.prepare(
      `INSERT INTO daily_request_usage(company_id, usage_day, requests) VALUES (?, date('now'), 1)
       ON CONFLICT(company_id) DO UPDATE SET
         requests = CASE WHEN usage_day = excluded.usage_day THEN requests + 1 ELSE 1 END,
         usage_day = excluded.usage_day
       RETURNING requests AS used,
         COALESCE((SELECT max_daily_requests FROM tenant_quotas WHERE company_id = ?), 5000) AS daily_limit`
    ).bind(this.companyId, this.companyId).first();
    if (!row || !Number.isSafeInteger(row.daily_limit) || row.daily_limit <= 0) {
      throw new GatewayError(503, "QUOTA_UNAVAILABLE", "Daily request quota unavailable.");
    }
    return { used: row.used, limit: row.daily_limit };
  }

  async userSettings(settingsJson = null) {
    if (settingsJson === null) {
      const current = await this.db.prepare(
        "SELECT settings_json AS settingsJson, updated_at AS updatedAt FROM user_settings WHERE company_id=? AND user_id=?"
      ).bind(this.companyId,this.tenant.userId).first();
      return current ?? {
        settingsJson: '{"theme":"dark","language":"en","notifications":{"email":true,"push":true,"digest":false}}',
        updatedAt: null,
      };
    }
    return this.db.prepare(
      `INSERT INTO user_settings(company_id,user_id,settings_json,updated_at) VALUES(?,?,?,?)
       ON CONFLICT(company_id,user_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=excluded.updated_at
       RETURNING settings_json AS settingsJson, updated_at AS updatedAt`
    ).bind(this.companyId,this.tenant.userId,settingsJson,nowIso()).first();
  }

  async listBugs(taskId) {
    const scope = this.taskScope();
    const rows = await this.db.prepare(
      `SELECT b.id AS bugId, b.task_id AS taskId, b.reported_by AS reportedBy, u.display_name AS reportedByName,
        b.bug_description AS bugDescription, b.risk_level AS riskLevel, b.status,
        b.created_at AS createdAt, b.resolved_at AS resolvedAt
       FROM bugs b JOIN users u ON u.company_id=b.company_id AND u.id=b.reported_by
       JOIN tasks ON tasks.company_id=b.company_id AND tasks.id=b.task_id
       WHERE b.company_id=? AND (? IS NULL OR b.task_id=?) AND ${scope.sql}
       ORDER BY b.created_at DESC, b.id DESC LIMIT 200`
    ).bind(this.companyId,taskId,taskId,...scope.binds).all();
    return rows.results;
  }

  async writeBug(method,id,body) {
    const scope = this.taskScope();
    const where = `company_id=? AND id=? AND EXISTS (SELECT 1 FROM tasks
      WHERE tasks.company_id=bugs.company_id AND tasks.id=bugs.task_id AND ${scope.sql})`;
    if (method === "DELETE") {
      const result = await this.db.prepare(`DELETE FROM bugs WHERE ${where}`)
        .bind(this.companyId,id,...scope.binds).run();
      if (!result.meta.changes) throw new GatewayError(404,"NOT_FOUND","Bug not found.");
      return null;
    }
    const description = body?.bugDescription;
    const risk = body?.riskLevel ?? 0;
    const status = method === "PUT" ? body?.status ?? 0 : 0;
    if (typeof description !== "string" || !description.trim() || description.length > 4000 ||
        !Number.isInteger(risk) || risk < 0 || risk > 5 || !Number.isInteger(status) || status < 0 || status > 3) {
      throw new GatewayError(400,"VALIDATION_ERROR","Invalid bug description, risk or status.");
    }
    if (method === "POST") {
      if (!Number.isSafeInteger(body.taskId) || body.taskId < 1 || !await this.getTask(body.taskId)) {
        throw new GatewayError(404,"NOT_FOUND","Task not found.");
      }
      const bugId = await this.allocateId("bugs");
      return this.db.prepare(
        `INSERT INTO bugs(company_id,id,task_id,reported_by,bug_description,risk_level,created_at)
         VALUES(?,?,?,?,?,?,?) RETURNING id AS bugId, task_id AS taskId, reported_by AS reportedBy,
         bug_description AS bugDescription, risk_level AS riskLevel, status, created_at AS createdAt`
      ).bind(this.companyId,bugId,body.taskId,this.tenant.userId,description.trim(),risk,nowIso()).first();
    }
    const row = await this.db.prepare(
      `UPDATE bugs SET bug_description=?,risk_level=?,status=?,resolved_at=?,version=version+1 WHERE ${where}
       RETURNING id AS bugId,bug_description AS bugDescription,risk_level AS riskLevel,status,resolved_at AS resolvedAt`
    ).bind(description.trim(),risk,status,status===2 ? nowIso() : null,this.companyId,id,...scope.binds).first();
    if (!row) throw new GatewayError(404,"NOT_FOUND","Bug not found.");
    return row;
  }

  async listNotifications(opts = null) {
    const hasPagination = opts && (opts.page !== undefined || opts.pageSize !== undefined);
    if (!hasPagination) {
      const { results } = await this.db.prepare(
        `SELECT id AS notificationId, notification_type AS notificationType, title, message,
                related_task_id AS relatedTaskId, related_project_id AS relatedProjectId,
                is_read AS isRead, sent_at AS sentAt, read_at AS readAt
           FROM notifications WHERE company_id = ? AND user_id = ?
           ORDER BY sent_at DESC, id DESC LIMIT 100`
      ).bind(this.companyId, this.tenant.userId).all();
      return results.map(row => ({ ...row, isRead: row.isRead === 1 }));
    }
    const pageNumber = Math.max(1, Math.trunc(Number(opts.page) || 1));
    const pageSize = Math.min(Math.max(1, Math.trunc(Number(opts.pageSize) || 25)), 100);
    const offset = (pageNumber - 1) * pageSize;
    const countRow = await this.db.prepare(
      "SELECT COUNT(*) AS cnt FROM notifications WHERE company_id = ? AND user_id = ?"
    ).bind(this.companyId, this.tenant.userId).first();
    const { results } = await this.db.prepare(
      `SELECT id AS notificationId, notification_type AS notificationType, title, message,
              related_task_id AS relatedTaskId, related_project_id AS relatedProjectId,
              is_read AS isRead, sent_at AS sentAt, read_at AS readAt
         FROM notifications WHERE company_id = ? AND user_id = ?
         ORDER BY sent_at DESC, id DESC LIMIT ? OFFSET ?`
    ).bind(this.companyId, this.tenant.userId, pageSize, offset).all();
    return {
      items: results.map(row => ({ ...row, isRead: row.isRead === 1 })),
      totalCount: Number(countRow?.cnt || 0),
      pageNumber,
      pageSize,
    };
  }

  async markNotificationsRead(id = null) {
    const userScope = [nowIso(), this.companyId, this.tenant.userId];
    if (id === null) {
      await this.db.prepare(
        "UPDATE notifications SET is_read=1, read_at=? WHERE company_id=? AND user_id=? AND is_read=0"
      ).bind(...userScope).run();
      return;
    }
    const result = await this.db.prepare(
      "UPDATE notifications SET is_read=1, read_at=? WHERE company_id=? AND user_id=? AND id=?"
    ).bind(...userScope, id).run();
    if (!result.meta.changes) throw new GatewayError(404, "NOT_FOUND", "Notification not found.");
  }

  async deleteNotification(id) {
    const result = await this.db.prepare(
      "DELETE FROM notifications WHERE company_id=? AND user_id=? AND id=?"
    ).bind(this.companyId, this.tenant.userId, id).run();
    if (!result.meta.changes) throw new GatewayError(404, "NOT_FOUND", "Notification not found.");
  }

  async allocateId(sequenceName) {
    // R4-6.3 CPU opt: single UPSERT ... RETURNING instead of 2 sequential round-trips
    const row = await this.db
      .prepare(
        `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, ?, 1)
         ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
         RETURNING next_value`,
      )
      .bind(this.companyId, String(sequenceName))
      .first();
    if (!row) throw new GatewayError(500, "SEQUENCE_ERROR", `Failed allocating ID for ${sequenceName}.`);
    return Number(row.next_value);
  }

  async allocateNotificationId() {
    const maxRow = await this.db
      .prepare("SELECT COALESCE(MAX(id), 0) AS max_id FROM notifications WHERE company_id = ?")
      .bind(this.companyId)
      .first();
    const minNext = Number(maxRow?.max_id ?? 0) + 1;
    const row = await this.db
      .prepare(
        `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'notifications', ?)
         ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = MAX(next_value + 1, excluded.next_value)
         RETURNING next_value`,
      )
      .bind(this.companyId, minNext)
      .first();
    return Number(row?.next_value ?? minNext);
  }

  // ── Companies (settings_json + ai_suspended parity) ───────────────────
  async getCurrentCompany() {
    const row = await this.db
      .prepare(`SELECT id, name, slug, status, settings_json, ai_suspended, created_at, updated_at FROM companies WHERE id = ?`)
      .bind(this.companyId)
      .first();
    if (!row) throw new GatewayError(404, "COMPANY_NOT_FOUND", "Company not found.");
    return { ...row, settings_json: redactSecrets(row.settings_json || "{}") };
  }

  async isAiSuspended() {
    const row = await this.db
      .prepare(`SELECT ai_suspended FROM companies WHERE id = ?`)
      .bind(this.companyId)
      .first();
    return Boolean(row && Number(row.ai_suspended) === 1);
  }

  async updateCurrentCompany({ name, settingsJson = undefined, aiSuspended = undefined, correlationId = "" }) {
    const existing = await this.getCurrentCompany();
    const nextSettings = settingsJson !== undefined ? redactSecrets(String(settingsJson)) : existing.settings_json || "{}";
    if (nextSettings.length > 20000) {
      throw new GatewayError(400, "VALIDATION_ERROR", "settingsJson must not exceed 20000 characters.");
    }
    try { JSON.parse(nextSettings); } catch {
      throw new GatewayError(400, "VALIDATION_ERROR", "settingsJson must be valid JSON.");
    }
    const nextSuspended = aiSuspended !== undefined ? (aiSuspended ? 1 : 0) : Number(existing.ai_suspended || 0);
    const ts = nowIso();
    const res = await this.db
      .prepare(`UPDATE companies SET name = ?, settings_json = ?, ai_suspended = ?, updated_at = ? WHERE id = ? RETURNING id, name, slug, status, settings_json, ai_suspended, created_at, updated_at`)
      .bind(String(name ?? existing.name).trim(), nextSettings, nextSuspended, ts, this.companyId)
      .first();
    if (!res) throw new GatewayError(404, "COMPANY_NOT_FOUND", "Company not found.");
    await this.audit.log({
      companyId: this.companyId,
      actorUserId: this.tenant.userId,
      action: "COMPANY_UPDATED",
      entityType: "company",
      entityId: this.companyId,
      correlationId,
      metadata: { name: res.name, aiSuspended: Boolean(nextSuspended) },
    });
    return { ...res, settings_json: redactSecrets(res.settings_json || "{}") };
  }

  // ── Projects (description, manager_id, start_date, end_date parity) ───
  async _assertTenantUser(userId, code = "INVALID_MANAGER_ID", label = "An active company manager is required.") {
    if (userId === null || userId === undefined) return;
    const row = await this.db
      .prepare(`SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1`)
      .bind(this.companyId, Number(userId))
      .first();
    if (!row) throw new GatewayError(400, code, label);
  }

  _projectScope() {
    const { role, userId } = this.tenant;
    if (role === "Employee" || role === "Member") {
      return {
        sql: `(p.manager_id = ? OR EXISTS (
          SELECT 1 FROM tasks t WHERE t.company_id = p.company_id AND t.project_id = p.id
            AND (t.assignee_user_id = ? OR EXISTS (
              SELECT 1 FROM task_creators c WHERE c.company_id = t.company_id AND c.task_id = t.id AND c.user_id = ?
            ))
        ))`,
        binds: [userId, userId, userId],
      };
    }
    return { sql: "1=1", binds: [] };
  }

  async listProjects(pagination = { mode: "page", page: 1, pageSize: 10, offset: 0, limit: 10, afterId: 0 }) {
    const scope = this._projectScope();
    const isKeyset = pagination && typeof pagination === "object" && pagination.mode === "keyset";
    const lim = typeof pagination === "object" ? pagination.limit : Math.min(Math.max(Number(pagination || 10), 1), 100);
    const offset = typeof pagination === "object" ? pagination.offset || 0 : 0;
    const afterId = typeof pagination === "object" ? pagination.afterId || 0 : 0;

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM projects p WHERE p.company_id = ? AND ${scope.sql}`)
      .bind(this.companyId, ...scope.binds)
      .first();
    const totalCount = Number(countRow?.cnt || 0);

    const where = isKeyset
      ? `p.company_id = ? AND p.id > ? AND ${scope.sql}`
      : `p.company_id = ? AND ${scope.sql}`;
    const orderAndLimit = isKeyset
      ? `ORDER BY p.id ASC LIMIT ?`
      : `ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`;
    const binds = isKeyset
      ? [this.companyId, afterId, ...scope.binds, lim]
      : [this.companyId, ...scope.binds, lim, offset];

    const res = await this.db
      .prepare(
        `SELECT p.company_id, p.id, p.name, p.description, p.manager_id, p.start_date, p.end_date,
                p.status, p.budget_minor_units, p.version, p.created_at, p.updated_at,
                COALESCE(u.display_name, '') AS manager_name,
                (SELECT COUNT(*) FROM tasks t WHERE t.company_id = p.company_id AND t.project_id = p.id) AS task_count,
                (SELECT COUNT(*) FROM tasks t WHERE t.company_id = p.company_id AND t.project_id = p.id AND t.status = 'Done') AS completed_task_count
         FROM projects p
         LEFT JOIN users u ON u.company_id = p.company_id AND u.id = p.manager_id
         WHERE ${where}
         ${orderAndLimit}`,
      )
      .bind(...binds)
      .all();
    const rawItems = res.results || [];
    const mapped = rawItems.map(mapProjectListItem);
    const hasMore = isKeyset ? rawItems.length === lim : offset + rawItems.length < totalCount;
    const nextCursor = isKeyset && mapped.length > 0 ? String(mapped[mapped.length - 1].projectId ?? rawItems[rawItems.length - 1].id) : null;
    return { items: mapped, totalCount, hasMore, nextCursor };
  }

  async getProject(id) {
    return (
      (await this.db
        .prepare(
          `SELECT company_id, id, name, description, manager_id, start_date, end_date, status, budget_minor_units, version, created_at, updated_at
           FROM projects WHERE company_id = ? AND id = ?`,
        )
        .bind(this.companyId, Number(id))
        .first()) || null
    );
  }

  async getProjectDetail(id) {
    const scope = this._projectScope();
    const row = await this.db
      .prepare(
        `SELECT p.company_id, p.id, p.name, p.description, p.manager_id, p.start_date, p.end_date,
                p.status, p.budget_minor_units, p.version, p.created_at, p.updated_at,
                COALESCE(u.display_name, '') AS manager_name
         FROM projects p
         LEFT JOIN users u ON u.company_id = p.company_id AND u.id = p.manager_id
         WHERE p.company_id = ? AND p.id = ? AND ${scope.sql}`,
      )
      .bind(this.companyId, Number(id), ...scope.binds)
      .first();
    if (!row) return null;
    const tasksRes = await this.db
      .prepare(
        `SELECT t.id, t.title, t.description, t.status, t.review_status, t.priority, t.assignee_user_id,
                u.display_name AS assigned_to_name, t.due_date, t.start_date, t.version,
                COALESCE((SELECT tp.completion_percentage FROM task_progress_updates tp
                          WHERE tp.company_id = t.company_id AND tp.task_id = t.id
                          ORDER BY tp.created_at DESC, tp.id DESC LIMIT 1),
                         CASE WHEN t.status = 'Done' THEN 100 ELSE 0 END) AS completion_percentage
         FROM tasks t
         LEFT JOIN users u ON u.company_id = t.company_id AND u.id = t.assignee_user_id
         WHERE t.company_id = ? AND t.project_id = ?
         ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC, t.due_date ASC,
                  CASE t.priority WHEN 'Critical' THEN 3 WHEN 'High' THEN 2 WHEN 'Medium' THEN 1 ELSE 0 END DESC,
                  t.id ASC`,
      )
      .bind(this.companyId, Number(id))
      .all();
    return { dto: mapProjectDetail(row, tasksRes.results || []), version: Number(row.version ?? 1) };
  }

  async createProject({ name, description = null, managerId = null, startDate = null, endDate = null, status = "Active", budgetMinorUnits = 0, correlationId = "" }) {
    const normalizedStatus = parseProjectStatusInput(status, "Active");
    if (startDate && endDate && String(startDate) > String(endDate)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Project start date cannot be later than end date.");
    }
    if (managerId !== null && managerId !== undefined) {
      await this._assertTenantUser(managerId, "INVALID_MANAGER_ID", "An active company manager is required.");
    }
    const id = await this.allocateId("projects");
    const ts = nowIso();
    // R4-6.3 CPU opt: INSERT ... RETURNING * inside db.batch() eliminates follow-up SELECT
    const [ins] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO projects (company_id, id, name, description, manager_id, start_date, end_date, status, budget_minor_units, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
           RETURNING company_id, id, name, description, manager_id, start_date, end_date, status, budget_minor_units, version, created_at, updated_at`,
        )
        .bind(
          this.companyId,
          id,
          String(name).trim(),
          description !== null && description !== undefined ? String(description) : null,
          managerId !== null && managerId !== undefined ? Number(managerId) : null,
          startDate || null,
          endDate || null,
          normalizedStatus,
          Math.max(0, Math.trunc(Number(budgetMinorUnits || 0))),
          ts,
          ts,
        ),
      this.audit.prepareInsert({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "PROJECT_CREATED",
        entityType: "project",
        entityId: id,
        correlationId,
      }),
    ]);
    const row = ins.results?.[0] ?? null;
    return row ? { dto: mapProjectCreate(row), version: Number(row.version ?? 1) } : null;
  }

  async updateProject(id, { name, description, managerId, startDate, endDate, status, budgetMinorUnits, expectedVersion, correlationId = "" }) {
    const existing = await this.getProject(id);
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Project not found in tenant scope.");
    const nextStatus = status !== undefined && status !== null
      ? parseProjectStatusInput(status, existing.status)
      : existing.status;
    const nextStart = startDate !== undefined ? startDate : existing.start_date;
    const nextEnd = endDate !== undefined ? endDate : existing.end_date;
    if (nextStart && nextEnd && String(nextStart) > String(nextEnd)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Project start date cannot be later than end date.");
    }
    const nextManager = managerId !== undefined ? managerId : existing.manager_id;
    if (nextManager !== null && nextManager !== undefined) {
      await this._assertTenantUser(nextManager, "INVALID_MANAGER_ID", "An active company manager is required.");
    }
    const nextVer = expectedVersion !== undefined && expectedVersion !== null
      ? Number(expectedVersion)
      : Number(existing.version);
    if (!Number.isInteger(nextVer) || nextVer <= 0) {
      throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
    }
    const ts = nowIso();
    const row = await this.db
      .prepare(
        `UPDATE projects SET name = ?, description = ?, manager_id = ?, start_date = ?, end_date = ?, status = ?, budget_minor_units = ?, version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ? AND version = ?
         RETURNING company_id, id, name, description, manager_id, start_date, end_date, status, budget_minor_units, version, created_at, updated_at`,
      )
      .bind(
        String(name ?? existing.name).trim(),
        description !== undefined ? description : existing.description,
        nextManager !== null && nextManager !== undefined ? Number(nextManager) : null,
        nextStart || null,
        nextEnd || null,
        nextStatus,
        Math.max(0, Math.trunc(Number(budgetMinorUnits ?? existing.budget_minor_units))),
        ts,
        this.companyId,
        Number(id),
        nextVer,
      )
      .first();
    if (!row) {
      throw new GatewayError(409, "VERSION_CONFLICT", "Optimistic concurrency version mismatch.");
    }
    await this.audit.log({
      companyId: this.companyId,
      actorUserId: this.tenant.userId,
      action: "PROJECT_UPDATED",
      entityType: "project",
      entityId: id,
      correlationId,
      metadata: { status: nextStatus, expectedVersion: nextVer },
    });
    return { dto: mapProjectUpdate(row), version: Number(row.version ?? 1) };
  }

  async deleteProject(id, { correlationId = "" } = {}) {
    const existing = await this.getProject(id);
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Project not found in tenant scope.");
    const taskCount = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM tasks WHERE company_id = ? AND project_id = ?`)
      .bind(this.companyId, Number(id))
      .first();
    if (Number(taskCount?.cnt || 0) > 0) {
      throw new GatewayError(409, "PROJECT_HAS_TASKS", "Delete or reassign all project tasks before deleting this project.");
    }
    const res = await this.db
      .prepare(`DELETE FROM projects WHERE company_id = ? AND id = ?`)
      .bind(this.companyId, Number(id))
      .run();
    if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Project not found in tenant scope.");
    await this.audit.log({
      companyId: this.companyId,
      actorUserId: this.tenant.userId,
      action: "PROJECT_DELETED",
      entityType: "project",
      entityId: id,
      correlationId,
    });
    return null;
  }

  async countProjects() {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?`)
      .bind(this.companyId)
      .first();
    return Number(row?.cnt || 0);
  }

  // ── Tasks ─────────────────────────────────────────────────────────────
  // Match TaskService.ApplyTaskScope. Each subquery is correlated to the current tenant.
  taskScope() {
    const { role, userId } = this.tenant;
    if (["HR", "CEO", "Admin"].includes(role)) return { sql: "1=1", binds: [] };
    const clauses = [
      "tasks.assignee_user_id=?",
      `EXISTS (SELECT 1 FROM task_creators c WHERE c.company_id=tasks.company_id
        AND c.task_id=tasks.id AND c.user_id=?)`,
    ];
    const binds = [userId, userId];
    if (["Supervisor", "Manager"].includes(role)) {
      clauses.push(
        `EXISTS (SELECT 1 FROM projects p WHERE p.company_id=tasks.company_id
          AND p.id=tasks.project_id AND p.manager_id=?)`,
        `EXISTS (SELECT 1 FROM user_org_assignments a JOIN user_org_assignments b
          ON a.company_id=b.company_id AND a.department_id=b.department_id
          WHERE a.company_id=tasks.company_id AND a.user_id=? AND b.user_id=tasks.assignee_user_id)`
      );
      binds.push(userId, userId);
    }
    return { sql: "(" + clauses.join(" OR ") + ")", binds };
  }

  async _hydrateTasks(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => Number(r.id));
    const placeholders = ids.map(() => "?").join(",");
    const aiRows = await this.db
      .prepare(
        `SELECT task_id, payload_json
         FROM task_ai_artifacts
         WHERE company_id = ? AND artifact_type = 1 AND task_id IN (${placeholders})
         ORDER BY created_at DESC, id DESC`,
      )
      .bind(this.companyId, ...ids)
      .all();
    const aiMap = new Map();
    for (const r of aiRows.results || []) {
      const tid = Number(r.task_id);
      if (!aiMap.has(tid)) {
        try { aiMap.set(tid, JSON.parse(r.payload_json)); } catch { aiMap.set(tid, r.payload_json); }
      }
    }
    return rows.map((r) => mapTaskResponse(r, aiMap.get(Number(r.id)) ?? null));
  }

  async listTasks({ status = null, projectId = null, pagination = { mode: "page", page: 1, pageSize: 25, offset: 0, limit: 25, afterId: 0 } } = {}) {
    const scope = this.taskScope();
    const isKeyset = pagination && pagination.mode === "keyset";
    const conds = ["tasks.company_id = ?", scope.sql];
    const binds = [this.companyId, ...scope.binds];
    if (isKeyset) {
      conds.push("tasks.id > ?");
      binds.push(Number(pagination.afterId || 0));
    }
    if (status !== null && status !== undefined && status !== "") {
      const normalized = parseTaskStatusInput(status);
      conds.push("tasks.status = ?");
      binds.push(normalized);
    }
    if (projectId !== null && projectId !== undefined && projectId !== "") {
      const pid = Number(projectId);
      if (!Number.isSafeInteger(pid) || pid < 1) {
        throw new GatewayError(400, "VALIDATION_ERROR", "Valid projectId is required.");
      }
      conds.push("tasks.project_id = ?");
      binds.push(pid);
    }

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM tasks WHERE ${conds.join(" AND ")}`)
      .bind(...binds)
      .first();
    const totalCount = Number(countRow?.cnt || 0);

    const orderAndLimit = isKeyset
      ? `ORDER BY tasks.id ASC LIMIT ?`
      : `ORDER BY tasks.created_at DESC, tasks.id DESC LIMIT ? OFFSET ?`;
    const queryBinds = isKeyset
      ? [...binds, pagination.limit]
      : [...binds, pagination.pageSize, pagination.offset];

    const res = await this.db
      .prepare(
        `SELECT tasks.company_id, tasks.id, tasks.project_id, tasks.title, tasks.description,
                tasks.status, tasks.review_status, tasks.priority, tasks.assignee_user_id,
                tasks.start_date, tasks.due_date, tasks.submit_method, tasks.definition_of_done,
                tasks.version, tasks.created_at, tasks.updated_at,
                COALESCE(p.name, '') AS project_name,
                COALESCE(u.display_name, '') AS assigned_to_name,
                (SELECT tc.user_id FROM task_creators tc WHERE tc.company_id = tasks.company_id AND tc.task_id = tasks.id LIMIT 1) AS created_by,
                COALESCE((SELECT tp.completion_percentage FROM task_progress_updates tp
                          WHERE tp.company_id = tasks.company_id AND tp.task_id = tasks.id
                          ORDER BY tp.created_at DESC, tp.id DESC LIMIT 1),
                         CASE WHEN tasks.status = 'Done' THEN 100 ELSE 0 END) AS completion_percentage
         FROM tasks
         LEFT JOIN projects p ON p.company_id = tasks.company_id AND p.id = tasks.project_id
         LEFT JOIN users u ON u.company_id = tasks.company_id AND u.id = tasks.assignee_user_id
         WHERE ${conds.join(" AND ")}
         ${orderAndLimit}`,
      )
      .bind(...queryBinds)
      .all();

    const rawTaskRows = res.results || [];
    const items = await this._hydrateTasks(rawTaskRows);
    const pageNumber = pagination.page ?? 1;
    const pageSize = pagination.pageSize ?? pagination.limit ?? 25;
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize);
    const hasMore = isKeyset ? rawTaskRows.length === pagination.limit : (pagination.offset ?? 0) + rawTaskRows.length < totalCount;
    const nextCursor = isKeyset && rawTaskRows.length > 0 ? String(rawTaskRows[rawTaskRows.length - 1].id) : null;
    return { items, totalCount, pageNumber, pageSize, totalPages, hasMore, nextCursor };
  }

  async getTask(id) {
    const scope = this.taskScope();
    return (
      (await this.db
        .prepare(
          `SELECT tasks.company_id, tasks.id, tasks.project_id, tasks.title, tasks.description,
                  tasks.status, tasks.review_status, tasks.priority, tasks.assignee_user_id,
                  tasks.start_date, tasks.due_date, tasks.submit_method, tasks.definition_of_done,
                  tasks.version, tasks.created_at, tasks.updated_at,
                  COALESCE(p.name, '') AS project_name,
                  COALESCE(u.display_name, '') AS assigned_to_name,
                  (SELECT tc.user_id FROM task_creators tc WHERE tc.company_id = tasks.company_id AND tc.task_id = tasks.id LIMIT 1) AS created_by,
                  COALESCE((SELECT tp.completion_percentage FROM task_progress_updates tp
                            WHERE tp.company_id = tasks.company_id AND tp.task_id = tasks.id
                            ORDER BY tp.created_at DESC, tp.id DESC LIMIT 1),
                           CASE WHEN tasks.status = 'Done' THEN 100 ELSE 0 END) AS completion_percentage
           FROM tasks
           LEFT JOIN projects p ON p.company_id = tasks.company_id AND p.id = tasks.project_id
           LEFT JOIN users u ON u.company_id = tasks.company_id AND u.id = tasks.assignee_user_id
           WHERE tasks.company_id = ? AND tasks.id = ? AND ${scope.sql}`,
        )
        .bind(this.companyId, Number(id), ...scope.binds)
        .first()) || null
    );
  }

  async getTaskDto(id) {
    const row = await this.getTask(id);
    if (!row) return null;
    const [dto] = await this._hydrateTasks([row]);
    return { dto, version: Number(row.version ?? 1) };
  }

  async createTask({
    projectId,
    title,
    description = "",
    status = "Open",
    priority = "Medium",
    assigneeUserId = null,
    startDate = null,
    dueDate = null,
    submitMethod = null,
    definitionOfDone = null,
    subtasks = null,
    aiRecommendation = null,
    correlationId = "",
  }) {
    if (!Number.isInteger(Number(projectId)) || Number(projectId) <= 0) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Valid projectId is required.");
    }
    const normalizedStatus = parseTaskStatusInput(status, "Open");
    const normalizedPriority = parseTaskPriorityInput(priority, "Medium");
    if (startDate && dueDate && String(startDate) > String(dueDate)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Task start date cannot be later than due date.");
    }
    const proj = await this.getProject(projectId);
    if (!proj) {
      throw new GatewayError(400, "VALIDATION_ERROR", "The selected project and assignee must belong to your company.");
    }
    if (assigneeUserId !== null && assigneeUserId !== undefined) {
      await this._assertTenantUser(assigneeUserId, "VALIDATION_ERROR", "The selected project and assignee must belong to your company.");
    }

    const id = await this.allocateId("tasks");
    const ts = nowIso();
    const stmts = [
      this.db
        .prepare(
          `INSERT INTO tasks (company_id, id, project_id, title, description, status, review_status, priority, assignee_user_id, start_date, due_date, submit_method, definition_of_done, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'None', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(
          this.companyId,
          id,
          Number(projectId),
          String(title).trim(),
          description !== null && description !== undefined ? String(description) : "",
          normalizedStatus,
          normalizedPriority,
          assigneeUserId !== null && assigneeUserId !== undefined ? Number(assigneeUserId) : null,
          startDate || null,
          dueDate || null,
          submitMethod ?? null,
          definitionOfDone ?? null,
          ts,
          ts,
        ),
      this.db.prepare("INSERT INTO task_creators(company_id,task_id,user_id) VALUES(?,?,?)")
        .bind(this.companyId, id, this.tenant.userId),
      this.audit.prepareInsert({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "CREATE",
        entityType: "Task",
        entityId: id,
        correlationId,
        metadata: { projectId: Number(projectId), status: normalizedStatus, priority: normalizedPriority },
      }),
    ];

    if (Array.isArray(subtasks) && subtasks.length > 0) {
      for (let i = 0; i < subtasks.length; i += 1) {
        const sub = subtasks[i];
        const subName = String(sub?.subtaskName ?? sub?.title ?? "").trim();
        if (!subName) continue;
        const subId = await this.allocateId("subtasks");
        const orderIdx = Number.isInteger(sub?.orderIndex) ? Math.max(0, sub.orderIndex) : i;
        stmts.push(
          this.db
            .prepare(
              `INSERT INTO subtasks (company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 0, 0, ?, 1, ?, ?)`,
            )
            .bind(this.companyId, subId, id, subName, sub?.description ?? null, orderIdx, ts, ts),
        );
      }
    }

    if (aiRecommendation !== null && aiRecommendation !== undefined) {
      const artId = await this.allocateId("task_ai_artifacts");
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO task_ai_artifacts (company_id, id, task_id, artifact_type, payload_json, model_version, created_by_user_id, created_at)
             VALUES (?, ?, ?, 1, ?, 'agent2_task_guidance', ?, ?)`,
          )
          .bind(this.companyId, artId, id, JSON.stringify(aiRecommendation), this.tenant.userId, ts),
      );
    }

    if (assigneeUserId !== null && assigneeUserId !== undefined && Number(assigneeUserId) !== Number(this.tenant.userId)) {
      const notifId = await this.allocateNotificationId();
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO notifications
               (company_id, id, user_id, notification_type, title, message, related_task_id, related_project_id, is_read, sent_at)
             VALUES (?, ?, ?, 'task', 'New Task Assigned', ?, ?, ?, 0, ?)`,
          )
          .bind(
            this.companyId,
            notifId,
            Number(assigneeUserId),
            `You have been assigned task "${String(title).trim()}".`,
            id,
            Number(projectId),
            ts,
          ),
      );
    }

    await this.db.batch(stmts);
    const created = await this.getTaskDto(id);
    if (!created) return null;
    return created;
  }

  async updateTask(id, {
    projectId,
    title,
    description,
    status,
    priority,
    assigneeUserId,
    startDate,
    dueDate,
    submitMethod,
    definitionOfDone,
    aiRecommendation,
    expectedVersion,
    correlationId = "",
  }) {
    const scope = this.taskScope();
    const existing = await this.getTask(id);
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const nextProjectId = projectId !== undefined && projectId !== null ? Number(projectId) : Number(existing.project_id);
    if (!await this.getProject(nextProjectId)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "The selected project and assignee must belong to your company.");
    }
    const nextAssignee = assigneeUserId !== undefined ? assigneeUserId : existing.assignee_user_id;
    if (nextAssignee !== null && nextAssignee !== undefined) {
      await this._assertTenantUser(nextAssignee, "VALIDATION_ERROR", "The selected project and assignee must belong to your company.");
    }
    const nextStatus = status !== undefined && status !== null
      ? parseTaskStatusInput(status, existing.status)
      : existing.status;
    const nextPrio = priority !== undefined && priority !== null
      ? parseTaskPriorityInput(priority, existing.priority)
      : existing.priority;
    const nextStart = startDate !== undefined ? startDate : (existing.start_date ?? null);
    const nextDue = dueDate !== undefined ? dueDate : existing.due_date;
    const nextSubmitMethod = submitMethod !== undefined ? submitMethod : (existing.submit_method ?? null);
    const nextDod = definitionOfDone !== undefined ? definitionOfDone : (existing.definition_of_done ?? null);
    if (nextStart && nextDue && String(nextStart) > String(nextDue)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Task start date cannot be later than due date.");
    }
    const nextVer = expectedVersion !== undefined && expectedVersion !== null
      ? Number(expectedVersion)
      : Number(existing.version);
    if (!Number.isInteger(nextVer) || nextVer <= 0) {
      throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
    }
    const ts = nowIso();
    const res = await this.db
      .prepare(
        `UPDATE tasks SET project_id = ?, title = ?, description = ?, status = ?, priority = ?, assignee_user_id = ?, start_date = ?, due_date = ?, submit_method = ?, definition_of_done = ?, version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ? AND version = ? AND ${scope.sql}`,
      )
      .bind(
        nextProjectId,
        String(title ?? existing.title).trim(),
        description !== undefined && description !== null ? String(description) : existing.description,
        nextStatus,
        nextPrio,
        nextAssignee !== null && nextAssignee !== undefined ? Number(nextAssignee) : null,
        nextStart || null,
        nextDue || null,
        nextSubmitMethod ?? null,
        nextDod ?? null,
        ts,
        this.companyId,
        Number(id),
        nextVer,
        ...scope.binds,
      )
      .run();
    if (!res?.meta?.changes) {
      throw new GatewayError(409, "VERSION_CONFLICT", "Optimistic concurrency version mismatch.");
    }
    const stmts = [
      this.audit.prepareInsert({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "UPDATE",
        entityType: "Task",
        entityId: id,
        correlationId,
        metadata: { status: nextStatus, priority: nextPrio, expectedVersion: nextVer },
      }),
    ];
    if (aiRecommendation !== null && aiRecommendation !== undefined) {
      const artId = await this.allocateId("task_ai_artifacts");
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO task_ai_artifacts (company_id, id, task_id, artifact_type, payload_json, model_version, created_by_user_id, created_at)
             VALUES (?, ?, ?, 1, ?, 'agent2_task_guidance', ?, ?)`,
          )
          .bind(this.companyId, artId, Number(id), JSON.stringify(aiRecommendation), this.tenant.userId, ts),
      );
    }
    await this.db.batch(stmts);
    const updated = await this.getTaskDto(id);
    if (updated) {
      if (startDate !== undefined) updated.dto.startDate = startDate;
      if (submitMethod !== undefined) updated.dto.submitMethod = submitMethod;
      if (definitionOfDone !== undefined) updated.dto.definitionOfDone = definitionOfDone;
    }
    return updated;
  }

  async deleteTask(id, { correlationId = "" } = {}) {
    const scope = this.taskScope();
    const existing = await this.getTask(id);
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");

    const depChecks = await this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM task_progress_updates WHERE company_id = ? AND task_id = ?) AS prog_cnt,
           (SELECT COUNT(*) FROM bugs WHERE company_id = ? AND task_id = ?) AS bug_cnt,
           (SELECT COUNT(*) FROM task_evaluations WHERE company_id = ? AND task_id = ?) AS eval_cnt,
           (SELECT COUNT(*) FROM task_dependencies WHERE company_id = ? AND (task_id = ? OR depends_on_task_id = ?)) AS dep_cnt`,
      )
      .bind(this.companyId, Number(id), this.companyId, Number(id), this.companyId, Number(id), this.companyId, Number(id), Number(id))
      .first();
    if (Number(depChecks?.prog_cnt || 0) > 0 || Number(depChecks?.bug_cnt || 0) > 0 || Number(depChecks?.eval_cnt || 0) > 0 || Number(depChecks?.dep_cnt || 0) > 0) {
      throw new GatewayError(
        409,
        "TASK_HAS_DEPENDENCIES",
        "Cannot delete a task that has progress history, attachments, evaluations, bugs, or dependencies.",
      );
    }

    const batchRes = await this.db.batch([
      this.db
        .prepare(`UPDATE notifications SET related_task_id = NULL WHERE company_id = ? AND related_task_id = ?`)
        .bind(this.companyId, Number(id)),
      this.db
        .prepare(`DELETE FROM tasks WHERE company_id = ? AND id = ? AND ${scope.sql}`)
        .bind(this.companyId, Number(id), ...scope.binds),
    ]);
    const res = batchRes[1];
    if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    await this.audit.log({
      companyId: this.companyId,
      actorUserId: this.tenant.userId,
      action: "DELETE",
      entityType: "Task",
      entityId: id,
      correlationId,
    });
    return null;
  }

  // ── Comments ──────────────────────────────────────────────────────────
  async listComments(taskId) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const res = await this.db
      .prepare(
        `SELECT c.company_id, c.id, c.task_id, c.author_user_id, c.body, c.created_at,
                u.display_name AS user_name
         FROM task_comments c
         LEFT JOIN users u ON u.company_id = c.company_id AND u.id = c.author_user_id
         WHERE c.company_id = ? AND c.task_id = ?
         ORDER BY c.created_at DESC, c.id DESC`,
      )
      .bind(this.companyId, Number(taskId))
      .all();
    return (res.results || []).map(mapCommentDto);
  }

  async createComment(taskId, { body, correlationId = "" }) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const id = await this.allocateId("task_comments");
    const ts = nowIso();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO task_comments (company_id, id, task_id, author_user_id, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(this.companyId, id, Number(taskId), this.tenant.userId, String(body).trim(), ts),
      this.audit.prepareInsert({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "COMMENT_CREATED",
        entityType: "task_comment",
        entityId: id,
        correlationId,
        metadata: { taskId: Number(taskId) },
      }),
    ]);
    const row = await this.db
      .prepare(
        `SELECT c.company_id, c.id, c.task_id, c.author_user_id, c.body, c.created_at,
                u.display_name AS user_name
         FROM task_comments c
         LEFT JOIN users u ON u.company_id = c.company_id AND u.id = c.author_user_id
         WHERE c.company_id = ? AND c.id = ?`,
      )
      .bind(this.companyId, id)
      .first();
    return row ? mapCommentDto(row) : null;
  }

  async deleteComment(taskId, commentId, { correlationId = "", canModerate = false } = {}) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const existing = await this.db
      .prepare(`SELECT company_id, id, task_id, author_user_id FROM task_comments WHERE company_id = ? AND task_id = ? AND id = ?`)
      .bind(this.companyId, Number(taskId), Number(commentId))
      .first();
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Comment not found in tenant scope.");
    if (Number(existing.author_user_id) !== Number(this.tenant.userId) && !canModerate) {
      throw new GatewayError(403, "FORBIDDEN", "Only the comment author or a Supervisor/Manager/CEO/Admin may delete this comment.");
    }
    const res = await this.db
      .prepare(`DELETE FROM task_comments WHERE company_id = ? AND task_id = ? AND id = ?`)
      .bind(this.companyId, Number(taskId), Number(commentId))
      .run();
    if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Comment not found in tenant scope.");
    await this.audit.log({
      companyId: this.companyId,
      actorUserId: this.tenant.userId,
      action: "COMMENT_DELETED",
      entityType: "task_comment",
      entityId: commentId,
      correlationId,
      metadata: { taskId: Number(taskId) },
    });
    return null;
  }

  // ── Subtasks (lossless 3-state 0/1/2 + atomic is_completed sync) ─────
  async listSubtasks(taskId) {
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    const res = await this.db
      .prepare(
        `SELECT company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at
         FROM subtasks WHERE company_id = ? AND task_id = ? ORDER BY sort_order ASC, id ASC`,
      )
      .bind(this.companyId, Number(taskId))
      .all();
    return (res.results || []).map(mapSubtaskListItem);
  }

  async createSubtask(taskId, { title, description = null, status = 0, sortOrder = undefined }) {
    const st = Number(status);
    if (!Number.isInteger(st) || st < 0 || st > 2) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Subtask status must be 0, 1, or 2.");
    }
    const task = await this.getTask(taskId);
    if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found in tenant scope.");
    let resolvedOrder = sortOrder;
    if (resolvedOrder === undefined || resolvedOrder === null) {
      const maxRow = await this.db
        .prepare(`SELECT MAX(sort_order) AS max_order FROM subtasks WHERE company_id = ? AND task_id = ?`)
        .bind(this.companyId, Number(taskId))
        .first();
      resolvedOrder = maxRow?.max_order !== null && maxRow?.max_order !== undefined ? Number(maxRow.max_order) + 1 : 0;
    } else {
      resolvedOrder = Math.max(0, Math.trunc(Number(resolvedOrder)));
    }
    const id = await this.allocateId("subtasks");
    const ts = nowIso();
    const row = await this.db
      .prepare(
        `INSERT INTO subtasks (company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
         RETURNING company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at`,
      )
      .bind(this.companyId, id, Number(taskId), String(title).trim(), description ?? null, st, st === 2 ? 1 : 0, resolvedOrder, ts, ts)
      .first();
    return row ? { dto: mapSubtaskCreate(row), version: Number(row.version ?? 1) } : null;
  }

  async updateSubtask(taskId, id, { title, description, status, sortOrder, expectedVersion }) {
    if (!await this.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    const existing = await this.db
      .prepare(`SELECT company_id, id, task_id, title, is_completed, sort_order, version, created_at, updated_at, status, description FROM subtasks WHERE company_id = ? AND task_id = ? AND id = ?`)
      .bind(this.companyId, Number(taskId), Number(id))
      .first();
    if (!existing) throw new GatewayError(404, "NOT_FOUND", "Subtask not found in tenant scope.");
    const nextStatus = status !== undefined && status !== null ? Number(status) : Number(existing.status ?? 0);
    if (!Number.isInteger(nextStatus) || nextStatus < 0 || nextStatus > 2) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Subtask name or status is invalid.");
    }
    const nextOrder = sortOrder !== undefined && sortOrder !== null ? Math.max(0, Math.trunc(Number(sortOrder))) : Number(existing.sort_order ?? 0);
    const nextVer = expectedVersion !== undefined && expectedVersion !== null ? Number(expectedVersion) : Number(existing.version);
    if (!Number.isInteger(nextVer) || nextVer <= 0) {
      throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
    }
    const row = await this.db
      .prepare(
        `UPDATE subtasks SET title = ?, description = ?, status = ?, is_completed = ?, sort_order = ?, version = version + 1, updated_at = ?
         WHERE company_id = ? AND task_id = ? AND id = ? AND version = ?
         RETURNING company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at`,
      )
      .bind(
        String(title ?? existing.title).trim(),
        description !== undefined ? description : existing.description,
        nextStatus,
        nextStatus === 2 ? 1 : 0,
        nextOrder,
        nowIso(),
        this.companyId,
        Number(taskId),
        Number(id),
        nextVer,
      )
      .first();
    if (!row) throw new GatewayError(409, "VERSION_CONFLICT", "Optimistic concurrency version mismatch.");
    return { dto: mapSubtaskUpdate(row), version: Number(row.version ?? 1) };
  }

  async toggleSubtask(taskId, id, { expectedVersion = null } = {}) {
    if (!await this.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    // Atomic 0 -> 1 -> 2 -> 0 cycle keeping is_completed = (next_status == 2) in ONE SQL statement!
    const hasVer = expectedVersion !== null && expectedVersion !== undefined;
    const sql = hasVer
      ? `UPDATE subtasks
         SET status = CASE status WHEN 0 THEN 1 WHEN 1 THEN 2 ELSE 0 END,
             is_completed = CASE status WHEN 1 THEN 1 ELSE 0 END,
             version = version + 1,
             updated_at = ?
         WHERE company_id = ? AND task_id = ? AND id = ? AND version = ?
         RETURNING company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at`
      : `UPDATE subtasks
         SET status = CASE status WHEN 0 THEN 1 WHEN 1 THEN 2 ELSE 0 END,
             is_completed = CASE status WHEN 1 THEN 1 ELSE 0 END,
             version = version + 1,
             updated_at = ?
         WHERE company_id = ? AND task_id = ? AND id = ?
         RETURNING company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at`;
    const binds = hasVer
      ? [nowIso(), this.companyId, Number(taskId), Number(id), Number(expectedVersion)]
      : [nowIso(), this.companyId, Number(taskId), Number(id)];
    const row = await this.db.prepare(sql).bind(...binds).first();
    if (!row) {
      const exists = await this.db
        .prepare(`SELECT id FROM subtasks WHERE company_id = ? AND task_id = ? AND id = ?`)
        .bind(this.companyId, Number(taskId), Number(id))
        .first();
      if (!exists) throw new GatewayError(404, "NOT_FOUND", "Subtask not found in tenant scope.");
      throw new GatewayError(409, "VERSION_CONFLICT", "Optimistic concurrency version mismatch.");
    }
    return { dto: mapSubtaskToggle(row), version: Number(row.version ?? 1) };
  }

  async deleteSubtask(taskId, id) {
    if (!await this.getTask(taskId)) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
    const res = await this.db
      .prepare(`DELETE FROM subtasks WHERE company_id = ? AND task_id = ? AND id = ?`)
      .bind(this.companyId, Number(taskId), Number(id))
      .run();
    if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Subtask not found in tenant scope.");
    return null;
  }

  // ── AI Configurations & Usage Metadata (masked on read!) ─────────────
  async listAiConfigsMasked() {
    const res = await this.db
      .prepare(
        `SELECT company_id, id, agent_key, provider, model, base_url, is_enabled, version, updated_at
         FROM ai_configurations WHERE company_id = ? ORDER BY agent_key ASC`,
      )
      .bind(this.companyId)
      .all();
    return (res.results || []).map((r) => ({ ...r, apiKeyConfigured: true, apiKeyMasked: "••••••••" }));
  }

  async upsertAiConfig({ agentKey, provider, model, baseUrl = null, encryptedApiKey, isEnabled = true, correlationId = "" }) {
    if (!ALLOWED_PROVIDERS.has(String(provider).toLowerCase())) {
      throw new GatewayError(400, "VALIDATION_ERROR", `Unsupported provider: ${provider}`);
    }
    if (!encryptedApiKey || typeof encryptedApiKey !== "string") {
      throw new GatewayError(400, "VALIDATION_ERROR", "encryptedApiKey is required (never store raw plaintext keys).");
    }
    const ts = nowIso();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO ai_configurations (company_id, agent_key, provider, model, base_url, encrypted_api_key, is_enabled, version, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT (company_id, agent_key) DO UPDATE SET
             provider = excluded.provider,
             model = excluded.model,
             base_url = excluded.base_url,
             encrypted_api_key = excluded.encrypted_api_key,
             is_enabled = excluded.is_enabled,
             version = ai_configurations.version + 1,
             updated_at = excluded.updated_at`,
        )
        .bind(this.companyId, String(agentKey), String(provider).toLowerCase(), String(model), baseUrl || null, encryptedApiKey, isEnabled ? 1 : 0, ts),
      this.audit.prepareInsert({
        companyId: this.companyId,
        actorUserId: this.tenant.userId,
        action: "AI_CONFIG_UPSERTED",
        entityType: "ai_configuration",
        entityId: agentKey,
        correlationId,
        metadata: { provider: String(provider).toLowerCase(), model: String(model), isEnabled: Boolean(isEnabled) },
      }),
    ]);
    const saved = await this.db
      .prepare(
        `SELECT company_id, id, agent_key, provider, model, base_url, is_enabled, version, updated_at
         FROM ai_configurations WHERE company_id = ? AND agent_key = ?`,
      )
      .bind(this.companyId, String(agentKey))
      .first();
    return { ...saved, apiKeyConfigured: true, apiKeyMasked: "••••••••" };
  }

  async getTenantUsage() {
    const quota = await this.db
      .prepare(`SELECT company_id, max_chunks, max_daily_ai_calls, max_daily_requests, updated_at FROM tenant_quotas WHERE company_id = ?`)
      .bind(this.companyId)
      .first();
    const counts = await this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM projects WHERE company_id = ?) AS project_count,
           (SELECT COUNT(*) FROM tasks WHERE company_id = ?) AS task_count,
           (SELECT COUNT(*) FROM ai_messages WHERE company_id = ?) AS ai_message_count,
           (SELECT COALESCE(SUM(input_tokens + output_tokens), 0) FROM ai_messages WHERE company_id = ?) AS total_tokens`,
      )
      .bind(this.companyId, this.companyId, this.companyId, this.companyId)
      .first();
    return {
      companyId: this.companyId,
      quota: quota || { company_id: this.companyId, max_chunks: 500, max_daily_ai_calls: 200, max_daily_requests: 5000 },
      usage: counts || { project_count: 0, task_count: 0, ai_message_count: 0, total_tokens: 0 },
    };
  }

  async getAiUsageByKey() {
    const res = await this.db
      .prepare(
        `SELECT c.agent_key, COUNT(m.id) AS message_count,
                COALESCE(SUM(m.input_tokens), 0) AS input_tokens,
                COALESCE(SUM(m.output_tokens), 0) AS output_tokens,
                COALESCE(SUM(m.estimated_cost_microusd), 0) AS estimated_cost_microusd
         FROM ai_conversations c
         LEFT JOIN ai_messages m ON m.company_id = c.company_id AND m.conversation_id = c.id
         WHERE c.company_id = ?
         GROUP BY c.agent_key`,
      )
      .bind(this.companyId)
      .all();
    return res.results || [];
  }

  async listUsersSafe() {
    const res = await this.db
      .prepare(
        `SELECT company_id, id, email, display_name, role, mfa_enabled, version, created_at, updated_at
         FROM users WHERE company_id = ? ORDER BY id ASC`,
      )
      .bind(this.companyId)
      .all();
    return res.results || [];
  }
}
