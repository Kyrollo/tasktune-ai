// Phase 6 — Leave Management, Balances, Approvals & Work Calendar Repository (Pure D1)
// Zero node:* imports, zero BEGIN/COMMIT/ROLLBACK, every query filtered by company_id.

import { GatewayError } from "./errors.mjs";
import {
  HR_ADMIN_ROLES,
  countWorkingDaysByYear,
  dateToDayNumber,
  expandHolidayDates,
  getPrimaryLineManager,
  getVisibleEmployeeIds,
  isValidTimeZone,
  loadWorkCalendarSettings,
  nowIso,
  parseDateOnly,
} from "./hr_scope.mjs";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function mapLeaveType(r) {
  return {
    leaveTypeId: Number(r.id),
    code: r.code,
    name: r.name,
    description: r.description ?? null,
    isPaid: Number(r.is_paid) === 1,
    requiresAttachment: Number(r.requires_attachment) === 1,
    requiresApproval: Number(r.requires_approval) === 1,
    annualAllowanceDays: Number(r.annual_allowance_days),
    maximumConsecutiveDays: Number(r.maximum_consecutive_days),
    isActive: Number(r.is_active) === 1,
    version: Number(r.version ?? 1),
  };
}

function validateLeaveTypeBody(body) {
  const code = String(body?.code ?? "").trim().toLowerCase();
  const name = String(body?.name ?? "").trim();
  const annualAllowanceDays = Number(body?.annualAllowanceDays ?? 0);
  const maximumConsecutiveDays = Number(body?.maximumConsecutiveDays ?? 0);
  if (!code || code.length > 50 || !name || name.length > 120 || !Number.isFinite(annualAllowanceDays) || annualAllowanceDays < 0 || !Number.isFinite(maximumConsecutiveDays) || maximumConsecutiveDays < 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Leave type code, name and allowance values are invalid.");
  }
  return {
    code,
    name,
    description: body?.description ? String(body.description).trim().slice(0, 500) : null,
    isPaid: body?.isPaid === undefined ? 1 : (body.isPaid ? 1 : 0),
    requiresAttachment: body?.requiresAttachment ? 1 : 0,
    requiresApproval: body?.requiresApproval === undefined ? 1 : (body.requiresApproval ? 1 : 0),
    annualAllowanceDays,
    maximumConsecutiveDays,
    isActive: body?.isActive === undefined ? 1 : (body.isActive ? 1 : 0),
  };
}

export async function listLeaveTypes(repo) {
  const res = await repo.db
    .prepare("SELECT company_id, id, code, name, description, is_paid, requires_attachment, requires_approval, annual_allowance_days, maximum_consecutive_days, is_active, version, created_at, updated_at FROM leave_types WHERE company_id = ? AND is_active = 1 ORDER BY name ASC")
    .bind(repo.companyId)
    .all();
  return { items: (res.results || []).map(mapLeaveType) };
}

export async function createLeaveType(repo, body, correlationId = "") {
  const data = validateLeaveTypeBody(body);
  const dup = await repo.db.prepare("SELECT id FROM leave_types WHERE company_id = ? AND code = ?").bind(repo.companyId, data.code).first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A leave type with this code already exists.");
  const id = await repo.allocateId("leave_types");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO leave_types (company_id, id, code, name, description, is_paid, requires_attachment, requires_approval, annual_allowance_days, maximum_consecutive_days, is_active, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    ).bind(repo.companyId, id, data.code, data.name, data.description, data.isPaid, data.requiresAttachment, data.requiresApproval, data.annualAllowanceDays, data.maximumConsecutiveDays, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_LEAVE_TYPE",
      entityType: "LeaveType", entityId: id, correlationId, metadata: data,
    }),
  ]);
  return { leaveTypeId: id, code: data.code, name: data.name };
}

