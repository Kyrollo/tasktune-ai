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
import { rebuildKnowledgeFts5 } from "./rag/rag_profiles.mjs";

const KB_ROLE_LIST = Object.freeze([
  { roleId: 0, roleName: "Employee" },
  { roleId: 1, roleName: "Supervisor" },
  { roleId: 2, roleName: "Manager" },
  { roleId: 3, roleName: "HR" },
  { roleId: 4, roleName: "CEO" },
  { roleId: 5, roleName: "Admin" },
]);
const KB_ROLE_NAME_TO_ID = Object.freeze({
  Employee: 0, Member: 0, Supervisor: 1, Manager: 2, HR: 3, CEO: 4, Admin: 5,
});

function isKbPrivileged(role) {
  return role === "Admin" || role === "CEO" || role === "HR";
}

function normalizeKbGrants(rawGrants) {
  if (!Array.isArray(rawGrants)) return [];
  const out = [];
  const seen = new Set();
  for (const g of rawGrants) {
    if (!g || typeof g !== "object") continue;
    const rawType = String(g.granteeType ?? g.targetType ?? "").trim().toLowerCase();
    const rawId = g.granteeId ?? g.targetId;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id < 0) continue;
    const permRaw = String(g.permission ?? g.accessLevel ?? "read").trim().toLowerCase();
    const permission = permRaw === "manage" ? "manage" : "read";
    let key = null;
    if (rawType === "user" && id >= 1) key = `u:${id}`;
    else if (rawType === "role" && id >= 0 && id <= 5) key = `r:${id}`;
    else if (rawType === "department" && id >= 1) key = `d:${id}`;
    else if (rawType === "position" && id >= 1) key = `p:${id}`;
    else continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: rawType, id, permission });
  }
  return out;
}

function formatGrantRow(r) {
  let granteeType = "Role";
  let granteeId = 0;
  if (r.user_id !== null && r.user_id !== undefined) { granteeType = "User"; granteeId = Number(r.user_id); }
  else if (r.role_id !== null && r.role_id !== undefined) { granteeType = "Role"; granteeId = Number(r.role_id); }
  else if (r.department_id !== null && r.department_id !== undefined) { granteeType = "Department"; granteeId = Number(r.department_id); }
  else if (r.position_id !== null && r.position_id !== undefined) { granteeType = "Position"; granteeId = Number(r.position_id); }
  return {
    grantId: Number(r.id),
    granteeType,
    granteeId,
    permission: r.permission === "manage" ? "Manage" : "Read",
  };
}

async function tryRebuildFts5(db) {
  try {
    await rebuildKnowledgeFts5(db);
  } catch (err) {
    const msg = String(err?.message || "");
    if (!/no such table.*knowledge_chunks_fts/i.test(msg)) throw err;
  }
}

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
    repo.db.prepare("SELECT id, display_name, email FROM users WHERE company_id = ? AND is_active = 1 ORDER BY display_name ASC LIMIT 500").bind(repo.companyId).all(),
    repo.db.prepare("SELECT id, department_name FROM departments WHERE company_id = ? ORDER BY department_name ASC LIMIT 500").bind(repo.companyId).all(),
    repo.db.prepare("SELECT id, position_title FROM positions WHERE company_id = ? ORDER BY position_title ASC LIMIT 500").bind(repo.companyId).all(),
  ]);
  return {
    users: (usersRes.results || []).map((u) => ({ userId: Number(u.id), fullName: u.display_name, email: u.email })),
    departments: (deptsRes.results || []).map((d) => ({ departmentId: Number(d.id), departmentName: d.department_name })),
    positions: (posRes.results || []).map((p) => ({ positionId: Number(p.id), positionTitle: p.position_title })),
    roles: KB_ROLE_LIST.map((r) => ({ ...r })),
  };
}

async function _getUserOrgIds(repo) {
  const res = await repo.db
    .prepare("SELECT department_id, position_id FROM user_org_assignments WHERE company_id = ? AND user_id = ? LIMIT 100")
    .bind(repo.companyId, repo.tenant.userId)
    .all();
  const deptIds = new Set();
  const posIds = new Set();
  for (const r of res.results || []) {
    if (r.department_id !== null && r.department_id !== undefined) deptIds.add(Number(r.department_id));
    if (r.position_id !== null && r.position_id !== undefined) posIds.add(Number(r.position_id));
  }
  return { deptIds, posIds };
}

