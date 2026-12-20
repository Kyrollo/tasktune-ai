"""Build a conservative route-linked runtime authorization coverage inventory."""
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/security/endpoint-authorization-matrix.csv"
DEST = ROOT / "docs/security/route-authorization-runtime-coverage.csv"

POSITIVE = {
    "ProjectsController": {"CreateProject", "GetProject", "GetProjects", "UpdateProject", "DeleteProject"},
    "TasksController": {"CreateTask", "UpdateTask", "GetTask", "SubmitProgress", "GetProgress", "GetTasks", "DeleteTask", "GetGuidance", "UpdateGuidance", "GetLatestProgressAnalysis"},
    "SubtasksController": {"CreateSubtask", "UpdateSubtask", "GetSubtasks", "DeleteSubtask", "ToggleSubtaskStatus"},
    "BugsController": {"CreateBug", "GetBugs", "UpdateBug", "DeleteBug"},
    "EvaluationsController": {"CreateEvaluation", "GetEvaluation", "GetMyEvaluations", "GetTaskEvaluations", "GetUserEvaluations"},
    "ChatbotController": {"CreateThread", "GetThreads", "GetThread"},
    "TaskDependenciesController": {"AddDependency", "GetDependencies", "DeleteDependency"},
    "CommentsController": {"CreateComment", "GetComments", "DeleteComment"},
    "AttachmentsController": {"UploadAttachment", "DownloadAttachment", "DeleteAttachment", "GetAttachments"},
    "AuthController": {"Register", "ResetPassword", "Login", "RefreshToken", "GetSessions", "RevokeSession", "SetupMfa", "EnableMfa", "GetMfaStatus", "Logout", "ForgotPassword", "DisableMfa", "RevokeAllOtherSessions"},
    "PayrollController": {"CreatePeriod", "AddPayslip", "ApprovePeriod", "MarkPaid", "GetPeriods", "GetPeriodPayslips", "GetMyPayslips"},
    "PlatformTenantsController": {"SuspendTenant", "ReactivateTenant", "GetTenant", "GetTenantUsage", "CreateTenant", "SetAiAccess"},
    "PlatformPlansController": {"GetPlans", "SetFeature"},
    "PlatformSubscriptionsController": {"GetTenantSubscription", "AssignTenantSubscription"},
    "PlatformAuditLogsController": {"GetLogs"},
    "SecurityCenterController": {"GetOverview", "GetEvents", "VerifyChain", "GetTenantSessions", "BlockTarget", "UnblockTarget"},
    "UsersController": {"GetUsers", "GetAssignableUsers", "GetUser", "CreateUser", "UpdateUser", "DeactivateUser", "ReactivateUser", "CreateInvitation", "GetInvitations", "RevokeInvitation"},
    "RolePermissionsController": {"GetPermissions", "GetMyPermissions", "UpdatePermissions"},
    "UserPermissionsController": {"UpsertUserOverrides", "GetUserOverrides", "DeleteOverride"},
    "HRWorkforceController": {
        "GetSummary", "GetApplicants", "CreateApplicant", "UpdateApplicantStage",
        "GetOnboarding", "CreateOnboardingTask", "CompleteOnboardingTask",
        "GetGoals", "CreateGoal", "UpdateGoalProgress",
        "GetExpenses", "CreateExpense", "DecideExpense",
        "GetAssets", "CreateAsset", "AssignAsset", "ReturnAsset",
        "GetBenefitPlans", "CreateBenefitPlan", "GetBenefitEnrollments", "EnrollBenefit", "DecideBenefitEnrollment",
    },
    "DashboardsController": {"ExecutiveDashboard", "AdminDashboard", "HRDashboard", "SupervisorDashboard", "EmployeeDashboard"},
    "ReportsController": {"CreateReport", "GetReports", "GetAiHealth", "GenerateReport"},
    "TenantExportController": {"DownloadExport", "GetHistory"},
    "AuditLogsController": {"GetLogs", "Export"},
    "DepartmentsController": {"CreateDepartment", "GetDepartments", "GetDepartment", "UpdateDepartment", "DeleteDepartment"},
    "PositionsController": {"CreatePosition", "GetPositions", "GetPosition", "UpdatePosition", "DeletePosition"},
    "ReportingLinesController": {"CreateReportingLine", "GetEmployeeReportingLines", "GetMyDirectReports", "CloseReportingLine"},
    "OrgChartController": {"GetOrgChart"},
    "CompaniesController": {"GetCurrentCompany", "UpdateCurrentCompany"},
    "SettingsController": {"GetSettings", "UpsertSettings"},
    "LeaveController": {"CreateLeaveType", "GetLeaveTypes", "UpdateLeaveType", "SetBalance", "GetEmployeeBalances", "GetMyBalances", "CreateRequest", "GetMyRequests", "GetApprovalInbox", "DecideRequest", "CancelRequest", "CreateHoliday", "GetHolidays", "GetCalendarSettings", "UpdateCalendarSettings"},
    "WorkShiftsController": {"CreateShift", "GetShifts", "UpdateShift", "AssignShift", "GetEmployeeAssignments", "GetMyAssignments", "CloseAssignment"},
    "AttendanceController": {"ClockIn", "GetMyToday", "ClockOut", "GetMyTimesheet", "GetTeamAttendance", "GenerateSchedule", "ReconcileMissedAttendance", "AdjustAttendance"},
    "AIConfigController": {"GetConfig", "UpdateConfig", "GetModels", "GetAILogs", "GetUsageByKey", "DiscoverProviderModels"},
    "TenantEntitlementsController": {"GetMyEntitlements"},
    "TenantUsageController": {"GetCurrentMonth"},
    "BillingController": {"GetPlans", "GetSummary", "UpsertCustomer", "CreateCheckoutSession", "CompleteSandboxCheckout", "CancelAtPeriodEnd", "ReactivateSubscription", "RefundInvoice"},
    "OnboardingController": {"CreateWorkspace", "GetAvailablePlans", "GetState", "UpdateState"},
    "KnowledgeBaseController": {"CreateCollection", "UpdateCollection", "DeleteCollection", "GetCollections", "GetAssignees", "GetDocuments", "UploadDocument", "DeleteDocument", "Query"},
    "SearchController": {"Search"},
    "CommunicationsController": {"GetOverview", "GetCommunications", "GetApprovals", "CreateCommunication", "ApproveCommunication", "RejectCommunication", "GetOutboxMetrics", "GetDeadLetterOutbox", "ReplayDeadLetter"},
    "NotificationsController": {"GetNotifications", "MarkRead", "MarkAllRead", "DeleteNotification"},
    "HealthCheckController": {"Live", "Ready", "Check"},
}
NEGATIVE = {
    "ProjectsController": {"GetProject", "UpdateProject", "DeleteProject"},
    "TasksController": {"GetTask", "GetTasks", "DeleteTask", "GetGuidance", "UpdateGuidance", "GetLatestProgressAnalysis", "GenerateGuidance", "GenerateTaskRecommendation", "AnalyzeProgress"},
    "SubtasksController": {"ToggleSubtaskStatus"},
    "BugsController": {"CreateBug", "GetBugs", "UpdateBug", "DeleteBug"},
    "EvaluationsController": {"CreateEvaluation", "GetEvaluation", "GetTaskEvaluations", "GetUserEvaluations"},
    "ChatbotController": {"CreateThread", "GetThreads", "GetThread", "SendMessage"},
    "TaskDependenciesController": {"AddDependency"},
    "CommentsController": {"GetComments"},
    "AttachmentsController": {"DownloadAttachment", "GetAttachments"},
    "AuthController": {"Register", "ResetPassword", "RefreshToken", "Login", "DisableMfa"},
    "SecurityCenterController": {"GetOverview", "GetTenantSessions", "RevokeTenantSession"},
    "UsersController": {"GetUser", "DeactivateUser", "RevokeInvitation"},
    "UserPermissionsController": {"DeleteOverride"},
    "PayrollController": {"ApprovePeriod", "GetPeriodPayslips", "MarkPaid"},
    "AttendanceController": {"AdjustAttendance"},
    "HRWorkforceController": {"UpdateGoalProgress"},
    "PlatformTenantsController": {"GetTenants"},
    "ReportsController": {"GetReport", "GenerateAIReport"},
    "DepartmentsController": {"GetDepartment"},
    "PositionsController": {"GetPosition"},
    "ReportingLinesController": {"CreateReportingLine"},
    "LeaveController": {"DecideRequest", "CancelRequest"},
    "KnowledgeBaseController": {"GetCollections", "GetDocuments", "DeleteDocument"},
    "CommunicationsController": {"RejectCommunication", "ReplayDeadLetter", "GenerateRecommendation"},
    "NotificationsController": {"DeleteNotification"},
    "BillingController": {"RefundInvoice"},
    "BillingWebhooksController": {"ReceiveWebhook"},
}

