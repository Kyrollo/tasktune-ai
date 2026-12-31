// CF-04 P0 Exact .NET DTO Mappers & Pagination Helpers
// Authoritative sources:
//   - ProjectsController.cs
//   - TasksController.cs + TaskService.cs + TaskResponseDto.cs + PagedResultDto.cs
//   - CommentsController.cs
//   - SubtasksController.cs

import { GatewayError } from "./errors.mjs";

const PROJECT_STATUS_TO_CODE = Object.freeze({
  Planning: 0,
  Active: 1,
  Completed: 2,
  Archived: 3,
});

const CODE_TO_PROJECT_STATUS = Object.freeze({
  0: "Active", // D1 CHECK constraint allows ('Active', 'Completed', 'Archived')
  1: "Active",
  2: "Completed",
  3: "Archived",
});

const TASK_STATUS_TO_CODE = Object.freeze({
  Open: 0,
  InProgress: 1,
  Done: 2,
  Blocked: 3,
});

const CODE_TO_TASK_STATUS = Object.freeze({
  0: "Open",
  1: "InProgress",
  2: "Done",
  3: "Blocked",
});

const TASK_PRIORITY_TO_CODE = Object.freeze({
  Low: 0,
  Medium: 1,
  High: 2,
  Critical: 3,
});

const CODE_TO_TASK_PRIORITY = Object.freeze({
  0: "Low",
  1: "Medium",
  2: "High",
  3: "Critical",
});

export function projectStatusToCode(status) {
  if (typeof status === "number" && Number.isInteger(status) && status >= 0 && status <= 3) {
    return status;
  }
  return PROJECT_STATUS_TO_CODE[status] ?? 1;
}

export function parseProjectStatusInput(input, fallback = "Active") {
  if (input === undefined || input === null) return fallback;
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0 || input > 3) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Project status must be between 0 and 3.");
    }
    return CODE_TO_PROJECT_STATUS[input];
  }
  const s = String(input).trim();
  if (/^[0-3]$/.test(s)) return CODE_TO_PROJECT_STATUS[Number(s)];
  if (s === "Active" || s === "Completed" || s === "Archived") return s;
  throw new GatewayError(400, "VALIDATION_ERROR", `Invalid project status: ${input}`);
}

export function taskStatusToCode(status) {
  if (typeof status === "number" && Number.isInteger(status) && status >= 0 && status <= 3) {
    return status;
  }
  return TASK_STATUS_TO_CODE[status] ?? 0;
}

export function parseTaskStatusInput(input, fallback = "Open") {
  if (input === undefined || input === null) return fallback;
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0 || input > 3) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Task status must be between 0 and 3.");
    }
    return CODE_TO_TASK_STATUS[input];
  }
  const s = String(input).trim();
  if (/^[0-3]$/.test(s)) return CODE_TO_TASK_STATUS[Number(s)];
  if (s === "Open" || s === "InProgress" || s === "Done" || s === "Blocked") return s;
  throw new GatewayError(400, "VALIDATION_ERROR", `Invalid task status: ${input}`);
}

export function taskPriorityToCode(priority) {
  if (typeof priority === "number" && Number.isInteger(priority) && priority >= 0 && priority <= 3) {
    return priority;
  }
  return TASK_PRIORITY_TO_CODE[priority] ?? 1;
}

export function parseTaskPriorityInput(input, fallback = "Medium") {
  if (input === undefined || input === null) return fallback;
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0 || input > 3) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Priority must be between 0 (Low) and 3 (Critical).");
    }
    return CODE_TO_TASK_PRIORITY[input];
  }
  const s = String(input).trim();
  if (/^[0-3]$/.test(s)) return CODE_TO_TASK_PRIORITY[Number(s)];
  if (s === "Low" || s === "Medium" || s === "High" || s === "Critical") return s;
  throw new GatewayError(400, "VALIDATION_ERROR", "Priority must be between 0 (Low) and 3 (Critical).");
}

export function parsePagination(searchParams, { defaultPageSize = 10, maxPageSize = 100 } = {}) {
  const hasPage = searchParams.has("page") || searchParams.has("pageSize");
  const hasKeyset = !hasPage && searchParams.has("afterId");
  if (hasKeyset) {
    const rawLimit = Number(searchParams.get("limit"));
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), maxPageSize) : defaultPageSize;
    const rawAfter = Number(searchParams.get("afterId"));
    const afterId = Number.isFinite(rawAfter) && rawAfter >= 0 ? Math.trunc(rawAfter) : 0;
    return { mode: "keyset", limit, afterId, page: 1, pageSize: limit, offset: 0 };
  }
  const rawPage = searchParams.has("page") ? Number(searchParams.get("page")) : 1;
  const rawSize = searchParams.has("pageSize")
    ? Number(searchParams.get("pageSize"))
    : searchParams.has("limit")
      ? Number(searchParams.get("limit"))
      : defaultPageSize;
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
  const pageSize = Number.isFinite(rawSize) ? Math.min(Math.max(Math.trunc(rawSize), 1), maxPageSize) : defaultPageSize;
  return { mode: "page", page, pageSize, offset: (page - 1) * pageSize, limit: pageSize, afterId: 0 };
}

