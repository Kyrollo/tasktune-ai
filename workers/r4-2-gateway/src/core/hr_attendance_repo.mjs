// Phase 6 — Attendance, Shifts & Correction-Approval Repository (Pure D1)
// Zero node:* imports, zero BEGIN/COMMIT/ROLLBACK, every query filtered by company_id.

import { GatewayError } from "./errors.mjs";
import {
  HR_ADMIN_ROLES,
  addDays,
  buildUtcShiftWindow,
  calculateEarlyLeaveMinutes,
  calculateLateMinutes,
  calculateWorkedMinutes,
  dateToDayNumber,
  expandHolidayDates,
  getDayOfWeek,
  getLocalDateInZone,
  getVisibleEmployeeIds,
  getWeekdayMask,
  loadWorkCalendarSettings,
  nowIso,
  parseDateOnly,
  parseTimeOnly,
  resolveAttendanceStatus,
} from "./hr_scope.mjs";

function mapShift(r) {
  return {
    workShiftId: Number(r.id),
    name: r.name,
    startTime: r.start_time,
    endTime: r.end_time,
    breakMinutes: Number(r.break_minutes),
    graceMinutes: Number(r.grace_minutes),
    isActive: Number(r.is_active) === 1,
    isOvernight: r.end_time <= r.start_time,
    version: Number(r.version ?? 1),
  };
}

function mapAttendance(r) {
  return {
    attendanceRecordId: Number(r.id),
    userId: Number(r.user_id),
    workDate: r.work_date,
    workShiftId: Number(r.work_shift_id),
    scheduledStartUtc: r.scheduled_start_utc,
    scheduledEndUtc: r.scheduled_end_utc,
    checkInUtc: r.check_in_utc ?? null,
    checkOutUtc: r.check_out_utc ?? null,
    status: r.status,
    lateMinutes: Number(r.late_minutes ?? 0),
    earlyLeaveMinutes: Number(r.early_leave_minutes ?? 0),
    workedMinutes: Number(r.worked_minutes ?? 0),
    breakMinutes: Number(r.break_minutes ?? 0),
    captureSource: r.capture_source,
    isManualAdjustment: Number(r.is_manual_adjustment) === 1,
    notes: r.notes ?? null,
    version: Number(r.version ?? 1),
  };
}

function mapCorrection(r) {
  return {
    correctionId: Number(r.id),
    attendanceRecordId: Number(r.attendance_record_id),
    userId: Number(r.user_id),
    employeeName: r.employee_name ?? undefined,
    workDate: r.work_date,
    requestedCheckInUtc: r.requested_check_in_utc,
    requestedCheckOutUtc: r.requested_check_out_utc ?? null,
    reason: r.reason,
    status: r.status,
    reviewedBy: r.reviewed_by !== null && r.reviewed_by !== undefined ? Number(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ?? null,
    reviewComment: r.review_comment ?? null,
    version: Number(r.version ?? 1),
    createdAt: r.created_at,
  };
}

function validateShiftBody(body) {
  const name = String(body?.name ?? "").trim();
  if (!name || name.length > 120) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Shift name is required and must not exceed 120 characters.");
  }
  const startTime = parseTimeOnly(body?.startTime, "startTime");
  const endTime = parseTimeOnly(body?.endTime, "endTime");
  if (startTime === endTime) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Shift start and end times must be different.");
  }
  const breakMinutes = Number(body?.breakMinutes ?? 0);
  const graceMinutes = Number(body?.graceMinutes ?? 0);
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 720) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Break duration must be between 0 and 720 minutes.");
  }
  if (!Number.isInteger(graceMinutes) || graceMinutes < 0 || graceMinutes > 180) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Grace period must be between 0 and 180 minutes.");
  }
  return { name, startTime, endTime, breakMinutes, graceMinutes, isActive: body?.isActive === undefined ? 1 : (body.isActive ? 1 : 0) };
}

function validateDateRange(from, to, maxSpan = 92) {
  const end = to ? parseDateOnly(to, "to") : new Date().toISOString().slice(0, 10);
  const start = from ? parseDateOnly(from, "from") : addDays(end, -30);
  const span = dateToDayNumber(end) - dateToDayNumber(start);
  if (span < 0) throw new GatewayError(400, "VALIDATION_ERROR", "End date cannot be earlier than start date.");
  if (span > maxSpan) throw new GatewayError(400, "VALIDATION_ERROR", `Date range cannot exceed ${maxSpan + 1} calendar days.`);
  return { start, end };
}

