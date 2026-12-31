// Phase 7 Exit-Proof Backend Test Suite: Payroll
// Covers:
// - Configurable earnings & deductions (fixed & % of base, zero hard-coded Egypt tax/SI rates, version 409)
// - Exact calculation: base + allowances + bonus + custom earnings - deductions = net; rounding; negative/over-deduction 400; currency mismatch 400
// - Dual-control approval lock: creator cannot self-approve (409); second HR/Admin approves -> locks period & payslips (edit/add -> 409)
// - Idempotency-Key replay safety (create period, create payslip, approve period, mark paid) + conflicting operation 409
// - Mark paid auto-completes period to 'paid'
// - CSV export + formula injection neutralization (=, +, -, @, \t, \r prefixed with ')
// - Strict 6-role salary access matrix (CEO = self-payslips only, 403 admin & other employee payslips; HR & Admin = full)
// - Starter plan 403 PLAN_FEATURE_LOCKED, Suspended tenant 403, Company A vs B isolation

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { InMemoryRateLimiter } from "../src/core/rate_limit.mjs";

const JWT_SECRET = `phase7-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
const jwt = new WebCryptoJwtService(JWT_SECRET);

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
      (1, 'Alpha Pay Co', 'alpha-pay', 'Active', '${ts}', '${ts}'),
      (2, 'Beta Pay Co', 'beta-pay', 'Active', '${ts}', '${ts}'),
      (3, 'Starter Pay Co', 'starter-pay', 'Active', '${ts}', '${ts}'),
      (4, 'Suspended Pay Co', 'susp-pay', 'Suspended', '${ts}', '${ts}');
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
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
      (1, 1, 'emp@alpha.test', 'Alpha Emp', 'Member', 0, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 2, 'sup@alpha.test', 'Alpha Sup', 'Manager', 1, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 3, 'mgr@alpha.test', 'Alpha Mgr', 'Manager', 2, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 4, 'hr@alpha.test', 'Alpha HR', 'Manager', 3, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 5, 'ceo@alpha.test', 'Alpha CEO', 'Owner', 4, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (1, 6, 'admin@alpha.test', 'Alpha Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (3, 1, 'admin@starter.test', 'Starter Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}'),
      (4, 1, 'admin@susp.test', 'Suspended Admin', 'Admin', 5, 1, 'h', 'pbkdf2p1', 0, 1, '${ts}', '${ts}');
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

  async function req(method, urlPath, { body, token, headers = {} } = {}) {
    DB.resetInvocationCounter();
    const res = await gateway.fetch(new Request(`https://gw.test${urlPath}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), env);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* CSV/text */ }
    return { status: res.status, json, text, headers: res.headers };
  }

  const tokens = {
    emp: await jwt.issue({ sub: 1, companyId: 1, role: "Employee" }),
    sup: await jwt.issue({ sub: 2, companyId: 1, role: "Supervisor" }),
    mgr: await jwt.issue({ sub: 3, companyId: 1, role: "Manager" }),
    hr: await jwt.issue({ sub: 4, companyId: 1, role: "HR" }),
    ceo: await jwt.issue({ sub: 5, companyId: 1, role: "CEO" }),
    admin: await jwt.issue({ sub: 6, companyId: 1, role: "Admin" }),
    betaAdmin: await jwt.issue({ sub: 1, companyId: 2, role: "Admin" }),
    starterAdmin: await jwt.issue({ sub: 1, companyId: 3, role: "Admin" }),
    suspAdmin: await jwt.issue({ sub: 1, companyId: 4, role: "Admin" }),
  };
  return { req, tokens };
}

