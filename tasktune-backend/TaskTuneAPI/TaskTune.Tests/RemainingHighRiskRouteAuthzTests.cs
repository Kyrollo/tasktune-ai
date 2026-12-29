using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.API.Support.Knowledge;
using TaskTune.API.Support.Security;
using TaskTune.API.Tenancy;
using TaskTune.Application.DTOs.Users;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Runtime positive and negative authorization tests covering high-risk routes
/// from the remaining 75 unmapped actions across Identity/Admin/Platform,
/// HR/Payroll/Leave/Attendance, and Attachments/KnowledgeBase/Communications/Notifications.
/// </summary>
public sealed class RemainingHighRiskRouteAuthzTests
{
    private static ControllerContext BuildContext(int companyId, int userId, string role, bool isPlatformAdmin = false)
    {
        var claims = new List<Claim>
        {
            new("sub", userId.ToString()),
            new("companyId", companyId.ToString()),
            new("role", role),
            new(ClaimTypes.Role, role),
            new("mfa", "true")
        };
        if (isPlatformAdmin)
            claims.Add(new Claim("platform_admin", "true"));

        return new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"))
            }
        };
    }

    private static IConfiguration BuildConfig() =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:SecretKey"] = "RemainingHighRisk_Test_JWT_Key_AtLeast_32Bytes!!",
                ["JwtSettings:Issuer"] = "TaskTuneTest",
                ["JwtSettings:Audience"] = "TaskTuneTest",
                ["Web:BaseUrl"] = "https://highrisk2.test",
                ["AISecrets:EncryptionKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
                ["AgentServices:ServiceApiKey"] = "RemainingHighRisk_Test_Service_Key_32Bytes_Min",
                ["Email:Outbox:Enabled"] = "false"
            })
            .Build();

    [Fact]
    public async Task Identity_Settings_Onboarding_AiConfig_Health_And_PlatformAdmin_EnforceAuthz()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB, planId) = await fx.SeedTwoTenantsAsync();
        var cfg = BuildConfig();

        fx.SetTenant(cA);
        var acct = new AccountSecurityWorkflowService(fx.Db, new StubEmailSender(), cfg, new TenantSeatCapacityService(fx.Db));
        var usersCtrl = new UsersController(fx.Db, acct, new TenantSeatCapacityService(fx.Db))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "Admin")
        };
        Assert.IsType<AcceptedResult>(await usersCtrl.CreateInvitation(
            new CreateInvitationRequest($"inv-{Guid.NewGuid():N}@hr2.test", 0, null, null), CancellationToken.None));
        var invTokenId = (await fx.Db.AccountSecurityTokens.OrderByDescending(t => t.AccountSecurityTokenId).FirstAsync()).AccountSecurityTokenId;

        // Cross-tenant negative: Tenant B cannot revoke Tenant A's invitation
        fx.SetTenant(cB);
        usersCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "Admin");
        var foreignInv = await usersCtrl.RevokeInvitation(invTokenId);
        Assert.True(foreignInv is NotFoundResult or NotFoundObjectResult);

        fx.SetTenant(cA);
        usersCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "Admin");
        var revInv = await usersCtrl.RevokeInvitation(invTokenId);
        Assert.True(revInv is NoContentResult or OkObjectResult);

        // UserPermissions.DeleteOverride positive + cross-tenant negative
        var userPerm = new UserPermissionsController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin") };
        Assert.IsType<OkObjectResult>(await userPerm.UpsertUserOverrides(empA.UserId, new UpsertUserPermissionsRequest(
            [new UserPermissionOverrideInput("tasks", "delete", false, "company", null, null, "Test")])));
        var overrideId = (await fx.Db.UserPermissionOverrides.OrderByDescending(o => o.PermissionOverrideId).FirstAsync()).PermissionOverrideId;

        fx.SetTenant(cB);
        userPerm.ControllerContext = BuildContext(cB, ceoB.UserId, "Admin");
        Assert.IsType<NotFoundResult>(await userPerm.DeleteOverride(empA.UserId, overrideId));

        fx.SetTenant(cA);
        userPerm.ControllerContext = BuildContext(cA, ceoA.UserId, "Admin");
        var delOv = await userPerm.DeleteOverride(empA.UserId, overrideId);
        Assert.True(delOv is NoContentResult or OkObjectResult);

        // OnboardingController GetAvailablePlans / GetState / UpdateState
        var onboarding = new OnboardingController(fx.Db, new AuthService(fx.Db, cfg))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        Assert.IsType<OkObjectResult>(await onboarding.GetAvailablePlans(CancellationToken.None));
        Assert.IsType<OkObjectResult>(await onboarding.GetState(CancellationToken.None));
        Assert.IsType<OkObjectResult>(await onboarding.UpdateState(
            new UpdateOnboardingStateRequest("team", true, null, null, null, null, null), CancellationToken.None));

        // SettingsController UpsertSettings
        var settings = new SettingsController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin") };
        Assert.IsType<OkObjectResult>(await settings.UpsertSettings(new UpsertSettingsDto("{\"theme\":\"dark\"}")));

        // AIConfigController UpdateConfig
        var aiCtrl = new AIConfigController(fx.Db, cfg, new DirectHttpClientFactory(), new StubDevEnv())
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "Admin")
        };
        Assert.IsType<OkObjectResult>(await aiCtrl.GetConfig());
        Assert.IsType<OkObjectResult>(await aiCtrl.UpdateConfig(new TaskTuneAIConfiguration { CompanyId = cA }));

        // HealthCheckController Check
        var health = new HealthCheckController(fx.Db);
        Assert.IsType<OkObjectResult>(await health.Check(CancellationToken.None));

        // PlatformPlans / PlatformSubscriptions / PlatformTenants remaining actions
        var subAdmin = new TenantSubscriptionAdministrationService(fx.Db);
        var platPlans = new PlatformPlansController(fx.Db, subAdmin) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true) };
        Assert.IsType<OkObjectResult>(await platPlans.SetFeature(planId, "hr.workforce", new SetPlanFeatureRequest(true, null), CancellationToken.None));

        var platSubs = new PlatformSubscriptionsController(fx.Db, subAdmin) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true) };
        Assert.IsType<OkObjectResult>(await platSubs.AssignTenantSubscription(cA, new AssignTenantSubscriptionRequest(planId, "Active", DateTime.UtcNow, DateTime.UtcNow.AddDays(30), "Audit subscription assignment"), CancellationToken.None));

        var platTenants = new PlatformTenantsController(fx.Db, new TenantLifecycleService(fx.Db), new TenantUsageMeterService(fx.Db))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true)
        };
        var newTenant = await platTenants.CreateTenant(new CreatePlatformTenantRequest(
            "Gamma Corp", $"gamma-{Guid.NewGuid():N}@hr2.test", "Gamma", "Owner", "StrongPass!2026"), CancellationToken.None);
        Assert.IsType<CreatedAtActionResult>(newTenant);
        Assert.IsType<OkObjectResult>(await platTenants.SetAiAccess(cA, new PlatformAiAccessRequest(false, "Allow AI access for tenant"), CancellationToken.None));
    }

    [Fact]
    public async Task HRWorkforce_Payroll_Attendance_And_Leave_EnforceAuthzAndIsolation()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB, _) = await fx.SeedTwoTenantsAsync();

        fx.SetTenant(cA);
        // Payroll MarkPaid: maker-checker (HR creates, CEO approves & marks paid) + cross-tenant negative
        var hrPay = new User { CompanyId = cA, Email = $"hr-pay-{Guid.NewGuid():N}@hr2.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Hr", LastName = "Pay", Role = 3, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        fx.Db.Users.Add(hrPay);
        await fx.Db.SaveChangesAsync();

        var payroll = new PayrollController(fx.Db) { ControllerContext = BuildContext(cA, hrPay.UserId, "HR") };
        var perRes = Assert.IsType<CreatedAtActionResult>(await payroll.CreatePeriod(new CreatePayrollPeriodRequest(new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 31), "USD")));
        var periodId = (await fx.Db.PayrollPeriods.OrderByDescending(p => p.PayrollPeriodId).FirstAsync()).PayrollPeriodId;
        var psRes = Assert.IsType<ObjectResult>(await payroll.AddPayslip(periodId, new CreatePayslipRequest(empA.UserId, 2000m, 200m, 100m, 0m, 0m, 0m, "USD", null)));
        var payslipId = (await fx.Db.Payslips.OrderByDescending(p => p.PayslipId).FirstAsync()).PayslipId;
        payroll.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<OkObjectResult>(await payroll.ApprovePeriod(periodId));
        Assert.IsType<OkObjectResult>(await payroll.MarkPaid(payslipId));

        fx.SetTenant(cB);
        payroll.ControllerContext = BuildContext(cB, ceoB.UserId, "HR");
        Assert.True(await payroll.MarkPaid(payslipId) is NotFoundResult or NotFoundObjectResult);

        // Attendance AdjustAttendance: positive + cross-tenant negative
        fx.SetTenant(cA);
        var shift = new WorkShift { CompanyId = cA, Name = "Day", StartTime = new TimeOnly(9, 0), EndTime = new TimeOnly(17, 0), GraceMinutes = 10, BreakMinutes = 30, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        fx.Db.WorkShifts.Add(shift);
        await fx.Db.SaveChangesAsync();
        var attRec = new AttendanceRecord { CompanyId = cA, UserId = empA.UserId, WorkShiftId = shift.WorkShiftId, WorkDate = DateOnly.FromDateTime(DateTime.UtcNow), ScheduledStartUtc = DateTime.UtcNow.AddHours(-8), ScheduledEndUtc = DateTime.UtcNow, Status = "scheduled" };
        fx.Db.AttendanceRecords.Add(attRec);
        await fx.Db.SaveChangesAsync();
        var recId = attRec.AttendanceRecordId;

        var att = new AttendanceController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "HR") };
        Assert.IsType<OkObjectResult>(await att.AdjustAttendance(recId, new AdjustAttendanceRequest(DateTimeOffset.UtcNow.AddHours(-8), DateTimeOffset.UtcNow, "Adjusted")));

        fx.SetTenant(cB);
        att.ControllerContext = BuildContext(cB, ceoB.UserId, "HR");
        Assert.True(await att.AdjustAttendance(recId, new AdjustAttendanceRequest(null, null, "Cross-tenant")) is NotFoundResult or NotFoundObjectResult);

        // Leave CancelRequest: positive owner + cross-tenant negative
        fx.SetTenant(cA);
        var leave = new LeaveController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "HR") };
        var ltRes = Assert.IsType<CreatedAtActionResult>(await leave.CreateLeaveType(new SaveLeaveTypeRequest("ANN", "Annual", null, true, false, true, 15m, 10m, true)));
        var ltId = ReadIntProp(ltRes.Value!, "LeaveTypeId");
        var start = LeaveTestDates.FutureMonday(DateOnly.FromDateTime(DateTime.UtcNow));
        Assert.IsType<OkObjectResult>(await leave.SetBalance(empA.UserId, ltId, start.Year, new SetLeaveBalanceRequest(15m, 0m)));
        leave.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        var lrRes = Assert.IsType<CreatedAtActionResult>(await leave.CreateRequest(new CreateLeaveRequest(ltId, start, start.AddDays(1), "Trip")));
        var lrId = ReadIntProp(lrRes.Value!, "LeaveRequestId");

        fx.SetTenant(cB);
        leave.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        var foreignCancel = await leave.CancelRequest(lrId, new CancelLeaveRequest("No"));
        Assert.True(foreignCancel is NotFoundObjectResult or NotFoundResult or ForbidResult);

        fx.SetTenant(cA);
        leave.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        Assert.IsType<OkObjectResult>(await leave.CancelRequest(lrId, new CancelLeaveRequest("Changed mind")));

        // HRWorkforceController remaining actions + cross-tenant negative
        var hr = new HRWorkforceController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "HR") };
        var appRes = Assert.IsAssignableFrom<ObjectResult>(await hr.CreateApplicant(new CreateApplicantRequest("Jane Doe", "jane@test.local", "555-0100", "Engineer", "Referral", null)));
        var appId = ReadIntProp(appRes.Value!, "ApplicantId");
        Assert.IsType<OkObjectResult>(await hr.UpdateApplicantStage(appId, new UpdateApplicantStageRequest("screening")));

        var obRes = Assert.IsAssignableFrom<ObjectResult>(await hr.CreateOnboardingTask(new CreateOnboardingTaskRequest(empA.UserId, "Setup laptop", null, null)));
        var obId = ReadIntProp(obRes.Value!, "OnboardingTaskId");
        Assert.IsType<OkObjectResult>(await hr.CompleteOnboardingTask(obId));

        var goalRes = Assert.IsAssignableFrom<ObjectResult>(await hr.CreateGoal(new CreateGoalRequest(empA.UserId, "Ship v1", null, "%", 100m, DateOnly.FromDateTime(DateTime.UtcNow), DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)))));
        var goalId = ReadIntProp(goalRes.Value!, "GoalId");
        Assert.IsType<OkObjectResult>(await hr.UpdateGoalProgress(goalId, new UpdateGoalProgressRequest(50m, null)));

        hr.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        var expRes = Assert.IsAssignableFrom<ObjectResult>(await hr.CreateExpense(new CreateExpenseRequest("Travel", "Train", 45m, "USD", DateOnly.FromDateTime(DateTime.UtcNow), null)));
        var expId = ReadIntProp(expRes.Value!, "ExpenseId");
        hr.ControllerContext = BuildContext(cA, ceoA.UserId, "HR");
        Assert.IsType<OkObjectResult>(await hr.DecideExpense(expId, new DecideExpenseRequest("Approved", "OK")));

        var assetRes = Assert.IsAssignableFrom<ObjectResult>(await hr.CreateAsset(new CreateAssetRequest($"AST-{Guid.NewGuid():N}".Substring(0, 12), "Laptop", "IT", "SN123", null)));
        var assetId = ReadIntProp(assetRes.Value!, "AssetId");
        Assert.IsType<OkObjectResult>(await hr.AssignAsset(assetId, new AssignAssetRequest(empA.UserId)));
        Assert.IsType<OkObjectResult>(await hr.ReturnAsset(assetId));

        var bpRes = Assert.IsAssignableFrom<ObjectResult>(await hr.CreateBenefitPlan(new CreateBenefitPlanRequest("Health Plus", "Acme", null, 50m, 150m, "USD", DateOnly.FromDateTime(DateTime.UtcNow), null)));
        var bpId = ReadIntProp(bpRes.Value!, "BenefitPlanId");
        hr.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        var enrRes = Assert.IsAssignableFrom<ObjectResult>(await hr.EnrollBenefit(new EnrollBenefitRequest(bpId)));
        var enrId = ReadIntProp(enrRes.Value!, "EnrollmentId");
        Assert.IsType<OkObjectResult>(await hr.GetBenefitEnrollments(null));
        hr.ControllerContext = BuildContext(cA, ceoA.UserId, "HR");
        Assert.IsType<OkObjectResult>(await hr.DecideBenefitEnrollment(enrId, new DecideBenefitEnrollmentRequest("active", "Enrolled")));

        fx.SetTenant(cB);
        hr.ControllerContext = BuildContext(cB, ceoB.UserId, "HR");
        var foreignGoal = await hr.UpdateGoalProgress(goalId, new UpdateGoalProgressRequest(100m, "Completed"));
        Assert.True(foreignGoal is NotFoundObjectResult or NotFoundResult);
    }

    [Fact]
    public async Task Attachments_KnowledgeBase_Communications_And_Notifications_EnforceAuthzAndIsolation()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB, _) = await fx.SeedTwoTenantsAsync();
        var cfg = BuildConfig();
        var env = new StubDevEnv();

        // Attachments GetAttachments: Tenant A allowed, Tenant B denied
        fx.SetTenant(cA);
        var proj = new Project
        {
            CompanyId = cA,
            ProjectName = "Alpha Proj",
            Description = "Test",
            ManagerId = ceoA.UserId,
            Status = 0,
            StartDate = DateOnly.FromDateTime(DateTime.UtcNow),
            EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10)),
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        fx.Db.Projects.Add(proj);
        await fx.Db.SaveChangesAsync();

        var task = new Infrastructure.Models.Task
        {
            ProjectId = proj.ProjectId,
            TaskName = "T1",
            Description = "Task desc",
            CreatedBy = ceoA.UserId,
            AssignedTo = empA.UserId,
            Status = 0,
            Priority = 1,
            StartDate = DateOnly.FromDateTime(DateTime.UtcNow),
            DueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)),
            SubmitMethod = "text",
            DefinitionOfDone = "Done",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        fx.Db.Tasks.Add(task);
        await fx.Db.SaveChangesAsync();

        var attCtrl = new AttachmentsController(fx.Db, env, new TaskService(fx.Db), new TenantStorageCapacityService(fx.Db))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        Assert.IsType<OkObjectResult>(await attCtrl.GetAttachments(task.TaskId));

        fx.SetTenant(cB);
        attCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await attCtrl.GetAttachments(task.TaskId));

        // KnowledgeBase UpdateCollection / UploadDocument / Query / DeleteDocument / DeleteCollection
        fx.SetTenant(cA);
        var httpFactory = new DirectHttpClientFactory();
        var quota = new TenantAiQuotaReservationService(fx.Db, new TenantEntitlementService(fx.Db), new TenantUsageMeterService(fx.Db));
        var embeddings = new KnowledgeEmbeddingService(httpFactory, cfg, quota);
        var kbCtrl = new KnowledgeBaseController(
            fx.Db, env, new KnowledgeAccessService(fx.Db), new KnowledgeBlobStorageService(env, cfg, httpFactory),
            new DocumentTextExtractor(httpFactory, cfg), embeddings, new KnowledgeVectorStore(embeddings, httpFactory, cfg))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var colRes = Assert.IsType<ObjectResult>(await kbCtrl.CreateCollection(new UpsertCollectionRequest("KB1", "Desc", null), CancellationToken.None));
        var colId = ReadIntProp(colRes.Value!, "CollectionId");
        Assert.IsType<OkObjectResult>(await kbCtrl.UpdateCollection(colId, new UpsertCollectionRequest("KB1 Updated", "Desc2", null), CancellationToken.None));

        var txtBytes = Encoding.UTF8.GetBytes("TaskTune Knowledge Base sample policy document.");
        var formFile = new FormFile(new MemoryStream(txtBytes), 0, txtBytes.Length, "file", "policy.txt")
        {
            Headers = new HeaderDictionary(),
            ContentType = "text/plain"
        };
        var upRes = await kbCtrl.UploadDocument(colId, formFile, CancellationToken.None);
        Assert.IsType<ObjectResult>(upRes);
        var docId = (await fx.Db.KnowledgeDocuments.OrderByDescending(d => d.DocumentId).FirstAsync()).DocumentId;

        // Cross-tenant negative on KB document delete
        fx.SetTenant(cB);
        kbCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        var foreignDelDoc = await kbCtrl.DeleteDocument(docId, CancellationToken.None);
        Assert.True(foreignDelDoc is NotFoundObjectResult or NotFoundResult or ForbidResult);

        fx.SetTenant(cA);
        kbCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        var qRes = await kbCtrl.Query(new KnowledgeQueryRequest("policy", [colId], 5), CancellationToken.None);
        Assert.True(qRes is OkObjectResult or ObjectResult);
        Assert.IsType<NoContentResult>(await kbCtrl.DeleteDocument(docId, CancellationToken.None));
        Assert.IsType<NoContentResult>(await kbCtrl.DeleteCollection(colId, CancellationToken.None));

        // CommunicationsController Create / Get / Approvals / Approve / Reject / OutboxMetrics / DeadLetter / Replay
        // Maker-checker: HR user creates communication, CEO approves/rejects it
        var hrA = new User { CompanyId = cA, Email = $"hr-a-{Guid.NewGuid():N}@hr2.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Hr", LastName = "Alpha", Role = 3, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        fx.Db.Users.Add(hrA);
        await fx.Db.SaveChangesAsync();

        var approvalSvc = new CommunicationApprovalService(fx.Db);
        var outboxOps = new CommunicationOutboxOperationsService(fx.Db);
        var outboxMetrics = new CommunicationOutboxMetricsService(fx.Db);
        var commCtrl = new CommunicationsController(fx.Db, cfg, approvalSvc, outboxOps, outboxMetrics, quota, httpFactory)
        {
            ControllerContext = BuildContext(cA, hrA.UserId, "HR")
        };
        Assert.IsType<OkObjectResult>(await commCtrl.GetCommunications(1, 20));
        Assert.IsType<OkObjectResult>(await commCtrl.GetApprovals("Pending", 1, 20));
        Assert.IsType<OkObjectResult>(await commCtrl.GetOutboxMetrics(CancellationToken.None));
        Assert.IsType<OkObjectResult>(await commCtrl.GetDeadLetterOutbox(1, 20, CancellationToken.None));

        var createComm = Assert.IsType<AcceptedResult>(await commCtrl.CreateCommunication(new CreateCommunicationRequest
        {
            RecipientUserId = empA.UserId,
            Subject = "Policy Update",
            Body = "Please review.",
            IdempotencyKey = Guid.NewGuid()
        }, CancellationToken.None));
        var approvalId = (await fx.Db.CommunicationApprovals.OrderByDescending(a => a.ApprovalId).FirstAsync()).ApprovalId;

        commCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<OkObjectResult>(await commCtrl.ApproveCommunication(approvalId, CancellationToken.None));

        commCtrl.ControllerContext = BuildContext(cA, hrA.UserId, "HR");
        var createComm2 = Assert.IsType<AcceptedResult>(await commCtrl.CreateCommunication(new CreateCommunicationRequest
        {
            RecipientUserId = empA.UserId,
            Subject = "Second Update",
            Body = "Please review.",
            IdempotencyKey = Guid.NewGuid()
        }, CancellationToken.None));
        var approvalId2 = (await fx.Db.CommunicationApprovals.OrderByDescending(a => a.ApprovalId).FirstAsync()).ApprovalId;

        fx.SetTenant(cB);
        commCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        var foreignReject = await commCtrl.RejectCommunication(approvalId2, new RejectCommunicationRequest { Reason = "Cross-tenant" }, CancellationToken.None);
        Assert.True(foreignReject is NotFoundObjectResult or NotFoundResult);

        fx.SetTenant(cA);
        commCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<OkObjectResult>(await commCtrl.RejectCommunication(approvalId2, new RejectCommunicationRequest { Reason = "Not needed" }, CancellationToken.None));

        // Seed dead-letter outbox row and verify ReplayDeadLetter positive + cross-tenant negative
        var dlRow = new CommunicationOutbox
        {
            CompanyId = cA,
            ApprovalId = approvalId,
            RecipientEmail = empA.Email,
            Subject = "DL",
            Body = "Body",
            Status = "DeadLetter",
            Attempts = 3,
            NextAttemptAt = DateTime.UtcNow,
            IdempotencyKey = new string('D', 64),
            CreatedAt = DateTime.UtcNow
        };
        fx.Db.CommunicationOutbox.Add(dlRow);
        await fx.Db.SaveChangesAsync();

        fx.SetTenant(cB);
        commCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        var foreignReplay = await commCtrl.ReplayDeadLetter(dlRow.OutboxId, new ReplayDeadLetterRequest { Reason = "Cross", ProviderConfirmedNotAccepted = true }, CancellationToken.None);
        Assert.True(foreignReplay is NotFoundObjectResult or NotFoundResult);

        fx.SetTenant(cA);
        commCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<AcceptedResult>(await commCtrl.ReplayDeadLetter(dlRow.OutboxId, new ReplayDeadLetterRequest { Reason = "Retry", ProviderConfirmedNotAccepted = true }, CancellationToken.None));

        // NotificationsController GetNotifications / MarkRead / MarkAllRead / DeleteNotification
        var notif = new Notification { UserId = empA.UserId, NotificationType = 0, Title = "Hi", Message = "Msg", IsRead = false, SentAt = DateTime.UtcNow };
        fx.Db.Notifications.Add(notif);
        await fx.Db.SaveChangesAsync();

        var notifCtrl = new NotificationsController(fx.Db) { ControllerContext = BuildContext(cA, empA.UserId, "Employee") };
        Assert.IsType<OkObjectResult>(await notifCtrl.GetNotifications());
        Assert.True(await notifCtrl.MarkRead(notif.NotificationId) is NoContentResult or OkObjectResult);
        Assert.True(await notifCtrl.MarkAllRead() is NoContentResult or OkObjectResult);

        fx.SetTenant(cB);
        notifCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.True(await notifCtrl.DeleteNotification(notif.NotificationId) is NotFoundResult or NotFoundObjectResult);

        fx.SetTenant(cA);
        notifCtrl.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        Assert.True(await notifCtrl.DeleteNotification(notif.NotificationId) is NoContentResult or OkObjectResult);
    }

    private static int ReadIntProp(object value, string propName)
    {
        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.IgnoreCase;
        var prop = value.GetType().GetProperty(propName, flags)
            ?? value.GetType().GetProperties(flags).First(p => p.Name.EndsWith("Id", StringComparison.OrdinalIgnoreCase));
        return Convert.ToInt32(prop.GetValue(value)!);
    }

    private sealed class StubEmailSender : ITransactionalEmailSender
    {
        public Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    private sealed class DirectHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private sealed class StubDevEnv : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "TaskTune.Tests";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = Path.GetTempPath();
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class SqlFixture : IAsyncDisposable
    {
        private readonly DbContextOptions<TaskTuneDbContext> _options;
        private readonly MutableTenantContext _tenant;
        public TaskTuneDbContext Db { get; }

        private SqlFixture(DbContextOptions<TaskTuneDbContext> options, MutableTenantContext tenant, TaskTuneDbContext db)
        { _options = options; _tenant = tenant; Db = db; }

        public void SetTenant(int companyId) => _tenant.CompanyId = companyId;

        public static async Task<SqlFixture> CreateAsync()
        {
            var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
            Assert.False(string.IsNullOrWhiteSpace(source));
            var csb = new SqlConnectionStringBuilder(source!) { InitialCatalog = $"TaskTuneRemAuthz_{Guid.NewGuid():N}" };
            var options = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(csb.ConnectionString).Options;
            var tenant = new MutableTenantContext();
            var db = new TaskTuneDbContext(options, tenant);
            await db.Database.EnsureCreatedAsync();
            return new SqlFixture(options, tenant, db);
        }

        public async Task<(int CompanyA, User CeoA, User EmpA, int CompanyB, User CeoB, int PlanId)> SeedTwoTenantsAsync()
        {
            var now = DateTime.UtcNow;
            var plan = new SubscriptionPlan { Code = "pro", Name = "Pro", MaxUsers = 50, MaxStorageBytes = 10_000_000, MonthlyAiTokenLimit = 500_000, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.SubscriptionPlans.Add(plan);
            await Db.SaveChangesAsync();

            Db.SubscriptionPlanFeatures.Add(new SubscriptionPlanFeature { PlanId = plan.PlanId, FeatureCode = "hr.workforce", IsEnabled = true });
            await Db.SaveChangesAsync();

            var cA = new Company { CompanyName = "RemAuthz Alpha", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            var cB = new Company { CompanyName = "RemAuthz Beta", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            Db.Companies.AddRange(cA, cB);
            await Db.SaveChangesAsync();

            var ceoA = new User { CompanyId = cA.CompanyId, Email = $"ceo-a-{Guid.NewGuid():N}@hr2.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Ceo", LastName = "Alpha", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var empA = new User { CompanyId = cA.CompanyId, Email = $"emp-a-{Guid.NewGuid():N}@hr2.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Emp", LastName = "Alpha", Role = 0, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var ceoB = new User { CompanyId = cB.CompanyId, Email = $"ceo-b-{Guid.NewGuid():N}@hr2.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Ceo", LastName = "Beta", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.Users.AddRange(ceoA, empA, ceoB);
            await Db.SaveChangesAsync();

            Db.TenantSubscriptions.AddRange(
                new TenantSubscription { CompanyId = cA.CompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = now.AddDays(-1), EndsAt = now.AddDays(30), BillingInterval = "monthly", Currency = "USD", CreatedAt = now, UpdatedAt = now },
                new TenantSubscription { CompanyId = cB.CompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = now.AddDays(-1), EndsAt = now.AddDays(30), BillingInterval = "monthly", Currency = "USD", CreatedAt = now, UpdatedAt = now }
            );
            await Db.SaveChangesAsync();

            return (cA.CompanyId, ceoA, empA, cB.CompanyId, ceoB, plan.PlanId);
        }

        public async ValueTask DisposeAsync()
        {
            await Db.DisposeAsync();
            await using var cleanup = new TaskTuneDbContext(_options, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    private sealed class MutableTenantContext : ITenantContext { public int? CompanyId { get; set; } }
    private sealed class FixedTenantContext(int? companyId) : ITenantContext { public int? CompanyId { get; } = companyId; }
}
