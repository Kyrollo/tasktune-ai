// Phase 6 — Shared HR Scope, Timezone, Calendar & Calculator Helpers
// Pure Cloudflare Workers JS: zero node:* imports, zero BEGIN/COMMIT/ROLLBACK.
// Every DB query strictly filters by company_id.

import { GatewayError } from "./errors.mjs";

export const HR_ADMIN_ROLES = new Set(["HR", "CEO", "Admin"]);
export const HR_REVIEW_ROLES = new Set(["Supervisor", "Manager", "HR", "CEO", "Admin"]);

export function nowIso() {
  return new Date().toISOString();
}

export function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dt = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

export function parseDateOnly(value, label = "date") {
  const s = String(value ?? "").trim().slice(0, 10);
  if (!isIsoDate(s)) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Invalid ${label}. Expected YYYY-MM-DD.`);
  }
  return s;
}

export function parseTimeOnly(value, label = "time") {
  const s = String(value ?? "").trim();
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);
  if (!m) {
    throw new GatewayError(400, "VALIDATION_ERROR", `Invalid ${label}. Expected HH:mm or HH:mm:ss.`);
  }
  return `${m[1]}:${m[2]}:${m[3] || "00"}`;
}

export function dateToDayNumber(dateStr) {
  return Math.floor(Date.parse(`${dateStr}T00:00:00.000Z`) / 86400000);
}

export function addDays(dateStr, days) {
  const dt = new Date(Date.parse(`${dateStr}T00:00:00.000Z`) + days * 86400000);
  return dt.toISOString().slice(0, 10);
}

export function getDayOfWeek(dateStr) {
  return new Date(`${dateStr}T00:00:00.000Z`).getUTCDay(); // 0=Sun..6=Sat
}

export function getWeekdayMask(dayOfWeek) {
  return 1 << Number(dayOfWeek);
}

export function isValidTimeZone(timeZoneId) {
  if (typeof timeZoneId !== "string" || !timeZoneId.trim() || timeZoneId.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timeZoneId.trim() }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function getZoneParts(date, timeZoneId) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timeZoneId,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return parts;
}

export function getLocalDateInZone(date, timeZoneId) {
  const p = getZoneParts(date, timeZoneId);
  const y = String(p.year).padStart(4, "0");
  const m = String(p.month).padStart(2, "0");
  const d = String(p.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getLocalOffsetMs(utcMs, timeZoneId) {
  const p = getZoneParts(new Date(utcMs), timeZoneId);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

export function localDateTimeToUtcIso(dateStr, timeStr, timeZoneId) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm, ss = 0] = timeStr.split(":").map(Number);
  const targetUtcGuess = Date.UTC(y, m - 1, d, hh, mm, ss);
  const off1 = getLocalOffsetMs(targetUtcGuess, timeZoneId);
  let utcMs = targetUtcGuess - off1;
  const off2 = getLocalOffsetMs(utcMs, timeZoneId);
  if (off2 !== off1) utcMs = targetUtcGuess - off2;
  return new Date(utcMs).toISOString();
}

export function buildUtcShiftWindow(workDate, startTime, endTime, timeZoneId) {
  if (startTime === endTime) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Shift start and end times must be different.");
  }
  const endDate = endTime <= startTime ? addDays(workDate, 1) : workDate;
  const startUtc = localDateTimeToUtcIso(workDate, startTime, timeZoneId);
  const endUtc = localDateTimeToUtcIso(endDate, endTime, timeZoneId);
  if (Date.parse(endUtc) <= Date.parse(startUtc)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "The configured shift does not produce a positive UTC duration in this time zone.");
  }
  return { startUtc, endUtc };
}

export function calculateLateMinutes(scheduledStartUtc, checkInUtc, graceMinutes = 0) {
  const late = (Date.parse(checkInUtc) - Date.parse(scheduledStartUtc)) / 60000;
  if (!Number.isFinite(late) || late <= graceMinutes) return 0;
  return Math.max(0, Math.ceil(late - graceMinutes));
}

export function calculateEarlyLeaveMinutes(scheduledEndUtc, checkOutUtc, graceMinutes = 0) {
  const early = (Date.parse(scheduledEndUtc) - Date.parse(checkOutUtc)) / 60000;
  if (!Number.isFinite(early) || early <= graceMinutes) return 0;
  return Math.max(0, Math.ceil(early - graceMinutes));
}

export function calculateWorkedMinutes(checkInUtc, checkOutUtc, breakMinutes = 0) {
  const inMs = Date.parse(checkInUtc);
  const outMs = Date.parse(checkOutUtc);
  if (outMs < inMs) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Check-out cannot be earlier than check-in.");
  }
  return Math.max(0, Math.floor((outMs - inMs) / 60000) - Number(breakMinutes || 0));
}

export function resolveAttendanceStatus(lateMinutes, earlyLeaveMinutes) {
  if (lateMinutes > 0 && earlyLeaveMinutes > 0) return "late_and_early";
  if (lateMinutes > 0) return "late";
  if (earlyLeaveMinutes > 0) return "early_leave";
  return "present";
}

export function countWorkingDaysByYear(startDate, endDate, holidaySet = new Set(), weekendDays = [5, 6]) {
  const weekends = new Set(weekendDays.map(Number));
  const result = {};
  const totalDays = dateToDayNumber(endDate) - dateToDayNumber(startDate);
  if (totalDays < 0) {
    throw new GatewayError(400, "VALIDATION_ERROR", "The end date cannot be earlier than the start date.");
  }
  for (let i = 0; i <= totalDays; i++) {
    const day = addDays(startDate, i);
    if (weekends.has(getDayOfWeek(day)) || holidaySet.has(day)) continue;
    const year = Number(day.slice(0, 4));
    result[year] = (result[year] || 0) + 1;
  }
  return result;
}

export function expandHolidayDates(holidayRows, startDate, endDate) {
  const set = new Set();
  const totalDays = dateToDayNumber(endDate) - dateToDayNumber(startDate);
  for (let i = 0; i <= totalDays; i++) {
    const day = addDays(startDate, i);
    const md = day.slice(5);
    for (const h of holidayRows) {
      if (h.holiday_date === day || (Number(h.is_recurring) === 1 && String(h.holiday_date).slice(5) === md)) {
        set.add(day);
        break;
      }
    }
  }
  return set;
}

export async function loadWorkCalendarSettings(db, companyId) {
  const row = await db
    .prepare("SELECT weekend_days_json, time_zone_id, version, updated_at FROM company_work_calendars WHERE company_id = ?")
    .bind(Number(companyId))
    .first();
  if (!row) {
    return {
      weekendDays: [5, 6],
      timeZoneId: "Africa/Cairo",
      version: 1,
      updatedAt: null,
    };
  }
  let weekendDays = [5, 6];
  try {
    const parsed = JSON.parse(row.weekend_days_json);
    if (Array.isArray(parsed)) {
      weekendDays = parsed.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    }
  } catch { /* default */ }
  return {
    weekendDays,
    timeZoneId: isValidTimeZone(row.time_zone_id) ? row.time_zone_id : "Africa/Cairo",
    version: Number(row.version ?? 1),
    updatedAt: row.updated_at ?? null,
  };
}

export async function getVisibleEmployeeIds(db, companyId, actorId, actorRole) {
  const cid = Number(companyId);
  const uid = Number(actorId);
  const ids = new Set([uid]);
  if (HR_ADMIN_ROLES.has(actorRole)) {
    const res = await db
      .prepare("SELECT id FROM users WHERE company_id = ? AND is_active = 1")
      .bind(cid)
      .all();
    for (const r of res.results || []) ids.add(Number(r.id));
    return ids;
  }
  if (!HR_REVIEW_ROLES.has(actorRole)) return ids;

  const today = new Date().toISOString().slice(0, 10);
  const edgesRes = await db
    .prepare(
      `SELECT manager_user_id, employee_user_id
       FROM employee_reporting_lines
       WHERE company_id = ? AND is_primary = 1 AND relationship_type = 'line'
         AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)`,
    )
    .bind(cid, today, today)
    .all();
  const edges = edgesRes.results || [];
  const queue = [uid];
  while (queue.length > 0) {
    const managerId = queue.shift();
    for (const edge of edges) {
      if (Number(edge.manager_user_id) === managerId) {
        const empId = Number(edge.employee_user_id);
        if (!ids.has(empId)) {
          ids.add(empId);
          queue.push(empId);
        }
      }
    }
  }

  // Include active same-department colleagues for Supervisor/Manager when org assignments exist
  const deptRes = await db
    .prepare(
      `SELECT b.user_id
       FROM user_org_assignments a
       JOIN user_org_assignments b ON b.company_id = a.company_id AND b.department_id = a.department_id
       JOIN users u ON u.company_id = b.company_id AND u.id = b.user_id AND u.is_active = 1
       WHERE a.company_id = ? AND a.user_id = ? AND a.department_id IS NOT NULL`,
    )
    .bind(cid, uid)
    .all();
  for (const r of deptRes.results || []) ids.add(Number(r.user_id));

  return ids;
}

export async function getPrimaryLineManager(db, companyId, userId, asOfDate) {
  const row = await db
    .prepare(
      `SELECT rl.manager_user_id
       FROM employee_reporting_lines rl
       JOIN users u ON u.company_id = rl.company_id AND u.id = rl.manager_user_id AND u.is_active = 1
       WHERE rl.company_id = ? AND rl.employee_user_id = ? AND rl.is_primary = 1
         AND rl.relationship_type = 'line'
         AND rl.effective_from <= ? AND (rl.effective_to IS NULL OR rl.effective_to >= ?)
       ORDER BY rl.effective_from DESC LIMIT 1`,
    )
    .bind(Number(companyId), Number(userId), asOfDate, asOfDate)
    .first();
  return row ? Number(row.manager_user_id) : null;
}

export function isValidApplicantTransition(current, next) {
  const stages = ["applied", "screening", "interview", "offer", "hired", "rejected"];
  const from = String(current || "").trim().toLowerCase();
  const to = String(next || "").trim().toLowerCase();
  if (!stages.includes(from) || !stages.includes(to) || from === to) return false;
  if (from === "hired" || from === "rejected") return false;
  if (to === "rejected") return true;
  return stages.indexOf(to) === stages.indexOf(from) + 1;
}

export function isValidExpense(amount, currencyCode) {
  const n = Number(amount);
  return Number.isFinite(n) && n > 0 && typeof currencyCode === "string" && /^[A-Z]{3}$/.test(currencyCode);
}
