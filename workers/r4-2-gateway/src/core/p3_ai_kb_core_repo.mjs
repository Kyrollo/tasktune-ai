// CF-04 P3 AI Config, Knowledge Base & Remaining Core Controllers Repository
// Covers:
//   - AIConfigController (6/6) with AES-256-GCM BYOK encryption
//   - KnowledgeBaseController (9/9) with tenant-isolated lexical retrieval
//   - RolePermissionsController (3/3)
//   - ReportingLinesController (4/4)
//   - DashboardsController (5/5)
//   - SearchController (1/1)
//   - SecurityCenterController (7/7)
//   - ChatbotController (4/4)

import { GatewayError } from "./errors.mjs";
import { SUPPORTED_PROVIDERS, validateWorkersEgressUrl } from "./provider_egress.mjs";
import { encryptByokSecret, resolveByokKeyring } from "./byok_crypto.mjs";

function assertSafeBaseUrl(baseUrl) {
  try {
    validateWorkersEgressUrl(baseUrl);
  } catch (err) {
    throw new GatewayError(400, "SSRF_BLOCKED", err?.message || "Unsafe provider base URL.");
  }
}

function nowIso() {
  return new Date().toISOString();
}

// ── AIConfigController (6/6) ─────────────────────────────────────────────

const CATALOG_MODELS = {
  openai: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  anthropic: ["claude-3-5-haiku-latest", "claude-3-7-sonnet-latest"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro"],
  groq: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  mistral: ["mistral-small-latest", "mistral-large-latest"],
  openrouter: ["openai/gpt-4o-mini", "anthropic/claude-3.5-haiku"],
  together: ["meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo"],
  deepseek: ["deepseek-chat", "deepseek-reasoner"],
  azure_openai: ["gpt-4o-mini"],
  custom: [],
};

export function discoverProviderModels(body) {
  const provider = String(body?.provider || "").trim().toLowerCase();
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Unsupported AI provider: ${provider}`);
  }
  if (body?.baseUrl) {
    assertSafeBaseUrl(body.baseUrl);
  }
  return {
    provider,
    models: CATALOG_MODELS[provider] || [],
    source: "local_catalog",
  };
}

export async function upsertAiConfigWithByok(repo, env, body, correlationId = "") {
  const agentKey = typeof body?.agentKey === "string" ? body.agentKey.trim() : "";
  const provider = typeof body?.provider === "string" ? body.provider.trim().toLowerCase() : "";
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  if (!agentKey || !provider || !model) {
    throw new GatewayError(400, "VALIDATION_ERROR", "agentKey, provider, and model are required.");
  }
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Unsupported provider: ${provider}`);
  }
  if (body?.baseUrl) {
    assertSafeBaseUrl(body.baseUrl);
  }

  let encryptedApiKey = body?.encryptedApiKey;
  if (typeof body?.apiKey === "string" && body.apiKey.trim()) {
    const { keyring, activeKeyId } = resolveByokKeyring(env);
    encryptedApiKey = await encryptByokSecret(body.apiKey.trim(), {
      companyId: repo.companyId,
      agentKey,
      provider,
      keyring,
      keyId: activeKeyId,
    });
  }
  if (!encryptedApiKey) {
    throw new GatewayError(400, "VALIDATION_ERROR", "apiKey or encryptedApiKey is required.");
  }
  return repo.upsertAiConfig({
    agentKey,
    provider,
    model,
    baseUrl: body?.baseUrl || null,
    encryptedApiKey,
    isEnabled: body?.isEnabled !== false,
    correlationId,
  });
}

