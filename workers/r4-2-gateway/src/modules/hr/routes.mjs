// Phase 6 Domain Module: HR Operations (Attendance & Shifts, Corrections, Leave, Workforce)
// Zero direct SQL — delegates strictly to allowlisted repositories.
// Enforces plan entitlement 'hr.modules' on every request (Starter -> 403 PLAN_FEATURE_LOCKED).

import { assertFeatureEnabled } from "../../core/entitlement_engine.mjs";
import { GatewayError, jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { assertBodyTenantMatches } from "../../core/rbac.mjs";
import {
  adjustAttendance,
  assignShift,
  clockIn,
  clockOut,
  closeAssignment,
  createAttendanceCorrection,
  createShift,
  decideAttendanceCorrection,
  generateSchedule,
  getAssignments,
  getMyTimesheet,
  getMyToday,
  getTeamAttendance,
  listAttendanceCorrections,
  listShifts,
  reconcileMissedAttendance,
  updateShift,
} from "../../core/hr_attendance_repo.mjs";
import {
  cancelLeaveRequest,
  createHoliday,
  createLeaveRequest,
  createLeaveType,
  decideLeaveRequest,
  getBalances,
  getCalendarSettings,
  listApprovalInbox,
  listHolidays,
  listLeaveTypes,
  listMyRequests,
  setBalance,
  updateCalendarSettings,
  updateLeaveType,
} from "../../core/hr_leave_repo.mjs";
import {
  assignAsset,
  completeOnboardingTask,
  createApplicant,
  createAsset,
  createBenefitPlan,
  createExpense,
  createGoal,
  createOnboardingTask,
  decideBenefitEnrollment,
  decideExpense,
  enrollBenefit,
  getWorkforceSummary,
  listApplicants,
  listAssets,
  listBenefitEnrollments,
  listBenefitPlans,
  listExpenses,
  listGoals,
  listOnboardingTasks,
  returnAsset,
  updateApplicantStage,
  updateGoalProgress,
} from "../../core/hr_workforce_repo.mjs";
import {
  approvePayrollPeriod,
  createPayrollComponent,
  createPayrollPeriod,
  createPayslip,
  exportPeriodCsv,
  getPayslipById,
  listMyPayslips,
  listPayrollComponents,
  listPayrollPeriods,
  listPeriodPayslips,
  markPayslipPaid,
  updatePayrollComponent,
  updatePayslip,
} from "../../core/hr_payroll_repo.mjs";

const HR_ADMIN = new Set(["HR", "CEO", "Admin"]);
const HR_REVIEW = new Set(["Supervisor", "Manager", "HR", "CEO", "Admin"]);
const PAYROLL_ADMIN = new Set(["HR", "Admin"]);

function requireRoleIn(tenant, set, message) {
  if (!set.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", message);
}

export async function handleHrRoutes({ request, env, path, url, tenant, repo, correlationId }) {
  const isAtt = path.startsWith("/api/attendance");
  const isLeave = path.startsWith("/api/leave");
  const isWf = path.startsWith("/api/hr-workforce");
  const isPay = path.startsWith("/api/payroll");
  if (!isAtt && !isLeave && !isWf && !isPay) return null;

  await assertFeatureEnabled(env.DB, tenant, "hr.modules");

  const m = request.method;

  // ── Attendance & Shifts ────────────────────────────────────────────────
  if (isAtt) {
    if (path === "/api/attendance/me/today" && m === "GET") {
      return jsonResponse(await getMyToday(repo), 200, correlationId);
    }
    if (path === "/api/attendance/clock-in" && m === "POST") {
      return jsonResponse(await clockIn(repo, correlationId), 200, correlationId);
    }
    if (path === "/api/attendance/clock-out" && m === "POST") {
      return jsonResponse(await clockOut(repo, correlationId), 200, correlationId);
    }
    if (path === "/api/attendance/me/timesheet" && m === "GET") {
      return jsonResponse(await getMyTimesheet(repo, url.searchParams.get("from"), url.searchParams.get("to")), 200, correlationId);
    }
    if (path === "/api/attendance/team" && m === "GET") {
      requireRoleIn(tenant, HR_REVIEW, "Team attendance requires Supervisor or higher role.");
      return jsonResponse(await getTeamAttendance(repo, url.searchParams.get("from"), url.searchParams.get("to"), url.searchParams.get("employeeUserId")), 200, correlationId);
    }
    if (path === "/api/attendance/schedule/generate" && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Schedule generation requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await generateSchedule(repo, body, correlationId), 200, correlationId);
    }
    if (path === "/api/attendance/schedule/reconcile-missed" && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Missed-attendance reconciliation requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request).catch(() => ({}));
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await reconcileMissedAttendance(repo, body || {}, correlationId), 200, correlationId);
    }
    if (path === "/api/attendance/shifts" && m === "GET") {
      return jsonResponse(await listShifts(repo), 200, correlationId);
    }
    if (path === "/api/attendance/shifts" && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Creating shifts requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await createShift(repo, body, correlationId), 201, correlationId);
    }
    const shiftId = path.match(/^\/api\/attendance\/shifts\/(\d+)$/);
    if (shiftId && m === "PUT") {
      requireRoleIn(tenant, HR_ADMIN, "Updating shifts requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await updateShift(repo, Number(shiftId[1]), body, correlationId), 200, correlationId);
    }
    if (path === "/api/attendance/assignments/me" && m === "GET") {
      return jsonResponse(await getAssignments(repo, tenant.userId), 200, correlationId);
    }
    const assignUser = path.match(/^\/api\/attendance\/assignments\/(\d+)$/);
    if (assignUser && m === "GET") {
      requireRoleIn(tenant, HR_REVIEW, "Viewing employee shift assignments requires Supervisor or higher role.");
      return jsonResponse(await getAssignments(repo, Number(assignUser[1])), 200, correlationId);
    }
    if (path === "/api/attendance/assignments" && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Assigning shifts requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await assignShift(repo, body, correlationId), 201, correlationId);
    }
    const closeAssign = path.match(/^\/api\/attendance\/assignments\/(\d+)\/close$/);
    if (closeAssign && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Closing shift assignments requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request).catch(() => ({}));
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await closeAssignment(repo, Number(closeAssign[1]), body || {}, correlationId), 200, correlationId);
    }
    const adjMatch = path.match(/^\/api\/attendance\/records\/(\d+)\/adjust$/);
    if (adjMatch && m === "POST") {
      requireRoleIn(tenant, HR_REVIEW, "Adjusting attendance requires Supervisor or higher role.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await adjustAttendance(repo, Number(adjMatch[1]), body, correlationId), 200, correlationId);
    }
    if (path === "/api/attendance/corrections" && m === "GET") {
      return jsonResponse(await listAttendanceCorrections(repo), 200, correlationId);
    }
    if (path === "/api/attendance/corrections" && m === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await createAttendanceCorrection(repo, body, correlationId), 201, correlationId);
    }
    const corrDecide = path.match(/^\/api\/attendance\/corrections\/(\d+)\/decision$/);
    if (corrDecide && m === "POST") {
      requireRoleIn(tenant, HR_REVIEW, "Deciding attendance corrections requires Supervisor or higher role.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await decideAttendanceCorrection(repo, Number(corrDecide[1]), body, correlationId), 200, correlationId);
    }
    return null;
  }

  // ── Leave Management ───────────────────────────────────────────────────
  if (isLeave) {
    if (path === "/api/leave/types" && m === "GET") {
      return jsonResponse(await listLeaveTypes(repo), 200, correlationId);
    }
    if (path === "/api/leave/types" && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Creating leave types requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await createLeaveType(repo, body, correlationId), 201, correlationId);
    }
    const typeId = path.match(/^\/api\/leave\/types\/(\d+)$/);
    if (typeId && m === "PUT") {
      requireRoleIn(tenant, HR_ADMIN, "Updating leave types requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await updateLeaveType(repo, Number(typeId[1]), body, correlationId), 200, correlationId);
    }
    if (path === "/api/leave/balances/me" && m === "GET") {
      return jsonResponse(await getBalances(repo, tenant.userId, url.searchParams.get("year")), 200, correlationId);
    }
    const balEmp = path.match(/^\/api\/leave\/balances\/(\d+)$/);
    if (balEmp && m === "GET") {
      requireRoleIn(tenant, HR_REVIEW, "Viewing employee leave balances requires Supervisor or higher role.");
      return jsonResponse(await getBalances(repo, Number(balEmp[1]), url.searchParams.get("year")), 200, correlationId);
    }
    const balSet = path.match(/^\/api\/leave\/balances\/(\d+)\/(\d+)\/(\d+)$/);
    if (balSet && m === "PUT") {
      requireRoleIn(tenant, HR_ADMIN, "Setting leave balances requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await setBalance(repo, Number(balSet[1]), Number(balSet[2]), Number(balSet[3]), body, correlationId), 200, correlationId);
    }
    if (path === "/api/leave/requests/me" && m === "GET") {
      return jsonResponse(await listMyRequests(repo, { page: url.searchParams.get("page"), pageSize: url.searchParams.get("pageSize") }), 200, correlationId);
    }
    if (path === "/api/leave/requests/inbox" && m === "GET") {
      requireRoleIn(tenant, HR_REVIEW, "Leave approval inbox requires Supervisor or higher role.");
      return jsonResponse(await listApprovalInbox(repo, { page: url.searchParams.get("page"), pageSize: url.searchParams.get("pageSize") }), 200, correlationId);
    }
    if (path === "/api/leave/requests" && m === "POST") {
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await createLeaveRequest(repo, body, correlationId), 201, correlationId);
    }
    const lrDecide = path.match(/^\/api\/leave\/requests\/(\d+)\/decision$/);
    if (lrDecide && m === "POST") {
      requireRoleIn(tenant, HR_REVIEW, "Deciding leave requests requires Supervisor or higher role.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await decideLeaveRequest(repo, Number(lrDecide[1]), body, correlationId), 200, correlationId);
    }
    const lrCancel = path.match(/^\/api\/leave\/requests\/(\d+)\/cancel$/);
    if (lrCancel && m === "POST") {
      const body = await readBoundedJson(request).catch(() => ({}));
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await cancelLeaveRequest(repo, Number(lrCancel[1]), body || {}, correlationId), 200, correlationId);
    }
    if (path === "/api/leave/calendar-settings" && m === "GET") {
      return jsonResponse(await getCalendarSettings(repo), 200, correlationId);
    }
    if (path === "/api/leave/calendar-settings" && m === "PUT") {
      requireRoleIn(tenant, HR_ADMIN, "Updating work calendar settings requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await updateCalendarSettings(repo, body, correlationId), 200, correlationId);
    }
    if (path === "/api/leave/holidays" && m === "GET") {
      return jsonResponse(await listHolidays(repo, url.searchParams.get("year")), 200, correlationId);
    }
    if (path === "/api/leave/holidays" && m === "POST") {
      requireRoleIn(tenant, HR_ADMIN, "Creating company holidays requires HR, CEO, or Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await createHoliday(repo, body, correlationId), 201, correlationId);
    }
    return null;
  }

  // ── HR Workforce ───────────────────────────────────────────────────────
  if (path === "/api/hr-workforce/summary" && m === "GET") {
    return jsonResponse(await getWorkforceSummary(repo), 200, correlationId);
  }
  if (path === "/api/hr-workforce/applicants" && m === "GET") {
    requireRoleIn(tenant, HR_ADMIN, "Viewing applicants requires HR, CEO, or Admin.");
    return jsonResponse(await listApplicants(repo, { stage: url.searchParams.get("stage"), page: url.searchParams.get("page"), pageSize: url.searchParams.get("pageSize") }), 200, correlationId);
  }
  if (path === "/api/hr-workforce/applicants" && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Creating applicants requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await createApplicant(repo, body, correlationId), 201, correlationId);
  }
  const appStage = path.match(/^\/api\/hr-workforce\/applicants\/(\d+)\/stage$/);
  if (appStage && m === "PUT") {
    requireRoleIn(tenant, HR_ADMIN, "Updating applicant stage requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateApplicantStage(repo, Number(appStage[1]), body, correlationId), 200, correlationId);
  }
  if (path === "/api/hr-workforce/onboarding" && m === "GET") {
    return jsonResponse(await listOnboardingTasks(repo, { employeeUserId: url.searchParams.get("employeeUserId") }), 200, correlationId);
  }
  if (path === "/api/hr-workforce/onboarding" && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Assigning onboarding tasks requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await createOnboardingTask(repo, body, correlationId), 201, correlationId);
  }
  const onbDone = path.match(/^\/api\/hr-workforce\/onboarding\/(\d+)\/complete$/);
  if (onbDone && m === "PUT") {
    return jsonResponse(await completeOnboardingTask(repo, Number(onbDone[1]), correlationId), 200, correlationId);
  }
  if (path === "/api/hr-workforce/goals" && m === "GET") {
    return jsonResponse(await listGoals(repo, { employeeUserId: url.searchParams.get("employeeUserId") }), 200, correlationId);
  }
  if (path === "/api/hr-workforce/goals" && m === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await createGoal(repo, body, correlationId), 201, correlationId);
  }
  const goalProg = path.match(/^\/api\/hr-workforce\/goals\/(\d+)\/progress$/);
  if (goalProg && m === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateGoalProgress(repo, Number(goalProg[1]), body, correlationId), 200, correlationId);
  }
  if (path === "/api/hr-workforce/expenses" && m === "GET") {
    return jsonResponse(await listExpenses(repo, { employeeUserId: url.searchParams.get("employeeUserId") }), 200, correlationId);
  }
  if (path === "/api/hr-workforce/expenses" && m === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await createExpense(repo, body, correlationId), 201, correlationId);
  }
  const expDec = path.match(/^\/api\/hr-workforce\/expenses\/(\d+)\/decision$/);
  if (expDec && m === "POST") {
    requireRoleIn(tenant, HR_REVIEW, "Reviewing expense claims requires Supervisor or higher role.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await decideExpense(repo, Number(expDec[1]), body, correlationId), 200, correlationId);
  }
  if (path === "/api/hr-workforce/assets" && m === "GET") {
    return jsonResponse(await listAssets(repo), 200, correlationId);
  }
  if (path === "/api/hr-workforce/assets" && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Registering company assets requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await createAsset(repo, body, correlationId), 201, correlationId);
  }
  const assetAssign = path.match(/^\/api\/hr-workforce\/assets\/(\d+)\/assign$/);
  if (assetAssign && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Assigning assets requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await assignAsset(repo, Number(assetAssign[1]), body, correlationId), 200, correlationId);
  }
  const assetReturn = path.match(/^\/api\/hr-workforce\/assets\/(\d+)\/return$/);
  if (assetReturn && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Returning assets requires HR, CEO, or Admin.");
    return jsonResponse(await returnAsset(repo, Number(assetReturn[1]), correlationId), 200, correlationId);
  }
  if (path === "/api/hr-workforce/benefits/plans" && m === "GET") {
    return jsonResponse(await listBenefitPlans(repo), 200, correlationId);
  }
  if (path === "/api/hr-workforce/benefits/plans" && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Creating benefit plans requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await createBenefitPlan(repo, body, correlationId), 201, correlationId);
  }
  if (path === "/api/hr-workforce/benefits/enrollments" && m === "GET") {
    return jsonResponse(await listBenefitEnrollments(repo, { employeeUserId: url.searchParams.get("employeeUserId") }), 200, correlationId);
  }
  if (path === "/api/hr-workforce/benefits/enrollments" && m === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await enrollBenefit(repo, body, correlationId), 201, correlationId);
  }
  const benDec = path.match(/^\/api\/hr-workforce\/benefits\/enrollments\/(\d+)\/decision$/);
  if (benDec && m === "POST") {
    requireRoleIn(tenant, HR_ADMIN, "Deciding benefit enrollments requires HR, CEO, or Admin.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await decideBenefitEnrollment(repo, Number(benDec[1]), body, correlationId), 200, correlationId);
  }

  // ── Phase 7: Payroll (strictly HR & Admin; CEO sees own payslips only) ─
  if (isPay) {
    const idemKey = request.headers.get("idempotency-key") || request.headers.get("x-idempotency-key");
    if (path === "/api/payroll/me/payslips" && m === "GET") {
      return jsonResponse(await listMyPayslips(repo), 200, correlationId);
    }
    const slipGet = path.match(/^\/api\/payroll\/payslips\/(\d+)$/);
    if (slipGet && m === "GET") {
      return jsonResponse(await getPayslipById(repo, Number(slipGet[1])), 200, correlationId);
    }
    if (path === "/api/payroll/components" && m === "GET") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll components are restricted to HR and Company Admin.");
      return jsonResponse(await listPayrollComponents(repo), 200, correlationId);
    }
    if (path === "/api/payroll/components" && m === "POST") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll components are restricted to HR and Company Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await createPayrollComponent(repo, body, correlationId), 201, correlationId);
    }
    const compPut = path.match(/^\/api\/payroll\/components\/(\d+)$/);
    if (compPut && m === "PUT") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll components are restricted to HR and Company Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await updatePayrollComponent(repo, Number(compPut[1]), body, correlationId), 200, correlationId);
    }
    if (path === "/api/payroll/periods" && m === "GET") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll administration is restricted to HR and Company Admin.");
      return jsonResponse(await listPayrollPeriods(repo), 200, correlationId);
    }
    if (path === "/api/payroll/periods" && m === "POST") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll administration is restricted to HR and Company Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      const res = await createPayrollPeriod(repo, body, { idempotencyKey: idemKey, correlationId });
      return jsonResponse(res, res.idempotentReplay ? 200 : 201, correlationId);
    }
    const periodSlips = path.match(/^\/api\/payroll\/periods\/(\d+)\/payslips$/);
    if (periodSlips && m === "GET") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll administration is restricted to HR and Company Admin.");
      return jsonResponse(await listPeriodPayslips(repo, Number(periodSlips[1])), 200, correlationId);
    }
    if (periodSlips && m === "POST") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll administration is restricted to HR and Company Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      const res = await createPayslip(repo, Number(periodSlips[1]), body, { idempotencyKey: idemKey, correlationId });
      return jsonResponse(res, res.idempotentReplay ? 200 : 201, correlationId);
    }
    const periodApprove = path.match(/^\/api\/payroll\/periods\/(\d+)\/approve$/);
    if (periodApprove && m === "POST") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll approval is restricted to HR and Company Admin.");
      return jsonResponse(await approvePayrollPeriod(repo, Number(periodApprove[1]), { idempotencyKey: idemKey, correlationId }), 200, correlationId);
    }
    const periodExport = path.match(/^\/api\/payroll\/periods\/(\d+)\/export$/);
    if (periodExport && m === "GET") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Payroll export is restricted to HR and Company Admin.");
      const exp = await exportPeriodCsv(repo, Number(periodExport[1]), correlationId);
      return new Response(exp.csv, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${exp.filename}"`,
          "x-content-type-options": "nosniff",
          "x-correlation-id": correlationId,
        },
      });
    }
    const slipPut = path.match(/^\/api\/payroll\/payslips\/(\d+)$/);
    if (slipPut && m === "PUT") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Updating payslips is restricted to HR and Company Admin.");
      const body = await readBoundedJson(request);
      assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
      return jsonResponse(await updatePayslip(repo, Number(slipPut[1]), body, correlationId), 200, correlationId);
    }
    const slipPaid = path.match(/^\/api\/payroll\/payslips\/(\d+)\/mark-paid$/);
    if (slipPaid && m === "POST") {
      requireRoleIn(tenant, PAYROLL_ADMIN, "Marking payslips paid is restricted to HR and Company Admin.");
      return jsonResponse(await markPayslipPaid(repo, Number(slipPaid[1]), { idempotencyKey: idemKey, correlationId }), 200, correlationId);
    }
    return null;
  }

  return null;
}
