// Phase 6 — HR Workforce Repository (Applicants, Onboarding, Goals, Expenses, Assets, Benefits)
// Pure Cloudflare D1: zero node:* imports, zero BEGIN/COMMIT/ROLLBACK, every query filtered by company_id.

import { GatewayError } from "./errors.mjs";
import {
  HR_ADMIN_ROLES,
  getVisibleEmployeeIds,
  isValidApplicantTransition,
  isValidExpense,
  nowIso,
  parseDateOnly,
} from "./hr_scope.mjs";

export async function getWorkforceSummary(repo) {
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const isHr = HR_ADMIN_ROLES.has(repo.tenant.role);
  const appRow = isHr
    ? await repo.db.prepare("SELECT COUNT(*) AS cnt FROM job_applicants WHERE company_id = ? AND stage NOT IN ('hired', 'rejected')").bind(repo.companyId).first()
    : { cnt: 0 };
  const onbRows = await repo.db.prepare("SELECT employee_user_id FROM onboarding_tasks WHERE company_id = ? AND status = 'open' LIMIT 500").bind(repo.companyId).all();
  const expRows = await repo.db.prepare("SELECT user_id FROM expense_claims WHERE company_id = ? AND status = 'pending' LIMIT 500").bind(repo.companyId).all();
  const goalRows = await repo.db.prepare("SELECT user_id FROM performance_goals WHERE company_id = ? AND status = 'active' LIMIT 500").bind(repo.companyId).all();
  const assetRow = await repo.db.prepare("SELECT COUNT(*) AS cnt FROM company_assets WHERE company_id = ? AND assigned_to_user_id = ? AND status = 'assigned'").bind(repo.companyId, repo.tenant.userId).first();
  return {
    applicantsInPipeline: Number(appRow?.cnt ?? 0),
    openOnboardingTasks: (onbRows.results || []).filter((r) => visible.has(Number(r.employee_user_id))).length,
    pendingExpenseClaims: (expRows.results || []).filter((r) => visible.has(Number(r.user_id))).length,
    activeGoals: (goalRows.results || []).filter((r) => visible.has(Number(r.user_id))).length,
    myAssignedAssets: Number(assetRow?.cnt ?? 0),
  };
}