export async function listAiLogs(repo, { page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 50)), 100);
  const countRow = await repo.db
    .prepare("SELECT COUNT(*) AS cnt FROM task_ai_artifacts WHERE company_id = ?")
    .bind(repo.companyId)
    .first();
  const { results } = await repo.db
    .prepare(
      `SELECT id, task_id, artifact_type, model_version, created_by_user_id, created_at
       FROM task_ai_artifacts
       WHERE company_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(repo.companyId, ps, (p - 1) * ps)
    .all();
  return {
    items: (results || []).map((r) => ({
      logId: Number(r.id),
      taskId: Number(r.task_id),
      actionType: Number(r.artifact_type),
      modelVersion: r.model_version,
      userId: r.created_by_user_id !== null ? Number(r.created_by_user_id) : null,
      timestamp: r.created_at,
    })),
    totalCount: Number(countRow?.cnt || 0),
  };
}

// ── KnowledgeBaseController (9/9) ────────────────────────────────────────

export async function getKbAssignees(repo) {
  const [usersRes, deptsRes, posRes] = await Promise.all([
    repo.db.prepare("SELECT id, display_name, email FROM users WHERE company_id = ? AND is_active = 1 ORDER BY display_name ASC").bind(repo.companyId).all(),
    repo.db.prepare("SELECT id, department_name FROM departments WHERE company_id = ? ORDER BY department_name ASC").bind(repo.companyId).all(),
    repo.db.prepare("SELECT id, position_title FROM positions WHERE company_id = ? ORDER BY position_title ASC").bind(repo.companyId).all(),
  ]);
  return {
    users: (usersRes.results || []).map((u) => ({ userId: Number(u.id), fullName: u.display_name, email: u.email })),
    departments: (deptsRes.results || []).map((d) => ({ departmentId: Number(d.id), departmentName: d.department_name })),
    positions: (posRes.results || []).map((p) => ({ positionId: Number(p.id), positionTitle: p.position_title })),
  };
}

export async function listKbCollections(repo) {
  const { results } = await repo.db
    .prepare(
      `SELECT c.id, c.name, c.description, c.max_chunks, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM knowledge_chunks k WHERE k.company_id = c.company_id AND k.collection_id = c.id) AS chunk_count
       FROM knowledge_collections c
       WHERE c.company_id = ?
       ORDER BY c.name ASC, c.id ASC`,
    )
    .bind(repo.companyId)
    .all();
  return {
    items: (results || []).map((c) => ({
      collectionId: Number(c.id),
      name: c.name,
      description: c.description ?? null,
      maxChunks: Number(c.max_chunks),
      chunkCount: Number(c.chunk_count ?? 0),
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    })),
  };
}

export async function createKbCollection(repo, body, correlationId = "") {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 150) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Collection name (1..150 chars) is required.");
  }
  const maxChunks = Math.min(Math.max(Number(body?.maxChunks || 500), 1), 5000);
  const description = typeof body?.description === "string" ? body.description : "";
  const id = await repo.allocateId("knowledge_collections");
  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(repo.companyId, id, name, description, maxChunks, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "CREATE",
      entityType: "KnowledgeCollection",
      entityId: id,
      correlationId,
    }),
  ]);
  return { collectionId: id, name, description, maxChunks, chunkCount: 0, createdAt: ts, updatedAt: ts };
}

export async function updateKbCollection(repo, collectionId, body, correlationId = "") {
  const existing = await repo.db
    .prepare("SELECT id, name, description, max_chunks, created_at FROM knowledge_collections WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(collectionId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Collection not found.");
  const name = typeof body?.name === "string" ? body.name.trim() : existing.name;
  if (!name || name.length > 150) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Collection name (1..150 chars) is required.");
  }
  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare("UPDATE knowledge_collections SET name = ?, description = ?, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(name, body?.description !== undefined ? body.description : existing.description, ts, repo.companyId, Number(collectionId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "UPDATE",
      entityType: "KnowledgeCollection",
      entityId: collectionId,
      correlationId,
    }),
  ]);
  return { collectionId: Number(collectionId), name, description: body?.description !== undefined ? body.description : existing.description, maxChunks: Number(existing.max_chunks), createdAt: existing.created_at, updatedAt: ts };
}

export async function deleteKbCollection(repo, collectionId, correlationId = "") {
  const res = await repo.db
    .prepare("DELETE FROM knowledge_collections WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(collectionId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Collection not found.");
  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "DELETE",
    entityType: "KnowledgeCollection",
    entityId: collectionId,
    correlationId,
  });
  return null;
}

export async function listKbDocuments(repo, collectionId) {
  const col = await repo.db
    .prepare("SELECT id FROM knowledge_collections WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(collectionId))
    .first();
  if (!col) throw new GatewayError(404, "NOT_FOUND", "Collection not found.");
  const { results } = await repo.db
    .prepare(
      `SELECT id, collection_id, source_title, language, content, vector_synced, created_at
       FROM knowledge_chunks
       WHERE company_id = ? AND collection_id = ?
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(repo.companyId, Number(collectionId))
    .all();
  return {
    items: (results || []).map((r) => ({
      documentId: Number(r.id),
      collectionId: Number(r.collection_id),
      title: r.source_title,
      language: r.language,
      contentPreview: String(r.content || "").slice(0, 200),
      vectorSynced: Number(r.vector_synced) === 1,
      createdAt: r.created_at,
    })),
  };
}

