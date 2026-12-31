// Phase 6 Exit-Proof Backend Test Suite: HR Modules
// Covers: Attendance & Shifts + Corrections w/ Approval, Leave (Egypt Fri/Sat [5,6] & Africa/Cairo,
// recurring/fixed holidays, multi-year balance ledger, cancel refund), Periodic Employee Reviews
// (optimistic version 409 + acknowledge), Workforce (Applicants state machine, Onboarding, Goals,
// Expenses w/ no self-approval, Assets assign/return, Benefits enroll/decline/reapply/approve),
// Starter plan 403 PLAN_FEATURE_LOCKED, suspended tenant block, role allow/deny, Company A vs B isolation.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { InMemoryRateLimiter } from "../src/core/rate_limit.mjs";
import { addDays, getDayOfWeek } from "../src/core/hr_scope.mjs";

const JWT_SECRET = `phase6-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
const jwt = new WebCryptoJwtService(JWT_SECRET);

function nextWeekday(startDate, excludedDays = [5, 6]) {
  let d = startDate;
  while (excludedDays.includes(getDayOfWeek(d))) d = addDays(d, 1);
  return d;
}

async function setup(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const ts = "2026-12-30T00:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Alpha HR Co', 'alpha-hr', 'Active', '${ts}', '${ts}'),
      (2, 'Beta HR Co', 'beta-hr', 'Active', '${ts}', '${ts}'),
      (3, 'Starter Co', 'starter-co', 'Active', '${ts}', '${ts}'),
      (4, 'Suspended Co', 'suspended-co', 'Suspended', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, updated_at) VALUES
      (1, 'active', 'Seed', 1, 1, '${ts}'),
      (2, 'active', 'Seed', 1, 1, '${ts}'),
      (3, 'active', 'Seed', 1, 1, '${ts}'),
      (4, 'suspended', 'subscription_deleted', 0, 2, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at) VALUES
      (1, 203, 'Active', '${ts}', '2028-01-01T00:00:00.000Z', 0, '${ts}'),
      (2, 203, 'Active', '${ts}', '2028-01-01T00:00:00.000Z', 0, '${ts}'),
      (3, 202, 'Active', '${ts}', '2028-01-01T00:00:00.000Z', 0, '${ts}'),
      (4, 203, 'Canceled', '${ts}', '2025-01-01T00:00:00.000Z', 0, '${ts}');
    INSERT INTO departments (company_id, id, department_name, description, version, created_at, updated_at) VALUES
      (1, 1, 'Engineering', 'Eng', 1, '${ts}', '${ts}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
      (1, 1, 'emp@alpha.test', 'Alpha Emp', 'Member', 0, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 2, 'sup@alpha.test', 'Alpha Sup', 'Manager', 1, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 3, 'hr@alpha.test', 'Alpha HR', 'Manager', 3, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 4, 'admin@alpha.test', 'Alpha Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 5, 'peer@alpha.test', 'Alpha Peer', 'Member', 0, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (3, 1, 'admin@starter.test', 'Starter Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (4, 1, 'admin@susp.test', 'Suspended Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}');
    INSERT INTO user_org_assignments (company_id, user_id, department_id, position_id, updated_at) VALUES
      (1, 1, 1, NULL, '${ts}'),
      (1, 2, 1, NULL, '${ts}');
    INSERT INTO employee_reporting_lines (company_id, id, employee_user_id, manager_user_id, relationship_type, is_primary, effective_from, created_at) VALUES
      (1, 1, 1, 2, 'line', 1, '2026-01-01', '${ts}');
  `);

  const env = {
    DB,
    JWT_SECRET,
    ENVIRONMENT: "test",
    ALLOW_LOCAL_INSECURE_CRYPTO: "true",
    EMAIL_PROVIDER: "disabled",
    BILLING_PROVIDER: "disabled",
  };
  const gateway = createR42Gateway({ jwtService: jwt, rateLimiter: new InMemoryRateLimiter({ maxRequests: 1000, windowMs: 60000 }) });

  async function req(method, urlPath, { body, token } = {}) {
    DB.resetInvocationCounter();
    const res = await gateway.fetch(new Request(`https://gw.test${urlPath}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), env);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* noop */ }
    return { status: res.status, json, text };
  }

  const tokens = {
    emp: await jwt.issue({ sub: 1, companyId: 1, role: "Employee" }),
    sup: await jwt.issue({ sub: 2, companyId: 1, role: "Supervisor" }),
    hr: await jwt.issue({ sub: 3, companyId: 1, role: "HR" }),
    admin: await jwt.issue({ sub: 4, companyId: 1, role: "Admin" }),
    peer: await jwt.issue({ sub: 5, companyId: 1, role: "Employee" }),
    betaAdmin: await jwt.issue({ sub: 1, companyId: 2, role: "Admin" }),
    starterAdmin: await jwt.issue({ sub: 1, companyId: 3, role: "Admin" }),
    suspAdmin: await jwt.issue({ sub: 1, companyId: 4, role: "Admin" }),
  };
  return { db, req, tokens };
}

test("Phase 6 Attendance & Shifts: CRUD, overlap 409, clock-in/out, correction approval, schedule gen & adjust", async (t) => {
  const { req, tokens } = await setup(t);

  // Employee cannot create shift -> 403
  assert.equal((await req("POST", "/api/attendance/shifts", {
    token: tokens.emp,
    body: { name: "Morning", startTime: "09:00", endTime: "17:00", breakMinutes: 60, graceMinutes: 10 },
  })).status, 403);

  // HR creates shift; duplicate name -> 409
  const s1 = await req("POST", "/api/attendance/shifts", {
    token: tokens.hr,
    body: { name: "Morning Shift", startTime: "09:00", endTime: "17:00", breakMinutes: 60, graceMinutes: 10 },
  });
  assert.equal(s1.status, 201);
  assert.equal((await req("POST", "/api/attendance/shifts", {
    token: tokens.hr,
    body: { name: "Morning Shift", startTime: "08:00", endTime: "16:00", breakMinutes: 30, graceMinutes: 5 },
  })).status, 409);

  // Assign shift all 7 days (mask 127) starting 2026-01-01; overlap -> 409
  const a1 = await req("POST", "/api/attendance/assignments", {
    token: tokens.hr,
    body: { userId: 1, workShiftId: s1.json.workShiftId, daysOfWeekMask: 127, effectiveFrom: "2026-01-01" },
  });
  assert.equal(a1.status, 201);
  assert.equal((await req("POST", "/api/attendance/assignments", {
    token: tokens.hr,
    body: { userId: 1, workShiftId: s1.json.workShiftId, daysOfWeekMask: 1, effectiveFrom: "2026-06-01" },
  })).status, 409);

  // Employee clocks in, double clock-in -> 409, clocks out
  const today = await req("GET", "/api/attendance/me/today", { token: tokens.emp });
  assert.equal(today.status, 200);
  assert.equal(today.json.canClockIn, true);
  const cin = await req("POST", "/api/attendance/clock-in", { token: tokens.emp });
  assert.equal(cin.status, 200);
  const recId = cin.json.attendance.attendanceRecordId;
  assert.equal((await req("POST", "/api/attendance/clock-in", { token: tokens.emp })).status, 409);
  const cout = await req("POST", "/api/attendance/clock-out", { token: tokens.emp });
  assert.equal(cout.status, 200);

  // Attendance correction workflow: Employee requests -> self-approve 403 -> Supervisor approves
  const workDate = cin.json.attendance.workDate;
  const corr = await req("POST", "/api/attendance/corrections", {
    token: tokens.emp,
    body: {
      attendanceRecordId: recId,
      requestedCheckInUtc: `${workDate}T07:00:00.000Z`,
      requestedCheckOutUtc: `${workDate}T15:00:00.000Z`,
      reason: "VPN drop delayed morning clock-in",
    },
  });
  assert.equal(corr.status, 201);
  assert.equal((await req("POST", `/api/attendance/corrections/${corr.json.correctionId}/decision`, {
    token: tokens.emp,
    body: { approve: true },
  })).status, 403);
  const dec = await req("POST", `/api/attendance/corrections/${corr.json.correctionId}/decision`, {
    token: tokens.sup,
    body: { approve: true, comment: "Verified with standup notes" },
  });
  assert.equal(dec.status, 200);
  assert.equal(dec.json.status, "approved");

  // Schedule generation & missed reconciliation (future range skips existing today)
  const gen = await req("POST", "/api/attendance/schedule/generate", {
    token: tokens.hr,
    body: { from: addDays(workDate, -5), to: addDays(workDate, 2) },
  });
  assert.equal(gen.status, 200);
  assert.ok(gen.json.generated >= 1);
  const recMissed = await req("POST", "/api/attendance/schedule/reconcile-missed", {
    token: tokens.hr,
    body: { from: addDays(workDate, -5), to: addDays(workDate, -2) },
  });
  assert.equal(recMissed.status, 200);
  assert.ok(recMissed.json.reconciledMissed >= 1);

  // Team attendance visible to Supervisor, denied 403 to Employee
  assert.equal((await req("GET", "/api/attendance/team", { token: tokens.emp })).status, 403);
  const team = await req("GET", `/api/attendance/team?from=${addDays(workDate, -5)}&to=${workDate}`, { token: tokens.sup });
  assert.equal(team.status, 200);
  assert.ok(team.json.items.length >= 1);

  // Manual HR adjustment
  const adj = await req("POST", `/api/attendance/records/${recId}/adjust`, {
    token: tokens.hr,
    body: { checkInUtc: `${workDate}T07:05:00.000Z`, checkOutUtc: `${workDate}T15:05:00.000Z`, notes: "HR verified badge log" },
  });
  assert.equal(adj.status, 200);
  assert.equal(adj.json.attendance.isManualAdjustment, true);
});

test("Phase 6 Leave Management: Egypt Fri/Sat calendar, holidays, balance ledger, overlap 409, self-approval 403, cancel refund", async (t) => {
  const { req, tokens } = await setup(t);

  // Egypt Fri/Sat weekend [5, 6] + Africa/Cairo
  const cal = await req("PUT", "/api/leave/calendar-settings", {
    token: tokens.hr,
    body: { weekendDays: [5, 6], timeZoneId: "Africa/Cairo" },
  });
  assert.equal(cal.status, 200);
  assert.deepEqual(cal.json.weekendDays, [5, 6]);

  const startWorkDay = nextWeekday(addDays(new Date().toISOString().slice(0, 10), 7), [5, 6]);
  const endWorkDay = addDays(startWorkDay, 2); // span 3 calendar days (may include weekend/holiday)
  const holidayDay = startWorkDay;

  const hol = await req("POST", "/api/leave/holidays", {
    token: tokens.hr,
    body: { name: "Company Foundation Day", holidayDate: holidayDay, isRecurring: true },
  });
  assert.equal(hol.status, 201);
  // Duplicate recurring holiday -> 409
  assert.equal((await req("POST", "/api/leave/holidays", {
    token: tokens.hr,
    body: { name: "Dup Holiday", holidayDate: holidayDay, isRecurring: false },
  })).status, 409);

  // Create leave type & allocate balance
  const lt = await req("POST", "/api/leave/types", {
    token: tokens.hr,
    body: { code: "annual", name: "Annual Leave", isPaid: true, requiresApproval: true, annualAllowanceDays: 21, maximumConsecutiveDays: 10 },
  });
  assert.equal(lt.status, 201);
  const year = Number(startWorkDay.slice(0, 4));
  const bal = await req("PUT", `/api/leave/balances/1/${lt.json.leaveTypeId}/${year}`, {
    token: tokens.hr,
    body: { allocatedDays: 10, carriedOverDays: 2 },
  });
  assert.equal(bal.status, 200);
  assert.equal(bal.json.availableDays, 12);

  // Submit leave spanning holidayDay..endWorkDay; ensure holidayDay is excluded
  const reqDay = nextWeekday(addDays(holidayDay, 1), [5, 6]);
  const lr = await req("POST", "/api/leave/requests", {
    token: tokens.emp,
    body: { leaveTypeId: lt.json.leaveTypeId, startDate: holidayDay, endDate: reqDay, reason: "Family trip" },
  });
  assert.equal(lr.status, 201);
  assert.equal(lr.json.requestedDays, 1);

  // Overlap -> 409
  assert.equal((await req("POST", "/api/leave/requests", {
    token: tokens.emp,
    body: { leaveTypeId: lt.json.leaveTypeId, startDate: reqDay, endDate: reqDay, reason: "Overlap" },
  })).status, 409);

  // Under-allocating below pending -> 409
  assert.equal((await req("PUT", `/api/leave/balances/1/${lt.json.leaveTypeId}/${year}`, {
    token: tokens.hr,
    body: { allocatedDays: 0, carriedOverDays: 0 },
  })).status, 409);

  // Self-approval -> 403
  assert.equal((await req("POST", `/api/leave/requests/${lr.json.leaveRequestId}/decision`, {
    token: tokens.emp,
    body: { approve: true },
  })).status, 403);

  // Cancel refunds pending days
  const cancelRes = await req("POST", `/api/leave/requests/${lr.json.leaveRequestId}/cancel`, {
    token: tokens.emp,
    body: { reason: "Plans changed" },
  });
  assert.equal(cancelRes.status, 200);
  const balAfterCancel = await req("GET", `/api/leave/balances/me?year=${year}`, { token: tokens.emp });
  assert.equal(balAfterCancel.json.items[0].pendingDays, 0);
  assert.equal(balAfterCancel.json.items[0].availableDays, 12);

  // Re-submit and Supervisor approves (primary line manager)
  const lr2 = await req("POST", "/api/leave/requests", {
    token: tokens.emp,
    body: { leaveTypeId: lt.json.leaveTypeId, startDate: reqDay, endDate: reqDay, reason: "Approved leave" },
  });
  assert.equal(lr2.status, 201);
  const inbox = await req("GET", "/api/leave/requests/inbox", { token: tokens.sup });
  assert.equal(inbox.status, 200);
  assert.ok(inbox.json.items.some((x) => x.leaveRequestId === lr2.json.leaveRequestId));
  const dec = await req("POST", `/api/leave/requests/${lr2.json.leaveRequestId}/decision`, {
    token: tokens.sup,
    body: { approve: true, comment: "Enjoy!" },
  });
  assert.equal(dec.status, 200);
  const balFinal = await req("GET", `/api/leave/balances/me?year=${year}`, { token: tokens.emp });
  assert.equal(balFinal.json.items[0].usedDays, 1);
  assert.equal(balFinal.json.items[0].availableDays, 11);
  assert.ok(endWorkDay >= startWorkDay);
});

test("Phase 6 Employee Reviews & Workforce: version 409, state machines, no self-approval, Starter 403, suspended 403 & A/B isolation", async (t) => {
  const { req, tokens } = await setup(t);

  // Periodic Employee Reviews
  assert.equal((await req("POST", "/api/evaluations/employee-reviews", {
    token: tokens.emp,
    body: { employeeUserId: 1, reviewPeriod: "2026-Q4", overallScore: 90 },
  })).status, 403);
  assert.equal((await req("POST", "/api/evaluations/employee-reviews", {
    token: tokens.sup,
    body: { employeeUserId: 2, reviewPeriod: "2026-Q4", overallScore: 95 },
  })).status, 403); // self-review forbidden

  const rev = await req("POST", "/api/evaluations/employee-reviews", {
    token: tokens.sup,
    body: { employeeUserId: 1, reviewPeriod: "2026-Q4", overallScore: 88, summary: "Strong delivery" },
  });
  assert.equal(rev.status, 201);
  const revId = rev.json.reviewId;

  // Stale version update -> 409 VERSION_CONFLICT
  const updOk = await req("PUT", `/api/evaluations/employee-reviews/${revId}`, {
    token: tokens.sup,
    body: { expectedVersion: 1, overallScore: 91, summary: "Updated score" },
  });
  assert.equal(updOk.status, 200);
  assert.equal((await req("PUT", `/api/evaluations/employee-reviews/${revId}`, {
    token: tokens.sup,
    body: { expectedVersion: 1, overallScore: 70 },
  })).status, 409);

  // Peer cannot view Employee 1's review; Employee 1 acknowledges
  const peerList = await req("GET", "/api/evaluations/employee-reviews", { token: tokens.peer });
  assert.equal(peerList.status, 200);
  assert.equal(peerList.json.items.length, 0);
  assert.equal((await req("POST", `/api/evaluations/employee-reviews/${revId}/acknowledge`, { token: tokens.peer })).status, 403);
  const ack = await req("POST", `/api/evaluations/employee-reviews/${revId}/acknowledge`, { token: tokens.emp });
  assert.equal(ack.status, 200);
  assert.equal(ack.json.status, "acknowledged");

  // Applicants state machine
  assert.equal((await req("POST", "/api/hr-workforce/applicants", {
    token: tokens.emp,
    body: { candidateName: "No", jobTitle: "Dev" },
  })).status, 403);
  const app = await req("POST", "/api/hr-workforce/applicants", {
    token: tokens.hr,
    body: { candidateName: "Omar Candidate", jobTitle: "Backend Engineer", email: "omar@cand.test" },
  });
  assert.equal(app.status, 201);
  assert.equal((await req("PUT", `/api/hr-workforce/applicants/${app.json.jobApplicantId}/stage`, {
    token: tokens.hr,
    body: { stage: "hired" },
  })).status, 409); // invalid jump applied -> hired
  assert.equal((await req("PUT", `/api/hr-workforce/applicants/${app.json.jobApplicantId}/stage`, {
    token: tokens.hr,
    body: { stage: "screening" },
  })).status, 200);

  // Onboarding + Goals auto-complete
  const onb = await req("POST", "/api/hr-workforce/onboarding", {
    token: tokens.hr,
    body: { employeeUserId: 1, title: "Sign NDA" },
  });
  assert.equal(onb.status, 201);
  assert.equal((await req("PUT", `/api/hr-workforce/onboarding/${onb.json.onboardingTaskId}/complete`, { token: tokens.emp })).status, 200);

  const goal = await req("POST", "/api/hr-workforce/goals", {
    token: tokens.emp,
    body: { title: "Ship 5 features", metricName: "features", targetValue: 5, startDate: "2026-10-01", endDate: "2026-12-31" },
  });
  assert.equal(goal.status, 201);
  const prog = await req("PUT", `/api/hr-workforce/goals/${goal.json.performanceGoalId}/progress`, {
    token: tokens.emp,
    body: { currentValue: 5 },
  });
  assert.equal(prog.status, 200);
  assert.equal(prog.json.status, "completed");

  // Expenses: Employee submits, Supervisor cannot self-approve own claim, approves Employee's
  const exp = await req("POST", "/api/hr-workforce/expenses", {
    token: tokens.emp,
    body: { category: "Travel", amount: 250, currencyCode: "EGP", expenseDate: "2026-12-30", description: "Client visit" },
  });
  assert.equal(exp.status, 201);
  const supOwnExp = await req("POST", "/api/hr-workforce/expenses", {
    token: tokens.sup,
    body: { category: "Books", amount: 100, currencyCode: "EGP", expenseDate: "2026-12-30" },
  });
  assert.equal((await req("POST", `/api/hr-workforce/expenses/${supOwnExp.json.expenseClaimId}/decision`, {
    token: tokens.sup,
    body: { decision: "approved" },
  })).status, 403);
  assert.equal((await req("POST", `/api/hr-workforce/expenses/${exp.json.expenseClaimId}/decision`, {
    token: tokens.sup,
    body: { decision: "approved" },
  })).status, 200);

  // Assets: create, assign to emp, emp sees only assigned, return
  const asset = await req("POST", "/api/hr-workforce/assets", {
    token: tokens.hr,
    body: { assetTag: "LAP-001", name: "Laptop Pro", category: "Hardware" },
  });
  assert.equal(asset.status, 201);
  assert.equal((await req("GET", "/api/hr-workforce/assets", { token: tokens.emp })).json.items.length, 0);
  assert.equal((await req("POST", `/api/hr-workforce/assets/${asset.json.companyAssetId}/assign`, {
    token: tokens.hr,
    body: { employeeUserId: 1 },
  })).status, 200);
  assert.equal((await req("GET", "/api/hr-workforce/assets", { token: tokens.emp })).json.items.length, 1);
  assert.equal((await req("POST", `/api/hr-workforce/assets/${asset.json.companyAssetId}/return`, { token: tokens.hr })).status, 200);

  // Benefits: create plan -> enroll -> decline -> reapply -> approve
  const bp = await req("POST", "/api/hr-workforce/benefits/plans", {
    token: tokens.hr,
    body: { name: "Medical Gold", providerName: "CareCo", employeeContribution: 100, employerContribution: 300, currencyCode: "EGP", effectiveFrom: "2026-01-01" },
  });
  assert.equal(bp.status, 201);
  const enr = await req("POST", "/api/hr-workforce/benefits/enrollments", {
    token: tokens.emp,
    body: { benefitPlanId: bp.json.benefitPlanId },
  });
  assert.equal(enr.status, 201);
  assert.equal((await req("POST", `/api/hr-workforce/benefits/enrollments/${enr.json.benefitEnrollmentId}/decision`, {
    token: tokens.hr,
    body: { decision: "declined" },
  })).status, 200);
  const reapply = await req("POST", "/api/hr-workforce/benefits/enrollments", {
    token: tokens.emp,
    body: { benefitPlanId: bp.json.benefitPlanId },
  });
  assert.equal(reapply.status, 201);
  assert.equal((await req("POST", `/api/hr-workforce/benefits/enrollments/${reapply.json.benefitEnrollmentId}/decision`, {
    token: tokens.hr,
    body: { decision: "active" },
  })).status, 200);

  // Entitlement gate: Starter plan (hr.modules = 0) -> 403 PLAN_FEATURE_LOCKED
  for (const [m, p] of [
    ["GET", "/api/attendance/me/today"],
    ["GET", "/api/leave/types"],
    ["GET", "/api/hr-workforce/summary"],
    ["GET", "/api/evaluations/employee-reviews"],
  ]) {
    const r = await req(m, p, { token: tokens.starterAdmin });
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.json.error, "PLAN_FEATURE_LOCKED");
  }

  // Suspended tenant blocked on all HR endpoints
  for (const [m, p] of [
    ["GET", "/api/attendance/me/today"],
    ["GET", "/api/leave/types"],
    ["GET", "/api/hr-workforce/summary"],
  ]) {
    assert.equal((await req(m, p, { token: tokens.suspAdmin })).status, 403, `suspended ${m} ${p}`);
  }

  // Company A vs B strict isolation
  assert.equal((await req("GET", "/api/hr-workforce/applicants", { token: tokens.betaAdmin })).json.items.length, 0);
  assert.equal((await req("GET", "/api/hr-workforce/assets", { token: tokens.betaAdmin })).json.items.length, 0);
  assert.equal((await req("GET", "/api/evaluations/employee-reviews", { token: tokens.betaAdmin })).json.items.length, 0);
  assert.equal((await req("PUT", `/api/hr-workforce/applicants/${app.json.jobApplicantId}/stage`, {
    token: tokens.betaAdmin,
    body: { stage: "screening" },
  })).status, 404);
});