export function mapProjectListItem(row) {
  return {
    projectId: Number(row.id),
    projectName: row.name,
    description: row.description ?? null,
    status: projectStatusToCode(row.status),
    managerId: row.manager_id !== null && row.manager_id !== undefined ? Number(row.manager_id) : null,
    managerName: row.manager_name ?? "",
    startDate: row.start_date ?? null,
    endDate: row.end_date ?? null,
    createdAt: row.created_at,
    taskCount: Number(row.task_count ?? 0),
    completedTaskCount: Number(row.completed_task_count ?? 0),
    version: Number(row.version ?? 1),
  };
}

export function mapProjectDetail(row, tasks = []) {
  return {
    projectId: Number(row.id),
    projectName: row.name,
    description: row.description ?? null,
    status: projectStatusToCode(row.status),
    companyId: Number(row.company_id),
    managerId: row.manager_id !== null && row.manager_id !== undefined ? Number(row.manager_id) : null,
    managerName: row.manager_name ?? "",
    startDate: row.start_date ?? null,
    endDate: row.end_date ?? null,
    createdAt: row.created_at,
    version: Number(row.version ?? 1),
    tasks: tasks.map((t) => ({
      taskId: Number(t.id),
      taskName: t.title,
      description: t.description ?? null,
      status: taskStatusToCode(t.status),
      priority: taskPriorityToCode(t.priority),
      assignedTo: t.assignee_user_id !== null && t.assignee_user_id !== undefined ? Number(t.assignee_user_id) : null,
      assignedToName: t.assigned_to_name ?? null,
      dueDate: t.due_date ?? null,
      startDate: t.start_date ?? null,
      completionPercentage: Number(t.completion_percentage ?? 0),
      reviewStatus: t.review_status ?? "None",
      version: Number(t.version ?? 1),
    })),
  };
}

export function mapProjectCreate(row) {
  return {
    projectId: Number(row.id),
    projectName: row.name,
    status: projectStatusToCode(row.status),
    companyId: Number(row.company_id),
    managerId: row.manager_id !== null && row.manager_id !== undefined ? Number(row.manager_id) : null,
    startDate: row.start_date ?? null,
    endDate: row.end_date ?? null,
    version: Number(row.version ?? 1),
  };
}

export function mapProjectUpdate(row) {
  return {
    projectId: Number(row.id),
    projectName: row.name,
    status: projectStatusToCode(row.status),
    managerId: row.manager_id !== null && row.manager_id !== undefined ? Number(row.manager_id) : null,
    startDate: row.start_date ?? null,
    endDate: row.end_date ?? null,
    version: Number(row.version ?? 1),
  };
}

export function mapTaskResponse(row, aiRecommendation = null) {
  return {
    taskId: Number(row.id),
    projectId: Number(row.project_id),
    projectName: row.project_name ?? "",
    taskName: row.title,
    description: row.description ?? null,
    priority: taskPriorityToCode(row.priority),
    status: taskStatusToCode(row.status),
    reviewStatus: row.review_status ?? "None",
    assignedTo: row.assignee_user_id !== null && row.assignee_user_id !== undefined ? Number(row.assignee_user_id) : null,
    assignedToName: row.assigned_to_name ?? "",
    createdBy: row.created_by !== null && row.created_by !== undefined ? Number(row.created_by) : null,
    startDate: row.start_date ?? null,
    dueDate: row.due_date ?? null,
    completionPercentage: Number(row.completion_percentage ?? 0),
    version: Number(row.version ?? 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submitMethod: row.submit_method ?? null,
    definitionOfDone: row.definition_of_done ?? null,
    aiRecommendation: aiRecommendation ?? null,
  };
}

export function mapCommentDto(row) {
  return {
    commentId: Number(row.id),
    taskId: Number(row.task_id),
    userId: Number(row.author_user_id),
    content: row.body,
    createdAt: row.created_at,
    userName: row.user_name ?? null,
  };
}

export function mapSubtaskListItem(row) {
  return {
    subtaskId: Number(row.id),
    taskId: Number(row.task_id),
    subtaskName: row.title,
    description: row.description ?? null,
    status: Number(row.status ?? 0),
    orderIndex: Number(row.sort_order ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapSubtaskCreate(row) {
  return {
    subtaskId: Number(row.id),
    taskId: Number(row.task_id),
    subtaskName: row.title,
    description: row.description ?? null,
    status: Number(row.status ?? 0),
    orderIndex: Number(row.sort_order ?? 0),
  };
}

export function mapSubtaskUpdate(row) {
  return {
    subtaskId: Number(row.id),
    subtaskName: row.title,
    description: row.description ?? null,
    status: Number(row.status ?? 0),
    orderIndex: Number(row.sort_order ?? 0),
  };
}

export function mapSubtaskToggle(row) {
  return {
    subtaskId: Number(row.id),
    status: Number(row.status ?? 0),
  };
}