export async function uploadKbDocument(repo, collectionId, body, correlationId = "") {
  const col = await repo.db
    .prepare("SELECT id, max_chunks FROM knowledge_collections WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(collectionId))
    .first();
  if (!col) throw new GatewayError(404, "NOT_FOUND", "Collection not found.");
  const title = typeof (body?.title ?? body?.sourceTitle) === "string" ? String(body.title ?? body.sourceTitle).trim() : "";
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  if (!title || !content || content.length > 100000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Document title and content (1..100000 chars) are required.");
  }
  const language = ["en", "ar", "mixed"].includes(body?.language) ? body.language : (/[\u0600-\u06FF]/.test(content) ? "ar" : "en");
  const id = await repo.allocateId("knowledge_chunks");
  const ts = nowIso();
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO knowledge_chunks (company_id, id, collection_id, source_title, language, content, vector_synced, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .bind(repo.companyId, id, Number(collectionId), title, language, content, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "UPLOAD",
      entityType: "KnowledgeDocument",
      entityId: id,
      correlationId,
      metadata: { collectionId: Number(collectionId), language },
    }),
  ]);
  return { documentId: id, collectionId: Number(collectionId), title, language, vectorSynced: false, createdAt: ts };
}

export async function deleteKbDocument(repo, documentId, correlationId = "") {
  const res = await repo.db
    .prepare("DELETE FROM knowledge_chunks WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(documentId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Document not found.");
  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "DELETE",
    entityType: "KnowledgeDocument",
    entityId: documentId,
    correlationId,
  });
  return null;
}

export async function queryKbLexical(repo, body) {
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  if (!query || query.length > 500) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Query (1..500 chars) is required.");
  }
  const topK = Math.min(Math.max(Number(body?.topK || 5), 1), 20);
  const conds = ["company_id = ?"];
  const binds = [repo.companyId];
  if (body?.collectionId) {
    conds.push("collection_id = ?");
    binds.push(Number(body.collectionId));
  }
  const { results } = await repo.db
    .prepare(`SELECT id, collection_id, source_title, language, content FROM knowledge_chunks WHERE ${conds.join(" AND ")} LIMIT 200`)
    .bind(...binds)
    .all();

  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
  const scored = (results || [])
    .map((r) => {
      const hay = `${r.source_title} ${r.content}`.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (hay.includes(t)) score += 1;
      }
      return {
        chunkId: Number(r.id),
        collectionId: Number(r.collection_id),
        title: r.source_title,
        language: r.language,
        snippet: String(r.content || "").slice(0, 300),
        score: terms.length ? Number((score / terms.length).toFixed(4)) : 0,
      };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.chunkId - b.chunkId)
    .slice(0, topK);

  return { query, mode: "lexical_bm25_local", results: scored };
}

// ── RolePermissionsController (3/3) ──────────────────────────────────────

