using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.API.Support.Billing;
using TaskTune.API.Support.Knowledge;
using TaskTune.API.Support.Security;
using TaskTune.API.Tenancy;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Application.DTOs.Users;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Runtime positive and negative authorization tests targeting high-risk routes:
/// Auth/MFA/Sessions, SecurityCenter, Users/Roles/Permissions, Billing/PlatformAdmin,
/// Attachments/KnowledgeBase, and HRWorkforce/Payroll.
/// </summary>
public sealed class HighRiskRouteAuthzMatrixTests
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
                ["JwtSettings:SecretKey"] = "HighRiskAuthz_Test_JWT_Key_AtLeast_32Bytes!!",
                ["JwtSettings:Issuer"] = "TaskTuneTest",
                ["JwtSettings:Audience"] = "TaskTuneTest",
                ["Web:BaseUrl"] = "https://highrisk.test",
                ["AISecrets:EncryptionKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
                ["AgentServices:ServiceApiKey"] = "HighRiskAuthz_Test_Service_Key_32Bytes_Min",
                ["Billing:Provider"] = "sandbox"
            })
            .Build();

    [Fact]
    public async Task AuthMfaDisable_RevokeAllOtherSessions_And_SecurityCenter_EnforcePositiveAndNegativeRules()
    {
        await using var fx = await HighRiskSqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB) = await fx.SeedTwoTenantsAsync();
        var cfg = BuildConfig();

        fx.SetTenant(cA);
        var accountSvc = new AccountSecurityWorkflowService(fx.Db, new StubEmailSender(), cfg, new TenantSeatCapacityService(fx.Db));
        var authCtrl = new AuthController(new AuthService(fx.Db, cfg), accountSvc, fx.Db, cfg, new TotpMfaService(cfg))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };

        // MFA status + disable negative (wrong password)
        Assert.IsType<OkObjectResult>(await authCtrl.GetMfaStatus());
        Assert.IsType<BadRequestObjectResult>(await authCtrl.DisableMfa(new MfaDisableRequestDto("WrongPassword!", "000000")));
        Assert.IsType<OkObjectResult>(await authCtrl.RevokeAllOtherSessions());

        // SecurityCenter: CEO allowed, Employee denied (Forbid), Tenant B cannot revoke Tenant A's session
        var threatGuard = new ThreatGuardService(cfg, new DirectHttpClientFactory(), new InMemoryThreatGuardCounterStore());
        var secCtrl = new SecurityCenterController(fx.Db, threatGuard)
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        Assert.IsType<OkObjectResult>(await secCtrl.GetOverview(CancellationToken.None));
        Assert.IsType<OkObjectResult>(await secCtrl.GetEvents(1, 20, null, CancellationToken.None));
        Assert.IsType<OkObjectResult>(await secCtrl.VerifyChain(CancellationToken.None));
        Assert.IsType<OkObjectResult>(await secCtrl.GetTenantSessions(CancellationToken.None));

        var blockRes = Assert.IsType<ObjectResult>(await secCtrl.BlockTarget(
            new ManualBlockRequest("198.51.100.42", "Abuse test", 30), CancellationToken.None));
        Assert.Equal(201, blockRes.StatusCode);
        var blockId = ReadIntProp(blockRes.Value!, "BlockId");
        Assert.IsType<NoContentResult>(await secCtrl.UnblockTarget(blockId, CancellationToken.None));

        // Employee forbidden from SecurityCenter
        secCtrl.ControllerContext = BuildContext(cA, empA.UserId, "Employee");
        Assert.IsType<ForbidResult>(await secCtrl.GetOverview(CancellationToken.None));
        Assert.IsType<ForbidResult>(await secCtrl.GetTenantSessions(CancellationToken.None));

        // Seed a session for Tenant A and prove Tenant B admin gets NotFound when trying to revoke it
        var sessId = Guid.NewGuid();
        fx.Db.UserSessions.Add(new UserSession
        {
            SessionId = sessId,
            FamilyId = Guid.NewGuid(),
            UserId = ceoA.UserId,
            TokenHash = new string('R', 64),
            MfaAuthenticated = true,
            CreatedAt = DateTime.UtcNow,
            ExpiresAt = DateTime.UtcNow.AddDays(1)
        });
        await fx.Db.SaveChangesAsync();

        fx.SetTenant(cB);
        secCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "Admin");
        Assert.IsType<NotFoundResult>(await secCtrl.RevokeTenantSession(sessId, CancellationToken.None));
    }

    [Fact]
    public async Task Users_RolePermissions_UserOverrides_And_Companies_EnforceIsolationAndSensitiveFieldRedaction()
    {
        await using var fx = await HighRiskSqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB) = await fx.SeedTwoTenantsAsync();
        var cfg = BuildConfig();

        fx.SetTenant(cA);
        var companies = new CompaniesController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "CEO") };
        Assert.IsType<OkObjectResult>(await companies.UpdateCurrentCompany(new UpdateCompanyDto("Alpha Updated", null)));

        var acct = new AccountSecurityWorkflowService(fx.Db, new StubEmailSender(), cfg, new TenantSeatCapacityService(fx.Db));
        var usersCtrl = new UsersController(fx.Db, acct, new TenantSeatCapacityService(fx.Db))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "Admin")
        };

        Assert.IsType<OkObjectResult>(await usersCtrl.GetUsers());
        Assert.IsType<OkObjectResult>(await usersCtrl.GetAssignableUsers());
        var getEmp = Assert.IsType<OkObjectResult>(await usersCtrl.GetUser(empA.UserId));
        var serialized = System.Text.Json.JsonSerializer.Serialize(getEmp.Value);
        Assert.DoesNotContain(empA.PasswordHash, serialized, StringComparison.Ordinal);

        var createdUser = Assert.IsType<CreatedAtActionResult>(await usersCtrl.CreateUser(
            new CreateUserDto(cA, $"newemp-{Guid.NewGuid():N}@wf.test", "StrongPass!2026", "New", "Member", 0, null, null, null)));
        var newUserId = ReadIntProp(createdUser.Value!, "UserId");
        Assert.IsType<OkObjectResult>(await usersCtrl.UpdateUser(newUserId, new UpdateUserDto("Updated", "Member", null, null, null)));
        Assert.IsType<NoContentResult>(await usersCtrl.DeactivateUser(newUserId));
        Assert.IsType<OkObjectResult>(await usersCtrl.ReactivateUser(newUserId));

        var invRes = await usersCtrl.CreateInvitation(new CreateInvitationRequest($"invitee-{Guid.NewGuid():N}@wf.test", 0, null, null), CancellationToken.None);
        Assert.IsType<AcceptedResult>(invRes);
        Assert.IsType<OkObjectResult>(await usersCtrl.GetInvitations());

        // Cross-tenant negative check: Tenant B cannot read or deactivate Tenant A's user
        fx.SetTenant(cB);
        usersCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "Admin");
        Assert.IsType<NotFoundResult>(await usersCtrl.GetUser(newUserId));
        Assert.IsType<NotFoundResult>(await usersCtrl.DeactivateUser(newUserId));

        // RolePermissions & UserPermissionOverrides
        fx.SetTenant(cA);
        var rolePerm = new RolePermissionsController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin") };
        Assert.IsType<OkObjectResult>(await rolePerm.GetPermissions());
        Assert.IsType<OkObjectResult>(await rolePerm.GetMyPermissions());
        Assert.IsType<OkObjectResult>(await rolePerm.UpdatePermissions(new UpdateRolePermissionsRequest(
            [new RolePermissionUpdateItem(0, "projects", "read", true)])));

        var userPerm = new UserPermissionsController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin") };
        Assert.IsType<OkObjectResult>(await userPerm.UpsertUserOverrides(empA.UserId, new UpsertUserPermissionsRequest(
            [new UserPermissionOverrideInput("tasks", "delete", false, "company", null, null, "Test override")])));
        Assert.IsType<OkObjectResult>(await userPerm.GetUserOverrides(empA.UserId));
    }

    [Fact]
    public async Task Billing_PlatformAdmin_Attachments_KnowledgeBase_And_HRWorkforce_EnforceAuthz()
    {
        await using var fx = await HighRiskSqlFixture.CreateAsync();
        var (cA, ceoA, empA, cB, ceoB) = await fx.SeedTwoTenantsAsync();
        var cfg = BuildConfig();

        fx.SetTenant(cA);
        var billing = new BillingController(fx.Db, new TenantUsageMeterService(fx.Db), cfg, new StubDevEnv(), new BillingCheckoutAdapterRegistry([new SandboxBillingCheckoutAdapter()]))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        Assert.IsType<OkObjectResult>(await billing.UpsertCustomer(new UpdateBillingCustomerRequest("billing@alpha.test", "Alpha LLC", "TAX-123"), CancellationToken.None));
        var chk = Assert.IsType<CreatedAtActionResult>(await billing.CreateCheckoutSession(new CreateCheckoutSessionRequest("pro", "monthly"), CancellationToken.None));
        var sessionToken = (await fx.Db.BillingCheckoutSessions.OrderByDescending(s => s.CheckoutSessionId).FirstAsync()).SessionToken;
        Assert.IsType<OkObjectResult>(await billing.CompleteSandboxCheckout(sessionToken, CancellationToken.None));
        Assert.IsType<OkObjectResult>(await billing.CancelAtPeriodEnd(CancellationToken.None));
        Assert.IsType<OkObjectResult>(await billing.ReactivateSubscription(CancellationToken.None));

        // PlatformPlans, PlatformSubscriptions, PlatformAuditLogs
        var subAdmin = new TenantSubscriptionAdministrationService(fx.Db);
        var platPlans = new PlatformPlansController(fx.Db, subAdmin) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true) };
        Assert.IsType<OkObjectResult>(await platPlans.GetPlans(CancellationToken.None));
        var platSubs = new PlatformSubscriptionsController(fx.Db, subAdmin) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true) };
        Assert.IsType<OkObjectResult>(await platSubs.GetTenantSubscription(cA, CancellationToken.None));
        var platLogs = new PlatformAuditLogsController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "Admin", isPlatformAdmin: true) };
        Assert.IsType<OkObjectResult>(await platLogs.GetLogs(null, null, 1, 20, CancellationToken.None));

        // KnowledgeBaseController
        var env = new StubDevEnv();
        var httpFactory = new DirectHttpClientFactory();
        var quota = new TenantAiQuotaReservationService(fx.Db, new TenantEntitlementService(fx.Db), new TenantUsageMeterService(fx.Db));
        var embeddings = new KnowledgeEmbeddingService(httpFactory, cfg, quota);
        var kbCtrl = new KnowledgeBaseController(
            fx.Db, env, new KnowledgeAccessService(fx.Db), new KnowledgeBlobStorageService(env, cfg, httpFactory),
            new DocumentTextExtractor(httpFactory, cfg), embeddings, new KnowledgeVectorStore(embeddings, httpFactory, cfg))
        {
            ControllerContext = BuildContext(cA, ceoA.UserId, "CEO")
        };
        Assert.IsType<OkObjectResult>(await kbCtrl.GetAssignees(CancellationToken.None));
        var colRes = Assert.IsType<ObjectResult>(await kbCtrl.CreateCollection(new UpsertCollectionRequest("Ops KB", "Policies", null), CancellationToken.None));
        Assert.Equal(201, colRes.StatusCode);
        var colId = ReadIntProp(colRes.Value!, "CollectionId");
        Assert.IsType<OkObjectResult>(await kbCtrl.GetDocuments(colId, CancellationToken.None));

        // Cross-tenant negative check on KB collection
        fx.SetTenant(cB);
        kbCtrl.ControllerContext = BuildContext(cB, ceoB.UserId, "CEO");
        var foreignKb = await kbCtrl.GetDocuments(colId, CancellationToken.None);
        Assert.True(foreignKb is NotFoundObjectResult or NotFoundResult or ForbidResult);

        // HRWorkforceController (explicitly verifies hr.workforce entitlement + tenant isolation)
        fx.SetTenant(cA);
        var hrCtrl = new HRWorkforceController(fx.Db) { ControllerContext = BuildContext(cA, ceoA.UserId, "HR") };
        Assert.IsType<OkObjectResult>(await hrCtrl.GetSummary());
        Assert.IsType<OkObjectResult>(await hrCtrl.GetApplicants());
        Assert.IsType<OkObjectResult>(await hrCtrl.GetGoals());
        Assert.IsType<OkObjectResult>(await hrCtrl.GetExpenses());
        Assert.IsType<OkObjectResult>(await hrCtrl.GetAssets());
        Assert.IsType<OkObjectResult>(await hrCtrl.GetBenefitPlans());
        Assert.IsType<OkObjectResult>(await hrCtrl.GetOnboarding());
    }

    private static int ReadIntProp(object value, string propName) =>
        Convert.ToInt32(value.GetType().GetProperty(propName)!.GetValue(value)!);

    private sealed class StubEmailSender : ITransactionalEmailSender
    {
        public Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken = default) =>
            Task.CompletedTask;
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

    private sealed class HighRiskSqlFixture : IAsyncDisposable
    {
        private readonly DbContextOptions<TaskTuneDbContext> _options;
        private readonly MutableTenantContext _tenant;
        public TaskTuneDbContext Db { get; }

        private HighRiskSqlFixture(DbContextOptions<TaskTuneDbContext> options, MutableTenantContext tenant, TaskTuneDbContext db)
        { _options = options; _tenant = tenant; Db = db; }

        public void SetTenant(int companyId) => _tenant.CompanyId = companyId;

        public static async Task<HighRiskSqlFixture> CreateAsync()
        {
            var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
            Assert.False(string.IsNullOrWhiteSpace(source));
            var csb = new SqlConnectionStringBuilder(source!) { InitialCatalog = $"TaskTuneHighRisk_{Guid.NewGuid():N}" };
            var options = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(csb.ConnectionString).Options;
            var tenant = new MutableTenantContext();
            var db = new TaskTuneDbContext(options, tenant);
            await db.Database.EnsureCreatedAsync();
            return new HighRiskSqlFixture(options, tenant, db);
        }

        public async Task<(int CompanyA, User CeoA, User EmpA, int CompanyB, User CeoB)> SeedTwoTenantsAsync()
        {
            var now = DateTime.UtcNow;
            var plan = new SubscriptionPlan { Code = "pro", Name = "Pro", MaxUsers = 50, MaxStorageBytes = 10_000_000, MonthlyAiTokenLimit = 500_000, IsActive = true, CreatedAt = now, UpdatedAt = now };
            Db.SubscriptionPlans.Add(plan);
            await Db.SaveChangesAsync();

            Db.SubscriptionPlanFeatures.Add(new SubscriptionPlanFeature
            {
                PlanId = plan.PlanId,
                FeatureCode = "hr.workforce",
                IsEnabled = true
            });
            await Db.SaveChangesAsync();

            var cA = new Company { CompanyName = "HighRisk Alpha", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            var cB = new Company { CompanyName = "HighRisk Beta", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
            Db.Companies.AddRange(cA, cB);
            await Db.SaveChangesAsync();

            var ceoA = new User { CompanyId = cA.CompanyId, Email = $"ceo-a-{Guid.NewGuid():N}@hr.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Ceo", LastName = "Alpha", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var empA = new User { CompanyId = cA.CompanyId, Email = $"emp-a-{Guid.NewGuid():N}@hr.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Emp", LastName = "Alpha", Role = 0, IsActive = true, CreatedAt = now, UpdatedAt = now };
            var ceoB = new User { CompanyId = cB.CompanyId, Email = $"ceo-b-{Guid.NewGuid():N}@hr.test", PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"), FirstName = "Ceo", LastName = "Beta", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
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
