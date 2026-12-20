using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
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
using TaskTune.API.Tenancy;
using TaskTune.Application.DTOs.Evaluations;
using TaskTune.Application.DTOs.Tasks;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// SQL-backed runtime positive and negative authorization coverage for the remaining
/// 27 previously unmapped actions across Projects/Tasks/Subtasks, Bugs/Evaluations,
/// Chatbot/Reports, and fail-closed/ownership checks on downstream AI proxy actions.
/// </summary>
public sealed class Remaining27RouteAuthzTests
{
    private static ControllerContext BuildContext(int companyId, int userId, string role)
    {
        var claims = new List<Claim>
        {
            new("sub", userId.ToString()),
            new("companyId", companyId.ToString()),
            new("role", role),
            new(ClaimTypes.Role, role),
            new("mfa", "true")
        };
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
                ["JwtSettings:SecretKey"] = "Remaining27_Test_JWT_Key_AtLeast_32Bytes!!",
                ["JwtSettings:Issuer"] = "TaskTuneTest",
                ["JwtSettings:Audience"] = "TaskTuneTest",
                ["AISecrets:EncryptionKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
                ["AgentServices:ServiceApiKey"] = "Remaining27_Test_Service_Key_32Bytes_Min",
                ["Email:Outbox:Enabled"] = "false"
            })
            .Build();