test("Phase 7 Payroll: configurable components, exact math, dual-control approval, idempotency, lock & CSV formula safety", async (t) => {
  const { req, tokens } = await setup(t);

  // Configurable components (fixed earning + % deduction); zero hard-coded statutory rates
  const cEarn = await req("POST", "/api/payroll/components", {
    token: tokens.hr,
    body: { code: "housing", name: "Housing Allowance", kind: "earning", calculationType: "fixed", defaultValue: 1500.25 },
  });
  assert.equal(cEarn.status, 201);

  const cDed = await req("POST", "/api/payroll/components", {
    token: tokens.hr,
    body: { code: "custom_fund", name: "Pension Fund", kind: "deduction", calculationType: "percentage_of_base", defaultValue: 7.5 },
  });
  assert.equal(cDed.status, 201);

  // Duplicate code -> 409; pct > 100 -> 400
  assert.equal((await req("POST", "/api/payroll/components", {
    token: tokens.hr,
    body: { code: "housing", name: "Dup", kind: "earning", calculationType: "fixed", defaultValue: 10 },
  })).status, 409);
  assert.equal((await req("POST", "/api/payroll/components", {
    token: tokens.hr,
    body: { code: "bad_pct", name: "Bad", kind: "deduction", calculationType: "percentage_of_base", defaultValue: 105 },
  })).status, 400);

  // Update component w/ optimistic version; stale version -> 409
  const cUpd = await req("PUT", `/api/payroll/components/${cEarn.json.componentId}`, {
    token: tokens.hr,
    body: { name: "Housing Allowance Updated", defaultValue: 1600, expectedVersion: 1 },
  });
  assert.equal(cUpd.status, 200);
  assert.equal(cUpd.json.version, 2);
  assert.equal((await req("PUT", `/api/payroll/components/${cEarn.json.componentId}`, {
    token: tokens.hr,
    body: { defaultValue: 1700, expectedVersion: 1 },
  })).status, 409);

  // Create period with Idempotency-Key -> 201 first, 200 replay second, 409 conflict on different op
  const p1 = await req("POST", "/api/payroll/periods", {
    token: tokens.hr,
    headers: { "idempotency-key": "idem-period-1" },
    body: { periodStart: "2026-12-01", periodEnd: "2026-12-31", currencyCode: "EGP" },
  });
  assert.equal(p1.status, 201);
  const p1Replay = await req("POST", "/api/payroll/periods", {
    token: tokens.hr,
    headers: { "idempotency-key": "idem-period-1" },
    body: { periodStart: "2026-12-01", periodEnd: "2026-12-31", currencyCode: "EGP" },
  });
  assert.equal(p1Replay.status, 200);
  assert.equal(p1Replay.json.payrollPeriodId, p1.json.payrollPeriodId);
  assert.equal(p1Replay.json.idempotentReplay, true);

  // Validation: negative salary, over-deduction, currency mismatch
  assert.equal((await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 1, baseSalary: -100, currencyCode: "EGP" },
  })).status, 400);
  assert.equal((await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 1, baseSalary: 1000, incomeTaxDeduction: 1200, currencyCode: "EGP" },
  })).status, 400);
  assert.equal((await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 1, baseSalary: 1000, currencyCode: "USD" },
  })).status, 400);

  // Exact calculation with custom fixed earning (1600) + 7.5% of base deduction (750)
  // Base 10000 + allowances 500 + bonus 250.35 + housing 1600 = 12350.35 gross
  // Tax 1000.10 + SI 400.05 + other 50 + pension 750 = 2200.15 deductions
  // Net = 12350.35 - 2200.15 = 10150.20
  const sEmp = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    headers: { "idempotency-key": "idem-slip-emp" },
    body: {
      userId: 1,
      baseSalary: 10000,
      allowances: 500,
      bonus: 250.35,
      incomeTaxDeduction: 1000.10,
      socialInsuranceDeduction: 400.05,
      otherDeductions: 50,
      customLines: [
        { componentId: cEarn.json.componentId },
        { componentId: cDed.json.componentId },
      ],
      currencyCode: "EGP",
      notes: "=SUM(A1:A10)",
    },
  });
  assert.equal(sEmp.status, 201);
  assert.equal(sEmp.json.grossPay, 12350.35);
  assert.equal(sEmp.json.totalDeductions, 2200.15);
  assert.equal(sEmp.json.netPay, 10150.2);

  // Replay slip idempotency
  const sEmpReplay = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    headers: { "idempotency-key": "idem-slip-emp" },
    body: { userId: 1, baseSalary: 10000, currencyCode: "EGP" },
  });
  assert.equal(sEmpReplay.status, 200);
  assert.equal(sEmpReplay.json.payslipId, sEmp.json.payslipId);

  // Conflicting operation reuse of idem-period-1 -> 409
  const idemConflict = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/approve`, {
    token: tokens.admin,
    headers: { "idempotency-key": "idem-period-1" },
  });
  assert.equal(idemConflict.status, 409);
  assert.equal(idemConflict.json.error, "IDEMPOTENCY_CONFLICT");

  // Update draft payslip w/ version check
  const sUpd = await req("PUT", `/api/payroll/payslips/${sEmp.json.payslipId}`, {
    token: tokens.hr,
    body: { bonus: 300.35, expectedVersion: 1 },
  });
  assert.equal(sUpd.status, 200);
  assert.equal(sUpd.json.grossPay, 12400.35);
  assert.equal(sUpd.json.netPay, 10200.2);
  assert.equal((await req("PUT", `/api/payroll/payslips/${sEmp.json.payslipId}`, {
    token: tokens.hr,
    body: { bonus: 999, expectedVersion: 1 },
  })).status, 409);

  // Add CEO payslip
  const sCeo = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 5, baseSalary: 30000, currencyCode: "EGP", notes: "+cmd|' /C calc'!A0" },
  });
  assert.equal(sCeo.status, 201);

  // Dual control: creator (HR) CANNOT self-approve -> 409
  const selfApp = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/approve`, {
    token: tokens.hr,
  });
  assert.equal(selfApp.status, 409);

  // Admin (different user) approves -> locks period & payslips
  const app = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/approve`, {
    token: tokens.admin,
    headers: { "idempotency-key": "idem-approve-1" },
  });
  assert.equal(app.status, 200);
  assert.equal(app.json.status, "approved");
  assert.equal(app.json.payslipCount, 2);

  // Replay approve idempotently
  const appReplay = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/approve`, {
    token: tokens.admin,
    headers: { "idempotency-key": "idem-approve-1" },
  });
  assert.equal(appReplay.status, 200);
  assert.equal(appReplay.json.idempotentReplay, true);

  // Locked: cannot edit or add payslip after approval -> 409
  assert.equal((await req("PUT", `/api/payroll/payslips/${sEmp.json.payslipId}`, {
    token: tokens.hr,
    body: { bonus: 500, expectedVersion: 3 },
  })).status, 409);
  assert.equal((await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 2, baseSalary: 8000, currencyCode: "EGP" },
  })).status, 409);

  // Mark paid one by one; period becomes 'paid' when last slip is paid
  const paid1 = await req("POST", `/api/payroll/payslips/${sEmp.json.payslipId}/mark-paid`, {
    token: tokens.admin,
    headers: { "idempotency-key": "idem-paid-1" },
  });
  assert.equal(paid1.status, 200);
  assert.equal(paid1.json.periodStatus, "approved");
  const paid1Replay = await req("POST", `/api/payroll/payslips/${sEmp.json.payslipId}/mark-paid`, {
    token: tokens.admin,
    headers: { "idempotency-key": "idem-paid-1" },
  });
  assert.equal(paid1Replay.status, 200);
  assert.equal(paid1Replay.json.idempotentReplay, true);

  const paid2 = await req("POST", `/api/payroll/payslips/${sCeo.json.payslipId}/mark-paid`, {
    token: tokens.admin,
  });
  assert.equal(paid2.status, 200);
  assert.equal(paid2.json.periodStatus, "paid");

  // CSV export neutralizes formula injection
  const csvRes = await req("GET", `/api/payroll/periods/${p1.json.payrollPeriodId}/export`, { token: tokens.hr });
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.headers.get("content-type")?.includes("text/csv"));
  assert.ok(csvRes.text.includes(`"'=SUM(A1:A10)"`));
  assert.ok(csvRes.text.includes(`"'+cmd|' /C calc'!A0"`));
});