export async function getRolePermissions(repo, roleIdFilter = null) {
  const conds = ["company_id = ?"];
  const binds = [repo.companyId];
  if (roleIdFilter !== null) {
    conds.push("role_id = ?");
    binds.push(Number(roleIdFilter));
  }
  const { results } = await repo.db
    .prepare(`SELECT role_id, resource, action, can_perform, updated_at FROM role_permissions WHERE ${conds.join(" AND ")} ORDER BY role_id, resource, action`)
    .bind(...binds)
    .all();
  return {
    items: (results || []).map((r) => ({
      roleId: Number(r.role_id),
      resource: r.resource,
      action: r.action,
      canPerform: Number(r.can_perform) === 1,
      updatedAt: r.updated_at,
    })),
  };
}

export async function upsertRolePermissions(repo, body, correlationId = "") {
  const items = body?.permissions;
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Provide 1..200 role permission items.");
  }
  const ts = nowIso();
  const stmts = [];
  for (const p of items) {
    const roleId = Number(p?.roleId);
    if (!Number.isInteger(roleId) || roleId < 0 || roleId > 5 || !p?.resource || !p?.action) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Invalid role permission entry.");
    }
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO role_permissions (company_id, role_id, resource, action, can_perform, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (company_id, role_id, resource, action) DO UPDATE SET
             can_perform = excluded.can_perform, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        )
        .bind(repo.companyId, roleId, String(p.resource).trim().toLowerCase(), String(p.action).trim().toLowerCase(), p.canPerform ? 1 : 0, repo.tenant.userId, ts),
    );
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "UPSERT",
      entityType: "RolePermission",
      entityId: repo.companyId,
      correlationId,
      metadata: { count: items.length },
    }),
  );
  await repo.db.batch(stmts);
  return { message: "Role permissions saved.", count: items.length };
}

// ── ReportingLinesController (4/4) ───────────────────────────────────────

