// Phase 7 — Payroll Repository (Pure Cloudflare D1)
// Zero node:* imports, zero BEGIN/COMMIT/ROLLBACK, every query filtered by company_id.
// ZERO hard-coded Egyptian tax or social insurance rates — all components are configurable.
// Strict salary access policy enforced via assertPayrollSalaryAccess() (HR, Admin, own payslip ONLY).

import { GatewayError } from "./errors.mjs";
import { assertPayrollSalaryAccess } from "./permission_matrix.mjs";
import { nowIso, parseDateOnly } from "./hr_scope.mjs";

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function assertNonNegMoney(value, label) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 1e11) {
    throw new GatewayError(400, "VALIDATION_ERROR", `${label} must be a non-negative finite number.`);
  }
  return roundMoney(n);
}

function assertCurrency(code) {
  const c = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Currency must be a three-letter ISO code (e.g. EGP, USD).");
  }
  return c;
}

function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

function parseCustomLinesInput(rawLines, baseSalary, componentsMap) {
  if (!rawLines) return [];
  if (!Array.isArray(rawLines)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "customLines must be an array.");
  }
  if (rawLines.length > 30) {
    throw new GatewayError(400, "VALIDATION_ERROR", "At most 30 custom payroll lines are permitted.");
  }
  const out = [];
  for (const line of rawLines) {
    if (!line || typeof line !== "object") {
      throw new GatewayError(400, "VALIDATION_ERROR", "Invalid custom payroll line.");
    }
    const comp = line.componentId ? componentsMap.get(Number(line.componentId)) : null;
    if (line.componentId && !comp) {
      throw new GatewayError(400, "VALIDATION_ERROR", `Payroll component #${line.componentId} not found.`);
    }
    const kind = String(comp ? comp.kind : (line.kind || "")).trim().toLowerCase();
    if (kind !== "earning" && kind !== "deduction") {
      throw new GatewayError(400, "VALIDATION_ERROR", "Each custom line kind must be 'earning' or 'deduction'.");
    }
    const code = String(comp ? comp.code : (line.code || "custom")).trim().slice(0, 50);
    const name = String(comp ? comp.name : (line.name || code)).trim().slice(0, 120);
    let amount;
    if (line.amount !== undefined && line.amount !== null && line.amount !== "") {
      amount = assertNonNegMoney(line.amount, `custom line '${name}'`);
    } else if (comp) {
      amount = comp.calculation_type === "percentage_of_base"
        ? roundMoney((baseSalary * Number(comp.default_value)) / 100)
        : roundMoney(Number(comp.default_value));
    } else {
      throw new GatewayError(400, "VALIDATION_ERROR", `Custom line '${name}' requires a numeric amount.`);
    }
    out.push({
      componentId: comp ? Number(comp.id) : null,
      code,
      name,
      kind,
      amount,
    });
  }
  return out;
}

function computeTotals(body, componentsMap = new Map()) {
  const baseSalary = assertNonNegMoney(body?.baseSalary, "baseSalary");
  const allowances = assertNonNegMoney(body?.allowances ?? 0, "allowances");
  const bonus = assertNonNegMoney(body?.bonus ?? 0, "bonus");
  const incomeTaxDeduction = assertNonNegMoney(body?.incomeTaxDeduction ?? 0, "incomeTaxDeduction");
  const socialInsuranceDeduction = assertNonNegMoney(body?.socialInsuranceDeduction ?? 0, "socialInsuranceDeduction");
  const otherDeductions = assertNonNegMoney(body?.otherDeductions ?? 0, "otherDeductions");
  const customLines = parseCustomLinesInput(body?.customLines, baseSalary, componentsMap);
  const customEarnings = roundMoney(customLines.filter((l) => l.kind === "earning").reduce((s, l) => s + l.amount, 0));
  const customDeductions = roundMoney(customLines.filter((l) => l.kind === "deduction").reduce((s, l) => s + l.amount, 0));
  const grossPay = roundMoney(baseSalary + allowances + bonus + customEarnings);
  const totalDeductions = roundMoney(incomeTaxDeduction + socialInsuranceDeduction + otherDeductions + customDeductions);
  if (totalDeductions > grossPay) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Total deductions cannot exceed gross pay.");
  }
  const netPay = roundMoney(grossPay - totalDeductions);
  return {
    baseSalary,
    allowances,
    bonus,
    incomeTaxDeduction,
    socialInsuranceDeduction,
    otherDeductions,
    customLines,
    grossPay,
    totalDeductions,
    netPay,
  };
}