// ── Recruitment Applicants ─────────────────────────────────────────────
export async function listApplicants(repo, { stage = null, page = 1, pageSize = 50 } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const ps = Math.min(100, Math.max(1, Number(pageSize) || 50));
  const s = stage ? String(stage).trim().toLowerCase() : null;
  const offset = (p - 1) * ps;
  const countRow = s
    ? await repo.db.prepare("SELECT COUNT(*) AS cnt FROM job_applicants WHERE company_id = ? AND stage = ?").bind(repo.companyId, s).first()
    : await repo.db.prepare("SELECT COUNT(*) AS cnt FROM job_applicants WHERE company_id = ?").bind(repo.companyId).first();
  const rows = s
    ? await repo.db.prepare("SELECT company_id, id, candidate_name, email, phone, job_title, source, stage, notes, created_by, version, created_at, updated_at FROM job_applicants WHERE company_id = ? AND stage = ? ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?").bind(repo.companyId, s, ps, offset).all()
    : await repo.db.prepare("SELECT company_id, id, candidate_name, email, phone, job_title, source, stage, notes, created_by, version, created_at, updated_at FROM job_applicants WHERE company_id = ? ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?").bind(repo.companyId, ps, offset).all();
  const all = rows.results || [];
  const items = all.map((r) => ({
    jobApplicantId: Number(r.id),
    candidateName: r.candidate_name,
    email: r.email,
    phone: r.phone,
    jobTitle: r.job_title,
    source: r.source,
    stage: r.stage,
    notes: r.notes,
    version: Number(r.version ?? 1),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
  return { items, totalCount: Number(countRow?.cnt ?? 0), page: p, pageSize: ps };
}

export async function createApplicant(repo, body, correlationId = "") {
  const candidateName = String(body?.candidateName ?? "").trim();
  const jobTitle = String(body?.jobTitle ?? "").trim();
  if (!candidateName || !jobTitle) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Candidate name and job title are required.");
  }
  const email = String(body?.email ?? "").trim();
  if (email.length > 254) throw new GatewayError(400, "VALIDATION_ERROR", "Email must not exceed 254 characters.");
  const phone = String(body?.phone ?? "").trim().slice(0, 60);
  const source = String(body?.source ?? "direct").trim().slice(0, 80) || "direct";
  const notes = String(body?.notes ?? "").trim().slice(0, 2000);
  const id = await repo.allocateId("job_applicants");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO job_applicants (company_id, id, candidate_name, email, phone, job_title, source, stage, notes, created_by, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'applied', ?, ?, 1, ?, ?)`,
    ).bind(repo.companyId, id, candidateName, email, phone, jobTitle, source, notes, repo.tenant.userId, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_APPLICANT",
      entityType: "JobApplicant", entityId: id, correlationId, metadata: { candidateName, jobTitle, stage: "applied" },
    }),
  ]);
  return { jobApplicantId: id, candidateName, jobTitle, stage: "applied" };
}

export async function updateApplicantStage(repo, id, body, correlationId = "") {
  const item = await repo.db.prepare("SELECT company_id, id, candidate_name, email, phone, job_title, source, stage, notes, created_by, version, created_at, updated_at FROM job_applicants WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Applicant not found.");
  const next = String(body?.stage ?? "").trim().toLowerCase();
  if (!isValidApplicantTransition(item.stage, next)) {
    throw new GatewayError(409, "CONFLICT", `Invalid recruitment stage transition: ${item.stage} -> ${next}.`);
  }
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE job_applicants SET stage = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(next, ts, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "STAGE_APPLICANT",
      entityType: "JobApplicant", entityId: id, correlationId, metadata: { from: item.stage, to: next },
    }),
  ]);
  return { jobApplicantId: Number(id), stage: next, updatedAt: ts };
}

// ── Onboarding Tasks ───────────────────────────────────────────────────
export async function listOnboardingTasks(repo, { employeeUserId = null } = {}) {
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const target = employeeUserId ? Number(employeeUserId) : null;
  if (target && !visible.has(target)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  const res = await repo.db.prepare("SELECT company_id, id, employee_user_id, title, description, due_date, status, created_by, created_at, completed_at FROM onboarding_tasks WHERE company_id = ? ORDER BY status ASC, due_date ASC, id ASC LIMIT 200").bind(repo.companyId).all();
  const items = (res.results || [])
    .filter((r) => visible.has(Number(r.employee_user_id)) && (!target || Number(r.employee_user_id) === target))
    .map((r) => ({
      onboardingTaskId: Number(r.id),
      employeeUserId: Number(r.employee_user_id),
      title: r.title,
      description: r.description,
      dueDate: r.due_date ?? null,
      status: r.status,
      createdAt: r.created_at,
      completedAt: r.completed_at ?? null,
    }));
  return { items };
}

export async function createOnboardingTask(repo, body, correlationId = "") {
  const employeeUserId = Number(body?.employeeUserId);
  const title = String(body?.title ?? "").trim();
  if (!title || title.length > 180) throw new GatewayError(400, "VALIDATION_ERROR", "A task title up to 180 characters is required.");
  const emp = await repo.db.prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, employeeUserId).first();
  if (!emp) throw new GatewayError(404, "NOT_FOUND", "Active employee was not found in this company.");
  const dueDate = body?.dueDate ? parseDateOnly(body.dueDate, "dueDate") : null;
  const description = String(body?.description ?? "").trim().slice(0, 2000);
  const id = await repo.allocateId("onboarding_tasks");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO onboarding_tasks (company_id, id, employee_user_id, title, description, due_date, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    ).bind(repo.companyId, id, employeeUserId, title, description, dueDate, repo.tenant.userId, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_ONBOARDING_TASK",
      entityType: "OnboardingTask", entityId: id, correlationId, metadata: { employeeUserId, title, dueDate },
    }),
  ]);
  return { onboardingTaskId: id, employeeUserId, title, dueDate, status: "open" };
}

export async function completeOnboardingTask(repo, id, correlationId = "") {
  const item = await repo.db.prepare("SELECT company_id, id, employee_user_id, title, description, due_date, status, created_by, created_at, completed_at FROM onboarding_tasks WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Onboarding task not found.");
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  if (!visible.has(Number(item.employee_user_id))) throw new GatewayError(404, "NOT_FOUND", "Onboarding task not found.");
  if (item.status === "completed") throw new GatewayError(409, "CONFLICT", "This onboarding task is already completed.");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE onboarding_tasks SET status = 'completed', completed_at = ? WHERE company_id = ? AND id = ?").bind(ts, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "COMPLETE_ONBOARDING_TASK",
      entityType: "OnboardingTask", entityId: id, correlationId, metadata: { status: "completed" },
    }),
  ]);
  return { onboardingTaskId: Number(id), status: "completed", completedAt: ts };
}

// ── Performance Goals ──────────────────────────────────────────────────
export async function listGoals(repo, { employeeUserId = null } = {}) {
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const target = employeeUserId ? Number(employeeUserId) : null;
  if (target && !visible.has(target)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  const res = await repo.db.prepare("SELECT company_id, id, user_id, title, description, metric_name, target_value, current_value, start_date, end_date, status, created_by, version, created_at, updated_at FROM performance_goals WHERE company_id = ? ORDER BY end_date DESC, id DESC LIMIT 200").bind(repo.companyId).all();
  const items = (res.results || [])
    .filter((r) => visible.has(Number(r.user_id)) && (!target || Number(r.user_id) === target))
    .map((r) => ({
      performanceGoalId: Number(r.id),
      userId: Number(r.user_id),
      title: r.title,
      description: r.description,
      metricName: r.metric_name,
      targetValue: Number(r.target_value),
      currentValue: Number(r.current_value),
      startDate: r.start_date,
      endDate: r.end_date,
      status: r.status,
      version: Number(r.version ?? 1),
    }));
  return { items };
}

export async function createGoal(repo, body, correlationId = "") {
  const targetUserId = body?.userId ? Number(body.userId) : repo.tenant.userId;
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  if (!visible.has(targetUserId)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  const title = String(body?.title ?? "").trim();
  const targetValue = Number(body?.targetValue);
  const startDate = parseDateOnly(body?.startDate, "startDate");
  const endDate = parseDateOnly(body?.endDate, "endDate");
  if (!title || !Number.isFinite(targetValue) || targetValue <= 0 || endDate < startDate) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Goal title, positive targetValue, and valid date range are required.");
  }
  const description = String(body?.description ?? "").trim().slice(0, 2000);
  const metricName = String(body?.metricName ?? "").trim().slice(0, 120);
  const id = await repo.allocateId("performance_goals");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO performance_goals (company_id, id, user_id, title, description, metric_name, target_value, current_value, start_date, end_date, status, created_by, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'active', ?, 1, ?, ?)`,
    ).bind(repo.companyId, id, targetUserId, title, description, metricName, targetValue, startDate, endDate, repo.tenant.userId, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_GOAL",
      entityType: "PerformanceGoal", entityId: id, correlationId, metadata: { targetUserId, title, targetValue },
    }),
  ]);
  return { performanceGoalId: id, userId: targetUserId, title, targetValue, currentValue: 0, status: "active" };
}

