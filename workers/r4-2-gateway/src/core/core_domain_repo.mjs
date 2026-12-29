// CF-03 Core Domain Helpers: OrgChart (Slice A) & TaskDependencies (Slice C)
// Pure D1-binding safe SQL: zero node:* imports, zero BEGIN/COMMIT/ROLLBACK.
// All atomic multi-table writes use env.DB.batch([...]).
import { GatewayError } from "./errors.mjs";

const ROLE_NAMES = {
  0: "Employee",
  1: "Supervisor",
  2: "Manager",
  3: "HR",
  4: "CEO",
  5: "Admin",
};

const EMAIL_VISIBLE_ROLES = new Set(["HR", "CEO", "Admin", "Manager"]);

const DEP_CODE_TO_TYPE = {
  0: "finish_to_start",
  1: "start_to_start",
  2: "finish_to_finish",
  3: "start_to_finish",
};

function normalizeRoleNumber(roleValue) {
  if (Number.isInteger(roleValue) && roleValue >= 0 && roleValue <= 5) return roleValue;
  const idx = Object.values(ROLE_NAMES).indexOf(String(roleValue ?? ""));
  return idx >= 0 ? idx : 0;
}

export async function getOrgChart(repo) {
  const { db, companyId, tenant } = repo;
  const canViewEmails = EMAIL_VISIBLE_ROLES.has(tenant.role);
  const today = new Date().toISOString().slice(0, 10);

  const companyRow = await db
    .prepare("SELECT id AS companyId, name AS companyName FROM companies WHERE id = ?")
    .bind(companyId)
    .first();

  const userRows = (await db
    .prepare(`SELECT u.id AS userId, u.email, u.display_name AS fullName,
        COALESCE(u.role_code, u.role) AS role,
        a.department_id AS departmentId, a.position_id AS positionId,
        d.department_name AS departmentName, p.position_title AS positionTitle
      FROM users u
      LEFT JOIN user_org_assignments a ON a.company_id = u.company_id AND a.user_id = u.id
      LEFT JOIN departments d ON d.company_id = u.company_id AND d.id = a.department_id
      LEFT JOIN positions p ON p.company_id = u.company_id AND p.id = a.position_id
      WHERE u.company_id = ? AND u.is_active = 1
      ORDER BY u.display_name, u.id`)
    .bind(companyId)
    .all()).results ?? [];

  const visibleUserIds = new Set(userRows.map((u) => u.userId));
  const userNameById = new Map(userRows.map((u) => [u.userId, u.fullName ?? ""]));

  const lineRows = (await db
    .prepare(`SELECT employee_user_id AS employeeUserId, manager_user_id AS managerUserId
      FROM employee_reporting_lines
      WHERE company_id = ? AND is_primary = 1 AND relationship_type = 'line'
        AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
      ORDER BY id`)
    .bind(companyId, today, today)
    .all()).results ?? [];

  const managerByEmployee = new Map();
  for (const row of lineRows) {
    if (visibleUserIds.has(row.employeeUserId) && visibleUserIds.has(row.managerUserId) && !managerByEmployee.has(row.employeeUserId)) {
      managerByEmployee.set(row.employeeUserId, row.managerUserId);
    }
  }

  const users = userRows.map((u) => {
    const roleNum = normalizeRoleNumber(u.role);
    const managerUserId = managerByEmployee.get(u.userId) ?? null;
    return {
      userId: u.userId,
      fullName: u.fullName ?? "",
      email: canViewEmails ? u.email : null,
      departmentId: u.departmentId ?? null,
      departmentName: u.departmentName ?? null,
      positionId: u.positionId ?? null,
      position: u.positionTitle ?? null,
      role: roleNum,
      roleName: ROLE_NAMES[roleNum] ?? "Employee",
      managerUserId,
      managerName: managerUserId !== null ? (userNameById.get(managerUserId) ?? null) : null,
    };
  });

  const ceoUser = users.find((u) => u.role === 4) ?? null;
  const ceo = ceoUser ? {
    userId: ceoUser.userId,
    fullName: ceoUser.fullName,
    email: ceoUser.email,
    position: ceoUser.position ?? "CEO",
    role: ceoUser.role,
    roleName: ceoUser.roleName,
    departmentName: ceoUser.departmentName ?? "Executive",
  } : null;

  const visibleDeptIds = new Set(users.filter((u) => u.departmentId !== null).map((u) => u.departmentId));
  const deptRows = (await db
    .prepare(`SELECT id AS departmentId, department_name AS departmentName, description,
        parent_department_id AS parentDepartmentId
      FROM departments WHERE company_id = ? ORDER BY department_name, id`)
    .bind(companyId)
    .all()).results ?? [];

  const posRows = (await db
    .prepare(`SELECT id AS positionId, department_id AS departmentId, position_title AS positionTitle
      FROM positions WHERE company_id = ? ORDER BY position_title, id`)
    .bind(companyId)
    .all()).results ?? [];

  const departments = deptRows
    .filter((d) => visibleDeptIds.has(d.departmentId))
    .map((d) => {
      const members = users
        .filter((u) => u.departmentId === d.departmentId)
        .sort((a, b) => (b.role - a.role) || a.fullName.localeCompare(b.fullName));
      const positions = posRows
        .filter((p) => p.departmentId === d.departmentId)
        .map((p) => ({
          positionId: p.positionId,
          positionTitle: p.positionTitle,
          users: members
            .filter((u) => u.positionId === p.positionId)
            .map((u) => ({
              userId: u.userId,
              fullName: u.fullName,
              email: u.email,
              position: p.positionTitle,
              role: u.role,
              roleName: u.roleName,
              managerUserId: u.managerUserId,
              managerName: u.managerName,
            })),
        }));
      return {
        departmentId: d.departmentId,
        departmentName: d.departmentName,
        description: d.description ?? null,
        parentDepartmentId: d.parentDepartmentId ?? null,
        employeeCount: members.length,
        members,
        positions,
      };
    });

  return { company: companyRow, ceo, departments };
}

