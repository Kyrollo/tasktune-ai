using System.Data;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Middleware;
using TaskTune.API.Support;
using TaskTune.API.Support.Knowledge;
using TaskTune.Infrastructure.Models;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Adversarial SQL Server authorization, cross-tenant isolation, concurrency race,
/// and proxy-spoofing tests executed against uniquely named disposable databases.
/// </summary>
public sealed class AdversarialAuthorizationSqlTests
{
    private static DbContextOptions<TaskTuneDbContext> CreateDisposableOptions(out string dbName)
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source),
            "TASKTUNE_SQLSERVER_TEST_CONNECTION must be configured.");

        dbName = $"TaskTuneAdvAuthz_{Guid.NewGuid():N}";
        var csb = new SqlConnectionStringBuilder(source!) { InitialCatalog = dbName };
        return new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseSqlServer(csb.ConnectionString)
            .Options;
    }

    [Fact]
    public async Task CrossTenant_AllCoreAndHrResourceFamilies_AreIsolatedBySqlServerQueryFilters()
    {
        var options = CreateDisposableOptions(out _);
        try
        {
            int companyA, companyB;
            int userA, userB;
            int projectB, taskB, collectionB, docB, leaveTypeB, leaveReqB, payrollPeriodB, payslipB, notifB;
            long invoiceB;

            await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                await seed.Database.EnsureCreatedAsync();

                var compA = new Company { CompanyName = "Adv Tenant A", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var compB = new Company { CompanyName = "Adv Tenant B", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.Companies.AddRange(compA, compB);
                await seed.SaveChangesAsync();
                companyA = compA.CompanyId;
                companyB = compB.CompanyId;

                var usrA = CreateUser(compA, "adv-a@tenant-a.test", 4);
                var usrB = CreateUser(compB, "adv-b@tenant-b.test", 4);
                seed.Users.AddRange(usrA, usrB);
                await seed.SaveChangesAsync();
                userA = usrA.UserId;
                userB = usrB.UserId;

                var projB = new Project
                {
                    CompanyId = companyB,
                    ProjectName = "Secret Project B",
                    Description = "Secret",
                    ManagerId = userB,
                    Status = 1,
                    StartDate = DateOnly.FromDateTime(DateTime.UtcNow),
                    EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(30)),
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };
                seed.Projects.Add(projB);
                await seed.SaveChangesAsync();
                projectB = projB.ProjectId;

                var tskB = new TaskTune.Infrastructure.Models.Task
                {
                    ProjectId = projectB,
                    TaskName = "Secret Task B",
                    Description = "Secret",
                    Priority = 1,
                    Status = 1,
                    AssignedTo = userB,
                    CreatedBy = userB,
                    StartDate = DateOnly.FromDateTime(DateTime.UtcNow),
                    DueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(7)),
                    CompletionPercentage = 0,
                    SubmitMethod = "Form",
                    DefinitionOfDone = "Done",
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };
                seed.Tasks.Add(tskB);
                await seed.SaveChangesAsync();
                taskB = tskB.TaskId;

                var colB = new KnowledgeCollection { CompanyId = companyB, Name = "Secret KB B", CreatedByUserId = userB, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.KnowledgeCollections.Add(colB);
                await seed.SaveChangesAsync();
                collectionB = colB.CollectionId;

                var dB = new KnowledgeDocument
                {
                    CompanyId = companyB,
                    CollectionId = collectionB,
                    FileName = "secret-b.pdf",
                    ContentType = "application/pdf",
                    StorageProvider = "local",
                    StorageKey = $"tenant-{companyB}/opaque-{Guid.NewGuid():N}",
                    Sha256Hex = new string('A', 64),
                    SizeBytes = 1024,
                    Status = "Ready",
                    UploadedByUserId = userB,
                    CreatedAt = DateTime.UtcNow
                };
                seed.KnowledgeDocuments.Add(dB);
                await seed.SaveChangesAsync();
                docB = dB.DocumentId;

                var ltB = new LeaveType { CompanyId = companyB, Name = "Annual B", Code = "ANNB", AnnualAllowanceDays = 20m, MaximumConsecutiveDays = 10m, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.LeaveTypes.Add(ltB);
                await seed.SaveChangesAsync();
                leaveTypeB = ltB.LeaveTypeId;

                var lrB = new LeaveRequest
                {
                    CompanyId = companyB,
                    UserId = userB,
                    LeaveTypeId = leaveTypeB,
                    StartDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(1)),
                    EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(2)),
                    RequestedDays = 2m,
                    Reason = "Private leave",
                    Status = "pending",
                    SubmittedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };
                seed.LeaveRequests.Add(lrB);

                var ppB = new PayrollPeriod
                {
                    CompanyId = companyB,
                    PeriodStart = new DateOnly(2026, 12, 1),
                    PeriodEnd = new DateOnly(2026, 12, 31),
                    Status = "draft",
                    CurrencyCode = "USD",
                    CreatedBy = userB,
                    CreatedAt = DateTime.UtcNow
                };
                seed.PayrollPeriods.Add(ppB);
                await seed.SaveChangesAsync();
                leaveReqB = lrB.LeaveRequestId;
                payrollPeriodB = ppB.PayrollPeriodId;

                var psB = new Payslip
                {
                    CompanyId = companyB,
                    PayrollPeriodId = payrollPeriodB,
                    UserId = userB,
                    BaseSalary = 10000m,
                    Allowances = 500m,
                    OtherDeductions = 100m,
                    CurrencyCode = "USD",
                    Status = "draft",
                    CreatedAt = DateTime.UtcNow
                };
                seed.Payslips.Add(psB);

                var invB = new BillingInvoice
                {
                    CompanyId = companyB,
                    InvoiceNumber = "INV-B-001",
                    Status = "Paid",
                    AmountCents = 4900,
                    Currency = "USD",
                    BillingInterval = "monthly",
                    PlanCode = "pro",
                    PeriodStart = DateTime.UtcNow.AddDays(-30),
                    PeriodEnd = DateTime.UtcNow,
                    IssuedAt = DateTime.UtcNow
                };
                seed.BillingInvoices.Add(invB);

                var nB = new Notification
                {
                    UserId = userB,
                    NotificationType = 1,
                    Title = "Private B",
                    Message = "Private B",
                    IsRead = false,
                    SentAt = DateTime.UtcNow
                };
                seed.Notifications.Add(nB);
                await seed.SaveChangesAsync();

                payslipB = psB.PayslipId;
                invoiceB = invB.InvoiceId;
                notifB = nB.NotificationId;

                // Seed a mismatched-tenant KnowledgeCollectionAccess row (attacker attempts cross-tenant grant)
                seed.KnowledgeCollectionAccesses.Add(new KnowledgeCollectionAccess
                {
                    CompanyId = companyA,
                    CollectionId = collectionB,
                    GranteeType = "User",
                    GranteeId = userA,
                    Permission = "Manage",
                    GrantedByUserId = userA,
                    CreatedAt = DateTime.UtcNow
                });
                await seed.SaveChangesAsync();
            }

            await using var tenantACtx = new TaskTuneDbContext(options, new FixedTenantContext(companyA));
            Assert.Null(await tenantACtx.Projects.FirstOrDefaultAsync(x => x.ProjectId == projectB));
            Assert.Null(await tenantACtx.Tasks.FirstOrDefaultAsync(x => x.TaskId == taskB));
            Assert.Null(await tenantACtx.KnowledgeCollections.FirstOrDefaultAsync(x => x.CollectionId == collectionB));
            Assert.Null(await tenantACtx.KnowledgeDocuments.FirstOrDefaultAsync(x => x.DocumentId == docB));
            Assert.Null(await tenantACtx.LeaveRequests.FirstOrDefaultAsync(x => x.LeaveRequestId == leaveReqB));
            Assert.Null(await tenantACtx.PayrollPeriods.FirstOrDefaultAsync(x => x.PayrollPeriodId == payrollPeriodB));
            Assert.Null(await tenantACtx.Payslips.FirstOrDefaultAsync(x => x.PayslipId == payslipB));
            Assert.Null(await tenantACtx.BillingInvoices.FirstOrDefaultAsync(x => x.InvoiceId == invoiceB));
            Assert.Null(await tenantACtx.Notifications.FirstOrDefaultAsync(x => x.NotificationId == notifB));

            var usrAEntity = await tenantACtx.Users.SingleAsync(u => u.UserId == userA);
            var kbAccess = new KnowledgeAccessService(tenantACtx);
            Assert.False(await kbAccess.HasAccessAsync(usrAEntity, collectionB, "Read"));
            Assert.DoesNotContain(collectionB, await kbAccess.GetAccessibleCollectionIdsAsync(usrAEntity));
        }
        finally
        {
            await using var cleanup = new TaskTuneDbContext(options, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    [Fact]
    public async Task SeatCapacity_ConcurrentInvitesForLastSeat_AllowOnlyOneWinnerOnSqlServer()
    {
        var options = CreateDisposableOptions(out _);
        try
        {
            int companyId;
            int actorId;
            await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                await seed.Database.EnsureCreatedAsync();

                var plan = new SubscriptionPlan
                {
                    Code = "seatcap-test",
                    Name = "Seat Cap 2",
                    Description = "Test",
                    MaxUsers = 2,
                    MaxStorageBytes = 1024 * 1024,
                    MonthlyAiTokenLimit = 10000,
                    MonthlyPriceCents = 0,
                    AnnualPriceCents = 0,
                    Currency = "USD",
                    IsActive = true
                };
                seed.SubscriptionPlans.Add(plan);
                await seed.SaveChangesAsync();

                var comp = new Company { CompanyName = "Seat Race Corp", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.Companies.Add(comp);
                await seed.SaveChangesAsync();
                companyId = comp.CompanyId;

                seed.TenantSubscriptions.Add(new TenantSubscription
                {
                    CompanyId = companyId,
                    PlanId = plan.PlanId,
                    Status = "Active",
                    StartsAt = DateTime.UtcNow.AddDays(-1),
                    EndsAt = DateTime.UtcNow.AddDays(30),
                    BillingInterval = "monthly",
                    PriceCents = 0,
                    Currency = "USD",
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                });

                var admin = CreateUser(comp, "admin@seatrace.test", 5);
                seed.Users.Add(admin);
                await seed.SaveChangesAsync();
                actorId = admin.UserId;
            }

            async Task<bool> TryReserveSeatAsync(string email)
            {
                await using var ctx = new TaskTuneDbContext(options, new FixedTenantContext(companyId));
                await using var tx = await ctx.Database.BeginTransactionAsync(IsolationLevel.Serializable);
                var svc = new TenantSeatCapacityService(ctx);
                var check = await svc.CheckAndLockAsync(companyId);
                if (check.Result != TenantSeatCapacityResult.Allowed)
                {
                    await tx.RollbackAsync();
                    return false;
                }

                ctx.Users.Add(new User
                {
                    CompanyId = companyId,
                    Email = email,
                    PasswordHash = "test-hash",
                    FirstName = "Race",
                    LastName = "User",
                    Role = 0,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                });
                await ctx.SaveChangesAsync();
                await tx.CommitAsync();
                return true;
            }

            var results = await Task.WhenAll(
                TryReserveSeatAsync("racer1@seatrace.test"),
                TryReserveSeatAsync("racer2@seatrace.test"));

            Assert.Single(results, r => r);
        }
        finally
        {
            await using var cleanup = new TaskTuneDbContext(options, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    [Fact]
    public async Task UntrustedForwardedHeaders_AreIgnored_WhenProxyIsNotInKnownProxies()
    {
        var options = new ForwardedHeadersOptions
        {
            ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
        };
        // Only 10.0.0.10 is trusted; 203.0.113.50 is an untrusted client.
        options.KnownProxies.Add(System.Net.IPAddress.Parse("10.0.0.10"));

        var builder = new ApplicationBuilder(new EmptyServiceProvider());
        builder.UseForwardedHeaders(options);
        string? observedIp = null;
        string? observedScheme = null;
        builder.Run(ctx =>
        {
            observedIp = ctx.Connection.RemoteIpAddress?.ToString();
            observedScheme = ctx.Request.Scheme;
            return Task.CompletedTask;
        });

        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("203.0.113.50");
        context.Request.Scheme = "http";
        context.Request.Headers["X-Forwarded-For"] = "127.0.0.1";
        context.Request.Headers["X-Forwarded-Proto"] = "https";

        await builder.Build().Invoke(context);

        Assert.Equal("203.0.113.50", observedIp);
        Assert.Equal("http", observedScheme);
    }

    private static User CreateUser(Company company, string email, byte role) => new()
    {
        Company = company,
        CompanyId = company.CompanyId,
        Email = email,
        PasswordHash = "integration-test-only-hash",
        FirstName = "Adv",
        LastName = "User",
        Role = role,
        IsActive = true,
        CreatedAt = DateTime.UtcNow,
        UpdatedAt = DateTime.UtcNow
    };

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class EmptyServiceProvider : IServiceProvider
    {
        public object? GetService(Type serviceType) =>
            serviceType == typeof(Microsoft.Extensions.Logging.ILoggerFactory)
                ? Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance
                : null;
    }
}