export async function updateGoalProgress(repo, id, body, correlationId = "") {
  const item = await repo.db.prepare("SELECT company_id, id, user_id, title, description, metric_name, target_value, current_value, start_date, end_date, status, created_by, version, created_at, updated_at FROM performance_goals WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Performance goal not found.");
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  if (!visible.has(Number(item.user_id))) throw new GatewayError(404, "NOT_FOUND", "Performance goal not found.");
  const currentValue = Number(body?.currentValue);
  if (!Number.isFinite(currentValue) || currentValue < 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Progress must be non-negative.");
  }
  let status = item.status;
  if (body?.status) {
    const s = String(body.status).trim().toLowerCase();
    if (!["active", "paused", "completed"].includes(s)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Status must be active, paused, or completed.");
    }
    status = s;
  } else if (currentValue >= Number(item.target_value)) {
    status = "completed";
  }
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE performance_goals SET current_value = ?, status = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
      .bind(currentValue, status, ts, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "PROGRESS_GOAL",
      entityType: "PerformanceGoal", entityId: id, correlationId, metadata: { currentValue, status },
    }),
  ]);
  return { performanceGoalId: Number(id), currentValue, targetValue: Number(item.target_value), status, updatedAt: ts };
}

// ── Expense Claims ─────────────────────────────────────────────────────
export async function listExpenses(repo, { employeeUserId = null } = {}) {
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const target = employeeUserId ? Number(employeeUserId) : null;
  if (target && !visible.has(target)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  const res = await repo.db.prepare("SELECT company_id, id, user_id, category, description, amount, currency_code, expense_date, receipt_reference, status, review_comment, reviewed_by, reviewed_at, created_at FROM expense_claims WHERE company_id = ? ORDER BY created_at DESC, id DESC LIMIT 200").bind(repo.companyId).all();
  const items = (res.results || [])
    .filter((r) => visible.has(Number(r.user_id)) && (!target || Number(r.user_id) === target))
    .map((r) => ({
      expenseClaimId: Number(r.id),
      userId: Number(r.user_id),
      category: r.category,
      description: r.description,
      amount: Number(r.amount),
      currencyCode: r.currency_code,
      expenseDate: r.expense_date,
      receiptReference: r.receipt_reference ?? null,
      status: r.status,
      reviewComment: r.review_comment ?? null,
      reviewedBy: r.reviewed_by !== null && r.reviewed_by !== undefined ? Number(r.reviewed_by) : null,
      reviewedAt: r.reviewed_at ?? null,
      createdAt: r.created_at,
    }));
  return { items };
}

export async function createExpense(repo, body, correlationId = "") {
  const currency = String(body?.currencyCode ?? "").trim().toUpperCase();
  const amount = Number(body?.amount);
  const category = String(body?.category ?? "").trim();
  if (!isValidExpense(amount, currency) || !category) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Category, positive amount, and 3-letter currency code are required.");
  }
  const expenseDate = parseDateOnly(body?.expenseDate, "expenseDate");
  const description = String(body?.description ?? "").trim().slice(0, 2000);
  const receiptReference = body?.receiptReference ? String(body.receiptReference).trim().slice(0, 200) : null;
  const id = await repo.allocateId("expense_claims");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO expense_claims (company_id, id, user_id, category, description, amount, currency_code, expense_date, receipt_reference, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(repo.companyId, id, repo.tenant.userId, category, description, amount, currency, expenseDate, receiptReference, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_EXPENSE",
      entityType: "ExpenseClaim", entityId: id, correlationId, metadata: { category, amount, currency },
    }),
  ]);
  return { expenseClaimId: id, amount, currencyCode: currency, status: "pending" };
}