async function findShiftForDate(db, companyId, userId, workDate, timeZoneId) {
  const dayMask = getWeekdayMask(getDayOfWeek(workDate));
  const row = await db
    .prepare(
      `SELECT ws.id, ws.name, ws.start_time, ws.end_time, ws.break_minutes, ws.grace_minutes
       FROM employee_shift_assignments esa
       JOIN work_shifts ws ON ws.company_id = esa.company_id AND ws.id = esa.work_shift_id
       WHERE esa.company_id = ? AND esa.user_id = ? AND ws.is_active = 1
         AND (esa.days_of_week_mask & ?) != 0
         AND esa.effective_from <= ?
         AND (esa.effective_to IS NULL OR esa.effective_to >= ?)
       ORDER BY esa.effective_from DESC LIMIT 1`,
    )
    .bind(Number(companyId), Number(userId), dayMask, workDate, workDate)
    .first();
  if (!row) return null;
  const win = buildUtcShiftWindow(workDate, row.start_time, row.end_time, timeZoneId);
  return {
    workShiftId: Number(row.id),
    shiftName: row.name,
    startTime: row.start_time,
    endTime: row.end_time,
    breakMinutes: Number(row.break_minutes),
    graceMinutes: Number(row.grace_minutes),
    scheduledStartUtc: win.startUtc,
    scheduledEndUtc: win.endUtc,
  };
}

export async function listShifts(repo) {
  const res = await repo.db
    .prepare("SELECT company_id, id, name, start_time, end_time, break_minutes, grace_minutes, is_active, version, created_at, updated_at FROM work_shifts WHERE company_id = ? AND is_active = 1 ORDER BY start_time ASC, name ASC")
    .bind(repo.companyId)
    .all();
  return { items: (res.results || []).map(mapShift) };
}

export async function createShift(repo, body, correlationId = "") {
  const data = validateShiftBody(body);
  const dup = await repo.db
    .prepare("SELECT id FROM work_shifts WHERE company_id = ? AND name = ?")
    .bind(repo.companyId, data.name)
    .first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A shift with this name already exists.");
  const id = await repo.allocateId("work_shifts");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO work_shifts (company_id, id, name, start_time, end_time, break_minutes, grace_minutes, is_active, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    ).bind(repo.companyId, id, data.name, data.startTime, data.endTime, data.breakMinutes, data.graceMinutes, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_WORK_SHIFT",
      entityType: "WorkShift", entityId: id, correlationId, metadata: data,
    }),
  ]);
  return { workShiftId: id, name: data.name, startTime: data.startTime, endTime: data.endTime, breakMinutes: data.breakMinutes, graceMinutes: data.graceMinutes, isOvernight: data.endTime <= data.startTime, isActive: true, version: 1 };
}

