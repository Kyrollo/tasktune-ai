# R4-2 — Exact API Implementation Status (All 235 Legacy HTTP Actions)

**Date:** `2026-12-21` · **Important:** **Do NOT claim all 235 endpoints are migrated.** Unmigrated routes return explicit `404` (never fake `200`, never `501` placeholders for core features).

## Summary Counts

| Status | Count | Share |
|---|---:|---:|
| **`FOUNDATION_IMPLEMENTED`** | `22` | `9.4%` |
| **`BLOCKED_PASSWORD_POLICY`** | `11` | `4.7%` |
| **`DEFERRED_501`** | `3` | `1.3%` |
| **`NOT_MIGRATED`** | `199` | `84.7%` |
| **TOTAL** | **`235`** | **`100.0%`** |

*Note:* Existing `workers/api/src/app.mjs` (Revision 3) additionally retains live remote D1 `ES-8` RAG V3.1 routes (`/api/knowledge/*`) completely untouched as rollback baseline.

## Complete 235-Action Status Table

| # | Controller | Verb | Route | Implementation Status | Test Status |
|---:|---|---|---|---|---|
| 1 | `AIConfigController.cs` | `GET` | `/api/ai/models` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 2 | `AIConfigController.cs` | `POST` | `/api/ai/models/discover` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 3 | `AIConfigController.cs` | `GET` | `/api/ai/config` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 4 | `AIConfigController.cs` | `PUT` | `/api/ai/config` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 5 | `AIConfigController.cs` | `GET` | `/api/ai/logs` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 6 | `AIConfigController.cs` | `GET` | `/api/ai/usage-by-key` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 7 | `AttachmentsController.cs` | `GET` | `/api/tasks/{taskId:int}/attachments` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 8 | `AttachmentsController.cs` | `GET` | `/api/tasks/{taskId:int}/attachments/{attachmentId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 9 | `AttachmentsController.cs` | `POST` | `/api/tasks/{taskId:int}/attachments` | `DEFERRED_501` | CLOUDFLARE PREVIEW PASS (501) |
| 10 | `AttachmentsController.cs` | `DELETE` | `/api/tasks/{taskId:int}/attachments/{attachmentId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 11 | `AttendanceController.cs` | `GET` | `/api/attendance/me/today` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 12 | `AttendanceController.cs` | `POST` | `/api/attendance/clock-in` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 13 | `AttendanceController.cs` | `POST` | `/api/attendance/clock-out` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 14 | `AttendanceController.cs` | `GET` | `/api/attendance/me/timesheet` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 15 | `AttendanceController.cs` | `GET` | `/api/attendance/team` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 16 | `AttendanceController.cs` | `POST` | `/api/attendance/schedule/generate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 17 | `AttendanceController.cs` | `POST` | `/api/attendance/schedule/reconcile-missed` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 18 | `AttendanceController.cs` | `POST` | `/api/attendance/records/{attendanceRecordId:int}/adjust` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 19 | `AuditLogsController.cs` | `GET` | `/api/audit-logs` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 20 | `AuditLogsController.cs` | `GET` | `/api/audit-logs/export` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 21 | `AuthController.cs` | `POST` | `/api/auth/login` | `BLOCKED_PASSWORD_POLICY` | CLOUDFLARE PREVIEW PASS (503) |
| 22 | `AuthController.cs` | `POST` | `/api/auth/refresh-token` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 23 | `AuthController.cs` | `POST` | `/api/auth/logout` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 24 | `AuthController.cs` | `POST` | `/api/auth/forgot-password` | `DEFERRED_501` | CLOUDFLARE PREVIEW PASS (501) |
| 25 | `AuthController.cs` | `POST` | `/api/auth/reset-password` | `DEFERRED_501` | CLOUDFLARE PREVIEW PASS (501) |
| 26 | `AuthController.cs` | `POST` | `/api/auth/register` | `BLOCKED_PASSWORD_POLICY` | CLOUDFLARE PREVIEW PASS (503) |
| 27 | `AuthController.cs` | `GET` | `/api/auth/sessions` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 28 | `AuthController.cs` | `DELETE` | `/api/auth/sessions` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 29 | `AuthController.cs` | `DELETE` | `/api/auth/sessions/{sessionId:guid}` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 30 | `AuthController.cs` | `GET` | `/api/auth/mfa/status` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 31 | `AuthController.cs` | `POST` | `/api/auth/mfa/setup` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 32 | `AuthController.cs` | `POST` | `/api/auth/mfa/enable` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 33 | `AuthController.cs` | `POST` | `/api/auth/mfa/disable` | `BLOCKED_PASSWORD_POLICY` | NOT RUN (interface/test double only) |
| 34 | `BillingController.cs` | `GET` | `/api/billing/plans` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 35 | `BillingController.cs` | `GET` | `/api/billing/summary` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 36 | `BillingController.cs` | `PUT` | `/api/billing/customer` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 37 | `BillingController.cs` | `POST` | `/api/billing/checkout-session` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 38 | `BillingController.cs` | `POST` | `/api/billing/checkout-session/{sessionToken}/complete` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 39 | `BillingController.cs` | `POST` | `/api/billing/cancel` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 40 | `BillingController.cs` | `POST` | `/api/billing/invoices/{invoiceId:long}/refund` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 41 | `BillingController.cs` | `POST` | `/api/billing/reactivate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 42 | `BillingWebhooksController.cs` | `POST` | `/api/billing/webhooks` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 43 | `BugsController.cs` | `GET` | `/api/bugs` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 44 | `BugsController.cs` | `POST` | `/api/bugs` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 45 | `BugsController.cs` | `PUT` | `/api/bugs/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 46 | `BugsController.cs` | `DELETE` | `/api/bugs/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 47 | `ChatbotController.cs` | `GET` | `/api/chatbot/threads` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 48 | `ChatbotController.cs` | `POST` | `/api/chatbot/threads` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (dryRun agent1) |
| 49 | `ChatbotController.cs` | `GET` | `/api/chatbot/threads/{threadId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 50 | `ChatbotController.cs` | `POST` | `/api/chatbot/threads/{threadId:int}/messages` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (dryRun agent1) |
| 51 | `CommentsController.cs` | `GET` | `/api/tasks/{taskId:int}/comments` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 52 | `CommentsController.cs` | `POST` | `/api/tasks/{taskId:int}/comments` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 53 | `CommentsController.cs` | `DELETE` | `/api/tasks/{taskId:int}/comments/{commentId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 54 | `CommunicationsController.cs` | `GET` | `/api/communications` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 55 | `CommunicationsController.cs` | `GET` | `/api/communications/overview` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 56 | `CommunicationsController.cs` | `POST` | `/api/communications/recommendation` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 57 | `CommunicationsController.cs` | `GET` | `/api/communications/approvals` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 58 | `CommunicationsController.cs` | `POST` | `/api/communications` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 59 | `CommunicationsController.cs` | `POST` | `/api/communications/approvals/{approvalId:int}/approve` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 60 | `CommunicationsController.cs` | `POST` | `/api/communications/approvals/{approvalId:int}/reject` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 61 | `CommunicationsController.cs` | `GET` | `/api/communications/outbox/metrics` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 62 | `CommunicationsController.cs` | `GET` | `/api/communications/outbox/dead-letter` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 63 | `CommunicationsController.cs` | `POST` | `/api/communications/outbox/{outboxId:long}/replay` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 64 | `CompaniesController.cs` | `GET` | `/api/companies/current` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 65 | `CompaniesController.cs` | `PUT` | `/api/companies/current` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 66 | `DashboardsController.cs` | `GET` | `/api/dashboards/employee` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 67 | `DashboardsController.cs` | `GET` | `/api/dashboards/supervisor` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 68 | `DashboardsController.cs` | `GET` | `/api/dashboards/executive` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 69 | `DashboardsController.cs` | `GET` | `/api/dashboards/hr` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 70 | `DashboardsController.cs` | `GET` | `/api/dashboards/admin` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 71 | `DepartmentsController.cs` | `GET` | `/api/departments` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 72 | `DepartmentsController.cs` | `GET` | `/api/departments/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 73 | `DepartmentsController.cs` | `POST` | `/api/departments` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 74 | `DepartmentsController.cs` | `PUT` | `/api/departments/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 75 | `DepartmentsController.cs` | `DELETE` | `/api/departments/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 76 | `EvaluationsController.cs` | `POST` | `/api/evaluations` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 77 | `EvaluationsController.cs` | `GET` | `/api/evaluations/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 78 | `EvaluationsController.cs` | `GET` | `/api/evaluations/task/{taskId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 79 | `EvaluationsController.cs` | `GET` | `/api/evaluations/user/{userId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 80 | `EvaluationsController.cs` | `GET` | `/api/evaluations/my` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 81 | `HealthCheckController.cs` | `GET` | `/api/health/live` | `FOUNDATION_IMPLEMENTED` | CLOUDFLARE PREVIEW PASS |
| 82 | `HealthCheckController.cs` | `GET` | `/api/health/ready` | `FOUNDATION_IMPLEMENTED` | CLOUDFLARE PREVIEW PASS |
| 83 | `HealthCheckController.cs` | `GET` | `/api/health` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 84 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/summary` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 85 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/applicants` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 86 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/applicants` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 87 | `HRWorkforceController.cs` | `PUT` | `/api/hr-workforce/applicants/{id:int}/stage` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 88 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/onboarding` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 89 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/onboarding` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 90 | `HRWorkforceController.cs` | `PUT` | `/api/hr-workforce/onboarding/{id:int}/complete` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 91 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/goals` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 92 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/goals` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 93 | `HRWorkforceController.cs` | `PUT` | `/api/hr-workforce/goals/{id:int}/progress` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 94 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/expenses` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 95 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/expenses` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 96 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/expenses/{id:int}/decision` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 97 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/assets` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 98 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/assets` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 99 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/assets/{id:int}/assign` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 100 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/assets/{id:int}/return` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 101 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/benefits/plans` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 102 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/benefits/plans` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 103 | `HRWorkforceController.cs` | `GET` | `/api/hr-workforce/benefits/enrollments` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 104 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/benefits/enrollments` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 105 | `HRWorkforceController.cs` | `POST` | `/api/hr-workforce/benefits/enrollments/{id:int}/decision` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 106 | `KnowledgeBaseController.cs` | `GET` | `/api/knowledge/assignees` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 107 | `KnowledgeBaseController.cs` | `GET` | `/api/knowledge/collections` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 108 | `KnowledgeBaseController.cs` | `POST` | `/api/knowledge/collections` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 109 | `KnowledgeBaseController.cs` | `PUT` | `/api/knowledge/collections/{collectionId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 110 | `KnowledgeBaseController.cs` | `DELETE` | `/api/knowledge/collections/{collectionId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 111 | `KnowledgeBaseController.cs` | `GET` | `/api/knowledge/collections/{collectionId:int}/documents` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 112 | `KnowledgeBaseController.cs` | `POST` | `/api/knowledge/collections/{collectionId:int}/documents` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 113 | `KnowledgeBaseController.cs` | `DELETE` | `/api/knowledge/documents/{documentId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 114 | `KnowledgeBaseController.cs` | `POST` | `/api/knowledge/query` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 115 | `LeaveController.cs` | `GET` | `/api/leave/types` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 116 | `LeaveController.cs` | `POST` | `/api/leave/types` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 117 | `LeaveController.cs` | `PUT` | `/api/leave/types/{leaveTypeId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 118 | `LeaveController.cs` | `GET` | `/api/leave/balances/me` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 119 | `LeaveController.cs` | `GET` | `/api/leave/balances/{employeeUserId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 120 | `LeaveController.cs` | `PUT` | `/api/leave/balances/{employeeUserId:int}/{leaveTypeId:int}/{year:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 121 | `LeaveController.cs` | `GET` | `/api/leave/requests/me` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 122 | `LeaveController.cs` | `GET` | `/api/leave/requests/inbox` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 123 | `LeaveController.cs` | `POST` | `/api/leave/requests` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 124 | `LeaveController.cs` | `POST` | `/api/leave/requests/{leaveRequestId:int}/decision` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 125 | `LeaveController.cs` | `POST` | `/api/leave/requests/{leaveRequestId:int}/cancel` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 126 | `LeaveController.cs` | `GET` | `/api/leave/calendar-settings` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 127 | `LeaveController.cs` | `PUT` | `/api/leave/calendar-settings` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 128 | `LeaveController.cs` | `GET` | `/api/leave/holidays` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 129 | `LeaveController.cs` | `POST` | `/api/leave/holidays` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 130 | `NotificationsController.cs` | `GET` | `/api/notifications` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 131 | `NotificationsController.cs` | `PUT` | `/api/notifications/{id:int}/mark-read` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 132 | `NotificationsController.cs` | `POST` | `/api/notifications/mark-all-read` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 133 | `NotificationsController.cs` | `DELETE` | `/api/notifications/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 134 | `OnboardingController.cs` | `GET` | `/api/onboarding/plans` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 135 | `OnboardingController.cs` | `POST` | `/api/onboarding/workspaces` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 136 | `OnboardingController.cs` | `GET` | `/api/onboarding/state` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 137 | `OnboardingController.cs` | `PUT` | `/api/onboarding/state` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 138 | `OrgChartController.cs` | `GET` | `/api/org-chart` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 139 | `PayrollController.cs` | `GET` | `/api/payroll/periods` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 140 | `PayrollController.cs` | `POST` | `/api/payroll/periods` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 141 | `PayrollController.cs` | `GET` | `/api/payroll/periods/{periodId:int}/payslips` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 142 | `PayrollController.cs` | `POST` | `/api/payroll/periods/{periodId:int}/payslips` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 143 | `PayrollController.cs` | `POST` | `/api/payroll/periods/{periodId:int}/approve` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 144 | `PayrollController.cs` | `POST` | `/api/payroll/payslips/{payslipId:int}/mark-paid` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 145 | `PayrollController.cs` | `GET` | `/api/payroll/me/payslips` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 146 | `PlatformAuditLogsController.cs` | `GET` | `/api/platform/audit-logs` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 147 | `PlatformPlansController.cs` | `GET` | `/api/platform/plans` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 148 | `PlatformPlansController.cs` | `PUT` | `/api/platform/plans/{planId:int}/features/{featureCode}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 149 | `PlatformSubscriptionsController.cs` | `GET` | `/api/platform/subscriptions/tenants/{companyId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 150 | `PlatformSubscriptionsController.cs` | `PUT` | `/api/platform/subscriptions/tenants/{companyId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 151 | `PlatformTenantsController.cs` | `GET` | `/api/platform/tenants` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 152 | `PlatformTenantsController.cs` | `GET` | `/api/platform/tenants/{companyId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 153 | `PlatformTenantsController.cs` | `POST` | `/api/platform/tenants` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 154 | `PlatformTenantsController.cs` | `POST` | `/api/platform/tenants/{companyId:int}/ai-access` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 155 | `PlatformTenantsController.cs` | `GET` | `/api/platform/tenants/{companyId:int}/usage` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 156 | `PlatformTenantsController.cs` | `POST` | `/api/platform/tenants/{companyId:int}/suspend` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 157 | `PlatformTenantsController.cs` | `POST` | `/api/platform/tenants/{companyId:int}/reactivate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 158 | `PositionsController.cs` | `GET` | `/api/positions` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 159 | `PositionsController.cs` | `GET` | `/api/positions/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 160 | `PositionsController.cs` | `POST` | `/api/positions` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 161 | `PositionsController.cs` | `PUT` | `/api/positions/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 162 | `PositionsController.cs` | `DELETE` | `/api/positions/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 163 | `ProjectsController.cs` | `GET` | `/api/projects` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 164 | `ProjectsController.cs` | `GET` | `/api/projects/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 165 | `ProjectsController.cs` | `POST` | `/api/projects` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 166 | `ProjectsController.cs` | `PUT` | `/api/projects/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 167 | `ProjectsController.cs` | `DELETE` | `/api/projects/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 168 | `ReportingLinesController.cs` | `GET` | `/api/reporting-lines/employee/{employeeUserId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 169 | `ReportingLinesController.cs` | `GET` | `/api/reporting-lines/me/direct-reports` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 170 | `ReportingLinesController.cs` | `POST` | `/api/reporting-lines` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 171 | `ReportingLinesController.cs` | `POST` | `/api/reporting-lines/{reportingLineId:int}/close` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 172 | `ReportsController.cs` | `GET` | `/api/reports/ai-health` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 173 | `ReportsController.cs` | `GET` | `/api/reports` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 174 | `ReportsController.cs` | `GET` | `/api/reports/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 175 | `ReportsController.cs` | `POST` | `/api/reports/generate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 176 | `ReportsController.cs` | `POST` | `/api/reports` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 177 | `ReportsController.cs` | `POST` | `/api/reports/ai-generate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 178 | `RolePermissionsController.cs` | `GET` | `/api/role-permissions/me` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 179 | `RolePermissionsController.cs` | `GET` | `/api/role-permissions` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 180 | `RolePermissionsController.cs` | `PUT` | `/api/role-permissions` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 181 | `SearchController.cs` | `GET` | `/api/search` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 182 | `SecurityCenterController.cs` | `GET` | `/api/security/overview` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 183 | `SecurityCenterController.cs` | `GET` | `/api/security/events` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 184 | `SecurityCenterController.cs` | `POST` | `/api/security/blocks` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 185 | `SecurityCenterController.cs` | `DELETE` | `/api/security/blocks/{blockId:long}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 186 | `SecurityCenterController.cs` | `POST` | `/api/security/verify-chain` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 187 | `SecurityCenterController.cs` | `GET` | `/api/security/tenant-sessions` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 188 | `SecurityCenterController.cs` | `DELETE` | `/api/security/tenant-sessions/{sessionId:guid}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 189 | `SettingsController.cs` | `GET` | `/api/settings` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 190 | `SettingsController.cs` | `PUT` | `/api/settings` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 191 | `SubtasksController.cs` | `GET` | `/api/tasks/{taskId:int}/subtasks` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 192 | `SubtasksController.cs` | `POST` | `/api/tasks/{taskId:int}/subtasks` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 193 | `SubtasksController.cs` | `PUT` | `/api/tasks/{taskId:int}/subtasks/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 194 | `SubtasksController.cs` | `PATCH` | `/api/tasks/{taskId:int}/subtasks/{id:int}/toggle` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 195 | `SubtasksController.cs` | `DELETE` | `/api/tasks/{taskId:int}/subtasks/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 196 | `TaskDependenciesController.cs` | `GET` | `/api/tasks/{taskId:int}/dependencies` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 197 | `TaskDependenciesController.cs` | `POST` | `/api/tasks/{taskId:int}/dependencies` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 198 | `TaskDependenciesController.cs` | `DELETE` | `/api/tasks/{taskId:int}/dependencies/{dependencyId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 199 | `TasksController.cs` | `GET` | `/api/tasks` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 200 | `TasksController.cs` | `GET` | `/api/tasks/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 201 | `TasksController.cs` | `POST` | `/api/tasks` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 202 | `TasksController.cs` | `PUT` | `/api/tasks/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 203 | `TasksController.cs` | `DELETE` | `/api/tasks/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 204 | `TasksController.cs` | `GET` | `/api/tasks/{id:int}/progress` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 205 | `TasksController.cs` | `POST` | `/api/tasks/{id:int}/progress` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 206 | `TasksController.cs` | `GET` | `/api/tasks/{id:int}/guidance` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 207 | `TasksController.cs` | `PUT` | `/api/tasks/{id:int}/guidance` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 208 | `TasksController.cs` | `POST` | `/api/tasks/{id:int}/guidance/generate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 209 | `TasksController.cs` | `POST` | `/api/tasks/ai-recommendation` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 210 | `TasksController.cs` | `POST` | `/api/tasks/{id:int}/progress/ai-analyze` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 211 | `TasksController.cs` | `GET` | `/api/tasks/{id:int}/progress/ai-analysis` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 212 | `TenantEntitlementsController.cs` | `GET` | `/api/tenant/entitlements` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 213 | `TenantExportController.cs` | `GET` | `/api/tenant-export/history` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 214 | `TenantExportController.cs` | `POST` | `/api/tenant-export/download` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 215 | `TenantUsageController.cs` | `GET` | `/api/tenant/usage` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 216 | `UserPermissionsController.cs` | `GET` | `/api/user-permissions/users/{userId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 217 | `UserPermissionsController.cs` | `PUT` | `/api/user-permissions/users/{userId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 218 | `UserPermissionsController.cs` | `DELETE` | `/api/user-permissions/users/{userId:int}/{overrideId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 219 | `UsersController.cs` | `GET` | `/api/users` | `FOUNDATION_IMPLEMENTED` | LOCAL PASS (in-memory adapter) |
| 220 | `UsersController.cs` | `GET` | `/api/users/assignable` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 221 | `UsersController.cs` | `GET` | `/api/users/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 222 | `UsersController.cs` | `POST` | `/api/users` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 223 | `UsersController.cs` | `PUT` | `/api/users/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 224 | `UsersController.cs` | `DELETE` | `/api/users/{id:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 225 | `UsersController.cs` | `POST` | `/api/users/{id:int}/reactivate` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 226 | `UsersController.cs` | `GET` | `/api/users/invitations` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 227 | `UsersController.cs` | `DELETE` | `/api/users/invitations/{tokenId:long}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 228 | `UsersController.cs` | `POST` | `/api/users/invitations` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 229 | `WorkShiftsController.cs` | `GET` | `/api/attendance/shifts` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 230 | `WorkShiftsController.cs` | `POST` | `/api/attendance/shifts` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 231 | `WorkShiftsController.cs` | `PUT` | `/api/attendance/shifts/{workShiftId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 232 | `WorkShiftsController.cs` | `GET` | `/api/attendance/assignments/me` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 233 | `WorkShiftsController.cs` | `GET` | `/api/attendance/assignments/{employeeUserId:int}` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 234 | `WorkShiftsController.cs` | `POST` | `/api/attendance/assignments` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
| 235 | `WorkShiftsController.cs` | `POST` | `/api/attendance/assignments/{assignmentId:int}/close` | `NOT_MIGRATED` | NOT RUN (scheduled R4-5/R4-6) |