export async function decideExpense(repo, id, body, correlationId = "") {
  const decision = String(body?.decision ?? "").trim().toLowerCase();
  if (!["approved", "rejected"].includes(decision)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Decision must be approved or rejected.");
  }
  const item = await repo.db.prepare("SELECT company_id, id, user_id, category, description, amount, currency_code, expense_date, receipt_reference, status, review_comment, reviewed_by, reviewed_at, created_at FROM expense_claims WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Expense claim not found.");
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  if (!visible.has(Number(item.user_id))) throw new GatewayError(404, "NOT_FOUND", "Expense claim not found.");
  if (Number(item.user_id) === repo.tenant.userId) {
    throw new GatewayError(403, "FORBIDDEN", "You cannot approve or reject your own expense claim.");
  }
  if (item.status !== "pending") throw new GatewayError(409, "CONFLICT", "Only pending expense claims can be reviewed.");
  const comment = body?.comment ? String(body.comment).trim().slice(0, 1000) : null;
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE expense_claims SET status = ?, review_comment = ?, reviewed_by = ?, reviewed_at = ? WHERE company_id = ? AND id = ? AND status = 'pending'")
      .bind(decision, comment, repo.tenant.userId, ts, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: `${decision.toUpperCase()}_EXPENSE`,
      entityType: "ExpenseClaim", entityId: id, correlationId, metadata: { decision, comment },
    }),
  ]);
  return { expenseClaimId: Number(id), status: decision, reviewComment: comment, reviewedAt: ts };
}