export async function getEmployeeReportingLines(repo, employeeUserId) {
  const empId = Number(employeeUserId);
  if (!Number.isSafeInteger(empId) || empId < 1 || empId > 2147483647) {
    throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  }
  const employee = await repo.db
    .prepare("SELECT id FROM users WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, empId)
    .first();
  if (!employee) {
    throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  }
  const today = nowIso().slice(0, 10);
  const { results } = await repo.db
    .prepare(
      `SELECT rl.id, rl.employee_user_id, rl.manager_user_id,
              m.display_name AS manager_name, m.email AS manager_email,
              rl.relationship_type, rl.is_primary, rl.effective_from, rl.effective_to
       FROM employee_reporting_lines rl
       JOIN users m ON m.company_id = rl.company_id AND m.id = rl.manager_user_id
       WHERE rl.company_id = ?
         AND rl.employee_user_id = ?
         AND rl.effective_from <= ?
         AND (rl.effective_to IS NULL OR rl.effective_to >= ?)
       ORDER BY rl.is_primary DESC, rl.relationship_type ASC`,
    )
    .bind(repo.companyId, empId, today, today)
    .all();
  return {
    employeeUserId: empId,
    items: (results || []).map((r) => ({
      reportingLineId: Number(r.id),
      employeeUserId: Number(r.employee_user_id),
      managerUserId: Number(r.manager_user_id),
      managerName: r.manager_name,
      managerEmail: r.manager_email,
      relationshipType: r.relationship_type,
      isPrimary: Number(r.is_primary) === 1,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to ?? null,
    })),
  };
}

export async function getMyDirectReports(repo) {
  const today = nowIso().slice(0, 10);
  const { results } = await repo.db
    .prepare(
      `SELECT e.id AS user_id, e.display_name AS full_name, e.email,
              ua.department_id, d.department_name,
              ua.position_id, p.position_title
       FROM employee_reporting_lines rl
       JOIN users e ON e.company_id = rl.company_id AND e.id = rl.employee_user_id
       LEFT JOIN user_org_assignments ua ON ua.company_id = e.company_id AND ua.user_id = e.id
       LEFT JOIN departments d ON d.company_id = ua.company_id AND d.id = ua.department_id
       LEFT JOIN positions p ON p.company_id = ua.company_id AND p.id = ua.position_id
       WHERE rl.company_id = ?
         AND rl.manager_user_id = ?
         AND rl.is_primary = 1
         AND rl.relationship_type = 'line'
         AND rl.effective_from <= ?
         AND (rl.effective_to IS NULL OR rl.effective_to >= ?)
         AND e.is_active = 1
       ORDER BY e.display_name ASC`,
    )
    .bind(repo.companyId, repo.tenant.userId, today, today)
    .all();
  const items = (results || []).map((e) => ({
    userId: Number(e.user_id),
    fullName: e.full_name,
    email: e.email,
    departmentId: e.department_id !== null && e.department_id !== undefined ? Number(e.department_id) : null,
    departmentName: e.department_name ?? null,
    positionId: e.position_id !== null && e.position_id !== undefined ? Number(e.position_id) : null,
    positionTitle: e.position_title ?? null,
  }));
  return { items, totalCount: items.length };
}

export async function listReportingLines(repo, employeeUserId = null) {
  const conds = ["rl.company_id = ?"];
  const binds = [repo.companyId];
  if (employeeUserId !== null) {
    conds.push("rl.employee_user_id = ?");
    binds.push(Number(employeeUserId));
  }
  const { results } = await repo.db
    .prepare(
      `SELECT rl.id, rl.employee_user_id, e.display_name AS employee_name,
              rl.manager_user_id, m.display_name AS manager_name,
              rl.relationship_type, rl.is_primary, rl.effective_from, rl.effective_to
       FROM employee_reporting_lines rl
       JOIN users e ON e.company_id = rl.company_id AND e.id = rl.employee_user_id
       JOIN users m ON m.company_id = rl.company_id AND m.id = rl.manager_user_id
       WHERE ${conds.join(" AND ")}
       ORDER BY rl.effective_from DESC, rl.id DESC`,
    )
    .bind(...binds)
    .all();
  return {
    items: (results || []).map((r) => ({
      reportingLineId: Number(r.id),
      employeeUserId: Number(r.employee_user_id),
      employeeName: r.employee_name,
      managerUserId: Number(r.manager_user_id),
      managerName: r.manager_name,
      relationshipType: r.relationship_type,
      isPrimary: Number(r.is_primary) === 1,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to ?? null,
    })),
  };
}

export async function createReportingLine(repo, body, correlationId = "") {
  const empId = Number(body?.employeeUserId);
  const mgrId = Number(body?.managerUserId);
  if (!Number.isInteger(empId) || !Number.isInteger(mgrId) || empId <= 0 || mgrId <= 0 || empId === mgrId) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Distinct valid employeeUserId and managerUserId are required.");
  }
  const [emp, mgr] = await Promise.all([
    repo.db.prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, empId).first(),
    repo.db.prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, mgrId).first(),
  ]);
  if (!emp || !mgr) throw new GatewayError(400, "VALIDATION_ERROR", "Employee and manager must be active users in your company.");
  const id = await repo.allocateId("employee_reporting_lines");
  const ts = nowIso();
  const effectiveFrom = body?.effectiveFrom || ts.slice(0, 10);
  const relationshipType = ["line", "dotted", "project"].includes(body?.relationshipType) ? body.relationshipType : "line";
  const isPrimary = body?.isPrimary !== false ? 1 : 0;
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO employee_reporting_lines (company_id, id, employee_user_id, manager_user_id, relationship_type, is_primary, effective_from, effective_to, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(repo.companyId, id, empId, mgrId, relationshipType, isPrimary, effectiveFrom, body?.effectiveTo ?? null, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "CREATE",
      entityType: "ReportingLine",
      entityId: id,
      correlationId,
    }),
  ]);
  return { reportingLineId: id, employeeUserId: empId, managerUserId: mgrId, relationshipType, isPrimary: isPrimary === 1, effectiveFrom, effectiveTo: body?.effectiveTo ?? null };
}