function _grantMatchesUser(grantRow, userId, roleId, deptIds, posIds) {
  if (grantRow.user_id !== null && grantRow.user_id !== undefined && Number(grantRow.user_id) === userId) return true;
  if (grantRow.role_id !== null && grantRow.role_id !== undefined && Number(grantRow.role_id) === roleId) return true;
  if (grantRow.department_id !== null && grantRow.department_id !== undefined && deptIds.has(Number(grantRow.department_id))) return true;
  if (grantRow.position_id !== null && grantRow.position_id !== undefined && posIds.has(Number(grantRow.position_id))) return true;
  return false;
}

export async function listKbCollections(repo) {
  const privileged = isKbPrivileged(repo.tenant.role);
  const [{ results }, grantsRes, org] = await Promise.all([
    repo.db
      .prepare(
        `SELECT c.id, c.name, c.description, c.max_chunks, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM knowledge_chunks k WHERE k.company_id = c.company_id AND k.collection_id = c.id) AS chunk_count,
                (SELECT COALESCE(SUM(LENGTH(k.content)), 0) FROM knowledge_chunks k WHERE k.company_id = c.company_id AND k.collection_id = c.id) AS total_bytes
         FROM knowledge_collections c
         WHERE c.company_id = ?
         ORDER BY c.name ASC, c.id ASC`,
      )
      .bind(repo.companyId)
      .all(),
    repo.db
      .prepare(
        `SELECT id, collection_id, user_id, role_id, department_id, position_id, permission
         FROM knowledge_access_grants
         WHERE company_id = ?`,
      )
      .bind(repo.companyId)
      .all(),
    privileged ? Promise.resolve({ deptIds: new Set(), posIds: new Set() }) : _getUserOrgIds(repo),
  ]);

  const roleId = KB_ROLE_NAME_TO_ID[repo.tenant.role] ?? 0;
  const userId = Number(repo.tenant.userId);
  const grantsByCol = new Map();
  for (const g of grantsRes.results || []) {
    const cid = Number(g.collection_id);
    if (!grantsByCol.has(cid)) grantsByCol.set(cid, []);
    grantsByCol.get(cid).push(g);
  }

  const items = [];
  for (const c of results || []) {
    const colId = Number(c.id);
    const colGrants = grantsByCol.get(colId) || [];
    let canManage = privileged;
    if (!privileged) {
      const matched = colGrants.filter((g) => _grantMatchesUser(g, userId, roleId, org.deptIds, org.posIds));
      if (matched.length === 0) continue;
      canManage = matched.some((g) => g.permission === "manage");
    }
    const chunkCount = Number(c.chunk_count ?? 0);
    items.push({
      collectionId: colId,
      name: c.name,
      description: c.description ?? null,
      maxChunks: Number(c.max_chunks),
      documentCount: chunkCount,
      chunkCount,
      totalBytes: Number(c.total_bytes ?? 0),
      canManage,
      grants: privileged ? colGrants.map(formatGrantRow) : [],
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    });
  }

  return { canCreate: privileged, items };
}

