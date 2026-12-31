import { GatewayError } from "./errors.mjs";

// Static SQL statements only — ZERO dynamic table or column interpolation.
const SQL = Object.freeze({
  deptList: `SELECT d.id AS departmentId, d.department_name AS departmentName,
    d.description, d.parent_department_id AS parentDepartmentId,
    d.created_at AS createdAt, d.updated_at AS updatedAt,
    (SELECT count(*) FROM user_org_assignments a JOIN users u
       ON u.company_id=a.company_id AND u.id=a.user_id
       WHERE a.company_id=d.company_id AND a.department_id=d.id AND u.is_active=1) AS usersCount
    FROM departments d WHERE d.company_id=? ORDER BY d.department_name, d.id LIMIT 500`,
  deptGet: `SELECT d.id AS departmentId, d.department_name AS departmentName,
    d.description, d.parent_department_id AS parentDepartmentId,
    d.created_at AS createdAt, d.updated_at AS updatedAt,
    (SELECT count(*) FROM user_org_assignments a JOIN users u
       ON u.company_id=a.company_id AND u.id=a.user_id
       WHERE a.company_id=d.company_id AND a.department_id=d.id AND u.is_active=1) AS usersCount
    FROM departments d WHERE d.company_id=? AND d.id=?`,
  deptDelete: `DELETE FROM departments WHERE company_id=? AND id=?`,
  deptInsert: `INSERT INTO departments(company_id,id,department_name,description,parent_department_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?)
    RETURNING id AS departmentId, department_name AS departmentName, description, parent_department_id AS parentDepartmentId`,
  deptUpdate: `WITH RECURSIVE ancestors(id) AS (
      SELECT ? UNION SELECT p.parent_department_id FROM departments p JOIN ancestors a ON a.id=p.id
        WHERE p.company_id=? AND p.parent_department_id IS NOT NULL
    ) UPDATE departments SET department_name=?,description=?,parent_department_id=?,updated_at=?,version=version+1
    WHERE company_id=? AND id=? AND NOT EXISTS(SELECT 1 FROM ancestors WHERE ancestors.id=?)
    RETURNING id AS departmentId, department_name AS departmentName, description, parent_department_id AS parentDepartmentId`,
  deptExists: `SELECT id FROM departments WHERE company_id=? AND id=?`,

  posList: `SELECT d.id AS positionId, d.position_title AS positionTitle,
    d.department_id AS departmentId, d.hierarchy_level AS hierarchyLevel,
    d.responsibilities, d.reports_to_position_id AS reportsToPositionId,
    d.created_at AS createdAt, d.updated_at AS updatedAt,
    COALESCE(dept.department_name, 'Company-Wide') AS departmentName
    FROM positions d LEFT JOIN departments dept ON dept.company_id=d.company_id AND dept.id=d.department_id
    WHERE d.company_id=? ORDER BY d.hierarchy_level, d.position_title, d.id LIMIT 500`,
  posGet: `SELECT d.id AS positionId, d.position_title AS positionTitle,
    d.department_id AS departmentId, d.hierarchy_level AS hierarchyLevel,
    d.responsibilities, d.reports_to_position_id AS reportsToPositionId,
    d.created_at AS createdAt, d.updated_at AS updatedAt,
    COALESCE(dept.department_name, 'Company-Wide') AS departmentName
    FROM positions d LEFT JOIN departments dept ON dept.company_id=d.company_id AND dept.id=d.department_id
    WHERE d.company_id=? AND d.id=?`,
  posDelete: `DELETE FROM positions WHERE company_id=? AND id=?`,
  posInsert: `INSERT INTO positions(company_id,id,position_title,responsibilities,department_id,hierarchy_level,reports_to_position_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)
    RETURNING id AS positionId, position_title AS positionTitle, department_id AS departmentId, hierarchy_level AS hierarchyLevel, reports_to_position_id AS reportsToPositionId`,
  posUpdate: `WITH RECURSIVE ancestors(id) AS (
      SELECT ? UNION SELECT p.reports_to_position_id FROM positions p JOIN ancestors a ON a.id=p.id
        WHERE p.company_id=? AND p.reports_to_position_id IS NOT NULL
    ) UPDATE positions SET position_title=?,responsibilities=?,department_id=?,hierarchy_level=?,reports_to_position_id=?,updated_at=?,version=version+1
    WHERE company_id=? AND id=? AND NOT EXISTS(SELECT 1 FROM ancestors WHERE ancestors.id=?)
    RETURNING id AS positionId, position_title AS positionTitle, department_id AS departmentId, hierarchy_level AS hierarchyLevel, reports_to_position_id AS reportsToPositionId`,
  posExists: `SELECT id FROM positions WHERE company_id=? AND id=?`,
});