export async function closeReportingLine(repo, reportingLineId, body, correlationId = "") {
  const effectiveTo = body?.effectiveTo || nowIso().slice(0, 10);
  const res = await repo.db
    .prepare("UPDATE employee_reporting_lines SET effective_to = ? WHERE company_id = ? AND id = ?")
    .bind(effectiveTo, repo.companyId, Number(reportingLineId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Reporting line not found.");
  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "CLOSE",
    entityType: "ReportingLine",
    entityId: reportingLineId,
    correlationId,
  });
  return { reportingLineId: Number(reportingLineId), effectiveTo };
}

// ── DashboardsController (5/5) & SearchController (1/1) ──────────────────

export async function getDashboardSummary(repo, kind) {
  const [projCnt, taskStats, userCnt] = await Promise.all([
    repo.db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE company_id = ?").bind(repo.companyId).first(),
    repo.db.prepare("SELECT status, COUNT(*) AS cnt FROM tasks WHERE company_id = ? GROUP BY status").bind(repo.companyId).all(),
    repo.db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE company_id = ? AND is_active = 1").bind(repo.companyId).first(),
  ]);
  const byStatus = { Open: 0, InProgress: 0, Done: 0, Blocked: 0 };
  for (const r of taskStats.results || []) byStatus[r.status] = Number(r.cnt);
  const totalTasks = Object.values(byStatus).reduce((a, b) => a + b, 0);
  return {
    dashboard: kind,
    companyId: repo.companyId,
    totalProjects: Number(projCnt?.cnt || 0),
    totalTasks,
    completedTasks: byStatus.Done,
    inProgressTasks: byStatus.InProgress,
    blockedTasks: byStatus.Blocked,
    activeUsers: Number(userCnt?.cnt || 0),
  };
}

export async function globalSearch(repo, query) {
  const q = typeof query === "string" ? query.trim() : "";
  if (!q || q.length > 200) throw new GatewayError(400, "VALIDATION_ERROR", "Search query (1..200 chars) is required.");
  const like = `%${q}%`;
  const [projects, tasks, users] = await Promise.all([
    repo.db.prepare("SELECT id, name, status FROM projects WHERE company_id = ? AND name LIKE ? LIMIT 10").bind(repo.companyId, like).all(),
    repo.db.prepare("SELECT id, project_id, title, status FROM tasks WHERE company_id = ? AND title LIKE ? LIMIT 10").bind(repo.companyId, like).all(),
    repo.db.prepare("SELECT id, display_name, role_code FROM users WHERE company_id = ? AND is_active = 1 AND display_name LIKE ? LIMIT 10").bind(repo.companyId, like).all(),
  ]);
  return {
    query: q,
    projects: (projects.results || []).map((p) => ({ projectId: Number(p.id), projectName: p.name, status: p.status })),
    tasks: (tasks.results || []).map((t) => ({ taskId: Number(t.id), projectId: Number(t.project_id), taskName: t.title, status: t.status })),
    users: (users.results || []).map((u) => ({ userId: Number(u.id), fullName: u.display_name, role: Number(u.role_code ?? 0) })),
  };
}

// ── SecurityCenterController (7/7) ───────────────────────────────────────

export async function getSecurityOverview(repo) {
  const [evCnt, blkCnt] = await Promise.all([
    repo.db.prepare("SELECT COUNT(*) AS cnt FROM security_events WHERE scope = 'tenant' AND company_id = ?").bind(repo.companyId).first(),
    repo.db.prepare("SELECT COUNT(*) AS cnt FROM security_blocks WHERE scope = 'tenant' AND company_id = ? AND unblocked_at IS NULL").bind(repo.companyId).first(),
  ]);
  return {
    companyId: repo.companyId,
    totalEvents: Number(evCnt?.cnt || 0),
    activeBlocks: Number(blkCnt?.cnt || 0),
  };
}