async function _buildGrantInsertStmts(repo, collectionId, grants, ts) {
  const stmts = [];
  for (const g of grants) {
    const gid = await repo.allocateId("knowledge_access_grants");
    stmts.push(
      repo.db
        .prepare(
          `INSERT INTO knowledge_access_grants
             (company_id, id, collection_id, user_id, role_id, department_id, position_id, permission, granted_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          repo.companyId,
          gid,
          Number(collectionId),
          g.type === "user" ? g.id : null,
          g.type === "role" ? g.id : null,
          g.type === "department" ? g.id : null,
          g.type === "position" ? g.id : null,
          g.permission,
          repo.tenant.userId,
          ts,
        ),
    );
  }
  return stmts;
}

export async function createKbCollection(repo, body, correlationId = "") {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 150) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Collection name (1..150 chars) is required.");
  }
  const maxChunks = Math.min(Math.max(Number(body?.maxChunks || 500), 1), 5000);
  const description = typeof body?.description === "string" ? body.description : "";
  const grants = normalizeKbGrants(body?.grants);
  const id = await repo.allocateId("knowledge_collections");
  const ts = nowIso();
  const grantStmts = await _buildGrantInsertStmts(repo, id, grants, ts);
  await repo.db.batch([
    repo.db
      .prepare(
        `INSERT INTO knowledge_collections (company_id, id, name, description, max_chunks, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(repo.companyId, id, name, description, maxChunks, ts, ts),
    ...grantStmts,
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "CREATE",
      entityType: "KnowledgeCollection",
      entityId: id,
      correlationId,
    }),
  ]);
  return {
    collectionId: id,
    name,
    description,
    maxChunks,
    documentCount: 0,
    chunkCount: 0,
    totalBytes: 0,
    canManage: true,
    grants: grants.map((g) => ({
      granteeType: g.type.charAt(0).toUpperCase() + g.type.slice(1),
      granteeId: g.id,
      permission: g.permission === "manage" ? "Manage" : "Read",
    })),
    createdAt: ts,
    updatedAt: ts,
  };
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
  const stmts = [
    repo.db
      .prepare("UPDATE knowledge_collections SET name = ?, description = ?, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(name, body?.description !== undefined ? body.description : existing.description, ts, repo.companyId, Number(collectionId)),
  ];
  if (Array.isArray(body?.grants)) {
    const grants = normalizeKbGrants(body.grants);
    stmts.push(
      repo.db
        .prepare("DELETE FROM knowledge_access_grants WHERE company_id = ? AND collection_id = ?")
        .bind(repo.companyId, Number(collectionId)),
    );
    stmts.push(...(await _buildGrantInsertStmts(repo, Number(collectionId), grants, ts)));
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId,
      actorUserId: repo.tenant.userId,
      action: "UPDATE",
      entityType: "KnowledgeCollection",
      entityId: collectionId,
      correlationId,
    }),
  );
  await repo.db.batch(stmts);
  return { collectionId: Number(collectionId), name, description: body?.description !== undefined ? body.description : existing.description, maxChunks: Number(existing.max_chunks), createdAt: existing.created_at, updatedAt: ts };
}

export async function deleteKbCollection(repo, collectionId, correlationId = "") {
  const res = await repo.db
    .prepare("DELETE FROM knowledge_collections WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(collectionId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Collection not found.");
  await tryRebuildFts5(repo.db);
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
  if (!isKbPrivileged(repo.tenant.role)) {
    const [grantsRes, org] = await Promise.all([
      repo.db
        .prepare("SELECT user_id, role_id, department_id, position_id FROM knowledge_access_grants WHERE company_id = ? AND collection_id = ?")
        .bind(repo.companyId, Number(collectionId))
        .all(),
      _getUserOrgIds(repo),
    ]);
    const roleId = KB_ROLE_NAME_TO_ID[repo.tenant.role] ?? 0;
    const allowed = (grantsRes.results || []).some((g) => _grantMatchesUser(g, Number(repo.tenant.userId), roleId, org.deptIds, org.posIds));
    if (!allowed) throw new GatewayError(404, "NOT_FOUND", "Collection not found.");
  }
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
    items: (results || []).map((r) => {
      const text = String(r.content || "");
      return {
        documentId: Number(r.id),
        collectionId: Number(r.collection_id),
        title: r.source_title,
        fileName: r.source_title,
        sizeBytes: new TextEncoder().encode(text).byteLength,
        pageCount: 1,
        chunkCount: 1,
        embeddingModel: "d1_fts5_lexical",
        status: "Ready",
        language: r.language,
        contentPreview: text.slice(0, 200),
        vectorSynced: Number(r.vector_synced) === 1,
        createdAt: r.created_at,
      };
    }),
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
  const sizeBytes = Number.isFinite(Number(body?.sizeBytes)) ? Number(body.sizeBytes) : new TextEncoder().encode(content).byteLength;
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
      metadata: { collectionId: Number(collectionId), language, sizeBytes },
    }),
  ]);
  await tryRebuildFts5(repo.db);
  return {
    documentId: id,
    collectionId: Number(collectionId),
    title,
    fileName: title,
    sizeBytes,
    pageCount: 1,
    chunkCount: 1,
    embeddingModel: "d1_fts5_lexical",
    status: "Ready",
    language,
    vectorSynced: false,
    createdAt: ts,
  };
}