function normalizeIdempotencyKey(raw) {
  if (!raw || typeof raw !== "string") return null;
  const k = raw.trim();
  if (!k) return null;
  if (k.length > 128) throw new GatewayError(400, "VALIDATION_ERROR", "Idempotency-Key must not exceed 128 characters.");
  return k;
}

async function checkIdempotency(repo, key, operation) {
  if (!key) return null;
  const row = await repo.db
    .prepare("SELECT operation, response_json FROM payroll_idempotency_keys WHERE company_id = ? AND idempotency_key = ?")
    .bind(repo.companyId, key)
    .first();
  if (!row) return null;
  if (row.operation !== operation) {
    throw new GatewayError(409, "IDEMPOTENCY_CONFLICT", "Idempotency-Key was already used for a different payroll operation.");
  }
  return JSON.parse(row.response_json);
}

function prepareIdempotencySave(repo, key, operation, responseObj) {
  if (!key) return null;
  return repo.db
    .prepare(
      `INSERT INTO payroll_idempotency_keys (company_id, idempotency_key, operation, response_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(repo.companyId, key, operation, JSON.stringify(responseObj), nowIso());
}

function mapComponent(r) {
  return {
    componentId: Number(r.id),
    code: r.code,
    name: r.name,
    kind: r.kind,
    calculationType: r.calculation_type,
    defaultValue: Number(r.default_value),
    isActive: Number(r.is_active) === 1,
    version: Number(r.version ?? 1),
    updatedAt: r.updated_at,
  };
}

function mapPeriod(r) {
  return {
    payrollPeriodId: Number(r.id),
    periodStart: r.period_start,
    periodEnd: r.period_end,
    currencyCode: r.currency_code,
    status: r.status,
    createdBy: Number(r.created_by),
    approvedBy: r.approved_by !== null && r.approved_by !== undefined ? Number(r.approved_by) : null,
    approvedAt: r.approved_at ?? null,
    version: Number(r.version ?? 1),
    createdAt: r.created_at,
  };
}

function mapPayslip(r) {
  let customLines = [];
  try { customLines = JSON.parse(r.custom_lines_json || "[]"); } catch { customLines = []; }
  return {
    payslipId: Number(r.id),
    payrollPeriodId: Number(r.payroll_period_id),
    periodStart: r.period_start ?? undefined,
    periodEnd: r.period_end ?? undefined,
    userId: Number(r.user_id),
    employeeName: r.employee_name ?? undefined,
    baseSalary: Number(r.base_salary),
    allowances: Number(r.allowances),
    bonus: Number(r.bonus),
    incomeTaxDeduction: Number(r.income_tax_deduction),
    socialInsuranceDeduction: Number(r.social_insurance_deduction),
    otherDeductions: Number(r.other_deductions),
    customLines,
    grossPay: Number(r.gross_pay),
    totalDeductions: Number(r.total_deductions),
    netPay: Number(r.net_pay),
    currencyCode: r.currency_code,
    status: r.status,
    notes: r.notes ?? null,
    paidBy: r.paid_by !== null && r.paid_by !== undefined ? Number(r.paid_by) : null,
    paidAt: r.paid_at ?? null,
    version: Number(r.version ?? 1),
  };
}

// ── Configurable Components ─────────────────────────────────────────────
export async function listPayrollComponents(repo) {
  const res = await repo.db
    .prepare("SELECT company_id, id, code, name, kind, calculation_type, default_value, is_active, version, created_at, updated_at FROM payroll_components WHERE company_id = ? ORDER BY kind ASC, code ASC")
    .bind(repo.companyId)
    .all();
  return { items: (res.results || []).map(mapComponent) };
}

export async function createPayrollComponent(repo, body, correlationId = "") {
  const code = String(body?.code ?? "").trim().toLowerCase();
  const name = String(body?.name ?? "").trim();
  const kind = String(body?.kind ?? "").trim().toLowerCase();
  const calculationType = String(body?.calculationType ?? "fixed").trim().toLowerCase();
  const defaultValue = assertNonNegMoney(body?.defaultValue ?? 0, "defaultValue");
  if (!code || code.length > 50 || !name || name.length > 120) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Component code and name are required.");
  }
  if (kind !== "earning" && kind !== "deduction") {
    throw new GatewayError(400, "VALIDATION_ERROR", "Kind must be 'earning' or 'deduction'.");
  }
  if (calculationType !== "fixed" && calculationType !== "percentage_of_base") {
    throw new GatewayError(400, "VALIDATION_ERROR", "calculationType must be 'fixed' or 'percentage_of_base'.");
  }
  if (calculationType === "percentage_of_base" && defaultValue > 100) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Percentage value cannot exceed 100%.");
  }
  const dup = await repo.db
    .prepare("SELECT id FROM payroll_components WHERE company_id = ? AND code = ?")
    .bind(repo.companyId, code)
    .first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A payroll component with this code already exists.");

  const id = await repo.allocateId("payroll_components");
  const ts = nowIso();
  await repo.db.batch([
    repo.db.prepare(
      `INSERT INTO payroll_components (company_id, id, code, name, kind, calculation_type, default_value, is_active, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    ).bind(repo.companyId, id, code, name, kind, calculationType, defaultValue, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_PAYROLL_COMPONENT",
      entityType: "PayrollComponent", entityId: id, correlationId,
      metadata: { code, name, kind, calculationType, defaultValue },
    }),
  ]);
  return { componentId: id, code, name, kind, calculationType, defaultValue, isActive: true, version: 1, updatedAt: ts };
}