// ── Company Assets ─────────────────────────────────────────────────────
export async function listAssets(repo) {
  const isHr = HR_ADMIN_ROLES.has(repo.tenant.role);
  const res = isHr
    ? await repo.db.prepare("SELECT company_id, id, asset_tag, name, category, serial_number, status, assigned_to_user_id, assigned_at, returned_at, notes, version, created_at FROM company_assets WHERE company_id = ? ORDER BY name ASC, id ASC LIMIT 200").bind(repo.companyId).all()
    : await repo.db.prepare("SELECT company_id, id, asset_tag, name, category, serial_number, status, assigned_to_user_id, assigned_at, returned_at, notes, version, created_at FROM company_assets WHERE company_id = ? AND assigned_to_user_id = ? ORDER BY name ASC, id ASC LIMIT 200").bind(repo.companyId, repo.tenant.userId).all();
  const items = (res.results || []).map((r) => ({
    companyAssetId: Number(r.id),
    assetTag: r.asset_tag,
    name: r.name,
    category: r.category,
    serialNumber: r.serial_number ?? null,
    status: r.status,
    assignedToUserId: r.assigned_to_user_id !== null && r.assigned_to_user_id !== undefined ? Number(r.assigned_to_user_id) : null,
    assignedAt: r.assigned_at ?? null,
    returnedAt: r.returned_at ?? null,
    notes: r.notes ?? null,
  }));
  return { items };
}