export async function updateShift(repo, shiftId, body, correlationId = "") {
  const data = validateShiftBody(body);
  const existing = await repo.db
    .prepare("SELECT company_id, id, name, start_time, end_time, break_minutes, grace_minutes, is_active, version, created_at, updated_at FROM work_shifts WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(shiftId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Work shift not found.");
  const dup = await repo.db
    .prepare("SELECT id FROM work_shifts WHERE company_id = ? AND id != ? AND name = ?")
    .bind(repo.companyId, Number(shiftId), data.name)
    .first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A shift with this name already exists.");
  const expectedVersion = body?.expectedVersion !== undefined ? Number(body.expectedVersion) : Number(existing.version);
  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE work_shifts SET name = ?, start_time = ?, end_time = ?, break_minutes = ?, grace_minutes = ?, is_active = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND version = ?`,
    )
    .bind(data.name, data.startTime, data.endTime, data.breakMinutes, data.graceMinutes, data.isActive, ts, repo.companyId, Number(shiftId), expectedVersion)
    .run();
  if (!upd.meta?.changes) throw new GatewayError(409, "VERSION_CONFLICT", "Work shift was modified by another request.");
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPDATE_WORK_SHIFT",
    entityType: "WorkShift", entityId: shiftId, correlationId, metadata: data,
  });
  return { workShiftId: Number(shiftId), ...data, isActive: data.isActive === 1, version: expectedVersion + 1 };
}

export async function getAssignments(repo, targetUserId) {
  const uid = Number(targetUserId);
  if (uid !== repo.tenant.userId) {
    const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
    if (!visible.has(uid)) throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  }
  const cal = await loadWorkCalendarSettings(repo.db, repo.companyId);
  const today = getLocalDateInZone(new Date(), cal.timeZoneId);
  const todayMask = getWeekdayMask(getDayOfWeek(today));
  const res = await repo.db
    .prepare(
      `SELECT esa.*, ws.name AS shift_name, ws.start_time, ws.end_time, ws.break_minutes, ws.grace_minutes
       FROM employee_shift_assignments esa
       JOIN work_shifts ws ON ws.company_id = esa.company_id AND ws.id = esa.work_shift_id
       WHERE esa.company_id = ? AND esa.user_id = ?
       ORDER BY esa.effective_from DESC`,
    )
    .bind(repo.companyId, uid)
    .all();
  const items = (res.results || []).map((r) => {
    const mask = Number(r.days_of_week_mask);
    return {
      employeeShiftAssignmentId: Number(r.id),
      userId: Number(r.user_id),
      workShiftId: Number(r.work_shift_id),
      shiftName: r.shift_name,
      startTime: r.start_time,
      endTime: r.end_time,
      breakMinutes: Number(r.break_minutes),
      graceMinutes: Number(r.grace_minutes),
      daysOfWeekMask: mask,
      scheduledDays: [0, 1, 2, 3, 4, 5, 6].filter((d) => (mask & (1 << d)) !== 0),
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to ?? null,
      isCurrent: r.effective_from <= today && (!r.effective_to || r.effective_to >= today) && (mask & todayMask) !== 0,
    };
  });
  return { userId: uid, items };
}

export async function assignShift(repo, body, correlationId = "") {
  const userId = Number(body?.userId);
  const workShiftId = Number(body?.workShiftId);
  const daysOfWeekMask = Number(body?.daysOfWeekMask);
  if (!Number.isSafeInteger(userId) || userId < 1 || !Number.isSafeInteger(workShiftId) || workShiftId < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Valid userId and workShiftId are required.");
  }
  if (!Number.isInteger(daysOfWeekMask) || daysOfWeekMask < 1 || daysOfWeekMask > 127) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Select at least one scheduled weekday.");
  }
  const effectiveFrom = parseDateOnly(body?.effectiveFrom, "effectiveFrom");
  const effectiveTo = body?.effectiveTo ? parseDateOnly(body.effectiveTo, "effectiveTo") : null;
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Assignment end date cannot be earlier than its start date.");
  }
  const emp = await repo.db.prepare("SELECT id FROM users WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, userId).first();
  if (!emp) throw new GatewayError(404, "NOT_FOUND", "An active employee in this company was not found.");
  const shift = await repo.db.prepare("SELECT id FROM work_shifts WHERE company_id = ? AND id = ? AND is_active = 1").bind(repo.companyId, workShiftId).first();
  if (!shift) throw new GatewayError(404, "NOT_FOUND", "An active work shift in this company was not found.");

  const endBound = effectiveTo || "9999-12-31";
  const overlap = await repo.db
    .prepare(
      `SELECT id FROM employee_shift_assignments
       WHERE company_id = ? AND user_id = ? AND (days_of_week_mask & ?) != 0
         AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?) LIMIT 1`,
    )
    .bind(repo.companyId, userId, daysOfWeekMask, endBound, effectiveFrom)
    .first();
  if (overlap) {
    throw new GatewayError(409, "CONFLICT", "This employee already has an overlapping shift assignment for one or more selected weekdays.");
  }
  const id = await repo.allocateId("employee_shift_assignments");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO employee_shift_assignments (company_id, id, user_id, work_shift_id, days_of_week_mask, effective_from, effective_to, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(repo.companyId, id, userId, workShiftId, daysOfWeekMask, effectiveFrom, effectiveTo, repo.tenant.userId, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "ASSIGN_SHIFT",
      entityType: "EmployeeShiftAssignment", entityId: id, correlationId,
      metadata: { userId, workShiftId, daysOfWeekMask, effectiveFrom, effectiveTo },
    }),
  ]);
  return { employeeShiftAssignmentId: id, userId, workShiftId, daysOfWeekMask, effectiveFrom, effectiveTo };
}

export async function closeAssignment(repo, assignmentId, body, correlationId = "") {
  const row = await repo.db
    .prepare("SELECT company_id, id, user_id, work_shift_id, days_of_week_mask, effective_from, effective_to, created_by, created_at FROM employee_shift_assignments WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(assignmentId))
    .first();
  if (!row) throw new GatewayError(404, "NOT_FOUND", "Shift assignment not found.");
  const closeDate = body?.effectiveTo ? parseDateOnly(body.effectiveTo, "effectiveTo") : new Date().toISOString().slice(0, 10);
  if (closeDate < row.effective_from) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Assignment end date cannot be earlier than its start date.");
  }
  if (row.effective_to && row.effective_to <= closeDate) {
    throw new GatewayError(409, "CONFLICT", "This assignment is already closed.");
  }
  await repo.db.batch([
    repo.db.prepare("UPDATE employee_shift_assignments SET effective_to = ? WHERE company_id = ? AND id = ?")
      .bind(closeDate, repo.companyId, Number(assignmentId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CLOSE_SHIFT_ASSIGNMENT",
      entityType: "EmployeeShiftAssignment", entityId: assignmentId, correlationId, metadata: { effectiveTo: closeDate },
    }),
  ]);
  return { employeeShiftAssignmentId: Number(assignmentId), effectiveTo: closeDate };
}

export async function getMyToday(repo) {
  const cal = await loadWorkCalendarSettings(repo.db, repo.companyId);
  const now = new Date();
  const workDate = getLocalDateInZone(now, cal.timeZoneId);
  const shift = await findShiftForDate(repo.db, repo.companyId, repo.tenant.userId, workDate, cal.timeZoneId);
  const record = await repo.db
    .prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND user_id = ? AND work_date = ?")
    .bind(repo.companyId, repo.tenant.userId, workDate)
    .first();
  return {
    workDate,
    localNow: now.toISOString(),
    timeZoneId: cal.timeZoneId,
    shiftAssigned: Boolean(shift),
    shift,
    attendance: record ? mapAttendance(record) : null,
    canClockIn: Boolean(shift) && !(record?.check_in_utc),
    canClockOut: Boolean(record?.check_in_utc && !record?.check_out_utc),
  };
}

export async function clockIn(repo, correlationId = "") {
  const cal = await loadWorkCalendarSettings(repo.db, repo.companyId);
  const now = new Date();
  const nowStr = now.toISOString();
  const workDate = getLocalDateInZone(now, cal.timeZoneId);

  const existing = await repo.db
    .prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND user_id = ? AND work_date = ?")
    .bind(repo.companyId, repo.tenant.userId, workDate)
    .first();
  if (existing?.check_in_utc) {
    throw new GatewayError(409, "CONFLICT", "You have already clocked in for this work date.");
  }

  const leave = await repo.db
    .prepare(
      `SELECT id FROM leave_requests
       WHERE company_id = ? AND user_id = ? AND status = 'approved'
         AND start_date <= ? AND end_date >= ? LIMIT 1`,
    )
    .bind(repo.companyId, repo.tenant.userId, workDate, workDate)
    .first();
  if (leave) {
    throw new GatewayError(409, "CONFLICT", "An approved leave request covers today. Contact HR if your attendance needs to be recorded.");
  }

  const shift = await findShiftForDate(repo.db, repo.companyId, repo.tenant.userId, workDate, cal.timeZoneId);
  if (!shift) {
    throw new GatewayError(409, "CONFLICT", "No active work shift is assigned to you for today. Contact HR before clocking in.");
  }

  const lateMinutes = calculateLateMinutes(shift.scheduledStartUtc, nowStr, shift.graceMinutes);
  const status = resolveAttendanceStatus(lateMinutes, 0);
  let recordId = existing ? Number(existing.id) : await repo.allocateId("attendance_records");

  if (existing) {
    await repo.db.batch([
      repo.db.prepare(
        `UPDATE attendance_records SET check_in_utc = ?, late_minutes = ?, status = ?, capture_source = 'web', version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ? AND check_in_utc IS NULL`,
      ).bind(nowStr, lateMinutes, status, nowStr, repo.companyId, recordId),
      repo.audit.prepareInsert({
        companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CLOCK_IN",
        entityType: "AttendanceRecord", entityId: recordId, correlationId, metadata: { workDate, lateMinutes, status },
      }),
    ]);
  } else {
    await repo.db.batch([
      repo.db.prepare(
        `INSERT INTO attendance_records
           (company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc,
            status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'web', 0, 1, ?, ?)`,
      ).bind(
        repo.companyId, recordId, repo.tenant.userId, shift.workShiftId, workDate,
        shift.scheduledStartUtc, shift.scheduledEndUtc, nowStr, status, lateMinutes, shift.breakMinutes, nowStr, nowStr,
      ),
      repo.audit.prepareInsert({
        companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CLOCK_IN",
        entityType: "AttendanceRecord", entityId: recordId, correlationId, metadata: { workDate, lateMinutes, status },
      }),
    ]);
  }
  const updated = await repo.db.prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND id = ?").bind(repo.companyId, recordId).first();
  return { message: "Clock-in recorded.", attendance: mapAttendance(updated) };
}

export async function clockOut(repo, correlationId = "") {
  const nowStr = nowIso();
  const record = await repo.db
    .prepare(
      `SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records
       WHERE company_id = ? AND user_id = ? AND check_in_utc IS NOT NULL AND check_out_utc IS NULL
       ORDER BY work_date DESC LIMIT 1`,
    )
    .bind(repo.companyId, repo.tenant.userId)
    .first();
  if (!record) throw new GatewayError(409, "CONFLICT", "There is no open attendance session to clock out from.");
  const diffHours = (Date.parse(nowStr) - Date.parse(record.check_in_utc)) / 3600000;
  if (diffHours < 0) throw new GatewayError(409, "CONFLICT", "The server clock is earlier than the stored check-in time.");
  if (diffHours > 24) throw new GatewayError(409, "CONFLICT", "This attendance session is older than 24 hours and needs an HR correction.");

  const shift = await repo.db.prepare("SELECT grace_minutes FROM work_shifts WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(record.work_shift_id)).first();
  if (!shift) throw new GatewayError(409, "CONFLICT", "The assigned shift no longer exists. HR must reconcile this record.");

  const earlyLeaveMinutes = calculateEarlyLeaveMinutes(record.scheduled_end_utc, nowStr, Number(shift.grace_minutes));
  const workedMinutes = calculateWorkedMinutes(record.check_in_utc, nowStr, Number(record.break_minutes));
  const status = resolveAttendanceStatus(Number(record.late_minutes), earlyLeaveMinutes);

  const upd = await repo.db
    .prepare(
      `UPDATE attendance_records SET check_out_utc = ?, early_leave_minutes = ?, worked_minutes = ?, status = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND check_out_utc IS NULL`,
    )
    .bind(nowStr, earlyLeaveMinutes, workedMinutes, status, nowStr, repo.companyId, Number(record.id))
    .run();
  if (!upd.meta?.changes) throw new GatewayError(409, "CONFLICT", "Attendance record was updated by another request.");
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CLOCK_OUT",
    entityType: "AttendanceRecord", entityId: record.id, correlationId,
    metadata: { earlyLeaveMinutes, workedMinutes, status },
  });
  const updated = await repo.db.prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(record.id)).first();
  return { message: "Clock-out recorded.", attendance: mapAttendance(updated) };
}

export async function getMyTimesheet(repo, from, to) {
  const { start, end } = validateDateRange(from, to, 92);
  const res = await repo.db
    .prepare(
      `SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records
       WHERE company_id = ? AND user_id = ? AND work_date >= ? AND work_date <= ?
       ORDER BY work_date DESC`,
    )
    .bind(repo.companyId, repo.tenant.userId, start, end)
    .all();
  const items = (res.results || []).map(mapAttendance);
  return {
    from: start,
    to: end,
    items,
    summary: {
      recordedDays: items.length,
      lateDays: items.filter((x) => x.lateMinutes > 0).length,
      earlyLeaveDays: items.filter((x) => x.earlyLeaveMinutes > 0).length,
      totalWorkedMinutes: items.reduce((s, x) => s + x.workedMinutes, 0),
    },
  };
}

export async function getTeamAttendance(repo, from, to, employeeUserId = null) {
  const { start, end } = validateDateRange(from, to, 92);
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const targetId = employeeUserId ? Number(employeeUserId) : null;
  if (targetId && !visible.has(targetId)) {
    throw new GatewayError(404, "NOT_FOUND", "Employee not found.");
  }
  const userRows = await repo.db
    .prepare(
      `SELECT u.id, u.display_name, d.department_name
       FROM users u
       LEFT JOIN user_org_assignments uoa ON uoa.company_id = u.company_id AND uoa.user_id = u.id
       LEFT JOIN departments d ON d.company_id = uoa.company_id AND d.id = uoa.department_id
       WHERE u.company_id = ? AND u.is_active = 1`,
    )
    .bind(repo.companyId)
    .all();
  const userMap = new Map();
  for (const u of userRows.results || []) {
    if (visible.has(Number(u.id)) && (!targetId || Number(u.id) === targetId)) {
      userMap.set(Number(u.id), { name: u.display_name, department: u.department_name ?? null });
    }
  }
  const recRes = await repo.db
    .prepare(
      `SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records
       WHERE company_id = ? AND work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC, user_id ASC`,
    )
    .bind(repo.companyId, start, end)
    .all();
  const items = [];
  for (const r of recRes.results || []) {
    const person = userMap.get(Number(r.user_id));
    if (!person) continue;
    items.push({ ...mapAttendance(r), employeeName: person.name, department: person.department });
  }
  return {
    from: start,
    to: end,
    items,
    summary: {
      recordedSessions: items.length,
      lateSessions: items.filter((x) => x.lateMinutes > 0).length,
      earlyLeaveSessions: items.filter((x) => x.earlyLeaveMinutes > 0).length,
      totalWorkedMinutes: items.reduce((s, x) => s + x.workedMinutes, 0),
      employeesWithRecords: new Set(items.map((x) => x.userId)).size,
    },
  };
}

export async function generateSchedule(repo, body, correlationId = "") {
  const { start, end } = validateDateRange(body?.from, body?.to, 30);
  const cal = await loadWorkCalendarSettings(repo.db, repo.companyId);

  const assignRes = await repo.db
    .prepare(
      `SELECT esa.*, ws.start_time, ws.end_time, ws.break_minutes
       FROM employee_shift_assignments esa
       JOIN users u ON u.company_id = esa.company_id AND u.id = esa.user_id AND u.is_active = 1
       JOIN work_shifts ws ON ws.company_id = esa.company_id AND ws.id = esa.work_shift_id AND ws.is_active = 1
       WHERE esa.company_id = ? AND esa.effective_from <= ? AND (esa.effective_to IS NULL OR esa.effective_to >= ?)`,
    )
    .bind(repo.companyId, end, start)
    .all();
  const assignments = assignRes.results || [];

  const holRes = await repo.db
    .prepare("SELECT holiday_date, is_recurring FROM company_holidays WHERE company_id = ? AND is_active = 1")
    .bind(repo.companyId)
    .all();
  const holidays = expandHolidayDates(holRes.results || [], start, end);

  const leaveRes = await repo.db
    .prepare("SELECT user_id, start_date, end_date FROM leave_requests WHERE company_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?")
    .bind(repo.companyId, end, start)
    .all();
  const leaves = leaveRes.results || [];

  const existRes = await repo.db
    .prepare("SELECT user_id, work_date FROM attendance_records WHERE company_id = ? AND work_date >= ? AND work_date <= ?")
    .bind(repo.companyId, start, end)
    .all();
  const existingKeys = new Set((existRes.results || []).map((r) => `${r.user_id}:${r.work_date}`));

  let generated = 0;
  let skippedExisting = 0;
  let skippedApprovedLeave = 0;
  let skippedCompanyHoliday = 0;
  const stmts = [];
  const ts = nowIso();
  const span = dateToDayNumber(end) - dateToDayNumber(start);

  for (let i = 0; i <= span; i++) {
    const workDate = addDays(start, i);
    if (holidays.has(workDate)) { skippedCompanyHoliday++; continue; }
    const dayMask = getWeekdayMask(getDayOfWeek(workDate));
    for (const a of assignments) {
      if (workDate < a.effective_from || (a.effective_to && workDate > a.effective_to)) continue;
      if ((Number(a.days_of_week_mask) & dayMask) === 0) continue;
      const key = `${a.user_id}:${workDate}`;
      if (existingKeys.has(key)) { skippedExisting++; continue; }
      if (leaves.some((l) => Number(l.user_id) === Number(a.user_id) && l.start_date <= workDate && l.end_date >= workDate)) {
        skippedApprovedLeave++;
        continue;
      }
      const win = buildUtcShiftWindow(workDate, a.start_time, a.end_time, cal.timeZoneId);
      const id = await repo.allocateId("attendance_records");
      stmts.push(
        repo.db.prepare(
          `INSERT INTO attendance_records
             (company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc,
              status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, 0, 0, ?, 'system', 0, 1, ?, ?)`,
        ).bind(repo.companyId, id, Number(a.user_id), Number(a.work_shift_id), workDate, win.startUtc, win.endUtc, Number(a.break_minutes), ts, ts),
      );
      existingKeys.add(key);
      generated++;
    }
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "GENERATE_SCHEDULE",
      entityType: "AttendanceSchedule", entityId: 0, correlationId,
      metadata: { from: start, to: end, generated, skippedExisting, skippedApprovedLeave, skippedCompanyHoliday },
    }),
  );
  await repo.db.batch(stmts);
  return { from: start, to: end, generated, skippedExisting, skippedApprovedLeave, skippedCompanyHoliday };
}

export async function reconcileMissedAttendance(repo, body, correlationId = "") {
  const today = new Date().toISOString().slice(0, 10);
  const { start, end } = validateDateRange(body?.from || addDays(today, -30), body?.to || today, 30);
  const nowMs = Date.now();
  const res = await repo.db
    .prepare(
      `SELECT ar.id, ar.scheduled_end_utc, ws.grace_minutes
       FROM attendance_records ar
       JOIN work_shifts ws ON ws.company_id = ar.company_id AND ws.id = ar.work_shift_id
       WHERE ar.company_id = ? AND ar.work_date >= ? AND ar.work_date <= ?
         AND ar.status = 'scheduled' AND ar.check_in_utc IS NULL AND ar.check_out_utc IS NULL`,
    )
    .bind(repo.companyId, start, end)
    .all();
  const missedIds = (res.results || [])
    .filter((r) => Date.parse(r.scheduled_end_utc) + Number(r.grace_minutes) * 60000 < nowMs)
    .map((r) => Number(r.id));
  if (missedIds.length === 0) return { from: start, to: end, reconciledMissed: 0 };
  const ts = nowIso();
  const stmts = missedIds.map((id) =>
    repo.db.prepare("UPDATE attendance_records SET status = 'missed', version = version + 1, updated_at = ? WHERE company_id = ? AND id = ?").bind(ts, repo.companyId, id),
  );
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "RECONCILE_MISSED",
      entityType: "AttendanceRecord", entityId: 0, correlationId, metadata: { from: start, to: end, reconciledMissed: missedIds.length },
    }),
  );
  await repo.db.batch(stmts);
  return { from: start, to: end, reconciledMissed: missedIds.length };
}

export async function adjustAttendance(repo, recordId, body, correlationId = "") {
  const record = await repo.db
    .prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(recordId))
    .first();
  if (!record) throw new GatewayError(404, "NOT_FOUND", "Attendance record not found.");
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  if (!visible.has(Number(record.user_id))) throw new GatewayError(404, "NOT_FOUND", "Attendance record not found.");

  const checkInUtc = body?.checkInUtc ? new Date(body.checkInUtc).toISOString() : null;
  if (!checkInUtc || Number.isNaN(Date.parse(checkInUtc))) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid corrected checkInUtc is required.");
  }
  const checkOutUtc = body?.checkOutUtc ? new Date(body.checkOutUtc).toISOString() : null;
  if (checkOutUtc && Date.parse(checkOutUtc) < Date.parse(checkInUtc)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Corrected check-out cannot be earlier than corrected check-in.");
  }
  const notes = String(body?.notes || "Manual HR adjustment").trim().slice(0, 2000);
  const shift = await repo.db.prepare("SELECT grace_minutes FROM work_shifts WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(record.work_shift_id)).first();
  const grace = Number(shift?.grace_minutes ?? 0);
  const lateMinutes = calculateLateMinutes(record.scheduled_start_utc, checkInUtc, grace);
  const earlyLeaveMinutes = checkOutUtc ? calculateEarlyLeaveMinutes(record.scheduled_end_utc, checkOutUtc, grace) : 0;
  const workedMinutes = checkOutUtc ? calculateWorkedMinutes(checkInUtc, checkOutUtc, Number(record.break_minutes)) : 0;
  const status = checkOutUtc ? resolveAttendanceStatus(lateMinutes, earlyLeaveMinutes) : (lateMinutes > 0 ? "late" : "scheduled");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `UPDATE attendance_records SET check_in_utc = ?, check_out_utc = ?, late_minutes = ?, early_leave_minutes = ?, worked_minutes = ?,
        status = ?, is_manual_adjustment = 1, adjusted_by = ?, adjusted_at = ?, capture_source = 'manual', notes = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ?`,
    ).bind(checkInUtc, checkOutUtc, lateMinutes, earlyLeaveMinutes, workedMinutes, status, repo.tenant.userId, ts, notes, ts, repo.companyId, Number(recordId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "ADJUST_ATTENDANCE",
      entityType: "AttendanceRecord", entityId: recordId, correlationId,
      metadata: { checkInUtc, checkOutUtc, lateMinutes, earlyLeaveMinutes, workedMinutes, status, notes },
    }),
  ]);
  const updated = await repo.db.prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(recordId)).first();
  return { message: "Attendance record adjusted.", attendance: mapAttendance(updated) };
}

export async function listAttendanceCorrections(repo) {
  const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
  const res = await repo.db
    .prepare(
      `SELECT ac.*, u.display_name AS employee_name
       FROM attendance_corrections ac
       JOIN users u ON u.company_id = ac.company_id AND u.id = ac.user_id
       WHERE ac.company_id = ?
       ORDER BY ac.created_at DESC`,
    )
    .bind(repo.companyId)
    .all();
  const items = (res.results || []).filter((r) => visible.has(Number(r.user_id))).map(mapCorrection);
  return { items };
}

export async function createAttendanceCorrection(repo, body, correlationId = "") {
  const attendanceRecordId = Number(body?.attendanceRecordId);
  if (!Number.isSafeInteger(attendanceRecordId) || attendanceRecordId < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid attendanceRecordId is required.");
  }
  const record = await repo.db
    .prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND id = ? AND user_id = ?")
    .bind(repo.companyId, attendanceRecordId, repo.tenant.userId)
    .first();
  if (!record) throw new GatewayError(404, "NOT_FOUND", "Attendance record not found.");
  const reqIn = body?.requestedCheckInUtc ? new Date(body.requestedCheckInUtc).toISOString() : null;
  if (!reqIn || Number.isNaN(Date.parse(reqIn))) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid requestedCheckInUtc is required.");
  }
  const reqOut = body?.requestedCheckOutUtc ? new Date(body.requestedCheckOutUtc).toISOString() : null;
  if (reqOut && Date.parse(reqOut) < Date.parse(reqIn)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Requested check-out cannot be earlier than check-in.");
  }
  const reason = String(body?.reason ?? "").trim();
  if (!reason || reason.length > 2000) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A correction reason (up to 2,000 chars) is required.");
  }
  const id = await repo.allocateId("attendance_corrections");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO attendance_corrections
         (company_id, id, attendance_record_id, user_id, work_date, requested_check_in_utc, requested_check_out_utc, reason, status, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?)`,
    ).bind(repo.companyId, id, attendanceRecordId, repo.tenant.userId, record.work_date, reqIn, reqOut, reason, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "REQUEST_ATTENDANCE_CORRECTION",
      entityType: "AttendanceCorrection", entityId: id, correlationId,
      metadata: { attendanceRecordId, workDate: record.work_date, reqIn, reqOut },
    }),
  ]);
  const created = await repo.db.prepare("SELECT company_id, id, attendance_record_id, user_id, work_date, requested_check_in_utc, requested_check_out_utc, reason, status, reviewed_by, reviewed_at, review_comment, version, created_at, updated_at FROM attendance_corrections WHERE company_id = ? AND id = ?").bind(repo.companyId, id).first();
  return mapCorrection(created);
}