REMAINING_27 = {
    ("ProjectsController", "UpdateProject"), ("ProjectsController", "DeleteProject"),
    ("TasksController", "GetTasks"), ("TasksController", "DeleteTask"),
    ("TasksController", "GetGuidance"), ("TasksController", "UpdateGuidance"),
    ("TasksController", "GetLatestProgressAnalysis"), ("TasksController", "GenerateGuidance"),
    ("TasksController", "GenerateTaskRecommendation"), ("TasksController", "AnalyzeProgress"),
    ("SubtasksController", "ToggleSubtaskStatus"),
    ("BugsController", "CreateBug"), ("BugsController", "GetBugs"),
    ("BugsController", "UpdateBug"), ("BugsController", "DeleteBug"),
    ("EvaluationsController", "CreateEvaluation"), ("EvaluationsController", "GetEvaluation"),
    ("EvaluationsController", "GetMyEvaluations"), ("EvaluationsController", "GetTaskEvaluations"),
    ("EvaluationsController", "GetUserEvaluations"),
    ("ChatbotController", "CreateThread"), ("ChatbotController", "GetThreads"),
    ("ChatbotController", "GetThread"), ("ChatbotController", "SendMessage"),
    ("ReportsController", "GenerateReport"), ("ReportsController", "GenerateAIReport"),
    ("CommunicationsController", "GenerateRecommendation"),
}