export async function listTaskDependencies(repo, taskId) {
  const { db, companyId } = repo;
  const task = await repo.getTask(taskId);
  if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");

  const prerequisites = (await db
    .prepare(`SELECT m.dependency_id AS dependencyId, d.task_id AS taskId,
        d.depends_on_task_id AS dependsOnTaskId, m.dependency_type_code AS dependencyType,
        t.title AS dependsOnTaskName, t.status AS dependsOnStatus, d.created_at AS createdAt
      FROM task_dependencies d
      JOIN task_dependency_ids m
        ON m.company_id = d.company_id AND m.task_id = d.task_id AND m.depends_on_task_id = d.depends_on_task_id
      JOIN tasks t ON t.company_id = d.company_id AND t.id = d.depends_on_task_id
      WHERE d.company_id = ? AND d.task_id = ?
      ORDER BY m.dependency_id`)
    .bind(companyId, taskId)
    .all()).results ?? [];

  const dependents = (await db
    .prepare(`SELECT m.dependency_id AS dependencyId, d.task_id AS taskId,
        t.title AS blockedTaskName, t.status AS blockedTaskStatus,
        m.dependency_type_code AS dependencyType, d.created_at AS createdAt
      FROM task_dependencies d
      JOIN task_dependency_ids m
        ON m.company_id = d.company_id AND m.task_id = d.task_id AND m.depends_on_task_id = d.depends_on_task_id
      JOIN tasks t ON t.company_id = d.company_id AND t.id = d.task_id
      WHERE d.company_id = ? AND d.depends_on_task_id = ?
      ORDER BY m.dependency_id`)
    .bind(companyId, taskId)
    .all()).results ?? [];

  return { items: prerequisites, prerequisites, dependents };
}