export async function decideAttendanceCorrection(repo, correctionId, body, correlationId = "") {
  const corr = await repo.db
    .prepare("SELECT company_id, id, attendance_record_id, user_id, work_date, requested_check_in_utc, requested_check_out_utc, reason, status, reviewed_by, reviewed_at, review_comment, version, created_at, updated_at FROM attendance_corrections WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(correctionId))
    .first();
  if (!corr) throw new GatewayError(404, "NOT_FOUND", "Attendance correction not found.");
  if (corr.status !== "pending") throw new GatewayError(409, "CONFLICT", "Only pending correction requests can be decided.");
  if (Number(corr.user_id) === repo.tenant.userId) {
    throw new GatewayError(403, "FORBIDDEN", "You cannot approve or reject your own attendance correction request.");
  }
  if (!HR_ADMIN_ROLES.has(repo.tenant.role)) {
    const visible = await getVisibleEmployeeIds(repo.db, repo.companyId, repo.tenant.userId, repo.tenant.role);
    if (!visible.has(Number(corr.user_id))) throw new GatewayError(403, "FORBIDDEN", "Employee is outside your review scope.");
  }
  const approve = Boolean(body?.approve);
  const comment = String(body?.comment ?? "").trim().slice(0, 2000) || null;
  const ts = nowIso();
  const nextStatus = approve ? "approved" : "rejected";

  const stmts = [
    repo.db.prepare(
      `UPDATE attendance_corrections SET status = ?, reviewed_by = ?, reviewed_at = ?, review_comment = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'pending'`,
    ).bind(nextStatus, repo.tenant.userId, ts, comment, ts, repo.companyId, Number(correctionId)),
  ];

  if (approve) {
    const record = await repo.db
      .prepare("SELECT company_id, id, user_id, work_shift_id, work_date, scheduled_start_utc, scheduled_end_utc, check_in_utc, check_out_utc, status, late_minutes, early_leave_minutes, worked_minutes, break_minutes, capture_source, is_manual_adjustment, adjusted_by, adjusted_at, notes, version, created_at, updated_at FROM attendance_records WHERE company_id = ? AND id = ?")
      .bind(repo.companyId, Number(corr.attendance_record_id))
      .first();
    if (!record) throw new GatewayError(404, "NOT_FOUND", "Underlying attendance record not found.");
    const shift = await repo.db.prepare("SELECT grace_minutes FROM work_shifts WHERE company_id = ? AND id = ?").bind(repo.companyId, Number(record.work_shift_id)).first();
    const grace = Number(shift?.grace_minutes ?? 0);
    const lateMinutes = calculateLateMinutes(record.scheduled_start_utc, corr.requested_check_in_utc, grace);
    const earlyLeaveMinutes = corr.requested_check_out_utc ? calculateEarlyLeaveMinutes(record.scheduled_end_utc, corr.requested_check_out_utc, grace) : 0;
    const workedMinutes = corr.requested_check_out_utc ? calculateWorkedMinutes(corr.requested_check_in_utc, corr.requested_check_out_utc, Number(record.break_minutes)) : 0;
    const status = corr.requested_check_out_utc ? resolveAttendanceStatus(lateMinutes, earlyLeaveMinutes) : (lateMinutes > 0 ? "late" : "scheduled");
    stmts.push(
      repo.db.prepare(
        `UPDATE attendance_records SET check_in_utc = ?, check_out_utc = ?, late_minutes = ?, early_leave_minutes = ?, worked_minutes = ?,
          status = ?, is_manual_adjustment = 1, adjusted_by = ?, adjusted_at = ?, capture_source = 'correction', notes = ?, version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ?`,
      ).bind(
        corr.requested_check_in_utc, corr.requested_check_out_utc, lateMinutes, earlyLeaveMinutes, workedMinutes,
        status, repo.tenant.userId, ts, `Correction #${correctionId}: ${corr.reason}`.slice(0, 2000), ts, repo.companyId, Number(record.id),
      ),
    );
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: approve ? "APPROVE_ATTENDANCE_CORRECTION" : "REJECT_ATTENDANCE_CORRECTION",
      entityType: "AttendanceCorrection", entityId: correctionId, correlationId, metadata: { approve, comment },
    }),
  );
  await repo.db.batch(stmts);
  return { correctionId: Number(correctionId), status: nextStatus, reviewedAt: ts };
}