export async function updatePayrollComponent(repo, id, body, correlationId = "") {
  const existing = await repo.db
    .prepare("SELECT company_id, id, code, name, kind, calculation_type, default_value, is_active, version, created_at, updated_at FROM payroll_components WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(id))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Payroll component not found.");
  const expectedVersion = body?.expectedVersion !== undefined ? Number(body.expectedVersion) : Number(existing.version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
  }
  const name = body?.name !== undefined ? String(body.name).trim() : existing.name;
  const calculationType = body?.calculationType !== undefined ? String(body.calculationType).trim().toLowerCase() : existing.calculation_type;
  const defaultValue = body?.defaultValue !== undefined ? assertNonNegMoney(body.defaultValue, "defaultValue") : Number(existing.default_value);
  const isActive = body?.isActive !== undefined ? (body.isActive ? 1 : 0) : Number(existing.is_active);
  if (!name || name.length > 120 || !["fixed", "percentage_of_base"].includes(calculationType)) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Invalid payroll component update.");
  }
  if (calculationType === "percentage_of_base" && defaultValue > 100) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Percentage value cannot exceed 100%.");
  }
  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE payroll_components SET name = ?, calculation_type = ?, default_value = ?, is_active = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND version = ?`,
    )
    .bind(name, calculationType, defaultValue, isActive, ts, repo.companyId, Number(id), expectedVersion)
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "VERSION_CONFLICT", "Payroll component was modified by another request.");
  }
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPDATE_PAYROLL_COMPONENT",
    entityType: "PayrollComponent", entityId: id, correlationId,
    metadata: { name, calculationType, defaultValue, isActive: isActive === 1 },
  });
  return {
    componentId: Number(id),
    code: existing.code,
    name,
    kind: existing.kind,
    calculationType,
    defaultValue,
    isActive: isActive === 1,
    version: expectedVersion + 1,
    updatedAt: ts,
  };
}

// ── Payroll Periods ─────────────────────────────────────────────────────
export async function listPayrollPeriods(repo) {
  const res = await repo.db
    .prepare("SELECT company_id, id, period_start, period_end, currency_code, status, created_by, approved_by, approved_at, version, created_at, updated_at FROM payroll_periods WHERE company_id = ? ORDER BY period_start DESC")
    .bind(repo.companyId)
    .all();
  return { items: (res.results || []).map(mapPeriod) };
}

export async function createPayrollPeriod(repo, body, { idempotencyKey = null, correlationId = "" } = {}) {
  const idemKey = normalizeIdempotencyKey(idempotencyKey);
  const cached = await checkIdempotency(repo, idemKey, "create_period");
  if (cached) return { ...cached, idempotentReplay: true };

  const periodStart = parseDateOnly(body?.periodStart, "periodStart");
  const periodEnd = parseDateOnly(body?.periodEnd, "periodEnd");
  const currencyCode = assertCurrency(body?.currencyCode);
  if (periodEnd < periodStart) {
    throw new GatewayError(400, "VALIDATION_ERROR", "Payroll period end cannot precede start.");
  }
  const dup = await repo.db
    .prepare("SELECT id FROM payroll_periods WHERE company_id = ? AND period_start = ? AND period_end = ?")
    .bind(repo.companyId, periodStart, periodEnd)
    .first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A payroll period with these dates already exists.");

  const id = await repo.allocateId("payroll_periods");
  const ts = nowIso();
  const response = {
    payrollPeriodId: id,
    periodStart,
    periodEnd,
    currencyCode,
    status: "draft",
    createdBy: repo.tenant.userId,
    approvedBy: null,
    approvedAt: null,
    version: 1,
    createdAt: ts,
  };
  const stmts = [
    repo.db.prepare(
      `INSERT INTO payroll_periods (company_id, id, period_start, period_end, currency_code, status, created_by, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?)`,
    ).bind(repo.companyId, id, periodStart, periodEnd, currencyCode, repo.tenant.userId, ts, ts),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_PAYROLL_PERIOD",
      entityType: "PayrollPeriod", entityId: id, correlationId, metadata: { periodStart, periodEnd, currencyCode },
    }),
  ];
  const idemStmt = prepareIdempotencySave(repo, idemKey, "create_period", response);
  if (idemStmt) stmts.push(idemStmt);
  await repo.db.batch(stmts);
  return response;
}

// ── Payslips ────────────────────────────────────────────────────────────
export async function listPeriodPayslips(repo, periodId) {
  const period = await repo.db
    .prepare("SELECT id FROM payroll_periods WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(periodId))
    .first();
  if (!period) throw new GatewayError(404, "NOT_FOUND", "Payroll period not found.");
  const res = await repo.db
    .prepare(
      `SELECT p.*, pp.period_start, pp.period_end, u.display_name AS employee_name
       FROM payslips p
       JOIN payroll_periods pp ON pp.company_id = p.company_id AND pp.id = p.payroll_period_id
       JOIN users u ON u.company_id = p.company_id AND u.id = p.user_id
       WHERE p.company_id = ? AND p.payroll_period_id = ?
       ORDER BY u.display_name ASC`,
    )
    .bind(repo.companyId, Number(periodId))
    .all();
  return { items: (res.results || []).map(mapPayslip) };
}

export async function getPayslipById(repo, payslipId) {
  const row = await repo.db
    .prepare(
      `SELECT p.*, pp.period_start, pp.period_end, u.display_name AS employee_name
       FROM payslips p
       JOIN payroll_periods pp ON pp.company_id = p.company_id AND pp.id = p.payroll_period_id
       JOIN users u ON u.company_id = p.company_id AND u.id = p.user_id
       WHERE p.company_id = ? AND p.id = ?`,
    )
    .bind(repo.companyId, Number(payslipId))
    .first();
  if (!row) throw new GatewayError(404, "NOT_FOUND", "Payslip not found.");
  assertPayrollSalaryAccess(repo.tenant, Number(row.user_id), { targetCompanyId: Number(row.company_id) });
  return mapPayslip(row);
}

export async function listMyPayslips(repo) {
  const res = await repo.db
    .prepare(
      `SELECT p.*, pp.period_start, pp.period_end, u.display_name AS employee_name
       FROM payslips p
       JOIN payroll_periods pp ON pp.company_id = p.company_id AND pp.id = p.payroll_period_id
       JOIN users u ON u.company_id = p.company_id AND u.id = p.user_id
       WHERE p.company_id = ? AND p.user_id = ?
       ORDER BY pp.period_start DESC`,
    )
    .bind(repo.companyId, repo.tenant.userId)
    .all();
  return { items: (res.results || []).map(mapPayslip) };
}

async function loadActiveComponentsMap(repo) {
  const res = await repo.db
    .prepare("SELECT company_id, id, code, name, kind, calculation_type, default_value, is_active, version, created_at, updated_at FROM payroll_components WHERE company_id = ? AND is_active = 1")
    .bind(repo.companyId)
    .all();
  const map = new Map();
  for (const r of res.results || []) map.set(Number(r.id), r);
  return map;
}

export async function createPayslip(repo, periodId, body, { idempotencyKey = null, correlationId = "" } = {}) {
  const idemKey = normalizeIdempotencyKey(idempotencyKey);
  const op = `create_payslip:${Number(periodId)}`;
  const cached = await checkIdempotency(repo, idemKey, op);
  if (cached) return { ...cached, idempotentReplay: true };

  const period = await repo.db
    .prepare("SELECT company_id, id, period_start, period_end, currency_code, status, created_by, approved_by, approved_at, version, created_at, updated_at FROM payroll_periods WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(periodId))
    .first();
  if (!period) throw new GatewayError(404, "NOT_FOUND", "Payroll period not found.");
  if (period.status !== "draft") {
    throw new GatewayError(409, "CONFLICT", "Payslips can only be added while the payroll period is in draft status.");
  }
  const reqCurr = body?.currencyCode ? assertCurrency(body.currencyCode) : period.currency_code;
  if (reqCurr !== period.currency_code) {
    throw new GatewayError(400, "VALIDATION_ERROR", "All payslips in a payroll period must use the period currency.");
  }
  const userId = Number(body?.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "A valid employee userId is required.");
  }
  const emp = await repo.db
    .prepare("SELECT id, display_name FROM users WHERE company_id = ? AND id = ? AND is_active = 1")
    .bind(repo.companyId, userId)
    .first();
  if (!emp) throw new GatewayError(404, "NOT_FOUND", "Active employee was not found in this company.");
  const dup = await repo.db
    .prepare("SELECT id FROM payslips WHERE company_id = ? AND payroll_period_id = ? AND user_id = ?")
    .bind(repo.companyId, Number(periodId), userId)
    .first();
  if (dup) throw new GatewayError(409, "CONFLICT", "A payslip already exists for this employee in this period.");

  const componentsMap = await loadActiveComponentsMap(repo);
  const totals = computeTotals(body, componentsMap);
  const notes = body?.notes ? String(body.notes).trim().slice(0, 2000) : null;
  const id = await repo.allocateId("payslips");
  const ts = nowIso();
  const response = {
    payslipId: id,
    payrollPeriodId: Number(periodId),
    userId,
    employeeName: emp.display_name,
    ...totals,
    currencyCode: period.currency_code,
    status: "draft",
    notes,
    version: 1,
  };
  const stmts = [
    repo.db.prepare(
      `INSERT INTO payslips
         (company_id, id, payroll_period_id, user_id, base_salary, allowances, bonus,
          income_tax_deduction, social_insurance_deduction, other_deductions, custom_lines_json,
          gross_pay, total_deductions, net_pay, currency_code, status, notes, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?)`,
    ).bind(
      repo.companyId, id, Number(periodId), userId, totals.baseSalary, totals.allowances, totals.bonus,
      totals.incomeTaxDeduction, totals.socialInsuranceDeduction, totals.otherDeductions,
      JSON.stringify(totals.customLines), totals.grossPay, totals.totalDeductions, totals.netPay,
      period.currency_code, notes, ts, ts,
    ),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "CREATE_PAYSLIP",
      entityType: "Payslip", entityId: id, correlationId,
      metadata: { payrollPeriodId: Number(periodId), userId, grossPay: totals.grossPay, netPay: totals.netPay, currencyCode: period.currency_code },
    }),
  ];
  const idemStmt = prepareIdempotencySave(repo, idemKey, op, response);
  if (idemStmt) stmts.push(idemStmt);
  await repo.db.batch(stmts);
  return response;
}

export async function updatePayslip(repo, payslipId, body, correlationId = "") {
  const existing = await repo.db
    .prepare("SELECT company_id, id, payroll_period_id, user_id, base_salary, allowances, bonus, income_tax_deduction, social_insurance_deduction, other_deductions, custom_lines_json, gross_pay, total_deductions, net_pay, currency_code, status, notes, paid_by, paid_at, version, created_at, updated_at FROM payslips WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(payslipId))
    .first();
  if (!existing) throw new GatewayError(404, "NOT_FOUND", "Payslip not found.");
  const period = await repo.db
    .prepare("SELECT status FROM payroll_periods WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(existing.payroll_period_id))
    .first();
  if (!period || period.status !== "draft" || existing.status !== "draft") {
    throw new GatewayError(409, "CONFLICT", "Approved or paid payroll periods are locked and cannot be edited.");
  }
  const expectedVersion = body?.expectedVersion !== undefined ? Number(body.expectedVersion) : Number(existing.version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new GatewayError(400, "VALIDATION_ERROR", "expectedVersion must be a positive integer.");
  }
  let existingCustom = [];
  try { existingCustom = JSON.parse(existing.custom_lines_json || "[]"); } catch { existingCustom = []; }
  const componentsMap = await loadActiveComponentsMap(repo);
  const totals = computeTotals({
    baseSalary: body?.baseSalary ?? existing.base_salary,
    allowances: body?.allowances ?? existing.allowances,
    bonus: body?.bonus ?? existing.bonus,
    incomeTaxDeduction: body?.incomeTaxDeduction ?? existing.income_tax_deduction,
    socialInsuranceDeduction: body?.socialInsuranceDeduction ?? existing.social_insurance_deduction,
    otherDeductions: body?.otherDeductions ?? existing.other_deductions,
    customLines: body?.customLines !== undefined ? body.customLines : existingCustom,
  }, componentsMap);
  const notes = body?.notes !== undefined ? (String(body.notes || "").trim().slice(0, 2000) || null) : existing.notes;
  const ts = nowIso();
  const upd = await repo.db
    .prepare(
      `UPDATE payslips
       SET base_salary = ?, allowances = ?, bonus = ?, income_tax_deduction = ?, social_insurance_deduction = ?,
           other_deductions = ?, custom_lines_json = ?, gross_pay = ?, total_deductions = ?, net_pay = ?,
           notes = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'draft' AND version = ?`,
    )
    .bind(
      totals.baseSalary, totals.allowances, totals.bonus, totals.incomeTaxDeduction,
      totals.socialInsuranceDeduction, totals.otherDeductions, JSON.stringify(totals.customLines),
      totals.grossPay, totals.totalDeductions, totals.netPay, notes, ts,
      repo.companyId, Number(payslipId), expectedVersion,
    )
    .run();
  if (!upd.meta?.changes) {
    throw new GatewayError(409, "VERSION_CONFLICT", "Payslip was modified or locked by another request.");
  }
  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "UPDATE_PAYSLIP",
    entityType: "Payslip", entityId: payslipId, correlationId,
    metadata: { grossPay: totals.grossPay, netPay: totals.netPay, previousVersion: expectedVersion },
  });
  return { payslipId: Number(payslipId), ...totals, currencyCode: existing.currency_code, status: "draft", notes, version: expectedVersion + 1 };
}

export async function approvePayrollPeriod(repo, periodId, { idempotencyKey = null, correlationId = "" } = {}) {
  const idemKey = normalizeIdempotencyKey(idempotencyKey);
  const op = `approve_period:${Number(periodId)}`;
  const cached = await checkIdempotency(repo, idemKey, op);
  if (cached) return { ...cached, idempotentReplay: true };

  const period = await repo.db
    .prepare("SELECT company_id, id, period_start, period_end, currency_code, status, created_by, approved_by, approved_at, version, created_at, updated_at FROM payroll_periods WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(periodId))
    .first();
  if (!period) throw new GatewayError(404, "NOT_FOUND", "Payroll period not found.");
  if (Number(period.created_by) === Number(repo.tenant.userId)) {
    throw new GatewayError(409, "CONFLICT", "Payroll period approval requires a different user from its creator (dual control).");
  }
  if (period.status !== "draft") {
    throw new GatewayError(409, "CONFLICT", "Only a draft payroll period can be approved.");
  }
  const cntRow = await repo.db
    .prepare("SELECT COUNT(*) AS cnt FROM payslips WHERE company_id = ? AND payroll_period_id = ?")
    .bind(repo.companyId, Number(periodId))
    .first();
  const payslipCount = Number(cntRow?.cnt ?? 0);
  if (payslipCount === 0) {
    throw new GatewayError(409, "CONFLICT", "Add at least one payslip before approving payroll.");
  }
  const ts = nowIso();
  const response = { payrollPeriodId: Number(periodId), status: "approved", payslipCount, approvedBy: repo.tenant.userId, approvedAt: ts };
  const stmts = [
    repo.db.prepare(
      `UPDATE payroll_periods SET status = 'approved', approved_by = ?, approved_at = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'draft'`,
    ).bind(repo.tenant.userId, ts, ts, repo.companyId, Number(periodId)),
    repo.db.prepare(
      `UPDATE payslips SET status = 'approved', version = version + 1, updated_at = ?
       WHERE company_id = ? AND payroll_period_id = ? AND status = 'draft'`,
    ).bind(ts, repo.companyId, Number(periodId)),
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "APPROVE_PAYROLL_PERIOD",
      entityType: "PayrollPeriod", entityId: periodId, correlationId, metadata: { payslipCount },
    }),
  ];
  const idemStmt = prepareIdempotencySave(repo, idemKey, op, response);
  if (idemStmt) stmts.push(idemStmt);
  await repo.db.batch(stmts);
  return response;
}

export async function markPayslipPaid(repo, payslipId, { idempotencyKey = null, correlationId = "" } = {}) {
  const idemKey = normalizeIdempotencyKey(idempotencyKey);
  const op = `mark_paid:${Number(payslipId)}`;
  const cached = await checkIdempotency(repo, idemKey, op);
  if (cached) return { ...cached, idempotentReplay: true };

  const slip = await repo.db
    .prepare("SELECT company_id, id, payroll_period_id, user_id, base_salary, allowances, bonus, income_tax_deduction, social_insurance_deduction, other_deductions, custom_lines_json, gross_pay, total_deductions, net_pay, currency_code, status, notes, paid_by, paid_at, version, created_at, updated_at FROM payslips WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(payslipId))
    .first();
  if (!slip) throw new GatewayError(404, "NOT_FOUND", "Payslip not found.");
  if (slip.status !== "approved") {
    throw new GatewayError(409, "CONFLICT", "Only an approved payslip can be marked paid.");
  }
  const ts = nowIso();
  const remRow = await repo.db
    .prepare("SELECT COUNT(*) AS cnt FROM payslips WHERE company_id = ? AND payroll_period_id = ? AND status != 'paid' AND id != ?")
    .bind(repo.companyId, Number(slip.payroll_period_id), Number(payslipId))
    .first();
  const allPaid = Number(remRow?.cnt ?? 0) === 0;
  const response = { payslipId: Number(payslipId), status: "paid", paidBy: repo.tenant.userId, paidAt: ts, periodStatus: allPaid ? "paid" : "approved" };
  const stmts = [
    repo.db.prepare(
      `UPDATE payslips SET status = 'paid', paid_by = ?, paid_at = ?, version = version + 1, updated_at = ?
       WHERE company_id = ? AND id = ? AND status = 'approved'`,
    ).bind(repo.tenant.userId, ts, ts, repo.companyId, Number(payslipId)),
  ];
  if (allPaid) {
    stmts.push(
      repo.db.prepare(
        `UPDATE payroll_periods SET status = 'paid', version = version + 1, updated_at = ?
         WHERE company_id = ? AND id = ? AND status = 'approved'`,
      ).bind(ts, repo.companyId, Number(slip.payroll_period_id)),
    );
  }
  stmts.push(
    repo.audit.prepareInsert({
      companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "MARK_PAYSLIP_PAID",
      entityType: "Payslip", entityId: payslipId, correlationId, metadata: { payrollPeriodId: Number(slip.payroll_period_id), allPaid },
    }),
  );
  const idemStmt = prepareIdempotencySave(repo, idemKey, op, response);
  if (idemStmt) stmts.push(idemStmt);
  await repo.db.batch(stmts);
  return response;
}

export async function exportPeriodCsv(repo, periodId, correlationId = "") {
  const period = await repo.db
    .prepare("SELECT company_id, id, period_start, period_end, currency_code, status, created_by, approved_by, approved_at, version, created_at, updated_at FROM payroll_periods WHERE company_id = ? AND id = ?")
    .bind(repo.companyId, Number(periodId))
    .first();
  if (!period) throw new GatewayError(404, "NOT_FOUND", "Payroll period not found.");
  const { items } = await listPeriodPayslips(repo, periodId);
  const header = [
    "PayslipID", "PeriodStart", "PeriodEnd", "UserID", "EmployeeName",
    "BaseSalary", "Allowances", "Bonus", "GrossPay",
    "IncomeTaxDeduction", "SocialInsuranceDeduction", "OtherDeductions",
    "TotalDeductions", "NetPay", "Currency", "Status", "Notes",
  ].join(",");
  const rows = items.map((s) => [
    s.payslipId, period.period_start, period.period_end, s.userId, s.employeeName || "",
    s.baseSalary.toFixed(2), s.allowances.toFixed(2), s.bonus.toFixed(2), s.grossPay.toFixed(2),
    s.incomeTaxDeduction.toFixed(2), s.socialInsuranceDeduction.toFixed(2), s.otherDeductions.toFixed(2),
    s.totalDeductions.toFixed(2), s.netPay.toFixed(2), s.currencyCode, s.status, s.notes || "",
  ].map(csvCell).join(","));

  await repo.audit.log({
    companyId: repo.companyId, actorUserId: repo.tenant.userId, action: "EXPORT_PAYROLL_CSV",
    entityType: "PayrollPeriod", entityId: periodId, correlationId, metadata: { rowCount: items.length },
  });
  return {
    filename: `payroll-${period.period_start}-to-${period.period_end}.csv`,
    csv: [header, ...rows].join("\n"),
    rowCount: items.length,
  };
}