export async function addTaskDependency(repo, taskId, body) {
  const { db, companyId, tenant } = repo;
  const dependsOnTaskId = Number(body?.dependsOnTaskId ?? body?.DependsOnTaskId);
  if (!Number.isSafeInteger(dependsOnTaskId) || dependsOnTaskId <= 0 || dependsOnTaskId > 2147483647) {
    throw new GatewayError(400, "VALIDATION_ERROR", "DependsOnTaskId is required.");
  }
  if (taskId === dependsOnTaskId) {
    throw new GatewayError(400, "SELF_DEPENDENCY", "A task cannot depend on itself.");
  }
  const task = await repo.getTask(taskId);
  if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");

  const prereqCount = (await db
    .prepare("SELECT count(*) AS c FROM tasks WHERE company_id = ? AND id IN (?, ?)")
    .bind(companyId, taskId, dependsOnTaskId)
    .first())?.c ?? 0;
  if (prereqCount !== 2) {
    throw new GatewayError(404, "NOT_FOUND", "Target prerequisite task was not found in your company.");
  }

  const existing = await db
    .prepare("SELECT 1 AS ok FROM task_dependencies WHERE company_id = ? AND task_id = ? AND depends_on_task_id = ?")
    .bind(companyId, taskId, dependsOnTaskId)
    .first();
  if (existing) {
    throw new GatewayError(409, "DUPLICATE_DEPENDENCY", "This task dependency already exists.");
  }

  // BFS transitive cycle check: does dependsOnTaskId already reach taskId?
  const edgeRows = (await db
    .prepare("SELECT task_id AS taskId, depends_on_task_id AS dependsOnTaskId FROM task_dependencies WHERE company_id = ?")
    .bind(companyId)
    .all()).results ?? [];
  const adjacency = new Map();
  for (const e of edgeRows) {
    if (!adjacency.has(e.taskId)) adjacency.set(e.taskId, []);
    adjacency.get(e.taskId).push(e.dependsOnTaskId);
  }
  const visited = new Set();
  const queue = [dependsOnTaskId];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur === taskId) {
      throw new GatewayError(409, "DEPENDENCY_CYCLE", "Adding this dependency would create a circular dependency cycle.");
    }
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of (adjacency.get(cur) ?? [])) {
      if (!visited.has(nxt)) queue.push(nxt);
    }
  }

  const rawCode = Number(body?.dependencyType ?? body?.DependencyType ?? 0);
  const depCode = Number.isInteger(rawCode) && rawCode >= 0 && rawCode <= 3 ? rawCode : 0;
  const depTypeText = DEP_CODE_TO_TYPE[depCode];
  const dependencyId = await repo.allocateId("task_dependency_ids");
  const now = new Date().toISOString();

  await db.batch([
    db.prepare(`INSERT INTO task_dependencies (company_id, task_id, depends_on_task_id, dependency_type, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(companyId, taskId, dependsOnTaskId, depTypeText, tenant.userId ?? null, now),
    db.prepare(`INSERT INTO task_dependency_ids (company_id, dependency_id, task_id, depends_on_task_id, dependency_type_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(companyId, dependencyId, taskId, dependsOnTaskId, depCode, now),
  ]);

  return { dependencyId, taskId, dependsOnTaskId, dependencyType: depCode, createdAt: now };
}

export async function deleteTaskDependency(repo, taskId, dependencyId) {
  const { db, companyId } = repo;
  const task = await repo.getTask(taskId);
  if (!task) throw new GatewayError(404, "NOT_FOUND", "Task not found.");

  const mapping = await db
    .prepare("SELECT task_id AS taskId, depends_on_task_id AS dependsOnTaskId FROM task_dependency_ids WHERE company_id = ? AND dependency_id = ? AND task_id = ?")
    .bind(companyId, dependencyId, taskId)
    .first();
  if (!mapping) throw new GatewayError(404, "NOT_FOUND", "Task dependency not found.");

  const res = await db
    .prepare("DELETE FROM task_dependencies WHERE company_id = ? AND task_id = ? AND depends_on_task_id = ?")
    .bind(companyId, taskId, mapping.dependsOnTaskId)
    .run();
  if (!res.meta.changes) throw new GatewayError(404, "NOT_FOUND", "Task dependency not found.");
}
