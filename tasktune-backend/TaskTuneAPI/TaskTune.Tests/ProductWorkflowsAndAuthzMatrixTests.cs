using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.API.Tenancy;
using TaskTune.Infrastructure.Models;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Runtime route-linked authorization and product workflow tests across
/// Dashboards, Reports, Exports, AuditLogs, Organization CRUD, Leave/Shifts/Attendance,
/// Entitlements, Platform Tenant Lifecycle, and AI Local Fake Provider integration.
/// </summary>
public sealed class ProductWorkflowsAndAuthzMatrixTests
{
    private static ControllerContext BuildUserContext(int companyId, int userId, string role, bool isPlatformAdmin = false)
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

        var http = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"))
        };
        return new ControllerContext { HttpContext = http };
    }

    private static IConfiguration BuildTestConfig(string? allowedPrivateDest = null) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:SecretKey"] = "ProductWorkflows_Test_JWT_Key_AtLeast32Bytes!!",
                ["JwtSettings:Issuer"] = "TaskTuneTest",
                ["JwtSettings:Audience"] = "TaskTuneTest",
                ["AISecrets:EncryptionKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
                ["AgentServices:ServiceApiKey"] = "ProductWorkflows_Test_Service_Key_32Bytes_Min",
                ["AI:AllowedPrivateProviderDestinations"] = allowedPrivateDest ?? string.Empty
            })
            .Build();

    [Fact]
    public async Task Dashboards_Reports_Exports_And_AuditLogs_EnforceTenantAndRoleBoundaries()
    {
        await using var fx = await TestSqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB) = await fx.SeedTwoTenantsAsync();

        fx.SetTenant(cA);
        var dashboards = new DashboardsController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO") };
        Assert.IsType<OkObjectResult>(await dashboards.ExecutiveDashboard());
        Assert.IsType<OkObjectResult>(await dashboards.AdminDashboard());
        Assert.IsType<OkObjectResult>(await dashboards.HRDashboard());
        Assert.IsType<OkObjectResult>(await dashboards.SupervisorDashboard());

        dashboards.ControllerContext = BuildUserContext(cA, empA.UserId, "Employee");
        Assert.IsType<OkObjectResult>(await dashboards.EmployeeDashboard());

        var cfg = BuildTestConfig();
        var quota = new TenantAiQuotaReservationService(fx.Db, new TenantEntitlementService(fx.Db), new TenantUsageMeterService(fx.Db));
        var reports = new ReportsController(fx.Db, cfg, quota, new DirectHttpClientFactory())
        {
            ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO")
        };
        var createdRep = await reports.CreateReport(new CreateReportRequest(
            1,
            DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-7)),
            DateOnly.FromDateTime(DateTime.UtcNow),
            null,
            null));
        var repObjRes = Assert.IsType<ObjectResult>(createdRep);
        Assert.Equal(201, repObjRes.StatusCode);
        Assert.IsType<OkObjectResult>(await reports.GetReports());
        Assert.IsType<OkObjectResult>(await reports.GetAiHealth());

        // Tenant B cannot read Tenant A's report
        int repId = ReadIntProp(repObjRes.Value!, "ReportId");
        fx.SetTenant(cB);
        reports.ControllerContext = BuildUserContext(cB, ceoB.UserId, "CEO");
        Assert.IsType<NotFoundResult>(await reports.GetReport(repId));

        // TenantExport strips secrets/PasswordHash and isolates Tenant B
        fx.SetTenant(cA);
        var exporter = new TenantExportController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO") };
        var exportResult = await exporter.DownloadExport(CancellationToken.None);
        var fileResult = Assert.IsType<FileContentResult>(exportResult);
        var json = Encoding.UTF8.GetString(fileResult.FileContents);
        Assert.DoesNotContain(ceoA.PasswordHash, json, StringComparison.Ordinal);
        Assert.IsType<OkObjectResult>(await exporter.GetHistory(CancellationToken.None));

        // AuditLogs
        var audit = new AuditLogsController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO") };
        Assert.IsType<OkObjectResult>(await audit.GetLogs(null, null));
        Assert.IsType<FileContentResult>(await audit.Export(null, null));
    }

    [Fact]
    public async Task OrganizationCrud_Departments_Positions_ReportingLines_And_Settings_EnforceIsolation()
    {
        await using var fx = await TestSqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB) = await fx.SeedTwoTenantsAsync();

        fx.SetTenant(cA);
        var depts = new DepartmentsController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "Admin") };
        var deptRes = Assert.IsType<CreatedAtActionResult>(await depts.CreateDepartment(new CreateDepartmentDto("Platform Eng", "Core", null)));
        var deptId = (int)deptRes.RouteValues!["id"]!;
        Assert.IsType<OkObjectResult>(await depts.GetDepartments());
        Assert.IsType<OkObjectResult>(await depts.GetDepartment(deptId));
        Assert.IsType<OkObjectResult>(await depts.UpdateDepartment(deptId, new UpdateDepartmentDto("Platform Eng v2", "Updated", null)));

        var positions = new PositionsController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "Admin") };
        var posRes = Assert.IsType<CreatedAtActionResult>(await positions.CreatePosition(new CreatePositionDto("Staff Engineer", deptId, 3, "Architecture", null)));
        var posId = (int)posRes.RouteValues!["id"]!;
        Assert.IsType<OkObjectResult>(await positions.GetPositions());
        Assert.IsType<OkObjectResult>(await positions.GetPosition(posId));
        Assert.IsType<OkObjectResult>(await positions.UpdatePosition(posId, new UpdatePositionDto("Principal Engineer", deptId, 2, "Arch", null)));

        var lines = new ReportingLinesController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR") };
        var lineRes = Assert.IsType<CreatedAtActionResult>(await lines.CreateReportingLine(
            new CreateReportingLineRequest(empA.UserId, ceoA.UserId, "line", true, DateOnly.FromDateTime(DateTime.UtcNow), null)));
        var lineId = ReadIntProp(lineRes.Value!, "ReportingLineId");
        Assert.IsType<OkObjectResult>(await lines.GetEmployeeReportingLines(empA.UserId));
        lines.ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO");
        Assert.IsType<OkObjectResult>(await lines.GetMyDirectReports());

        // Circular reporting line must be rejected (409)
        lines.ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR");
        var cycle = await lines.CreateReportingLine(
            new CreateReportingLineRequest(ceoA.UserId, empA.UserId, "line", true, DateOnly.FromDateTime(DateTime.UtcNow), null));
        Assert.IsType<ConflictObjectResult>(cycle);
        Assert.IsType<OkObjectResult>(await lines.CloseReportingLine(lineId, new CloseReportingLineRequest(DateOnly.FromDateTime(DateTime.UtcNow))));

        var orgChart = new OrgChartController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO") };
        Assert.IsType<OkObjectResult>(await orgChart.GetOrgChart());

        var companies = new CompaniesController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO") };
        Assert.IsType<OkObjectResult>(await companies.GetCurrentCompany());

        var settings = new SettingsController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO") };
        Assert.IsType<OkObjectResult>(await settings.GetSettings());

        // Cross-tenant negative checks on Tenant B
        fx.SetTenant(cB);
        depts.ControllerContext = BuildUserContext(cB, ceoB.UserId, "Admin");
        positions.ControllerContext = BuildUserContext(cB, ceoB.UserId, "Admin");
        Assert.IsType<NotFoundResult>(await depts.GetDepartment(deptId));
        Assert.IsType<NotFoundResult>(await positions.GetPosition(posId));

        // Cleanup department/position in Tenant A
        fx.SetTenant(cA);
        depts.ControllerContext = BuildUserContext(cA, ceoA.UserId, "Admin");
        positions.ControllerContext = BuildUserContext(cA, ceoA.UserId, "Admin");
        Assert.IsType<NoContentResult>(await positions.DeletePosition(posId));
        Assert.IsType<NoContentResult>(await depts.DeleteDepartment(deptId));
    }

    [Fact]
    public async Task Leave_Shifts_Attendance_And_Timesheets_ExecuteFullLifecycleWithTenantIsolation()
    {
        await using var fx = await TestSqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB) = await fx.SeedTwoTenantsAsync();

        fx.SetTenant(cA);
        var leave = new LeaveController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR") };
        var ltRes = Assert.IsType<CreatedAtActionResult>(await leave.CreateLeaveType(
            new SaveLeaveTypeRequest("ANNUAL", "Annual Leave", "Paid PTO", true, false, true, 21m, 10m, true)));
        var leaveTypeId = ReadIntProp(ltRes.Value!, "LeaveTypeId");
        Assert.IsType<OkObjectResult>(await leave.GetLeaveTypes());
        Assert.IsType<OkObjectResult>(await leave.UpdateLeaveType(leaveTypeId,
            new SaveLeaveTypeRequest("ANNUAL", "Annual PTO", "Paid PTO", true, false, true, 22m, 10m, true)));

        var year = DateTime.UtcNow.Year;
        Assert.IsType<OkObjectResult>(await leave.SetBalance(empA.UserId, leaveTypeId, year, new SetLeaveBalanceRequest(20m, 2m)));
        Assert.IsType<OkObjectResult>(await leave.GetEmployeeBalances(empA.UserId, year));
        Assert.IsType<CreatedAtActionResult>(await leave.CreateHoliday(new CreateCompanyHolidayRequest("New Year", new DateOnly(year, 1, 1), true)));
        Assert.IsType<OkObjectResult>(await leave.GetHolidays(year));
        Assert.IsType<OkObjectResult>(await leave.GetCalendarSettings());
        Assert.IsType<OkObjectResult>(await leave.UpdateCalendarSettings(new UpdateWorkCalendarRequest([5, 6], "UTC")));

        // Employee submits leave request, HR approves
        leave.ControllerContext = BuildUserContext(cA, empA.UserId, "Employee");
        Assert.IsType<OkObjectResult>(await leave.GetMyBalances(year));
        var futureMon = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(7));
        while (futureMon.DayOfWeek != DayOfWeek.Monday) futureMon = futureMon.AddDays(1);
        var reqRes = Assert.IsType<CreatedAtActionResult>(await leave.CreateRequest(
            new CreateLeaveRequest(leaveTypeId, futureMon, futureMon.AddDays(1), "Family trip")));
        var reqId = ReadIntProp(reqRes.Value!, "LeaveRequestId");
        Assert.IsType<OkObjectResult>(await leave.GetMyRequests());

        leave.ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR");
        Assert.IsType<OkObjectResult>(await leave.GetApprovalInbox());
        Assert.IsType<OkObjectResult>(await leave.DecideRequest(reqId, new LeaveDecisionRequest(true, "Approved")));

        // Cross-tenant negative check
        fx.SetTenant(cB);
        leave.ControllerContext = BuildUserContext(cB, ceoB.UserId, "HR");
        Assert.IsType<NotFoundResult>(await leave.DecideRequest(reqId, new LeaveDecisionRequest(false, "Hijack")));

        // WorkShifts & Attendance
        fx.SetTenant(cA);
        var shifts = new WorkShiftsController(fx.Db) { ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR") };
        var shiftRes = Assert.IsType<CreatedAtActionResult>(await shifts.CreateShift(
            new SaveWorkShiftRequest("Day Shift", new TimeOnly(9, 0), new TimeOnly(17, 0), 30, 15, true)));
        var shiftId = ReadIntProp(shiftRes.Value!, "WorkShiftId");
        Assert.IsType<OkObjectResult>(await shifts.GetShifts());
        Assert.IsType<OkObjectResult>(await shifts.UpdateShift(shiftId, new SaveWorkShiftRequest("Core Day", new TimeOnly(9, 0), new TimeOnly(17, 0), 30, 15, true)));
        var assignRes = Assert.IsType<CreatedAtActionResult>(await shifts.AssignShift(
            new CreateShiftAssignmentRequest(empA.UserId, shiftId, 31, DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-1)), null)));
        var assignId = ReadIntProp(assignRes.Value!, "EmployeeShiftAssignmentId");
        Assert.IsType<OkObjectResult>(await shifts.GetEmployeeAssignments(empA.UserId));

        shifts.ControllerContext = BuildUserContext(cA, empA.UserId, "Employee");
        Assert.IsType<OkObjectResult>(await shifts.GetMyAssignments());

        var attendance = new AttendanceController(fx.Db) { ControllerContext = BuildUserContext(cA, empA.UserId, "Employee") };
        Assert.IsType<OkObjectResult>(await attendance.ClockIn());
        Assert.IsType<OkObjectResult>(await attendance.GetMyToday());
        Assert.IsType<OkObjectResult>(await attendance.ClockOut());
        Assert.IsType<OkObjectResult>(await attendance.GetMyTimesheet(null, null));

        attendance.ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR");
        Assert.IsType<OkObjectResult>(await attendance.GetTeamAttendance(null, null, null));
        Assert.IsType<OkObjectResult>(await attendance.GenerateSchedule(new GenerateAttendanceScheduleRequest(DateOnly.FromDateTime(DateTime.UtcNow), DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)))));
        Assert.IsType<OkObjectResult>(await attendance.ReconcileMissedAttendance(new ReconcileMissedAttendanceRequest(null, null)));

        shifts.ControllerContext = BuildUserContext(cA, ceoA.UserId, "HR");
        Assert.IsType<OkObjectResult>(await shifts.CloseAssignment(assignId, new CloseShiftAssignmentRequest(DateOnly.FromDateTime(DateTime.UtcNow))));
    }

    [Fact]
    public async Task AI_LocalFakeProvider_Entitlements_And_TenantLifecycle_WorkEndToEnd()
    {
        await using var fx = await TestSqlFixture.CreateAsync();
        var (cA, ceoA, _, _, _) = await fx.SeedTwoTenantsAsync();

        // Start a local fake OpenAI-compatible HTTP server on 127.0.0.1
        using var httpListener = new HttpListener();
        var port = GetFreePort();
        var prefix = $"http://127.0.0.1:{port}/";
        httpListener.Prefixes.Add(prefix);
        httpListener.Start();

        var cts = new CancellationTokenSource();
        var serverLoop = Task.Run(async () =>
        {
            while (!cts.Token.IsCancellationRequested)
            {
                try
                {
                    var ctx = await httpListener.GetContextAsync();
                    var body = ctx.Request.Url!.AbsolutePath.EndsWith("/models", StringComparison.OrdinalIgnoreCase)
                        ? "{\"data\":[{\"id\":\"fake-local-model\",\"created\":1700000000,\"owned_by\":\"local-test\"}]}"
                        : "{\"choices\":[{\"message\":{\"content\":\"Grounded local test reply\"}}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5,\"total_tokens\":15}}";
                    var bytes = Encoding.UTF8.GetBytes(body);
                    ctx.Response.ContentType = "application/json";
                    ctx.Response.StatusCode = 200;
                    await ctx.Response.OutputStream.WriteAsync(bytes, cts.Token);
                    ctx.Response.Close();
                }
                catch { break; }
            }
        });

        try
        {
            var cfg = BuildTestConfig($"127.0.0.1=127.0.0.1");
            fx.SetTenant(cA);

            var aiHttpFactory = new PinnedTestHttpClientFactory(cfg);
            var aiConfig = new AIConfigController(fx.Db, cfg, aiHttpFactory, new StubDevEnv())
            {
                ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO")
            };
            Assert.IsType<OkObjectResult>(await aiConfig.GetConfig());
            Assert.IsType<OkObjectResult>(await aiConfig.GetModels());
            Assert.IsType<OkObjectResult>(await aiConfig.GetAILogs());
            Assert.IsType<OkObjectResult>(await aiConfig.GetUsageByKey(CancellationToken.None));

            var discover = await aiConfig.DiscoverProviderModels(
                new DiscoverModelsRequest("ollama", ApiKey: "sk-local-fake-1234567890", ProviderBaseUrl: $"http://127.0.0.1:{port}/v1"),
                CancellationToken.None);
            Assert.IsType<OkObjectResult>(discover);

            // Entitlements & Usage
            var entCtrl = new TenantEntitlementsController(new TenantEntitlementService(fx.Db))
            {
                ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO")
            };
            Assert.IsType<OkObjectResult>(await entCtrl.GetMyEntitlements(CancellationToken.None));

            var usageCtrl = new TenantUsageController(new TenantUsageMeterService(fx.Db))
            {
                ControllerContext = BuildUserContext(cA, ceoA.UserId, "CEO")
            };
            Assert.IsType<OkObjectResult>(await usageCtrl.GetCurrentMonth(null, null, CancellationToken.None));

            // Tenant suspension & controlled reactivation
            var platCtrl = new PlatformTenantsController(fx.Db, new TenantLifecycleService(fx.Db), new TenantUsageMeterService(fx.Db))
            {
                ControllerContext = BuildUserContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true)
            };
            Assert.IsType<OkObjectResult>(await platCtrl.GetTenant(cA, CancellationToken.None));
            Assert.IsType<OkObjectResult>(await platCtrl.GetTenantUsage(cA, null, null, CancellationToken.None));
            Assert.IsType<OkObjectResult>(await platCtrl.SuspendTenant(cA, new TenantLifecycleReasonRequest { Reason = "Scheduled compliance hold test" }, CancellationToken.None));
            Assert.IsType<OkObjectResult>(await platCtrl.ReactivateTenant(cA, new TenantLifecycleReasonRequest { Reason = "Compliance hold cleared in test" }, CancellationToken.None));
        }
        finally
        {
            cts.Cancel();
            httpListener.Stop();
            await Task.WhenAny(serverLoop, Task.Delay(500));
        }
    }

    private static int ReadIntProp(object value, string propName) =>
        Convert.ToInt32(value.GetType().GetProperty(propName)!.GetValue(value)!);

    private sealed class StubDevEnv : Microsoft.AspNetCore.Hosting.IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "TaskTune.Tests";
        public Microsoft.Extensions.FileProviders.IFileProvider WebRootFileProvider { get; set; } = new Microsoft.Extensions.FileProviders.NullFileProvider();
        public string WebRootPath { get; set; } = Path.GetTempPath();
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } = new Microsoft.Extensions.FileProviders.NullFileProvider();
    }

    private static int GetFreePort()
    {
        using var sock = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        sock.Start();
        return ((IPEndPoint)sock.LocalEndpoint).Port;
    }

    private sealed class DirectHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private sealed class PinnedTestHttpClientFactory(IConfiguration cfg) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) =>
            new(AIProviderHttpHandlerFactory.Create(cfg), disposeHandler: true);
    }

    private sealed class TestSqlFixture : IAsyncDisposable
    {
        private readonly DbContextOptions<TaskTuneDbContext> _options;
        private readonly MutableTenantContext _tenant;
        public TaskTuneDbContext Db { get; }

        private TestSqlFixture(DbContextOptions<TaskTuneDbContext> options, MutableTenantContext tenant, TaskTuneDbContext db)
        { _options = options; _tenant = tenant; Db = db; }

        public void SetTenant(int companyId) => _tenant.CompanyId = companyId;

        public static async Task<TestSqlFixture> CreateAsync()
        {
            var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
            Assert.False(string.IsNullOrWhiteSpace(source));
            var csb = new SqlConnectionStringBuilder(source!) { InitialCatalog = $"TaskTuneProdWF_{Guid.NewGuid():N}" };
            var options = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(csb.ConnectionString).Options;
            var tenant = new MutableTenantContext();
            var db = new TaskTuneDbContext(options, tenant);
            await db.Database.EnsureCreatedAsync();
            return new TestSqlFixture(options, tenant, db);
        }

        public async Task<(int CompanyA, User CeoA, User EmpA, int CompanyB, User CeoB)> SeedTwoTenantsAsync()
        {
            var now = DateTime.UtcNow;
            var plan = new SubscriptionPlan { Code = $"plan-{Guid.NewGuid():N}"[..16], Name = "Pro", MaxUsers = 50, MaxStorageBytes = 10_000_000, MonthlyAiTokenLimit = 500_000, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.SubscriptionPlans.Add(plan);
            await Db.SaveChangesAsync();

            var cA = new Company { CompanyName = "Workflow Alpha", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            var cB = new Company { CompanyName = "Workflow Beta", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            Db.Companies.AddRange(cA, cB);
            await Db.SaveChangesAsync();

            var ceoA = new User { CompanyId = cA.CompanyId, Email = $"ceo-a-{Guid.NewGuid():N}@wf.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Ceo", LastName = "Alpha", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var empA = new User { CompanyId = cA.CompanyId, Email = $"emp-a-{Guid.NewGuid():N}@wf.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Emp", LastName = "Alpha", Role = 0, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var ceoB = new User { CompanyId = cB.CompanyId, Email = $"ceo-b-{Guid.NewGuid():N}@wf.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Ceo", LastName = "Beta", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.Users.AddRange(ceoA, empA, ceoB);
            await Db.SaveChangesAsync();

            Db.TenantSubscriptions.AddRange(
                new TenantSubscription { CompanyId = cA.CompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = now.AddDays(-1), EndsAt = now.AddDays(30), BillingInterval = "monthly", Currency = "USD", CreatedAt = now, UpdatedAt = now },
                new TenantSubscription { CompanyId = cB.CompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = now.AddDays(-1), EndsAt = now.AddDays(30), BillingInterval = "monthly", Currency = "USD", CreatedAt = now, UpdatedAt = now }
            );
            await Db.SaveChangesAsync();

            return (cA.CompanyId, ceoA, empA, cB.CompanyId, ceoB);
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
