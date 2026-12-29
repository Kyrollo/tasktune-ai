import { GatewayError } from "./errors.mjs";

const departmentProjection = `d.id AS departmentId, d.department_name AS departmentName,
  d.description, d.parent_department_id AS parentDepartmentId,
  d.created_at AS createdAt, d.updated_at AS updatedAt,
  (SELECT count(*) FROM user_org_assignments a JOIN users u
     ON u.company_id=a.company_id AND u.id=a.user_id
     WHERE a.company_id=d.company_id AND a.department_id=d.id AND u.is_active=1) AS usersCount`;
const positionProjection = `d.id AS positionId, d.position_title AS positionTitle,
  d.department_id AS departmentId, d.hierarchy_level AS hierarchyLevel,
  d.responsibilities, d.reports_to_position_id AS reportsToPositionId,
  d.created_at AS createdAt, d.updated_at AS updatedAt,
  COALESCE(dept.department_name, 'Company-Wide') AS departmentName`;

function invalid() {
  throw new GatewayError(400, "VALIDATION_ERROR", "Invalid organization details or reference.");
}

function missing() {
  throw new GatewayError(404, "NOT_FOUND", "Organization record not found.");
}

// The only SQL identifiers used below come from these two fixed projections.
export async function organizationQuery(repo, position, method, id, body) {
  const {db, companyId} = repo;
  const table = position ? "positions" : "departments";
  const parent = position ? "reports_to_position_id" : "parent_department_id";
  if (method === "GET") {
    const projection = position ? positionProjection : departmentProjection;
    const join = position ? "LEFT JOIN departments dept ON dept.company_id=d.company_id AND dept.id=d.department_id" : "";
    const order = position ? "d.hierarchy_level, d.position_title" : "d.department_name";
    const select = `SELECT ${projection} FROM ${table} d ${join} WHERE d.company_id=?`;
    if (id === null) {
      const rows = await db.prepare(`${select} ORDER BY ${order}, d.id`).bind(companyId).all();
      return {items: rows.results};
    }
    const item = await db.prepare(`${select} AND d.id=?`).bind(companyId,id).first();
    if (!item) missing();
    return {...item, companyId};
  }
  try {
    if (method === "DELETE") {
      const result = await db.prepare(`DELETE FROM ${table} WHERE company_id=? AND id=?`).bind(companyId,id).run();
      if (!result.meta.changes) missing();
      return null;
    }
    const name = position ? body?.positionTitle : body?.departmentName;
    const text = position ? body?.responsibilities : body?.description;
    const parentId = (position ? body?.reportsToPositionId : body?.parentDepartmentId) ?? null;
    const departmentId = position ? body?.departmentId ?? null : null;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 150 ||
        (text != null && typeof text !== "string") ||
        (position && !Number.isSafeInteger(body.hierarchyLevel ?? 0))) invalid();
    for (const ref of [parentId, departmentId]) {
      if (ref !== null && (!Number.isSafeInteger(ref) || ref <= 0 || ref > 2147483647)) invalid();
    }
    const fields = position
      ? ["position_title","responsibilities","department_id","hierarchy_level",parent]
      : ["department_name","description",parent];
    const values = [name.trim(),text?.trim() ?? null];
    if (position) values.push(departmentId, Math.min(20, Math.max(1, body.hierarchyLevel ?? 0)));
    values.push(parentId);
    const projection = position
      ? "id AS positionId, position_title AS positionTitle, department_id AS departmentId, hierarchy_level AS hierarchyLevel, reports_to_position_id AS reportsToPositionId"
      : "id AS departmentId, department_name AS departmentName, description, parent_department_id AS parentDepartmentId";
    const now = new Date().toISOString();
    if (method === "POST") {
      const newId = await repo.allocateId(table);
      if (newId === parentId) invalid();
      return await db.prepare(`INSERT INTO ${table}(company_id,id,${fields.join(",")},created_at,updated_at)
        VALUES(?,?,${fields.map(()=>"?").join(",")},?,?) RETURNING ${projection}`)
        .bind(companyId,newId,...values,now,now).first();
    }
    if (id === parentId) invalid();
    // Check the proposed ancestor chain within the write so concurrent reparenting cannot create a cycle.
    const updated = await db.prepare(`WITH RECURSIVE ancestors(id) AS (
        SELECT ? UNION SELECT p.${parent} FROM ${table} p JOIN ancestors a ON a.id=p.id
          WHERE p.company_id=? AND p.${parent} IS NOT NULL
      ) UPDATE ${table} SET ${fields.map(f=>f+"=?").join(",")},updated_at=?,version=version+1
      WHERE company_id=? AND id=? AND NOT EXISTS(SELECT 1 FROM ancestors WHERE ancestors.id=?)
      RETURNING ${projection}`).bind(parentId,companyId,...values,now,companyId,id,id).first();
    if (updated) return updated;
    if (!await db.prepare(`SELECT id FROM ${table} WHERE company_id=? AND id=?`).bind(companyId,id).first()) missing();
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