export async function updateLeaveType(repo, leaveTypeId, body, correlationId = "") {
  const data = validateLeaveTypeBody(body);
  const existing = await repo.db.prepare("SELECT company_id, id, code, name, description, is_paid, requires_attachment, requires_approval, annual_allowance_days, maximum_consecutive_days, is_active, version, created_at, updated_at FROM leave_types WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(leaveTypeId)).first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Leave type not found.");
  const dup = await repo.db.prepare("SELECT id FROM leave_types WHERE company_id = ? AND id != ? AND code = ?").bind(repo.companyId, Number(leaveTypeId), data.code).first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A leave type with this code already exists.");
  const expectedVersion = body?.expectedVersion !== undefined ? Number(body.expectedVersion) : Number(existing.version);
  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE leave_types SET code = ?, name = ?, description = ?, is_paid = ?, requires_attachment = ?, requires_approval = ?,
         annual_allowance_days = ?, maximum_consecutive_days = ?, is_active = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND version = ?`,
    )
    .bind(data.code, data.name, data.description, data.isPaid, data.requiresAttachment, data.requiresApproval, data.annualAllowanceDays, data.maximumConsecutiveDays, data.isActive, ts, repo.companyId, Number(leaveTypeId), expectedVersion)
    .run();
  if (!upd.meta?.changes) throw new GatewayError(409, "VERSION_CONFLICT", "Leave type was modified by another request.");
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPDATE_LEAVE_TYPE",
    entityType: "LeaveType", entityId: leaveTypeId, correlationId, metadata: data,
  });
  return { leaveTypeId: Number(leaveTypeId), code: data.code, name: data.name, isActive: data.isActive === 1 };
}

export async function getBalances(repo, userId, yearParam) {
  const uid = Number(userId);
  if (uid !== repo.tenant.userId) {
    const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
    if (!visible.has(uid)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  }
  const year = yearParam ? Number(yearParam) : new Date().getUTCFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2200) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Year must be between 2000 and 2200.");
  }
  const res = await repo.db
    .prepare(
      `SELECT lb.*, lt.name AS leave_type_name, lt.code AS leave_type_code
       FROM leave_balances lb
       JOIN leave_types lt ON lt.company_id = lb.company_id AND lt.id = lb.leave_type_id
       WHERE lb.company_id = ? AND lb.user_id = ? AND lb.year = ? AND lt.is_active = 1
       ORDER BY lt.name ASC`,
    )
    .bind(repo.companyId, uid, year)
    .all();
  const items = (res.results || []).map((r) => ({
    leaveBalanceId: Number(r.id),
    leaveTypeId: Number(r.leave_type_id),
    leaveType: r.leave_type_name,
    code: r.leave_type_code,
    year: Number(r.year),
    allocatedDays: Number(r.allocated_days),
    carriedOverDays: Number(r.carried_over_days),
    usedDays: Number(r.used_days),
    pendingDays: Number(r.pending_days),
    availableDays: Number(r.allocated_days) + Number(r.carried_over_days) - Number(r.used_days) - Number(r.pending_days),
  }));
  return { userId: uid, year, items };
}

export async function setBalance(repo, employeeUserId, leaveTypeId, yearParam, body, correlationId = "") {
  const uid = Number(employeeUserId);
  const tid = Number(leaveTypeId);
  const year = Number(yearParam);
  const allocatedDays = Number(body?.allocatedDays);
  const carriedOverDays = Number(body?.carriedOverDays ?? 0);
  if (!Number.isInteger(year) || year < 2000 || year > 2200 || !Number.isFinite(allocatedDays) || allocatedDays < 0 || !Number.isFinite(carriedOverDays) || carriedOverDays < 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Year or balance values are invalid.");
  }
  const emp = await repo.db.prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, uid).first();
  const lt = await repo.db.prepare("SELECT id FROM leave_types WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, tid).first();
  if (!emp || !lt) throw new GatewayError(404, "NOT_FOUND", "Employee or leave type was not found in this company.");

  const existing = await repo.db
    .prepare("SELECT company_id, id, user_id, leave_type_id, year, allocated_days, carried_over_days, used_days, pending_days, version, updated_at FROM leave_balances WHERE company_id = ? AND user_id = ? AND leave_type_id = ? AND year = ?")
    .bind(repo.companyId, uid, tid, year)
    .first();
  const ts = nowIso();
  let balanceId;
  let usedDays = 0;
  let pendingDays = 0;
  if (!existing) {
    balanceId = await repo.allocateId("leave_balances");
    await repo.db.batch([
      repo.db.prepare(
        `INSERT INTO leave_balances (company_id, id, user_id, leave_type_id, year, allocated_days, carried_over_days, used_days, pending_days, version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?)`,
      ).bind(repo.companyId, balanceId, uid, tid, year, allocatedDays, carriedOverDays, ts),
      repo.audit.prepareInsert({
        companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPSERT_LEAVE_BALANCE",
        entityType: "LeaveBalance", entityId: balanceId, correlationId,
        metadata: { employeeUserId: uid, leaveTypeId: tid, year, allocatedDays, carriedOverDays },
      }),
    ]);
  } else {
    usedDays = Number(existing.used_days);
    pendingDays = Number(existing.pending_days);
    if (allocatedDays + carriedOverDays < usedDays + pendingDays) {
      throw new GatewayError(409, "CONFLICT", "New allocation cannot be lower than days already used or pending.");
    }
    balanceId = Number(existing.id);
    await repo.db.batch([
      repo.db.prepare(
        "UPDATE leave_balances SET allocated_days = ?, carried_over_days = ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?",
      ).bind(allocatedDays, carriedOverDays, ts, repo.companyId, balanceId),
      repo.audit.prepareInsert({
        companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPSERT_LEAVE_BALANCE",
        entityType: "LeaveBalance", entityId: balanceId, correlationId,
        metadata: { employeeUserId: uid, leaveTypeId: tid, year, allocatedDays, carriedOverDays, usedDays, pendingDays },
      }),
    ]);
  }
  return {
    leaveBalanceId: balanceId,
    userId: uid,
    leaveTypeId: tid,
    year,
    allocatedDays,
    carriedOverDays,
    usedDays,
    pendingDays,
    availableDays: allocatedDays + carriedOverDays - usedDays - pendingDays,
  };
}

function mapLeaveRequest(r) {
  return {
    leaveRequestId: Number(r.id),
    userId: Number(r.user_id),
    employeeName: r.employee_name ?? "Employee",
    leaveTypeId: Number(r.leave_type_id),
    leaveType: r.leave_type_name ?? "",
    startDate: r.start_date,
    endDate: r.end_date,
    requestedDays: Number(r.requested_days),
    reason: r.reason,
    status: r.status,
    approverUserId: r.approver_user_id !== null && r.approver_user_id !== undefined ? Number(r.approver_user_id) : null,
    approverName: r.approver_name ?? null,
    decisionBy: r.decision_by !== null && r.decision_by !== undefined ? Number(r.decision_by) : null,
    decisionAt: r.decision_at ?? null,
    decisionComment: r.decision_comment ?? null,
    submittedAt: r.submitted_at,
  };
}

export async function listMyRequests(repo, { page = 1, pageSize = 25 } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const ps = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const countRow = await repo.db.prepare("SELECT COUNT(*) AS cnt FROM leave_requests WHERE company_id = ? AND user_id = ?").bind(repo.companyId, repo.tenant.userId).first();
  const res = await repo.db
    .prepare(
      `SELECT lr.*, lt.name AS leave_type_name, eu.display_name AS employee_name, au.display_name AS approver_name
       FROM leave_requests lr
       JOIN leave_types lt ON lt.company_id = lr.company_id AND lt.id = lr.leave_type_id
       JOIN users eu ON eu.company_id = lr.company_id AND eu.id = lr.user_id
       LEFT JOIN users au ON au.company_id = lr.company_id AND au.id = lr.approver_user_id
       WHERE lr.company_id = ? AND lr.user_id = ?
       ORDER BY lr.submitted_at DESC LIMIT ? OFFSET ?`,
    )
    .bind(repo.companyId, repo.tenant.userId, ps, (p - 1) * ps)
    .all();
  return { items: (res.results || []).map(mapLeaveRequest), totalCount: Number(countRow?.cnt ?? 0), page: p, pageSize: ps };
}

export async function listApprovalInbox(repo, { page = 1, pageSize = 25 } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const ps = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const isHr = HR_ADMIN_ROLES.has(repo.tenant.role);
  const res = await repo.db
    .prepare(
      `SELECT lr.*, lt.name AS leave_type_name, eu.display_name AS employee_name, au.display_name AS approver_name
       FROM leave_requests lr
       JOIN leave_types lt ON lt.company_id = lr.company_id AND lt.id = lr.leave_type_id
       JOIN users eu ON eu.company_id = lr.company_id AND eu.id = lr.user_id
       LEFT JOIN users au ON au.company_id = lr.company_id AND au.id = lr.approver_user_id
       WHERE lr.company_id = ? AND lr.status = 'pending'
         AND (? = 1 OR lr.approver_user_id = ?)
       ORDER BY lr.submitted_at DESC`,
    )
    .bind(repo.companyId, isHr ? 1 : 0, repo.tenant.userId)
    .all();
  const all = res.results || [];
  const slice = all.slice((p - 1) * ps, p * ps).map(mapLeaveRequest);
  return { items: slice, totalCount: all.length, page: p, pageSize: ps };
}

export async function createLeaveRequest(repo, body, correlationId = "") {
  const leaveTypeId = Number(body?.leaveTypeId);
  const startDate = parseDateOnly(body?.startDate, "startDate");
  const endDate = parseDateOnly(body?.endDate, "endDate");
  const today = new Date().toISOString().slice(0, 10);
  if (endDate < startDate || startDate < today) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Leave requests must have valid future-or-current dates.");
  }
  if (dateToDayNumber(endDate) - dateToDayNumber(startDate) > 366) {
    throw new GatewayError(400, "VALIDATION_ERROR", "The requested date range cannot exceed 367 calendar days.");
  }
  const reason = String(body?.reason ?? "").trim();
  if (!reason || reason.length > 2000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A reason of up to 2,000 characters is required.");
  }
  const lt = await repo.db.prepare("SELECT company_id, id, code, name, description, is_paid, requires_attachment, requires_approval, annual_allowance_days, maximum_consecutive_days, is_active, version, created_at, updated_at FROM leave_types WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, leaveTypeId).first();
  if (!lt) throw new GatewayError(404, "NOT_FOUND", "Leave type not found.");
  if (Number(lt.requires_attachment) === 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "This leave type requires supporting evidence upload before requests can be submitted.");
  }

  const holRes = await repo.db.prepare("SELECT holiday_date, is_recurring FROM company_holidays WHERE company_id = ? AND is_active = 1 LIMIT 500").bind(repo.companyId).all();
  const holidays = expandHolidayDates(holRes.results || [], startDate, endDate);
  const cal = await loadWorkCalendarSettings(repo.db, repo.companyId);
  const daysByYear = countWorkingDaysByYear(startDate, endDate, holidays, cal.weekendDays);
  const totalDays = Object.values(daysByYear).reduce((s, v) => s + v, 0);
  if (totalDays <= 0) throw new GatewayError(400, "VALIDATION_ERROR", "The selected date range contains no working days.");
  if (Number(lt.maximum_consecutive_days) > 0 && totalDays > Number(lt.maximum_consecutive_days)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `This leave type permits at most ${lt.maximum_consecutive_days} working days per request.`);
  }

  const overlap = await repo.db
    .prepare(
      `SELECT id FROM leave_requests
       WHERE company_id = ? AND user_id = ? AND status IN ('pending', 'approved')
         AND start_date <= ? AND end_date >= ? LIMIT 1`,
    )
    .bind(repo.companyId, repo.tenant.userId, endDate, startDate)
    .first();
  if (overlap) throw new GatewayError(409, "CONFLICT", "This request overlaps another pending or approved leave request.");

  const allocations = [];
  for (const [yrStr, days] of Object.entries(daysByYear).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const yr = Number(yrStr);
    const bal = await repo.db
      .prepare("SELECT company_id, id, user_id, leave_type_id, year, allocated_days, carried_over_days, used_days, pending_days, version, updated_at FROM leave_balances WHERE company_id = ? AND user_id = ? AND leave_type_id = ? AND year = ?")
      .bind(repo.companyId, repo.tenant.userId, leaveTypeId, yr)
      .first();
    if (!bal) throw new GatewayError(409, "CONFLICT", `No leave balance has been allocated for ${yr}. Contact HR.`);
    const available = Number(bal.allocated_days) + Number(bal.carried_over_days) - Number(bal.used_days) - Number(bal.pending_days);
    if (available < days) {
      throw new GatewayError(409, "CONFLICT", `Insufficient leave balance for ${yr}. Available: ${available} days; required: ${days} days.`);
    }
    allocations.push({ bal, yr, days });
  }

  const approverId = await getPrimaryLineManager(repo.db, repo.companyId, repo.tenant.userId, today);
  const requiresApproval = Number(lt.requires_approval) === 1;
  const status = requiresApproval ? "pending" : "approved";
  const reqId = await repo.allocateId("leave_requests");
  const ts = nowIso();
  const stmts = [
    repo.db.prepare(
      `INSERT INTO leave_requests
         (company_id, id, user_id, leave_type_id, start_date, end_date, requested_days, reason, status, approver_user_id, decision_by, decision_at, decision_comment, version, submitted_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).bind(
      repo.companyId, reqId, repo.tenant.userId, leaveTypeId, startDate, endDate, totalDays, reason, status,
      approverId, requiresApproval ? null : repo.tenant.userId, requiresApproval ? null : ts,
      requiresApproval ? null : "Automatically approved by leave type policy.", ts, ts,
    ),
  ];
  for (const alloc of allocations) {
    const allocId = await repo.allocateId("leave_request_balance_allocations");
    if (requiresApproval) {
      stmts.push(
        repo.db.prepare("UPDATE leave_balances SET pending_days = pending_days + ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
          .bind(alloc.days, ts, repo.companyId, Number(alloc.bal.id)),
      );
    } else {
      stmts.push(
        repo.db.prepare("UPDATE leave_balances SET used_days = used_days + ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?")
          .bind(alloc.days, ts, repo.companyId, Number(alloc.bal.id)),
      );
    }
    stmts.push(
      repo.db.prepare(
        `INSERT INTO leave_request_balance_allocations (company_id, id, leave_request_id, leave_balance_id, leave_year, allocated_days, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(repo.companyId, allocId, reqId, Number(alloc.bal.id), alloc.yr, alloc.days, ts),
    );
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_LEAVE_REQUEST",
      entityType: "LeaveRequest", entityId: reqId, correlationId,
      metadata: { leaveTypeId, startDate, endDate, totalDays, status },
    }),
  );
  await repo.db.batch(stmts);
  return { leaveRequestId: reqId, startDate, endDate, requestedDays: totalDays, status };
}

export async function decideLeaveRequest(repo, leaveRequestId, body, correlationId = "") {
  const lr = await repo.db.prepare("SELECT company_id, id, user_id, leave_type_id, start_date, end_date, requested_days, reason, status, approver_user_id, decision_by, decision_at, decision_comment, version, submitted_at, updated_at FROM leave_requests WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(leaveRequestId)).first();
  if (!lr) throw new GatewayError(404, "NOT_FOUND", "Leave request not found.");
  if (lr.status !== "pending") throw new GatewayError(409, "CONFLICT", "Only pending leave requests can be decided.");
  if (Number(lr.user_id) === repo.tenant.userId) {
    throw new GatewayError(403, "FORBIDDEN", "You cannot approve or reject your own leave request.");
  }
  if (!HR_ADMIN_ROLES.has(repo.tenant.role) && Number(lr.approver_user_id) !== repo.tenant.userId) {
    throw new GatewayError(403, "FORBIDDEN", "Only the assigned approver or HR/CEO/Admin may decide this request.");
  }
  const approve = Boolean(body?.approve);
  const comment = String(body?.comment ?? "").trim().slice(0, 2000) || null;
  const allocRes = await repo.db
    .prepare("SELECT company_id, id, leave_request_id, leave_balance_id, leave_year, allocated_days, created_at FROM leave_request_balance_allocations WHERE company_id = ? AND leave_request_id = ?")
    .bind(repo.companyId, Number(leaveRequestId))
    .all();
  const allocs = allocRes.results || [];
  if (allocs.length === 0) {
    throw new GatewayError(409, "CONFLICT", "Leave request has no valid annual balance allocation ledger.");
  }
  const ts = nowIso();
  const nextStatus = approve ? "approved" : "rejected";
  const stmts = [
    repo.db.prepare(
      `UPDATE leave_requests SET status = ?, decision_by = ?, decision_at = ?, decision_comment = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'pending'`,
    ).bind(nextStatus, repo.tenant.userId, ts, comment, ts, repo.companyId, Number(leaveRequestId)),
  ];
  for (const a of allocs) {
    if (approve) {
      stmts.push(
        repo.db.prepare(
          "UPDATE leave_balances SET pending_days = MAX(0, pending_days - ?), used_days = used_days + ?, version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?",
        ).bind(Number(a.allocated_days), Number(a.allocated_days), ts, repo.companyId, Number(a.leave_balance_id)),
      );
    } else {
      stmts.push(
        repo.db.prepare(
          "UPDATE leave_balances SET pending_days = MAX(0, pending_days - ?), version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?",
        ).bind(Number(a.allocated_days), ts, repo.companyId, Number(a.leave_balance_id)),
      );
    }
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: approve ? "APPROVE_LEAVE" : "REJECT_LEAVE",
      entityType: "LeaveRequest", entityId: leaveRequestId, correlationId, metadata: { approve, comment },
    }),
  );
  await repo.db.batch(stmts);
  return { leaveRequestId: Number(leaveRequestId), status: nextStatus, decisionAt: ts };
}

export async function cancelLeaveRequest(repo, leaveRequestId, body, correlationId = "") {
  const lr = await repo.db
    .prepare("SELECT company_id, id, user_id, leave_type_id, start_date, end_date, requested_days, reason, status, approver_user_id, decision_by, decision_at, decision_comment, version, submitted_at, updated_at FROM leave_requests WHERE company_id = ? AND id = ? AND user_id = ?")
    .bind(repo.companyId, Number(leaveRequestId), repo.tenant.userId)
    .first();
  if (!lr) throw new GatewayError(404, "NOT_FOUND", "Leave request not found.");
  if (lr.status !== "pending") throw new GatewayError(409, "CONFLICT", "Only pending leave requests can be cancelled by the employee.");
  const allocRes = await repo.db
    .prepare("SELECT company_id, id, leave_request_id, leave_balance_id, leave_year, allocated_days, created_at FROM leave_request_balance_allocations WHERE company_id = ? AND leave_request_id = ?")
    .bind(repo.companyId, Number(leaveRequestId))
    .all();
  const ts = nowIso();
  const reason = String(body?.reason ?? "").trim().slice(0, 2000) || null;
  const stmts = [
    repo.db.prepare(
      `UPDATE leave_requests SET status = 'cancelled', decision_comment = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'pending'`,
    ).bind(reason, ts, repo.companyId, Number(leaveRequestId)),
  ];
  for (const a of allocRes.results || []) {
    stmts.push(
      repo.db.prepare(
        "UPDATE leave_balances SET pending_days = MAX(0, pending_days - ?), version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?",
      ).bind(Number(a.allocated_days), ts, repo.companyId, Number(a.leave_balance_id)),
    );
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CANCEL_LEAVE",
      entityType: "LeaveRequest", entityId: leaveRequestId, correlationId, metadata: { reason },
    }),
  );
  await repo.db.batch(stmts);
  return { leaveRequestId: Number(leaveRequestId), status: "cancelled" };
}

export async function getCalendarSettings(repo) {
  const cal = await loadWorkCalendarSettings(repo.db, repo.companyId);
  return {
    weekendDays: cal.weekendDays,
    timeZoneId: cal.timeZoneId,
    dayNames: cal.weekendDays.map((d) => DAY_NAMES[d] || String(d)),
    version: cal.version,
  };
}

export async function updateCalendarSettings(repo, body, correlationId = "") {
  const raw = Array.isArray(body?.weekendDays) ? [...new Set(body.weekendDays.map(Number))] : [];
  if (raw.some((d) => !Number.isInteger(d) || d < 0 || d > 6) || raw.length >= 7) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Weekend days must be distinct integers 0–6 (at least 1 working day required).");
  }
  raw.sort((a, b) => a - b);
  const current = await loadWorkCalendarSettings(repo.db, repo.companyId);
  const tz = body?.timeZoneId ? String(body.timeZoneId).trim() : current.timeZoneId;
  if (!isValidTimeZone(tz)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Invalid IANA time zone '${tz}'.`);
  }
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO company_work_calendars (company_id, weekend_days_json, time_zone_id, version, updated_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(company_id) DO UPDATE SET weekend_days_json = excluded.weekend_days_json, time_zone_id = excluded.time_zone_id, version = version + 1, updated_at = excluded.updated_at`,
    ).bind(repo.companyId, JSON.stringify(raw), tz, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPDATE_WORK_CALENDAR",
      entityType: "CompanyWorkCalendar", entityId: repo.companyId, correlationId, metadata: { weekendDays: raw, timeZoneId: tz },
    }),
  ]);
  return { weekendDays: raw, timeZoneId: tz };
}

export async function listHolidays(repo, yearParam) {
  const selectedYear = yearParam ? Number(yearParam) : new Date().getUTCFullYear();
  if (!Number.isInteger(selectedYear) || selectedYear < 2000 || selectedYear > 2200) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Year must be between 2000 and 2200.");
  }
  const res = await repo.db
    .prepare("SELECT company_id, id, name, holiday_date, is_recurring, is_active, created_at FROM company_holidays WHERE company_id = ? AND is_active = 1 ORDER BY holiday_date ASC")
    .bind(repo.companyId)
    .all();
  const byDate = new Map();
  for (const r of res.results || []) {
    const isRec = Number(r.is_recurring) === 1;
    const origYear = Number(String(r.holiday_date).slice(0, 4));
    if (!isRec && origYear !== selectedYear) continue;
    const displayDate = isRec ? `${selectedYear}-${String(r.holiday_date).slice(5)}` : r.holiday_date;
    if (displayDate.endsWith("02-29")) {
      const leap = (selectedYear % 4 === 0 && selectedYear % 100 !== 0) || selectedYear % 400 === 0;
      if (!leap) continue;
    }
    if (!byDate.has(displayDate)) {
      byDate.set(displayDate, {
        companyHolidayId: Number(r.id),
        name: r.name,
        holidayDate: displayDate,
        isRecurring: isRec,
      });
    }
  }
  const items = [...byDate.values()].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  return { items };
}

export async function createHoliday(repo, body, correlationId = "") {
  const name = String(body?.name ?? "").trim();
  if (!name || name.length > 160) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Holiday name is required and must not exceed 160 characters.");
  }
  const holidayDate = parseDateOnly(body?.holidayDate, "holidayDate");
  const isRecurring = body?.isRecurring ? 1 : 0;
  const md = holidayDate.slice(5);
  const existing = await repo.db
    .prepare("SELECT holiday_date, is_recurring FROM company_holidays WHERE company_id = ? AND is_active = 1")
    .bind(repo.companyId)
    .all();
  const conflict = (existing.results || []).some((h) =>
    h.holiday_date === holidayDate ||
    (Number(h.is_recurring) === 1 && String(h.holiday_date).slice(5) === md) ||
    (isRecurring === 1 && String(h.holiday_date).slice(5) === md),
  );
  if (conflict) throw new GatewayError(409, "CONFLICT", "A holiday is already configured for this date.");
  const id = await repo.allocateId("company_holidays");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO company_holidays (company_id, id, name, holiday_date, is_recurring, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).bind(repo.companyId, id, name, holidayDate, isRecurring, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_HOLIDAY",
      entityType: "CompanyHoliday", entityId: id, correlationId, metadata: { name, holidayDate, isRecurring: isRecurring === 1 },
    }),
  ]);
  return { companyHolidayId: id, name, holidayDate, isRecurring: isRecurring === 1 };
}
