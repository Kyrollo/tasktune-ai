// Tenant Data Export Service (schemaVersion 2.0, chunked keyset pagination, Admin vs CEO payroll redaction).
// Re-exported from core/control_plane_repo.mjs.
import { GatewayError } from "../../core/errors.mjs";
import { sha256Hex } from "../../core/password_policy.mjs";

const EXPORT_CHUNK_SIZE = 500;
const EXPORT_MAX_ROWS_PER_TABLE = 10_000;

function nowIso() {
  return new Date().toISOString();
}

async function safeTenantChunkedAll(db, baseSelectSql, cid, { idCol = "id", optional = true } = {}) {
  const rows = [];
  let cursor = idCol === "id" ? 0 : "";
  try {
    while (rows.length < EXPORT_MAX_ROWS_PER_TABLE) {
      const remaining = EXPORT_MAX_ROWS_PER_TABLE - rows.length;
      const limit = Math.min(EXPORT_CHUNK_SIZE, remaining);
      const sql = `${baseSelectSql} AND ${idCol} > ? ORDER BY ${idCol} ASC LIMIT ?`;
      const res = await db.prepare(sql).bind(cid, cursor, limit).all();
      const batch = res?.results || [];
      if (batch.length === 0) break;
      rows.push(...batch);
      if (batch.length < limit) break;
      const lastVal = batch[batch.length - 1][idCol];
      if (lastVal === undefined || lastVal === null || lastVal === cursor) break;
      cursor = lastVal;
    }
    return rows;
  } catch (err) {
    if (optional && /no such table/i.test(String(err?.message || ""))) return [];
    throw err;
  }
}

export async function listTenantExportHistory(db, tenant) {
  const { results } = await db
    .prepare(
      `SELECT id, requested_by, status, format, record_count, payload_sha256, expires_at, created_at, completed_at
       FROM tenant_exports
       WHERE company_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 50`,
    )
    .bind(tenant.companyId)
    .all();
  return {
    items: (results || []).map((r) => ({
      exportId: Number(r.id),
      requestedBy: Number(r.requested_by),
      status: r.status,
      format: r.format,
      recordCount: Number(r.record_count),
      payloadSha256: r.payload_sha256,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    })),
  };
}