    [Fact]
    public async Task Projects_Tasks_Subtasks_And_TaskGuidance_EnforceAuthzAndTenantIsolation()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, empA, _, cB, ceoB, projA, taskA) = await fx.SeedAsync();
        var cfg = BuildConfig();
        var httpFactory = new DirectHttpClientFactory();
        var quota = new TenantAiQuotaReservationService(fx.Db, new TenantEntitlementService(fx.Db), new TenantUsageMeterService(fx.Db));

        fx.SetTenant(cA);
        var projCtrl = new ProjectsController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "CEO") };
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        Assert.IsType<OkObjectResult>(await projCtrl.UpdateProject(
            projA.ProjectId, new CreateProjectDto("Alpha Project Updated", "Desc", ceoA.UserId, today, today.AddDays(10), 1)));

        // Non-empty project cannot be deleted (409), while dedicated empty project can be deleted (204)
        Assert.IsType<ConflictObjectResult>(await projCtrl.DeleteProject(projA.ProjectId));
        var emptyProj = new Project
        {
            CompanyId = cA, ProjectName = "Empty Proj", Description = "Del", ManagerId = ceoA.UserId,
            Status = 1, StartDate = today, EndDate = today.AddDays(5), CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        fx.Db.Projects.Add(emptyProj);
        await fx.Db.SaveChangesAsync();

        fx.SetTenant(cB);
        projCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await projCtrl.UpdateProject(
            projA.ProjectId, new CreateProjectDto("Hijack", null, ceoB.UserId, today, today.AddDays(5))));
        Assert.IsType<NotFoundResult>(await projCtrl.DeleteProject(emptyProj.ProjectId));

        fx.SetTenant(cA);
        projCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<NoContentResult>(await projCtrl.DeleteProject(emptyProj.ProjectId));

        // TasksController: GetTasks, GetGuidance, UpdateGuidance, GetLatestProgressAnalysis, DeleteTask
        var tasksCtrl = new TasksController(new TaskService(fx.Db), fx.Db, cfg, quota, httpFactory)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var tasksA = Assert.IsType<OkObjectResult>(await tasksCtrl.GetTasks(1, 25));
        Assert.Contains(taskA.TaskName, JsonSerializer.Serialize(tasksA.Value), StringComparison.Ordinal);

        Assert.IsType<OkObjectResult>(await tasksCtrl.UpdateGuidance(
            taskA.TaskId, new UpdateTaskGuidanceRequest("Guidance body", "2h", "Done criteria", ["Step 1"], null, null, null, null)));
        Assert.IsType<OkObjectResult>(await tasksCtrl.GetGuidance(taskA.TaskId));
        Assert.IsType<OkObjectResult>(await tasksCtrl.GetLatestProgressAnalysis(taskA.TaskId));

        var deletableTask = new Infrastructure.Models.Task
        {
            ProjectId = projA.ProjectId, TaskName = "Disposable Task", Description = "Del", Priority = 1,
            Status = 0, AssignedTo = empA.UserId, CreatedBy = ceoA.UserId, StartDate = today, DueDate = today.AddDays(2),
            SubmitMethod = "text", DefinitionOfDone = "Done", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        fx.Db.Tasks.Add(deletableTask);
        await fx.Db.SaveChangesAsync();

        // Cross-tenant negative on Tasks routes
        fx.SetTenant(cB);
        tasksCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        var tasksB = Assert.IsType<OkObjectResult>(await tasksCtrl.GetTasks(1, 25));
        Assert.DoesNotContain(taskA.TaskName, JsonSerializer.Serialize(tasksB.Value), StringComparison.Ordinal);
        Assert.IsType<NotFoundResult>(await tasksCtrl.GetGuidance(taskA.TaskId));
        Assert.IsType<NotFoundResult>(await tasksCtrl.UpdateGuidance(
            taskA.TaskId, new UpdateTaskGuidanceRequest("Hijack", null, null, null, null, null, null, null)));
        Assert.IsType<NotFoundResult>(await tasksCtrl.GetLatestProgressAnalysis(taskA.TaskId));
        Assert.IsType<NotFoundResult>(await tasksCtrl.DeleteTask(deletableTask.TaskId));

        fx.SetTenant(cA);
        tasksCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<NoContentResult>(await tasksCtrl.DeleteTask(deletableTask.TaskId));

        // SubtasksController: ToggleSubtaskStatus
        var sub = new Subtask
        {
            TaskId = taskA.TaskId, SubtaskName = "Sub 1", Description = "S1",
            Status = 0, OrderIndex = 0, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        fx.Db.Subtasks.Add(sub);
        await fx.Db.SaveChangesAsync();

        var subCtrl = new SubtasksController(fx.Db, new TaskService(fx.Db))
        {
            ControllerContext = BuildContext(cA, empA.UserId, "Employee")
        };
        Assert.IsType<OkObjectResult>(await subCtrl.ToggleSubtaskStatus(taskA.TaskId, sub.SubtaskId));

        fx.SetTenant(cB);
        subCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await subCtrl.ToggleSubtaskStatus(taskA.TaskId, sub.SubtaskId));
    }

    [Fact]
    public async Task Bugs_And_Evaluations_EnforceRoleHorizontalAndTenantBoundaries()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, empA, emp2A, cB, ceoB, _, taskA) = await fx.SeedAsync();

        fx.SetTenant(cA);
        var bugsCtrl = new BugsController(fx.Db, new TaskService(fx.Db))
        {
            ControllerContext = BuildContext(cA, empA.UserId, "Employee")
        };
        // Employee unscoped GetBugs(null) denied
        Assert.IsType<BadRequestObjectResult>(await bugsCtrl.GetBugs(null));

        var createdBug = Assert.IsType<CreatedAtActionResult>(await bugsCtrl.CreateBug(new CreateBugDto(taskA.TaskId, "Edge crash", 2)));
        var bugId = ReadIntProp(createdBug.Value!, "BugId");
        Assert.IsType<OkObjectResult>(await bugsCtrl.GetBugs(taskA.TaskId));

        bugsCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<OkObjectResult>(await bugsCtrl.UpdateBug(bugId, new UpdateBugDto("Fixed edge crash", 1, 2)));

        // Cross-tenant negative on Bugs routes
        fx.SetTenant(cB);
        bugsCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await bugsCtrl.GetBugs(taskA.TaskId));
        Assert.IsType<NotFoundResult>(await bugsCtrl.CreateBug(new CreateBugDto(taskA.TaskId, "Foreign bug", 1)));
        Assert.IsType<NotFoundResult>(await bugsCtrl.UpdateBug(bugId, new UpdateBugDto("Hijack", 1, 1)));
        Assert.IsType<NotFoundResult>(await bugsCtrl.DeleteBug(bugId));

        fx.SetTenant(cA);
        bugsCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<NoContentResult>(await bugsCtrl.DeleteBug(bugId));

        // EvaluationsController: CreateEvaluation, GetEvaluation, GetTaskEvaluations, GetUserEvaluations, GetMyEvaluations
        var evalCtrl = new EvaluationsController(fx.Db, new TaskService(fx.Db))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var createdEval = Assert.IsType<CreatedAtActionResult>(await evalCtrl.CreateEvaluation(
            new CreateEvaluationDto(taskA.TaskId, empA.UserId, 92m, 90m, 95m, 91m, 1, "Solid delivery", "Approved", null)));
        var evalId = ReadIntProp(createdEval.Value!, "EvaluationId");

        Assert.IsType<OkObjectResult>(await evalCtrl.GetTaskEvaluations(taskA.TaskId));
        Assert.IsType<OkObjectResult>(await evalCtrl.GetUserEvaluations(empA.UserId));

        evalCtrl.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        Assert.IsType<OkObjectResult>(await evalCtrl.GetEvaluation(evalId));
        Assert.IsType<OkObjectResult>(await evalCtrl.GetMyEvaluations());

        // Horizontal peer isolation: unassigned emp2A cannot read empA's evaluation
        evalCtrl.ControllerContext = BuildContext(cA, emp2A.UserId, "Employee");
        Assert.IsType<NotFoundResult>(await evalCtrl.GetEvaluation(evalId));
        Assert.IsType<ForbidResult>(await evalCtrl.GetUserEvaluations(empA.UserId));

        // Cross-tenant negative on Evaluations routes
        fx.SetTenant(cB);
        evalCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await evalCtrl.CreateEvaluation(
            new CreateEvaluationDto(taskA.TaskId, empA.UserId, 50m, null, null, null, 1, "Hijack", null, null)));
        Assert.IsType<NotFoundResult>(await evalCtrl.GetEvaluation(evalId));
        Assert.IsType<NotFoundResult>(await evalCtrl.GetTaskEvaluations(taskA.TaskId));
    }

    [Fact]
    public async Task ChatbotThreads_And_DeterministicReportGeneration_EnforceUserAndTenantScope()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, empA, _, cB, ceoB, projA, taskA) = await fx.SeedAsync();
        var cfg = BuildConfig();
        var env = new StubDevEnv();
        var httpFactory = new DirectHttpClientFactory();
        var quota = new TenantAiQuotaReservationService(fx.Db, new TenantEntitlementService(fx.Db), new TenantUsageMeterService(fx.Db));

        fx.SetTenant(cA);
        var chatCtrl = new ChatbotController(fx.Db, cfg, quota, httpFactory, new KnowledgeAccessService(fx.Db), null, env, null)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var threadRes = Assert.IsType<ObjectResult>(await chatCtrl.CreateThread(new CreateChatThreadRequest
        {
            Title = "Executive Alpha Thread",
            RelatedTaskId = taskA.TaskId,
            RelatedProjectId = projA.ProjectId
        }));
        Assert.Equal(201, threadRes.StatusCode);
        var threadId = ReadIntProp(threadRes.Value!, "ThreadId");

        var listA = Assert.IsType<OkObjectResult>(await chatCtrl.GetThreads());
        Assert.Contains("Executive Alpha Thread", JsonSerializer.Serialize(listA.Value), StringComparison.Ordinal);
        Assert.IsType<OkObjectResult>(await chatCtrl.GetThread(threadId));

        // Same-tenant user isolation: empA does not see ceoA's private thread
        chatCtrl.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        var listEmp = Assert.IsType<OkObjectResult>(await chatCtrl.GetThreads());
        Assert.DoesNotContain("Executive Alpha Thread", JsonSerializer.Serialize(listEmp.Value), StringComparison.Ordinal);
        Assert.IsType<NotFoundResult>(await chatCtrl.GetThread(threadId));

        // Cross-tenant FK & thread isolation
        fx.SetTenant(cB);
        chatCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundObjectResult>(await chatCtrl.CreateThread(new CreateChatThreadRequest
        {
            Title = "Cross-tenant link",
            RelatedTaskId = taskA.TaskId
        }));
        Assert.IsType<NotFoundResult>(await chatCtrl.GetThread(threadId));

        // Deterministic Report generation in Tenant A
        fx.SetTenant(cA);
        var reportsCtrl = new ReportsController(fx.Db, cfg, quota, httpFactory)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var repRes = Assert.IsType<OkObjectResult>(await reportsCtrl.GenerateReport(new GenerateReportRequest(
            "performance", DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-7)), DateOnly.FromDateTime(DateTime.UtcNow))));
        var reportId = ReadIntProp(repRes.Value!, "ReportId");
        var storedReport = await fx.Db.Reports.AsNoTracking().SingleAsync(r => r.ReportId == reportId);
        Assert.Equal(cA, storedReport.CompanyId);
    }

    [Fact]
    public async Task DownstreamAiProxyRoutes_EnforceOwnershipAndFailClosedWhenDisabled()
    {
        await using var fx = await SqlFixture.CreateAsync();
        var (cA, ceoA, _, _, cB, ceoB, projA, taskA) = await fx.SeedAsync();
        var cfg = BuildConfig();
        var env = new StubDevEnv();
        var httpFactory = new DirectHttpClientFactory();
        var quota = new TenantAiQuotaReservationService(fx.Db, new TenantEntitlementService(fx.Db), new TenantUsageMeterService(fx.Db));

        fx.SetTenant(cA);
        var chatCtrl = new ChatbotController(fx.Db, cfg, quota, httpFactory, new KnowledgeAccessService(fx.Db), null, env, null)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var threadRes = Assert.IsType<ObjectResult>(await chatCtrl.CreateThread(new CreateChatThreadRequest
        {
            Title = "AI Thread",
            RelatedTaskId = taskA.TaskId,
            RelatedProjectId = projA.ProjectId
        }));
        var threadId = ReadIntProp(threadRes.Value!, "ThreadId");

        // Cross-tenant ownership denial on Chatbot SendMessage + Tasks GenerateGuidance / AnalyzeProgress
        fx.SetTenant(cB);
        chatCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await chatCtrl.SendMessage(threadId, new SendChatMessageRequest { Content = "Cross tenant prompt" }));

        var tasksCtrl = new TasksController(new TaskService(fx.Db), fx.Db, cfg, quota, httpFactory)
        {
            ControllerContext = BuildContext(cB, ceoB.UserId, "CEO")
        };
        Assert.IsType<NotFoundResult>(await tasksCtrl.GenerateGuidance(taskA.TaskId));
        Assert.IsType<NotFoundResult>(await tasksCtrl.AnalyzeProgress(taskA.TaskId, new AnalyzeProgressRequest(50, "Progress", null)));

        // Fail-closed (502/503) when downstream AI agent / key is unavailable (never fake 200)
        fx.SetTenant(cA);
        tasksCtrl.ControllerContext = BuildContext(cA, ceoA.UserId, "CEO");
        var gDisabled = Assert.IsType<ObjectResult>(await tasksCtrl.GenerateGuidance(taskA.TaskId));
        Assert.InRange(gDisabled.StatusCode ?? 0, 502, 503);

        var recDisabled = Assert.IsType<ObjectResult>(await tasksCtrl.GenerateTaskRecommendation(
            new TaskRecommendationRequest("T", "D", null, null, null, null, null, 0)));
        Assert.InRange(recDisabled.StatusCode ?? 0, 502, 503);

        var progDisabled = Assert.IsType<ObjectResult>(await tasksCtrl.AnalyzeProgress(taskA.TaskId, new AnalyzeProgressRequest(50, "Progress", null)));
        Assert.InRange(progDisabled.StatusCode ?? 0, 502, 503);

        var reportsCtrl = new ReportsController(fx.Db, cfg, quota, httpFactory)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        var repAiDisabled = Assert.IsType<ObjectResult>(await reportsCtrl.GenerateAIReport(new AIGenerateReportRequest("performance", null, null, null)));
        Assert.InRange(repAiDisabled.StatusCode ?? 0, 502, 503);

        var commCtrl = new CommunicationsController(
            fx.Db, cfg, new CommunicationApprovalService(fx.Db),
            new CommunicationOutboxOperationsService(fx.Db), new CommunicationOutboxMetricsService(fx.Db), quota, httpFactory)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "HR")
        };
        var commAiDisabled = Assert.IsType<ObjectResult>(await commCtrl.GenerateRecommendation(new CommunicationRecommendationRequest { Subject = "Hi", Body = "Body" }));
        Assert.InRange(commAiDisabled.StatusCode ?? 0, 502, 503);
    }

    private static int ReadIntProp(object value, string propName)
    {
        var flags = System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.IgnoreCase;
        var prop = value.GetType().GetProperty(propName, flags)
            ?? value.GetType().GetProperties(flags).First(p => p.Name.EndsWith("Id", StringComparison.OrdinalIgnoreCase));
        return Convert.ToInt32(prop.GetValue(value)!);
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
            var csb = new SqlConnectionStringBuilder(source!) { InitialCatalog = $"TaskTuneRem27_{Guid.NewGuid():N}" };
            var options = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(csb.ConnectionString).Options;
            var tenant = new MutableTenantContext();
            var db = new TaskTuneDbContext(options, tenant);
            await db.Database.EnsureCreatedAsync();
            return new SqlFixture(options, tenant, db);
        }

        public async Task<(int CompanyA, User CeoA, User EmpA, User Emp2A, int CompanyB, User CeoB, Project ProjA, Infrastructure.Models.Task TaskA)> SeedAsync()
        {
            var now = DateTime.UtcNow;
            var today = DateOnly.FromDateTime(now);
            var plan = new SubscriptionPlan { Code = "pro", Name = "Pro", MaxUsers = 50, MaxStorageBytes = 10_000_000, MonthlyAiTokenLimit = 500_000, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.SubscriptionPlans.Add(plan);
            await Db.SaveChangesAsync();

            foreach (var code in new[] { "hr.workforce", "ai.chat", "ai.task_guidance", "ai.progress_analysis", "ai.reports", "ai.email_recommendations" })
                Db.SubscriptionPlanFeatures.Add(new SubscriptionPlanFeature { PlanId = plan.PlanId, FeatureCode = code, IsEnabled = true });

            var cA = new Company { CompanyName = "Rem27 Alpha", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            var cB = new Company { CompanyName = "Rem27 Beta", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            Db.Companies.AddRange(cA, cB);
            await Db.SaveChangesAsync();

            var pw = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026");
            var ceoA = new User { CompanyId = cA.CompanyId, Email = $"ceo-a-{Guid.NewGuid():N}@r27.test", PasswordHash = pw, FirstName = "Ceo", LastName = "Alpha", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var empA = new User { CompanyId = cA.CompanyId, Email = $"emp-a-{Guid.NewGuid():N}@r27.test", PasswordHash = pw, FirstName = "Emp", LastName = "Alpha", Role = 0, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var emp2A = new User { CompanyId = cA.CompanyId, Email = $"emp2-a-{Guid.NewGuid():N}@r27.test", PasswordHash = pw, FirstName = "Peer", LastName = "Alpha", Role = 0, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var ceoB = new User { CompanyId = cB.CompanyId, Email = $"ceo-b-{Guid.NewGuid():N}@r27.test", PasswordHash = pw, FirstName = "Ceo", LastName = "Beta", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.Users.AddRange(ceoA, empA, emp2A, ceoB);
            await Db.SaveChangesAsync();

            Db.TenantSubscriptions.AddRange(
                new TenantSubscription { CompanyId = cA.CompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = now.AddDays(-1), EndsAt = now.AddDays(30), BillingInterval = "monthly", Currency = "USD", CreatedAt = now, UpdatedAt = now },
                new TenantSubscription { CompanyId = cB.CompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = now.AddDays(-1), EndsAt = now.AddDays(30), BillingInterval = "monthly", Currency = "USD", CreatedAt = now, UpdatedAt = now }
            );

            var projA = new Project { CompanyId = cA.CompanyId, ProjectName = "Alpha Rem27 Project", Description = "Desc", ManagerId = ceoA.UserId, Status = 1, StartDate = today, EndDate = today.AddDays(10), CreatedAt = now, UpdatedAt = now };
            Db.Projects.Add(projA);
            await Db.SaveChangesAsync();

            var taskA = new Infrastructure.Models.Task
            {
                ProjectId = projA.ProjectId, TaskName = "Alpha Rem27 Task", Description = "Desc", Priority = 1, Status = 0,
                AssignedTo = empA.UserId, CreatedBy = ceoA.UserId, StartDate = today, DueDate = today.AddDays(5),
                SubmitMethod = "text", DefinitionOfDone = "Done", CreatedAt = now, UpdatedAt = now
            };
            Db.Tasks.Add(taskA);
            await Db.SaveChangesAsync();

            return (cA.CompanyId, ceoA, empA, emp2A, cB.CompanyId, ceoB, projA, taskA);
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