export async function createAsset(repo, body, correlationId = "") {
  const assetTag = String(body?.assetTag ?? "").trim();
  const name = String(body?.name ?? "").trim();
  if (!assetTag || !name) throw new GatewayError(400, "VALIDATION_ERROR", "Asset tag and name are required.");
  const dup = await repo.db.prepare("SELECT id FROM company_assets WHERE company_id = ? AND asset_tag = ?").bind(repo.companyId, assetTag).first();
  if (dup) throw new GatewayError(409, "CONFLICT", "Asset tag already exists.");
  const id = await repo.allocateId("company_assets");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO company_assets (company_id, id, asset_tag, name, category, serial_number, status, notes, version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'available', ?, 1, ?)`,
    ).bind(repo.companyId, id, assetTag, name, String(body?.category ?? "").trim(), body?.serialNumber ? String(body.serialNumber).trim() : null, body?.notes ? String(body.notes).trim() : null, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_ASSET",
      entityType: "CompanyAsset", entityId: id, correlationId, metadata: { assetTag, name },
    }),
  ]);
  return { companyAssetId: id, assetTag, name, status: "available" };
}

export async function assignAsset(repo, id, body, correlationId = "") {
  const employeeUserId = Number(body?.employeeUserId);
  const emp = await repo.db.prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, employeeUserId).first();
  if (!emp) throw new GatewayError(404, "NOT_FOUND", "Active employee was not found.");
  const item = await repo.db.prepare("SELECT company_id, id, asset_tag, name, category, serial_number, status, assigned_to_user_id, assigned_at, returned_at, notes, version, created_at FROM company_assets WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Asset not found.");
  if (item.status !== "available") throw new GatewayError(409, "CONFLICT", "Only available assets can be assigned.");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE company_assets SET status = 'assigned', assigned_to_user_id = ?, assigned_at = ?, returned_at = NULL, version = version + 1 WHERE company_id = ? AND id = ?")
      .bind(employeeUserId, ts, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "ASSIGN_ASSET",
      entityType: "CompanyAsset", entityId: id, correlationId, metadata: { employeeUserId },
    }),
  ]);
  return { companyAssetId: Number(id), status: "assigned", assignedToUserId: employeeUserId, assignedAt: ts };
}

export async function returnAsset(repo, id, correlationId = "") {
  const item = await repo.db.prepare("SELECT company_id, id, asset_tag, name, category, serial_number, status, assigned_to_user_id, assigned_at, returned_at, notes, version, created_at FROM company_assets WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Asset not found.");
  if (item.status !== "assigned") throw new GatewayError(409, "CONFLICT", "This asset is not currently assigned.");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE company_assets SET status = 'available', assigned_to_user_id = NULL, returned_at = ?, version = version + 1 WHERE company_id = ? AND id = ?")
      .bind(ts, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "RETURN_ASSET",
      entityType: "CompanyAsset", entityId: id, correlationId, metadata: { status: "available" },
    }),
  ]);
  return { companyAssetId: Number(id), status: "available", returnedAt: ts };
}

// ── Benefits ───────────────────────────────────────────────────────────
export async function listBenefitPlans(repo) {
  const res = await repo.db.prepare("SELECT company_id, id, name, provider_name, description, employee_contribution, employer_contribution, currency_code, is_active, effective_from, effective_to, created_at FROM benefit_plans WHERE company_id = ? AND is_active = 1 ORDER BY name ASC, id ASC LIMIT 200").bind(repo.companyId).all();
  return {
    items: (res.results || []).map((r) => ({
      benefitPlanId: Number(r.id),
      name: r.name,
      providerName: r.provider_name,
      description: r.description,
      employeeContribution: Number(r.employee_contribution),
      employerContribution: Number(r.employer_contribution),
      currencyCode: r.currency_code,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to ?? null,
    })),
  };
}

export async function createBenefitPlan(repo, body, correlationId = "") {
  const name = String(body?.name ?? "").trim();
  const currency = String(body?.currencyCode ?? "").trim().toUpperCase();
  const employeeContribution = Number(body?.employeeContribution ?? 0);
  const employerContribution = Number(body?.employerContribution ?? 0);
  if (!name || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(employeeContribution) || employeeContribution < 0 || !Number.isFinite(employerContribution) || employerContribution < 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Plan name, 3-letter currency, and non-negative contributions are required.");
  }
  const effectiveFrom = parseDateOnly(body?.effectiveFrom, "effectiveFrom");
  const effectiveTo = body?.effectiveTo ? parseDateOnly(body.effectiveTo, "effectiveTo") : null;
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Effective end cannot precede effective start.");
  }
  const id = await repo.allocateId("benefit_plans");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO benefit_plans (company_id, id, name, provider_name, description, employee_contribution, employer_contribution, currency_code, is_active, effective_from, effective_to, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).bind(repo.companyId, id, name, String(body?.providerName ?? "").trim(), String(body?.description ?? "").trim(), employeeContribution, employerContribution, currency, effectiveFrom, effectiveTo, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_BENEFIT_PLAN",
      entityType: "BenefitPlan", entityId: id, correlationId, metadata: { name, currency },
    }),
  ]);
  return { benefitPlanId: id, name, currencyCode: currency };
}

export async function listBenefitEnrollments(repo, { employeeUserId = null } = {}) {
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const target = employeeUserId ? Number(employeeUserId) : null;
  if (target && !visible.has(target)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  const res = await repo.db
    .prepare(
      `SELECT be.*, bp.name AS plan_name, bp.provider_name, bp.employee_contribution, bp.employer_contribution, bp.currency_code
       FROM benefit_enrollments be
       JOIN benefit_plans bp ON bp.company_id = be.company_id AND bp.id = be.benefit_plan_id
       WHERE be.company_id = ?
       ORDER BY be.created_at DESC`,
    )
    .bind(repo.companyId)
    .all();
  const items = (res.results || [])
    .filter((r) => visible.has(Number(r.user_id)) && (!target || Number(r.user_id) === target))
    .map((r) => ({
      benefitEnrollmentId: Number(r.id),
      userId: Number(r.user_id),
      benefitPlanId: Number(r.benefit_plan_id),
      planName: r.plan_name,
      providerName: r.provider_name,
      employeeContribution: Number(r.employee_contribution),
      employerContribution: Number(r.employer_contribution),
      currencyCode: r.currency_code,
      status: r.status,
      notes: r.notes ?? null,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at ?? null,
    }));
  return { items };
}

export async function enrollBenefit(repo, body, correlationId = "") {
  const benefitPlanId = Number(body?.benefitPlanId);
  const plan = await repo.db.prepare("SELECT company_id, id, name, provider_name, description, employee_contribution, employer_contribution, currency_code, is_active, effective_from, effective_to, created_at FROM benefit_plans WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, benefitPlanId).first();
  if (!plan) throw new GatewayError(404, "NOT_FOUND", "Active benefit plan was not found.");
  const today = new Date().toISOString().slice(0, 10);
  if (plan.effective_from > today || (plan.effective_to && plan.effective_to < today)) {
    throw new GatewayError(409, "CONFLICT", "This benefit plan is outside its enrollment period.");
  }
  const existing = await repo.db
    .prepare("SELECT company_id, id, benefit_plan_id, user_id, status, notes, reviewed_by, reviewed_at, created_at FROM benefit_enrollments WHERE company_id = ? AND benefit_plan_id = ? AND user_id = ?")
    .bind(repo.companyId, benefitPlanId, repo.tenant.userId)
    .first();
  if (existing && existing.status !== "declined") {
    throw new GatewayError(409, "CONFLICT", "You already have an active or pending enrollment for this plan.");
  }
  const ts = nowIso();
  if (existing) {
    await repo.db.batch([
      repo.db.prepare("UPDATE benefit_enrollments SET status = 'pending', notes = NULL, reviewed_by = NULL, reviewed_at = NULL, created_at = ? WHERE company_id = ? AND id = ?")
        .bind(ts, repo.companyId, Number(existing.id)),
      repo.audit.prepareInsert({
        companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "REAPPLY_BENEFIT",
        entityType: "BenefitEnrollment", entityId: existing.id, correlationId, metadata: { benefitPlanId },
      }),
    ]);
    return { benefitEnrollmentId: Number(existing.id), benefitPlanId, status: "pending" };
  }
  const id = await repo.allocateId("benefit_enrollments");
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO benefit_enrollments (company_id, id, benefit_plan_id, user_id, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
    ).bind(repo.companyId, id, benefitPlanId, repo.tenant.userId, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "ENROLL_BENEFIT",
      entityType: "BenefitEnrollment", entityId: id, correlationId, metadata: { benefitPlanId },
    }),
  ]);
  return { benefitEnrollmentId: id, benefitPlanId, status: "pending" };
}

export async function decideBenefitEnrollment(repo, id, body, correlationId = "") {
  const decision = String(body?.decision ?? "").trim().toLowerCase();
  if (!["active", "declined"].includes(decision)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Decision must be active or declined.");
  }
  const item = await repo.db.prepare("SELECT company_id, id, benefit_plan_id, user_id, status, notes, reviewed_by, reviewed_at, created_at FROM benefit_enrollments WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(id)).first();
  if (!item) throw new GatewayError(404, "NOT_FOUND", "Benefit enrollment not found.");
  if (item.status !== "pending") throw new GatewayError(409, "CONFLICT", "Only pending benefit enrollments can be decided.");
  const notes = body?.notes ? String(body.notes).trim().slice(0, 1000) : null;
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare("UPDATE benefit_enrollments SET status = ?, reviewed_by = ?, reviewed_at = ?, notes = ? WHERE company_id = ? AND id = ? AND status = 'pending'")
      .bind(decision, repo.tenant.userId, ts, notes, repo.companyId, Number(id)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: `${decision.toUpperCase()}_BENEFIT`,
      entityType: "BenefitEnrollment", entityId: id, correlationId, metadata: { decision, notes },
    }),
  ]);
  return { benefitEnrollmentId: Number(id), status: decision, reviewedAt: ts };
}