def evidence(controller: str, action: str, positive: bool) -> str:
    if action not in (POSITIVE if positive else NEGATIVE).get(controller, set()):
        return ""
    if (controller, action) in REMAINING_27:
        return "Remaining27RouteAuthzTests (SQL Server; disposable database)"
    if controller in {"ProjectsController", "TasksController", "SubtasksController", "TaskDependenciesController", "CommentsController", "AttachmentsController"}:
        return "commercial-journeys.spec.js (HTTP API; synthetic tenant A/B)"
    if controller == "AuthController":
        return "AuthControllerWorkflowTests + commercial-journeys.spec.js"
    if controller == "PayrollController":
        return "PayrollSqlWorkflowTests + commercial-journeys.spec.js"
    if controller == "OnboardingController":
        return "OnboardingPersistenceSqlTests + commercial-journeys.spec.js"
    if controller == "BillingController":
        return "commercial-journeys.spec.js + BillingCheckoutAdapterTests"
    if controller == "BillingWebhooksController":
        return "BillingWebhookVerificationTests + commercial-journeys.spec.js"
    if controller == "KnowledgeBaseController":
        return "Wave3RagAndSecurityTests + QdrantVectorLifecycleTests + commercial-journeys.spec.js"
    if controller == "SearchController" or controller == "CommunicationsController" or controller == "HealthCheckController":
        return "commercial-journeys.spec.js"
    if controller == "PlatformTenantsController" and positive:
        return "PlatformTenantsControllerTests + ProductWorkflowsAndAuthzMatrixTests"
    if controller == "PlatformTenantsController":
        return "commercial-journeys.spec.js (non-platform tenant denied)"
    return "ProductWorkflowsAndAuthzMatrixTests (SQL Server; disposable database)"

with SOURCE.open(newline="", encoding="utf-8-sig") as source:
    rows = list(csv.DictReader(source))

# The local CommentsController gained a DELETE route after the retained metadata export.
if not any(r["Controller"] == "CommentsController" and r["Action"] == "DeleteComment" for r in rows):
    rows.append({"Controller": "CommentsController", "Action": "DeleteComment", "HttpMethods": "DELETE",
                 "ControllerRoute": "api/tasks/{taskId:int}/comments", "ActionRoute": "{commentId:int}",
                 "AuthorizePolicy": "", "AuthorizeRoles": "", "RequiresAuthentication": "True", "AllowAnonymous": "False"})

out = []
for row in rows:
    positive = evidence(row["Controller"], row["Action"], True)
    negative = evidence(row["Controller"], row["Action"], False)
    runtime = "Positive and negative" if positive and negative else "Positive only" if positive else "Negative only" if negative else "None"
    out.append({**row, "PositiveRuntimeTest": positive, "NegativeRuntimeTest": negative,
                "RuntimeCoverage": runtime,
                "CoverageNote": "Selected scenario only; does not prove all roles, fields, ownership states, or middleware paths." if runtime != "None" else "No route-linked runtime authorization test mapped."})

fields = list(out[0])
with DEST.open("w", newline="", encoding="utf-8") as target:
    writer = csv.DictWriter(target, fieldnames=fields)
    writer.writeheader(); writer.writerows(out)

tested = sum(r["RuntimeCoverage"] != "None" for r in out)
positive = sum(bool(r["PositiveRuntimeTest"]) for r in out)
negative = sum(bool(r["NegativeRuntimeTest"]) for r in out)
partial = sum(r["RuntimeCoverage"] in {"Positive only", "Negative only"} for r in out)
print(f"actions_inventoried={len(out)} positive_runtime={positive} negative_runtime={negative} tested_at_least_one={tested} partially_tested={partial} without_runtime={len(out)-tested}")