export async function downloadTenantExport(db, tenant, correlationId = "") {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Only CEO or Admin may export tenant data.");
  }
  const cid = tenant.companyId;
  const [company, users, projects, tasks, collections, chunks, comms] = await Promise.all([
    db.prepare("SELECT id, name, slug, status, created_at, updated_at FROM companies WHERE id = ?").bind(cid).first(),
    safeTenantChunkedAll(db, "SELECT id, email, display_name, role, role_code, is_active, created_at FROM users WHERE company_id = ?", cid, { optional: false }),
    safeTenantChunkedAll(db, "SELECT id, name, description, status, created_at FROM projects WHERE company_id = ?", cid, { optional: false }),
    safeTenantChunkedAll(db, "SELECT id, project_id, title, description, status, priority, created_at FROM tasks WHERE company_id = ?", cid, { optional: false }),
    safeTenantChunkedAll(db, "SELECT id, name, description, created_at FROM knowledge_collections WHERE company_id = ?", cid, { optional: false }),
    safeTenantChunkedAll(db, "SELECT id, collection_id, source_title, language, content, created_at FROM knowledge_chunks WHERE company_id = ?", cid, { optional: false }),
    safeTenantChunkedAll(db, "SELECT id, subject, body, status, sent_at FROM communications WHERE company_id = ?", cid, { optional: false }),
  ]);

  const [
    departments,
    positions,
    subtasks,
    taskComments,
    evaluations,
    employeeReviews,
    reports,
    workShifts,
    attendanceRecords,
    leaveTypes,
    leaveBalances,
    leaveRequests,
    jobApplicants,
    onboardingTasks,
    performanceGoals,
    expenseClaims,
    companyAssets,
    benefitPlans,
    benefitEnrollments,
    aiAgentControls,
    aiAgentRuns,
    aiAgentDrafts,
  ] = await Promise.all([
    safeTenantChunkedAll(db, "SELECT id, department_name, description, created_at FROM departments WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, position_title, department_id, created_at FROM positions WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, task_id, title, is_completed, created_at FROM subtasks WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, task_id, author_user_id, body, created_at FROM task_comments WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, task_id, evaluated_user_id, evaluator_id, overall_score, manual_feedback, status, created_at FROM task_evaluations WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, employee_user_id, reviewer_user_id, review_period, overall_score, summary, status, created_at FROM employee_reviews WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, report_type, period_start, period_end, metadata_json, generated_by, created_at FROM reports WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, name, start_time, end_time, break_minutes, grace_minutes, is_active FROM work_shifts WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, user_id, work_shift_id, work_date, status, worked_minutes, late_minutes, early_leave_minutes FROM attendance_records WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, code, name, is_paid, annual_allowance_days, is_active FROM leave_types WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, user_id, leave_type_id, year, allocated_days, carried_over_days, used_days, pending_days FROM leave_balances WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, user_id, leave_type_id, start_date, end_date, requested_days, status, submitted_at FROM leave_requests WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, candidate_name, job_title, stage, created_at FROM job_applicants WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, employee_user_id, title, status, due_date, created_at FROM onboarding_tasks WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, user_id, title, metric_name, target_value, current_value, status, created_at FROM performance_goals WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, user_id, category, amount, currency_code, status, expense_date, created_at FROM expense_claims WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, asset_tag, name, category, assigned_to_user_id, status FROM company_assets WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, name, provider_name, description, currency_code, is_active FROM benefit_plans WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, user_id, benefit_plan_id, status, created_at FROM benefit_enrollments WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT agent_key, is_enabled, max_timeout_ms, max_tokens_per_run, version, updated_at FROM ai_agent_controls WHERE company_id = ?", cid, { idCol: "agent_key" }),
    safeTenantChunkedAll(db, "SELECT id, agent_key, actor_user_id, status, locale, input_summary, refusal_code, error_code, input_tokens, output_tokens, latency_ms, created_at FROM ai_agent_runs WHERE company_id = ?", cid),
    safeTenantChunkedAll(db, "SELECT id, run_id, agent_key, draft_type, status, title, version, applied_entity_id, created_at FROM ai_agent_drafts WHERE company_id = ?", cid),
  ]);

  let payroll;
  let payrollCount = 0;
  if (tenant.role === "Admin") {
    const [payrollComponents, payrollPeriods, payslips] = await Promise.all([
      safeTenantChunkedAll(db, "SELECT id, code, name, kind, calculation_type, default_value, is_active FROM payroll_components WHERE company_id = ?", cid),
      safeTenantChunkedAll(db, "SELECT id, period_start, period_end, currency_code, status, created_by, approved_by, approved_at FROM payroll_periods WHERE company_id = ?", cid),
      safeTenantChunkedAll(db, "SELECT id, payroll_period_id, user_id, base_salary, allowances, bonus, income_tax_deduction, social_insurance_deduction, other_deductions, gross_pay, total_deductions, net_pay, currency_code, status, paid_at FROM payslips WHERE company_id = ?", cid),
    ]);
    payroll = { redacted: false, payrollComponents, payrollPeriods, payslips };
    payrollCount = payrollComponents.length + payrollPeriods.length + payslips.length;
  } else {
    payroll = { redacted: true, reason: "Payroll data is restricted to Company Admin and HR." };
  }

  const ts = nowIso();
  const exportPayload = {
    schemaVersion: "2.0",
    exportedAt: ts,
    companyId: cid,
    company,
    users,
    projects,
    tasks,
    knowledgeCollections: collections,
    knowledgeChunks: chunks,
    communications: comms,
    departments,
    positions,
    subtasks,
    taskComments,
    evaluations,
    employeeReviews,
    reports,
    workShifts,
    attendanceRecords,
    leaveTypes,
    leaveBalances,
    leaveRequests,
    jobApplicants,
    onboardingTasks,
    performanceGoals,
    expenseClaims,
    companyAssets,
    benefitPlans,
    benefitEnrollments,
    aiAgentControls,
    aiAgentRuns,
    aiAgentDrafts,
    payroll,
  };
  const payloadJson = JSON.stringify(exportPayload);
  const payloadSha256 = await sha256Hex(payloadJson);
  const recordCount =
    users.length + projects.length + tasks.length + collections.length + chunks.length + comms.length +
    departments.length + positions.length + subtasks.length + taskComments.length +
    evaluations.length + employeeReviews.length + reports.length +
    workShifts.length + attendanceRecords.length +
    leaveTypes.length + leaveBalances.length + leaveRequests.length +
    jobApplicants.length + onboardingTasks.length + performanceGoals.length +
    expenseClaims.length + companyAssets.length + benefitPlans.length + benefitEnrollments.length +
    aiAgentControls.length + aiAgentRuns.length + aiAgentDrafts.length + payrollCount;

  const seq = await db
    .prepare(
      `INSERT INTO sequences (company_id, sequence_name, next_value) VALUES (?, 'tenant_exports', 1)
       ON CONFLICT (company_id, sequence_name) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value`,
    )
    .bind(cid)
    .first();
  const exportId = Number(seq.next_value);
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO tenant_exports (company_id, id, requested_by, status, format, record_count, payload_sha256, payload_json, expires_at, created_at, completed_at)
         VALUES (?, ?, ?, 'Completed', 'json', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(cid, exportId, tenant.userId, recordCount, payloadSha256, payloadJson, expiresAt, ts, ts),
    db
      .prepare(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
         VALUES (?, ?, 'TENANT_EXPORT', 'TenantExport', ?, ?, ?, ?)`,
      )
      .bind(cid, tenant.userId, String(exportId), correlationId, JSON.stringify({ recordCount, payloadSha256 }), ts),
  ]);

  return {
    exportId,
    companyId: cid,
    recordCount,
    payloadSha256,
    exportedAt: ts,
    expiresAt,
    data: exportPayload,
  };
}