function invalid() {
  throw new GatewayError(400, "VALIDATION_ERROR", "Invalid organization details or reference.");
}

function missing() {
  throw new GatewayError(404, "NOT_FOUND", "Organization record not found.");
}

export async function organizationQuery(repo, position, method, id, body) {
  const { db, companyId } = repo;
  const tableName = position ? "positions" : "departments";
  if (method === "GET") {
    if (id === null) {
      const rows = await db.prepare(position ? SQL.posList : SQL.deptList).bind(companyId).all();
      return { items: rows.results };
    }
    const item = await db.prepare(position ? SQL.posGet : SQL.deptGet).bind(companyId, id).first();
    if (!item) missing();
    return { ...item, companyId };
  }
  try {
    if (method === "DELETE") {
      const result = await db.prepare(position ? SQL.posDelete : SQL.deptDelete).bind(companyId, id).run();
      if (!result.meta.changes) missing();
      return null;
    }
    const name = position ? body?.positionTitle : body?.departmentName;
    const text = position ? body?.responsibilities : body?.description;
    const parentId = (position ? body?.reportsToPositionId : body?.parentDepartmentId) ?? null;
    const departmentId = position ? body?.departmentId ?? null : null;
    if (
      typeof name !== "string" || !name.trim() || name.trim().length > 150 ||
      (text != null && typeof text !== "string") ||
      (position && !Number.isSafeInteger(body.hierarchyLevel ?? 0))
    ) invalid();
    for (const ref of [parentId, departmentId]) {
      if (ref !== null && (!Number.isSafeInteger(ref) || ref <= 0 || ref > 2147483647)) invalid();
    }
    const now = new Date().toISOString();
    const trimmedName = name.trim();
    const trimmedText = text?.trim() ?? null;
    const level = position ? Math.min(20, Math.max(1, body.hierarchyLevel ?? 0)) : 0;

    if (method === "POST") {
      const newId = await repo.allocateId(tableName);
      if (newId === parentId) invalid();
      if (position) {
        return await db.prepare(SQL.posInsert).bind(companyId, newId, trimmedName, trimmedText, departmentId, level, parentId, now, now).first();
      }
      return await db.prepare(SQL.deptInsert).bind(companyId, newId, trimmedName, trimmedText, parentId, now, now).first();
    }
    if (id === parentId) invalid();
    const updated = position
      ? await db.prepare(SQL.posUpdate).bind(parentId, companyId, trimmedName, trimmedText, departmentId, level, parentId, now, companyId, id, id).first()
      : await db.prepare(SQL.deptUpdate).bind(parentId, companyId, trimmedName, trimmedText, parentId, now, companyId, id, id).first();
    if (updated) return updated;
    if (!(await db.prepare(position ? SQL.posExists : SQL.deptExists).bind(companyId, id).first())) missing();
    throw new GatewayError(409, "HIERARCHY_CYCLE", "Circular reporting relationship.");
  } catch (error) {
    if (/FOREIGN KEY constraint failed/i.test(error.message)) {
      if (method !== "DELETE") invalid();
      throw new GatewayError(409, "IN_USE", "Reassign dependent records before deleting.");
    }
    if (/UNIQUE constraint failed: departments.company_id, departments.department_name/i.test(error.message)) {
      throw new GatewayError(409, "DUPLICATE_NAME", "Department name already exists.");
    }
    throw error;
  }
}