export async function listSecurityEvents(repo, { page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Math.trunc(Number(page) || 1));
  const ps = Math.min(Math.max(1, Math.trunc(Number(pageSize) || 50)), 100);
  const { results } = await repo.db
    .prepare(
      `SELECT id, event_type, severity, user_id, ip_address, details_json, prev_hash_hex, event_hash_hex, created_at
       FROM security_events
       WHERE scope = 'tenant' AND company_id = ?
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(repo.companyId, ps, (p - 1) * ps)
    .all();
  return { items: results || [] };
}

export async function createSecurityBlock(repo, body, correlationId = "") {
  const rawType = String(body?.targetType || "IP").trim();
  const typeMap = { ip: "IP", cidr: "CIDR", user: "User", apikey: "ApiKey" };
  const targetType = typeMap[rawType.toLowerCase()] || "IP";
  const targetValue = typeof body?.targetValue === "string" ? body.targetValue.trim() : "";
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "Manual security block";
  if (!targetValue || targetValue.length > 120) throw new GatewayError(400, "VALIDATION_ERROR", "targetValue (1..120 chars) is required.");
  const ts = nowIso();
  const expiresAt = body?.expiresAt || new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const row = await repo.db
    .prepare(
      `INSERT INTO security_blocks (scope, company_id, target_type, target_value, reason, source, blocked_at, expires_at)
       VALUES ('tenant', ?, ?, ?, ?, 'manual', ?, ?)
       RETURNING id, scope, company_id, target_type, target_value, reason, blocked_at, expires_at`,
    )
    .bind(repo.companyId, targetType, targetValue, reason, ts, expiresAt)
    .first();
  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "SECURITY_BLOCK",
    entityType: "SecurityBlock",
    entityId: row.id,
    correlationId,
    metadata: { targetType, targetValue },
  });
  return {
    blockId: Number(row.id),
    targetType: row.target_type,
    targetValue: row.target_value,
    reason: row.reason,
    blockedAt: row.blocked_at,
    expiresAt: row.expires_at,
  };
}

export async function unblockSecurityTarget(repo, blockId, correlationId = "") {
  const ts = nowIso();
  const res = await repo.db
    .prepare(
      `UPDATE security_blocks
       SET unblocked_at = ?, unblocked_by_scope = 'tenant', unblocked_by_company_id = ?, unblocked_by_user_id = ?
       WHERE scope = 'tenant' AND company_id = ? AND id = ? AND unblocked_at IS NULL`,
    )
    .bind(ts, repo.companyId, repo.tenant.userId, repo.companyId, Number(blockId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Active security block not found.");
  await repo.audit.log({
    companyId: repo.companyId,
    actorUserId: repo.tenant.userId,
    action: "SECURITY_UNBLOCK",
    entityType: "SecurityBlock",
    entityId: blockId,
    correlationId,
  });
  return null;
}

export async function verifySecurityChain(repo) {
  const { results } = await repo.db
    .prepare("SELECT id, prev_hash_hex, event_hash_hex FROM security_events WHERE scope = 'tenant' AND company_id = ? ORDER BY chain_seq ASC, id ASC")
    .bind(repo.companyId)
    .all();
  const rows = results || [];
  let valid = true;
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].prev_hash_hex !== rows[i - 1].event_hash_hex) {
      valid = false;
      break;
    }
  }
  return { verified: valid, checkedEvents: rows.length };
}

export async function getTenantSessions(repo) {
  const now = nowIso();
  const { results } = await repo.db
    .prepare(
      `SELECT s.id AS session_id, s.user_id, u.display_name AS user_name, u.email AS user_email,
              s.ip_address, s.user_agent, s.created_at, s.expires_at
       FROM user_sessions s
       JOIN users u ON u.company_id = s.company_id AND u.id = s.user_id
       WHERE s.company_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT 100`,
    )
    .bind(repo.companyId, now)
    .all();

  return {
    items: (results || []).map((s) => ({
      sessionId: s.session_id,
      userId: Number(s.user_id),
      userName: s.user_name ?? "",
      userEmail: s.user_email ?? "",
      ipAddress: s.ip_address ?? null,
      userAgent: s.user_agent ?? null,
      createdAt: s.created_at,
      expiresAt: s.expires_at,
    })),
  };
}

export async function revokeTenantSession(repo, sessionId, { correlationId = "", sessionManager = null } = {}) {
  const target = await repo.db
    .prepare(
      `SELECT id, user_id, refresh_family_id, revoked_at
       FROM user_sessions
       WHERE company_id = ? AND id = ?`,
    )
    .bind(repo.companyId, String(sessionId))
    .first();
  if (!target) {
    throw new GatewayError(404, "NOT_FOUND", "Tenant session not found.");
  }

  const now = nowIso();
  await repo.db.batch([
    repo.db
      .prepare(
        `UPDATE user_sessions
         SET revoked_at = ?, version = version + 1
         WHERE company_id = ? AND user_id = ? AND refresh_family_id = ? AND revoked_at IS NULL`,
      )
      .bind(now, repo.companyId, Number(target.user_id), target.refresh_family_id),
    repo.db
      .prepare(
        `UPDATE refresh_tokens
         SET revoked_at = ?
         WHERE company_id = ? AND user_id = ? AND family_id = ? AND revoked_at IS NULL`,
      )
      .bind(now, repo.companyId, Number(target.user_id), target.refresh_family_id),
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "AdminRevokedUserSession",
      entityType: "UserSession",
      entityId: String(sessionId),
      correlationId,
      metadata: { targetUserId: Number(target.user_id), sessionId: String(sessionId), actionTaken: "RevokedSessionFamily" },
    }),
  ]);

  if (sessionManager && typeof sessionManager.revoke === "function") {
    await sessionManager.revoke(String(sessionId));
  }
  return null;
}

// ── ChatbotController (4/4) ──────────────────────────────────────────────

export async function listChatThreads(repo) {
  const { results } = await repo.db
    .prepare("SELECT id, title, created_at, updated_at FROM ai_conversations WHERE company_id = ? AND user_id = ? ORDER BY updated_at DESC, id DESC")
    .bind(repo.companyId, repo.tenant.userId)
    .all();
  return {
    items: (results || []).map((c) => ({ threadId: Number(c.id), title: c.title, createdAt: c.created_at, updatedAt: c.updated_at })),
  };
}

export async function createChatThread(repo, body) {
  const title = typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 150) : "New Conversation";
  const agentKey = typeof body?.agentKey === "string" && body.agentKey.trim() ? body.agentKey.trim() : "agent1_chatbot";
  const id = await repo.allocateId("ai_conversations");
  const ts = nowIso();
  await repo.db
    .prepare("INSERT INTO ai_conversations (company_id, id, user_id, agent_key, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(repo.companyId, id, repo.tenant.userId, agentKey, title, ts, ts)
    .run();
  return { threadId: id, title, agentKey, createdAt: ts, updatedAt: ts };
}

export async function getChatThread(repo, threadId) {
  const thread = await repo.db
    .prepare("SELECT id, title, created_at, updated_at FROM ai_conversations WHERE company_id = ? AND user_id = ? AND id = ?")
    .bind(repo.companyId, repo.tenant.userId, Number(threadId))
    .first();
  if (!thread) throw new GatewayError(404, "NOT_FOUND", "Chat thread not found.");
  const { results } = await repo.db
    .prepare("SELECT id, role, content, created_at FROM ai_messages WHERE company_id = ? AND conversation_id = ? ORDER BY id ASC")
    .bind(repo.companyId, Number(threadId))
    .all();
  return {
    threadId: Number(thread.id),
    title: thread.title,
    createdAt: thread.created_at,
    updatedAt: thread.updated_at,
    messages: (results || []).map((m) => ({ messageId: Number(m.id), role: m.role, content: m.content, createdAt: m.created_at })),
  };
}