export async function deleteKbDocument(repo, documentId, correlationId = "") {
  const res = await repo.db
    .prepare("DELETE FROM knowledge_chunks WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(documentId))
    .run();
  if (!res?.meta?.changes) throw new GatewayError(404, "NOT_FOUND", "Document not found.");
  await tryRebuildFts5(repo.db);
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
  const today = nowIso().slice(0, 10);
  const [projStats, taskStats, userStats, overdueRow] = await Promise.all([
    repo.db.prepare("SELECT status, COUNT(*) AS cnt FROM projects WHERE company_id = ? GROUP BY status").bind(repo.companyId).all(),
    repo.db.prepare("SELECT status, COUNT(*) AS cnt FROM tasks WHERE company_id = ? GROUP BY status").bind(repo.companyId).all(),
    repo.db.prepare("SELECT is_active, COUNT(*) AS cnt FROM users WHERE company_id = ? GROUP BY is_active").bind(repo.companyId).all(),
    repo.db.prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE company_id = ? AND status != 'Done' AND due_date IS NOT NULL AND due_date < ?").bind(repo.companyId, today).first(),
  ]);
  const projByStatus = { Active: 0, Completed: 0, Archived: 0 };
  for (const r of projStats.results || []) projByStatus[r.status] = Number(r.cnt);
  const totalProjects = Object.values(projByStatus).reduce((a, b) => a + b, 0);

  const byStatus = { Open: 0, InProgress: 0, Done: 0, Blocked: 0 };
  for (const r of taskStats.results || []) byStatus[r.status] = Number(r.cnt);
  const totalTasks = Object.values(byStatus).reduce((a, b) => a + b, 0);

  let activeUsers = 0;
  let inactiveUsers = 0;
  for (const r of userStats.results || []) {
    if (Number(r.is_active) === 1) activeUsers = Number(r.cnt);
    else inactiveUsers += Number(r.cnt);
  }
  const base = {
    dashboard: kind,
    companyId: repo.companyId,
    totalProjects,
    activeProjects: projByStatus.Active,
    completedProjects: projByStatus.Completed,
    totalTasks,
    completedTasks: byStatus.Done,
    inProgressTasks: byStatus.InProgress,
    blockedTasks: byStatus.Blocked,
    overdueTasks: Number(overdueRow?.cnt || 0),
    activeUsers,
    totalUsers: activeUsers + inactiveUsers,
  };

  if (kind === "employee") {
    const scope = repo.taskScope();
    const scopedRes = await repo.db
      .prepare(
        `SELECT status, due_date FROM tasks WHERE company_id = ? AND ${scope.sql}`,
      )
      .bind(repo.companyId, ...scope.binds)
      .all();
    const s = { Open: 0, InProgress: 0, Done: 0, Blocked: 0 };
    let overdue = 0;
    for (const r of scopedRes.results || []) {
      s[r.status] = (s[r.status] || 0) + 1;
      if (r.status !== "Done" && r.due_date && String(r.due_date).slice(0, 10) < today) overdue += 1;
    }
    return {
      ...base,
      totalTasks: s.Open + s.InProgress + s.Done + s.Blocked,
      activeTasks: s.InProgress,
      completedTasks: s.Done,
      inReviewTasks: s.Blocked,
      overdueTasks: overdue,
      taskStatusDistribution: [
        { name: "Not Started", value: s.Open },
        { name: "In Progress", value: s.InProgress },
        { name: "In Review", value: s.Blocked },
        { name: "Completed", value: s.Done },
      ],
      completionTrend: [],
    };
  }

  if (kind === "supervisor") {
    const scope = repo.taskScope();
    const [scopedStats, teamRow] = await Promise.all([
      repo.db
        .prepare(
          `SELECT status, review_status, due_date, assignee_user_id FROM tasks WHERE company_id = ? AND ${scope.sql}`,
        )
        .bind(repo.companyId, ...scope.binds)
        .all(),
      repo.db
        .prepare(
          `SELECT COUNT(DISTINCT b.user_id) AS cnt FROM user_org_assignments a
           JOIN user_org_assignments b ON a.company_id = b.company_id AND a.department_id = b.department_id
           WHERE a.company_id = ? AND a.user_id = ?`,
        )
        .bind(repo.companyId, repo.tenant.userId)
        .first(),
    ]);
    const rows = scopedStats.results || [];
    let pendingReviews = 0;
    let overdue = 0;
    const assignees = new Set();
    for (const r of rows) {
      if (r.status === "Blocked" || r.review_status === "PendingReview") pendingReviews += 1;
      if (r.status !== "Done" && r.due_date && String(r.due_date).slice(0, 10) < today) overdue += 1;
      if (r.assignee_user_id) assignees.add(Number(r.assignee_user_id));
    }
    return {
      ...base,
      totalTeamTasks: rows.length,
      pendingReviews,
      teamMembers: Math.max(Number(teamRow?.cnt || 0), assignees.size),
      overdueTasks: overdue,
      weeklyWorkload: [],
    };
  }

  if (kind === "hr") {
    const [evalAvgRow, deptRes, lowRes] = await Promise.all([
      repo.db.prepare("SELECT AVG(overall_score) AS avg_score FROM task_evaluations WHERE company_id = ?").bind(repo.companyId).first(),
      repo.db
        .prepare(
          `SELECT d.department_name AS name, COUNT(DISTINCT oa.user_id) AS value
           FROM departments d
           LEFT JOIN user_org_assignments oa ON oa.company_id = d.company_id AND oa.department_id = d.id
           WHERE d.company_id = ?
           GROUP BY d.id, d.department_name
           ORDER BY d.department_name ASC`,
        )
        .bind(repo.companyId)
        .all(),
      repo.db
        .prepare(
          `SELECT e.evaluated_user_id AS userId, COALESCE(u.display_name, '') AS fullName,
                  ROUND(AVG(e.overall_score), 1) AS overallScore
           FROM task_evaluations e
           LEFT JOIN users u ON u.company_id = e.company_id AND u.id = e.evaluated_user_id
           WHERE e.company_id = ?
           GROUP BY e.evaluated_user_id, u.display_name
           HAVING AVG(e.overall_score) < 60
           ORDER BY overallScore ASC
           LIMIT 20`,
        )
        .bind(repo.companyId)
        .all(),
    ]);
    return {
      ...base,
      totalEmployees: activeUsers,
      inactiveEmployees: inactiveUsers,
      averageScore: evalAvgRow?.avg_score !== null && evalAvgRow?.avg_score !== undefined ? Math.round(Number(evalAvgRow.avg_score) * 10) / 10 : 0,
      departmentEngagement: (deptRes.results || []).map((d) => ({ name: d.name, engagement: Number(d.value), count: Number(d.value) })),
      engagementHeatmap: [],
      lowPerformersList: (lowRes.results || []).map((r) => ({ userId: Number(r.userId), fullName: r.fullName, overallScore: Number(r.overallScore) })),
    };
  }

  // executive / admin
  const [deptPerfRes, topRes] = await Promise.all([
    repo.db
      .prepare(
        `SELECT d.department_name AS name,
                ROUND(COALESCE(AVG(e.overall_score), 0), 1) AS score
         FROM departments d
         LEFT JOIN user_org_assignments oa ON oa.company_id = d.company_id AND oa.department_id = d.id
         LEFT JOIN task_evaluations e ON e.company_id = d.company_id AND e.evaluated_user_id = oa.user_id
         WHERE d.company_id = ?
         GROUP BY d.id, d.department_name
         ORDER BY d.department_name ASC`,
      )
      .bind(repo.companyId)
      .all(),
    repo.db
      .prepare(
        `SELECT e.evaluated_user_id AS userId, COALESCE(u.display_name, '') AS fullName,
                COALESCE(u.role_code, 0) AS role,
                COALESCE(d.department_name, 'Unassigned') AS department,
                ROUND(AVG(e.overall_score), 1) AS overallScore
         FROM task_evaluations e
         LEFT JOIN users u ON u.company_id = e.company_id AND u.id = e.evaluated_user_id
         LEFT JOIN user_org_assignments oa ON oa.company_id = e.company_id AND oa.user_id = e.evaluated_user_id
         LEFT JOIN departments d ON d.company_id = oa.company_id AND d.id = oa.department_id
         WHERE e.company_id = ?
         GROUP BY e.evaluated_user_id, u.display_name, u.role_code, d.department_name
         ORDER BY overallScore DESC
         LIMIT 5`,
      )
      .bind(repo.companyId)
      .all(),
  ]);

  const overdueCount = Number(overdueRow?.cnt || 0);
  return {
    ...base,
    departments: (deptPerfRes.results || []).map((d) => ({ name: d.name, score: Number(d.score || 0) })),
    topPerformers: (topRes.results || []).map((r) => ({
      userId: Number(r.userId),
      fullName: r.fullName,
      department: r.department,
      role: Number(r.role ?? 0),
      overallScore: Number(r.overallScore ?? 0),
    })),
    performanceTrend: [],
    riskAlerts: overdueCount > 0 ? [{ type: "overdue", message: `${overdueCount} overdue task${overdueCount !== 1 ? "s" : ""}`, detail: "Tasks past deadline" }] : [],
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