test("Phase 7 Payroll RBAC (CEO self-only), plan gating, suspended block & tenant isolation", async (t) => {
  const { req, tokens } = await setup(t);

  const p1 = await req("POST", "/api/payroll/periods", {
    token: tokens.hr,
    body: { periodStart: "2026-11-01", periodEnd: "2026-11-30", currencyCode: "EGP" },
  });
  assert.equal(p1.status, 201);
  const sEmp = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 1, baseSalary: 9000, currencyCode: "EGP" },
  });
  const sCeo = await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, {
    token: tokens.hr,
    body: { userId: 5, baseSalary: 25000, currencyCode: "EGP" },
  });
  assert.equal(sEmp.status, 201);
  assert.equal(sCeo.status, 201);

  // Strict RBAC: Employee, Supervisor, Manager AND CEO all denied on admin endpoints
  for (const role of ["emp", "sup", "mgr", "ceo"]) {
    assert.equal((await req("GET", "/api/payroll/periods", { token: tokens[role] })).status, 403, `${role} GET periods`);
    assert.equal((await req("GET", `/api/payroll/periods/${p1.json.payrollPeriodId}/payslips`, { token: tokens[role] })).status, 403, `${role} GET period slips`);
    assert.equal((await req("GET", "/api/payroll/components", { token: tokens[role] })).status, 403, `${role} GET components`);
    assert.equal((await req("GET", `/api/payroll/periods/${p1.json.payrollPeriodId}/export`, { token: tokens[role] })).status, 403, `${role} export CSV`);
    assert.equal((await req("POST", `/api/payroll/periods/${p1.json.payrollPeriodId}/approve`, { token: tokens[role] })).status, 403, `${role} approve`);
  }

  // Own payslip access: Employee sees ONLY emp slip; CEO sees ONLY ceo slip; CEO denied emp slip -> 403
  assert.equal((await req("GET", "/api/payroll/me/payslips", { token: tokens.emp })).json.items.length, 1);
  assert.equal((await req("GET", `/api/payroll/payslips/${sEmp.json.payslipId}`, { token: tokens.emp })).status, 200);
  assert.equal((await req("GET", `/api/payroll/payslips/${sCeo.json.payslipId}`, { token: tokens.emp })).status, 403);

  const ceoMine = await req("GET", "/api/payroll/me/payslips", { token: tokens.ceo });
  assert.equal(ceoMine.status, 200);
  assert.equal(ceoMine.json.items.length, 1);
  assert.equal(ceoMine.json.items[0].userId, 5);
  assert.equal((await req("GET", `/api/payroll/payslips/${sCeo.json.payslipId}`, { token: tokens.ceo })).status, 200);
  assert.equal((await req("GET", `/api/payroll/payslips/${sEmp.json.payslipId}`, { token: tokens.ceo })).status, 403);

  // HR & Admin can read any Alpha payslip
  assert.equal((await req("GET", `/api/payroll/payslips/${sEmp.json.payslipId}`, { token: tokens.hr })).status, 200);
  assert.equal((await req("GET", `/api/payroll/payslips/${sCeo.json.payslipId}`, { token: tokens.admin })).status, 200);

  // Cross-tenant isolation: Beta Admin sees 0 Alpha periods and gets 404 on Alpha slip/export
  assert.equal((await req("GET", "/api/payroll/periods", { token: tokens.betaAdmin })).json.items.length, 0);
  assert.equal((await req("GET", `/api/payroll/payslips/${sEmp.json.payslipId}`, { token: tokens.betaAdmin })).status, 404);
  assert.equal((await req("GET", `/api/payroll/periods/${p1.json.payrollPeriodId}/export`, { token: tokens.betaAdmin })).status, 404);

  // Starter plan lacks hr.modules -> 403 PLAN_FEATURE_LOCKED
  const starterRes = await req("GET", "/api/payroll/me/payslips", { token: tokens.starterAdmin });
  assert.equal(starterRes.status, 403);
  assert.equal(starterRes.json.error, "PLAN_FEATURE_LOCKED");

  // Suspended tenant -> 403
  assert.equal((await req("GET", "/api/payroll/periods", { token: tokens.suspAdmin })).status, 403);
});
