using System.IO.Compression;
using System.Diagnostics;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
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
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;
using Xunit.Abstractions;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

public sealed class Wave2SaaSAndSecurityTests
{
    private readonly ITestOutputHelper _output;

    public Wave2SaaSAndSecurityTests(ITestOutputHelper output) => _output = output;

    [Fact]
    public async Task AiQuotaReservationService_EnforcesLimit_SettlesAndReleasesCorrectly()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(10));

        var now = DateTime.UtcNow;
        var company = new Company { CompanyId = 10, CompanyName = "Quota Corp", Status = "Active", SettingsJson = "{}", CreatedAt = now, UpdatedAt = now };
        var user = new User { UserId = 100, CompanyId = 10, Email = "q@quota.test", PasswordHash = "x", FirstName = "Q", LastName = "User", FullName = "Q User", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var plan = new SubscriptionPlan { PlanId = 1, Code = "starter", Name = "Starter", IsActive = true, MonthlyAiTokenLimit = 3000, MonthlyPriceCents = 4900, AnnualPriceCents = 49000, Currency = "USD", CreatedAt = now, UpdatedAt = now };
        db.Companies.Add(company);
        db.Users.Add(user);
        db.SubscriptionPlans.Add(plan);
        db.SubscriptionPlanFeatures.Add(new SubscriptionPlanFeature { PlanId = 1, FeatureCode = "ai.chat", IsEnabled = true });
        db.TenantSubscriptions.Add(new TenantSubscription { SubscriptionId = 1, CompanyId = 10, PlanId = 1, Status = "Active", StartsAt = now.AddDays(-1), CreatedAt = now, UpdatedAt = now });
        await db.SaveChangesAsync();

        var service = new TenantAiQuotaReservationService(db, new TenantEntitlementService(db), new TenantUsageMeterService(db));

        // 1st reservation takes 2000 of 3000 -> succeeds
        var r1 = await service.TryReserveAsync(10, 100, "chat_assistant", "ai.chat", 2000);
        Assert.Equal(AiQuotaReservationStatus.Reserved, r1.Status);
        Assert.NotNull(r1.ReservationId);

        // Concurrent 2nd reservation asking 1500 -> exceeds 3000 -> denied
        var r2 = await service.TryReserveAsync(10, 100, "chat_assistant", "ai.chat", 1500);
        Assert.Equal(AiQuotaReservationStatus.QuotaExceeded, r2.Status);

        // Settle r1 with 500 actual tokens -> 2500 left
        await service.SettleAsync(r1.ReservationId!.Value, 10, 100, "chat_assistant", "groq", "llama", 200, 300, 500, 120);

        // Reserve 1500 again -> succeeds now that settled usage is 500
        var r3 = await service.TryReserveAsync(10, 100, "chat_assistant", "ai.chat", 1500);
        Assert.Equal(AiQuotaReservationStatus.Reserved, r3.Status);

        // Release on upstream failure -> does not add UsageEvents tokens
        await service.ReleaseAsync(r3.ReservationId!.Value, 10, 100, "chat_assistant", "groq", "llama", 50, "upstream_502");
        var totalUsed = await db.TenantUsageEvents.SumAsync(e => e.Quantity);
        Assert.Equal(500, totalUsed);

        // Kill switch blocks AI
        company.AiSuspended = true;
        company.AiSuspensionReason = "Abuse investigation";
        await db.SaveChangesAsync();
        var denied = await service.TryReserveAsync(10, 100, "chat_assistant", "ai.chat", 500);
        Assert.Equal(AiQuotaReservationStatus.AiSuspended, denied.Status);
    }

    [Fact]
    public async Task BillingCheckoutAndWebhook_ValidateHmac_UpgradePlan_AndCreateInvoice()
    {
        const string webhookSecret = "unit-test-webhook-secret-32-chars!";
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(20));

        var now = DateTime.UtcNow;
        var company = new Company { CompanyId = 20, CompanyName = "Billing Co", Status = "Active", SettingsJson = "{}", CreatedAt = now, UpdatedAt = now };
        var starter = new SubscriptionPlan { PlanId = 1, Code = "starter", Name = "Starter", IsActive = true, MaxUsers = 15, MonthlyPriceCents = 4900, AnnualPriceCents = 49000, Currency = "USD", CreatedAt = now, UpdatedAt = now };
        var growth = new SubscriptionPlan { PlanId = 2, Code = "growth", Name = "Growth", IsActive = true, MaxUsers = 75, MonthlyPriceCents = 19900, AnnualPriceCents = 199000, Currency = "USD", CreatedAt = now, UpdatedAt = now };
        db.Companies.Add(company);
        db.SubscriptionPlans.AddRange(starter, growth);
        db.TenantSubscriptions.Add(new TenantSubscription { SubscriptionId = 1, CompanyId = 20, PlanId = 1, Status = "Trial", StartsAt = now, EndsAt = now.AddDays(14), CreatedAt = now, UpdatedAt = now });
        await db.SaveChangesAsync();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Billing:Provider"] = "sandbox",
                ["Billing:WebhookSecret"] = webhookSecret
            })
            .Build();

        var billingController = new BillingController(db, new TenantUsageMeterService(db), config, new FakeHostEnvironment())
        {
            ControllerContext = BuildControllerContext(userId: 5, companyId: 20, role: "CEO")
        };

        var sessionRes = Assert.IsType<CreatedAtActionResult>(
            await billingController.CreateCheckoutSession(new CreateCheckoutSessionRequest("growth", "annual"), CancellationToken.None));
        var sessionToken = sessionRes.Value!.GetType().GetProperty("SessionToken")!.GetValue(sessionRes.Value)!.ToString()!;

        // Bad webhook signature must be rejected
        var payloadJson = JsonSerializer.Serialize(new BillingWebhookPayload("evt_1", "checkout.session.completed", "sandbox", 20, sessionToken));
        var webhookControllerInvalid = new BillingWebhooksController(db, config, new FakeHostEnvironment())
        {
            ControllerContext = BuildWebhookContext(payloadJson, "deadbeef")
        };
        Assert.IsType<UnauthorizedObjectResult>(await webhookControllerInvalid.ReceiveWebhook(CancellationToken.None));

        // Valid HMAC signature upgrades tenant and mints invoice idempotently
        var validSig = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(webhookSecret), Encoding.UTF8.GetBytes(payloadJson)));
        var webhookControllerValid = new BillingWebhooksController(db, config, new FakeHostEnvironment())
        {
            ControllerContext = BuildWebhookContext(payloadJson, validSig)
        };
        Assert.IsType<OkObjectResult>(await webhookControllerValid.ReceiveWebhook(CancellationToken.None));

        var updatedSub = await db.TenantSubscriptions.SingleAsync(s => s.CompanyId == 20);
        Assert.Equal(2, updatedSub.PlanId);
        Assert.Equal("Active", updatedSub.Status);
        Assert.Equal("annual", updatedSub.BillingInterval);
        Assert.Equal(199000, updatedSub.PriceCents);
        Assert.Single(await db.BillingInvoices.ToListAsync());

        // Replay of identical webhook event must deduplicate without creating second invoice
        var webhookReplay = new BillingWebhooksController(db, config, new FakeHostEnvironment())
        {
            ControllerContext = BuildWebhookContext(payloadJson, validSig)
        };
        Assert.IsType<OkObjectResult>(await webhookReplay.ReceiveWebhook(CancellationToken.None));
        Assert.Single(await db.BillingInvoices.ToListAsync());
    }

    [Fact]
    public async Task ProductionBilling_FailsClosedWhenProviderIsMissingOrSandbox()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(20));
        var now = DateTime.UtcNow;
        db.Companies.Add(new Company { CompanyId = 20, CompanyName = "Billing Co", Status = "Active", SettingsJson = "{}", CreatedAt = now, UpdatedAt = now });
        db.SubscriptionPlans.Add(new SubscriptionPlan { PlanId = 1, Code = "growth", Name = "Growth", IsActive = true, MonthlyPriceCents = 1000, AnnualPriceCents = 10000, Currency = "USD", CreatedAt = now, UpdatedAt = now });
        await db.SaveChangesAsync();

        var env = new FakeHostEnvironment { EnvironmentName = "Production" };
        foreach (var provider in new string?[] { null, "sandbox" })
        {
            var settings = new Dictionary<string, string?>();
            if (provider != null) settings["Billing:Provider"] = provider;
            var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
            var controller = new BillingController(db, new TenantUsageMeterService(db), config, env)
            {
                ControllerContext = BuildControllerContext(userId: 5, companyId: 20, role: "CEO")
            };

            var result = Assert.IsType<ObjectResult>(await controller.CreateCheckoutSession(
                new CreateCheckoutSessionRequest("growth"), CancellationToken.None));
            Assert.Equal(StatusCodes.Status503ServiceUnavailable, result.StatusCode);
        }

        Assert.Empty(await db.BillingCheckoutSessions.ToListAsync());
    }

    [Fact]
    public async Task ProductionBilling_RejectsDirectSandboxSubscriptionActivation()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(20));
        var now = DateTime.UtcNow;
        db.Companies.Add(new Company { CompanyId = 20, CompanyName = "Billing Co", Status = "Active", SettingsJson = "{}", CreatedAt = now, UpdatedAt = now });
        db.SubscriptionPlans.Add(new SubscriptionPlan { PlanId = 1, Code = "growth", Name = "Growth", IsActive = true, MonthlyPriceCents = 1000, AnnualPriceCents = 10000, Currency = "USD", CreatedAt = now, UpdatedAt = now });
        db.BillingCheckoutSessions.Add(new BillingCheckoutSession
        {
            CompanyId = 20, RequestedByUserId = 5, PlanId = 1, BillingInterval = "monthly", Provider = "sandbox",
            SessionToken = "sandbox-test-token", ExternalSessionId = "sandbox_sess_test", Status = "Pending",
            AmountCents = 1000, Currency = "USD", CheckoutUrl = "/admin/billing", CreatedAt = now, ExpiresAt = now.AddHours(1)
        });
        await db.SaveChangesAsync();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Billing:Provider"] = "sandbox" })
            .Build();
        var controller = new BillingController(db, new TenantUsageMeterService(db), config,
            new FakeHostEnvironment { EnvironmentName = "Production" })
        {
            ControllerContext = BuildControllerContext(userId: 5, companyId: 20, role: "CEO")
        };

        var result = Assert.IsType<ObjectResult>(await controller.CompleteSandboxCheckout("sandbox-test-token", CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        Assert.Equal("Pending", (await db.BillingCheckoutSessions.SingleAsync()).Status);
        Assert.Empty(await db.TenantSubscriptions.ToListAsync());
    }

    [Fact]
    public async Task OnboardingController_CreatesTenantWorkspaceAndTrialSession()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));

        var now = DateTime.UtcNow;
        db.SubscriptionPlans.Add(new SubscriptionPlan
        {
            PlanId = 1,
            Code = "starter",
            Name = "Starter",
            IsActive = true,
            MonthlyPriceCents = 4900,
            AnnualPriceCents = 49000,
            Currency = "USD",
            CreatedAt = now,
            UpdatedAt = now
        });
        await db.SaveChangesAsync();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:SecretKey"] = "unit-test-signing-key-with-more-than-32-bytes!",
                ["JwtSettings:Issuer"] = "TaskTuneAPI",
                ["JwtSettings:Audience"] = "TaskTuneFrontend",
                ["JwtSettings:AccessTokenExpirationMinutes"] = "60",
                ["JwtSettings:RefreshTokenExpirationDays"] = "7"
            })
            .Build();

        var controller = new OnboardingController(db, new AuthService(db, config))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        var result = Assert.IsType<ObjectResult>(await controller.CreateWorkspace(
            new CreateWorkspaceRequest("Nova Labs", "Lina", "Haddad", "Lina.Haddad@NovaLabs.io", "SuperSecure!123", "SuperSecure!123", "starter", "Platform Engineering"),
            CancellationToken.None));

        Assert.Equal(StatusCodes.Status201Created, result.StatusCode);
        var createdUser = await db.Users.IgnoreQueryFilters().SingleAsync();
        Assert.Equal("lina.haddad@novalabs.io", createdUser.Email);
        Assert.True(BCrypt.Net.BCrypt.Verify("SuperSecure!123", createdUser.PasswordHash));
        Assert.Single(await db.TenantOnboardingStates.IgnoreQueryFilters().ToListAsync());
        Assert.Single(await db.UserSessions.IgnoreQueryFilters().ToListAsync());
    }

    [Fact]
    public async Task TenantExport_ProducesZipWithoutSecrets_AndAuditCsvEscapesFormulas()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(30));

        var now = DateTime.UtcNow;
        db.Companies.Add(new Company
        {
            CompanyId = 30,
            CompanyName = "Export Corp",
            Status = "Active",
            SettingsJson = """{"theme":"dark","aiConfig":{"agents":{"chat_assistant":{"apiKey":"enc:v2:k1:secret"}}}}""",
            CreatedAt = now,
            UpdatedAt = now
        });
        var owner = new User
        {
            UserId = 7,
            CompanyId = 30,
            Email = "owner@export.test",
            PasswordHash = "$2a$11$secretbcrypt",
            FirstName = "O",
            LastName = "Wner",
            FullName = "O Wner",
            Role = 4,
            IsActive = true,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.Users.Add(owner);
        db.AuditLogs.Add(new AuditLog
        {
            LogId = 1,
            UserId = 7,
            Action = "=CMD|'/C calc'!A0",
            ResourceType = "Task",
            ResourceId = 1,
            Timestamp = now
        });
        await db.SaveChangesAsync();

        var exportCtrl = new TenantExportController(db)
        {
            ControllerContext = BuildControllerContext(userId: 7, companyId: 30, role: "CEO")
        };
        var zipResult = Assert.IsType<FileContentResult>(await exportCtrl.DownloadExport(CancellationToken.None));
        Assert.Equal("application/zip", zipResult.ContentType);

        using var ms = new MemoryStream(zipResult.FileContents);
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);
        var companyJson = new StreamReader(zip.GetEntry("company.json")!.Open()).ReadToEnd();
        var usersJson = new StreamReader(zip.GetEntry("users.json")!.Open()).ReadToEnd();
        Assert.DoesNotContain("enc:v2:", companyJson);
        Assert.DoesNotContain("$2a$11$secretbcrypt", usersJson);
        Assert.Single(await db.TenantDataExportRequests.ToListAsync());

        var auditCtrl = new AuditLogsController(db)
        {
            ControllerContext = BuildControllerContext(userId: 7, companyId: 30, role: "Admin")
        };
        var csvResult = Assert.IsType<FileContentResult>(await auditCtrl.Export(null, null));
        var csvText = Encoding.UTF8.GetString(csvResult.FileContents);
        Assert.Contains("\"'=CMD|'/C calc'!A0\"", csvText);
    }

    [Fact]
    public async Task TaskDependencies_RejectsCyclesWithConflict()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(1));
        var now = DateTime.UtcNow;
        var company = new Company { CompanyId = 1, CompanyName = "Cycle Co", Status = "Active", SettingsJson = "{}", CreatedAt = now, UpdatedAt = now };
        var mgr = new User { UserId = 1, CompanyId = 1, Email = "m@cycle.test", PasswordHash = "x", FirstName = "M", LastName = "G", FullName = "M G", Role = 2, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var proj = new Project { ProjectId = 1, CompanyId = 1, ProjectName = "P", ManagerId = 1, StartDate = new DateOnly(2026, 1, 1), EndDate = new DateOnly(2026, 12, 31), Status = 1, CreatedAt = now, UpdatedAt = now };
        var t1 = new Infrastructure.Models.Task { TaskId = 1, ProjectId = 1, TaskName = "T1", AssignedTo = 1, CreatedBy = 1, StartDate = new DateOnly(2026, 1, 1), DueDate = new DateOnly(2026, 2, 1), CreatedAt = now, UpdatedAt = now };
        var t2 = new Infrastructure.Models.Task { TaskId = 2, ProjectId = 1, TaskName = "T2", AssignedTo = 1, CreatedBy = 1, StartDate = new DateOnly(2026, 1, 1), DueDate = new DateOnly(2026, 2, 1), CreatedAt = now, UpdatedAt = now };
        db.Companies.Add(company);
        db.Users.Add(mgr);
        db.Projects.Add(proj);
        db.Tasks.AddRange(t1, t2);
        await db.SaveChangesAsync();

        var ctrl = new TaskDependenciesController(db, new TaskService(db))
        {
            ControllerContext = BuildControllerContext(userId: 1, companyId: 1, role: "Manager")
        };

        Assert.IsType<CreatedAtActionResult>(await ctrl.AddDependency(2, new AddTaskDependencyRequest(1), CancellationToken.None));
        Assert.IsType<ConflictObjectResult>(await ctrl.AddDependency(1, new AddTaskDependencyRequest(2), CancellationToken.None));
    }

    [Fact]
    public async Task SqlServer_AppliesOrderedMigrationsTwiceIdempotently_AndEnforcesQuotaSerializability()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source),
            "TASKTUNE_SQLSERVER_TEST_CONNECTION must be configured by the SQL Server CI/local runner.");

        var scriptDbDir = LocateScriptDatabaseDirectory();
        var setupSqlPath = Path.Combine(scriptDbDir, "setup_database.sql");
        var migrationsDir = Path.Combine(scriptDbDir, "Migrations");
        var dbName = $"TaskTuneMigTest_{Guid.NewGuid():N}";

        var masterBuilder = new SqlConnectionStringBuilder(source!) { InitialCatalog = "master" };
        var testBuilder = new SqlConnectionStringBuilder(source!) { InitialCatalog = dbName };

        await using (var masterConn = new SqlConnection(masterBuilder.ConnectionString))
        {
            await masterConn.OpenAsync();
            await using var createCmd = new SqlCommand($"CREATE DATABASE [{dbName}];", masterConn);
            await createCmd.ExecuteNonQueryAsync();
        }

        try
        {
            var rawSetup = await File.ReadAllTextAsync(setupSqlPath);
            var markerIdx = rawSetup.IndexOf("CREATE TABLE [dbo].[Companies]", StringComparison.OrdinalIgnoreCase);
            Assert.True(markerIdx >= 0, "Could not locate base table DDL marker in setup_database.sql");
            var tablesOnlySetup = rawSetup[markerIdx..];

            var migrationFiles = Directory.GetFiles(migrationsDir, "*.sql").OrderBy(Path.GetFileName).ToArray();
            Assert.Contains(migrationFiles, f => f.EndsWith("20261128_009_schema_reconciliation_and_platform_audit.sql"));
            Assert.Contains(migrationFiles, f => f.EndsWith("20261128_010_ai_quotas_billing_onboarding.sql"));

            await using (var dbConn = new SqlConnection(testBuilder.ConnectionString))
            {
                await dbConn.OpenAsync();
                await ExecuteGoBatchesAsync(dbConn, tablesOnlySetup);

                var failureRecoveryVerified = false;
                for (var pass = 0; pass < 2; pass++)
                {
                    foreach (var file in migrationFiles)
                    {
                        var sql = await File.ReadAllTextAsync(file);
                        if (pass == 0 && file.EndsWith("20261130_022_privileged_session_mfa_assurance.sql", StringComparison.OrdinalIgnoreCase))
                        {
                            await ExecuteGoBatchesAsync(dbConn, """
                                CREATE TRIGGER dbo.FailMfaMigrationTracking
                                ON dbo.SchemaMigrations AFTER INSERT
                                AS
                                BEGIN
                                    THROW 51099, 'Injected migration tracking failure for recovery rehearsal.', 1;
                                END
                                """);

                            await Assert.ThrowsAsync<SqlException>(() => ExecuteGoBatchesAsync(dbConn, sql));
                            await using (var partialState = new SqlCommand("""
                                SELECT
                                    COL_LENGTH(N'dbo.UserSessions', N'MfaAuthenticated'),
                                    (SELECT COUNT(*) FROM dbo.SchemaMigrations WHERE MigrationName = N'20261130_022_privileged_session_mfa_assurance.sql');
                                """, dbConn))
                            await using (var partialReader = await partialState.ExecuteReaderAsync())
                            {
                                Assert.True(await partialReader.ReadAsync());
                                Assert.NotNull(partialReader.GetValue(0));
                                Assert.Equal(0, partialReader.GetInt32(1));
                            }

                            await ExecuteGoBatchesAsync(dbConn, "DROP TRIGGER dbo.FailMfaMigrationTracking;");
                            failureRecoveryVerified = true;
                        }
                        await ExecuteGoBatchesAsync(dbConn, sql);
                    }
                }
                Assert.True(failureRecoveryVerified, "Expected migration 022 failure-injection and recovery to run.");

                await using var checkCmd = new SqlCommand("""
                    SELECT
                        (SELECT COUNT(*) FROM dbo.SubscriptionPlans WHERE Code IN (N'starter', N'growth', N'enterprise')),
                        (SELECT COUNT(*) FROM sys.tables WHERE name IN (N'SchemaMigrations', N'PlatformAuditLogs', N'TenantAiUsageReservations', N'BillingInvoices', N'TenantOnboardingStates', N'TenantDataExportRequests')),
                        (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.UserSessions') AND name = N'MfaAuthenticated');
                    """, dbConn);
                await using var reader = await checkCmd.ExecuteReaderAsync();
                Assert.True(await reader.ReadAsync());
                Assert.Equal(3, reader.GetInt32(0));
                Assert.Equal(6, reader.GetInt32(1));
                Assert.Equal(1, reader.GetInt32(2));
            }

            await AssertSqlServerBackupCanBeRestoredAsync(masterBuilder.ConnectionString, dbName);

            // Exercise real SQL Server EF + UPDLOCK/HOLDLOCK AI reservation enforcement
            var efOptions = new DbContextOptionsBuilder<TaskTuneDbContext>()
                .UseSqlServer(testBuilder.ConnectionString)
                .Options;
            await using var sqlDb = new TaskTuneDbContext(efOptions, new FixedTenantContext(1));
            var growthPlan = await sqlDb.SubscriptionPlans.SingleAsync(p => p.Code == "growth");
            var sub = await sqlDb.TenantSubscriptions.SingleAsync(s => s.CompanyId == 1);
            growthPlan.MonthlyAiTokenLimit = 3000;
            sub.PlanId = growthPlan.PlanId;
            sub.Status = "Active";
            await sqlDb.SaveChangesAsync();

            var quotaService = new TenantAiQuotaReservationService(
                sqlDb, new TenantEntitlementService(sqlDb), new TenantUsageMeterService(sqlDb));
            var first = await quotaService.TryReserveAsync(1, 1, "chat_assistant", "ai.chat", 2000);
            Assert.Equal(AiQuotaReservationStatus.Reserved, first.Status);
            var second = await quotaService.TryReserveAsync(1, 1, "chat_assistant", "ai.chat", 2000);
            Assert.Equal(AiQuotaReservationStatus.QuotaExceeded, second.Status);
        }
        finally
        {
            await using var masterCleanup = new SqlConnection(masterBuilder.ConnectionString);
            await masterCleanup.OpenAsync();
            await using var dropCmd = new SqlCommand($"""
                IF DB_ID(N'{dbName}') IS NOT NULL
                BEGIN
                    ALTER DATABASE [{dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
                    DROP DATABASE [{dbName}];
                END
                """, masterCleanup);
            await dropCmd.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task SqlServer_UpgradeFrom010_PreservesSyntheticTenantRowsAndDefaultsExistingSessionsToNonMfa()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source),
            "TASKTUNE_SQLSERVER_TEST_CONNECTION must be configured by the SQL Server CI/local runner.");

        var scriptDbDir = LocateScriptDatabaseDirectory();
        var setupSqlPath = Path.Combine(scriptDbDir, "setup_database.sql");
        var migrationsDir = Path.Combine(scriptDbDir, "Migrations");
        var dbName = $"TaskTuneUpgradeTest_{Guid.NewGuid():N}";
        var rehearsalTimer = Stopwatch.StartNew();
        var masterBuilder = new SqlConnectionStringBuilder(source!) { InitialCatalog = "master" };
        var testBuilder = new SqlConnectionStringBuilder(source!) { InitialCatalog = dbName };

        await using (var masterConn = new SqlConnection(masterBuilder.ConnectionString))
        {
            await masterConn.OpenAsync();
            await using var createCmd = new SqlCommand($"CREATE DATABASE [{dbName}];", masterConn);
            await createCmd.ExecuteNonQueryAsync();
        }

        try
        {
            var rawSetup = await File.ReadAllTextAsync(setupSqlPath);
            var markerIdx = rawSetup.IndexOf("CREATE TABLE [dbo].[Companies]", StringComparison.OrdinalIgnoreCase);
            Assert.True(markerIdx >= 0, "Could not locate base table DDL marker in setup_database.sql");
            var migrationFiles = Directory.GetFiles(migrationsDir, "*.sql")
                .OrderBy(Path.GetFileName, StringComparer.OrdinalIgnoreCase)
                .ToArray();
            await using var connection = new SqlConnection(testBuilder.ConnectionString);
            await connection.OpenAsync();
            await ExecuteGoBatchesAsync(connection, rawSetup[markerIdx..]);

            foreach (var file in migrationFiles.Where(file =>
                         string.Compare(Path.GetFileName(file), "20261128_010_ai_quotas_billing_onboarding.sql", StringComparison.OrdinalIgnoreCase) <= 0))
            {
                await ExecuteGoBatchesAsync(connection, await File.ReadAllTextAsync(file));
            }

            int companyId;
            int userId;
            var now = DateTime.UtcNow;
            await using (var seed = new SqlCommand("""
                INSERT INTO dbo.Companies (CompanyName, SettingsJson, CreatedAt, UpdatedAt)
                OUTPUT INSERTED.CompanyId
                VALUES (N'Synthetic Upgrade Tenant', N'{}', @now, @now);
                """, connection))
            {
                seed.Parameters.AddWithValue("@now", now);
                companyId = (int)(await seed.ExecuteScalarAsync())!;
            }

            await using (var seedUser = new SqlCommand("""
                INSERT INTO dbo.Users (CompanyId, Email, PasswordHash, FirstName, LastName, Role, IsActive, CreatedAt, UpdatedAt)
                OUTPUT INSERTED.UserId
                VALUES (@companyId, N'upgrade-synthetic@tasktune.test', N'synthetic-hash', N'Upgrade', N'User', 4, 1, @now, @now);
                """, connection))
            {
                seedUser.Parameters.AddWithValue("@companyId", companyId);
                seedUser.Parameters.AddWithValue("@now", now);
                userId = (int)(await seedUser.ExecuteScalarAsync())!;
            }

            await using (var seedSession = new SqlCommand("""
                INSERT INTO dbo.UserSessions (SessionId, UserId, FamilyId, TokenHash, CreatedAt, ExpiresAt)
                VALUES (@sessionId, @userId, @familyId, @tokenHash, @now, @expiresAt);
                """, connection))
            {
                seedSession.Parameters.AddWithValue("@sessionId", Guid.NewGuid());
                seedSession.Parameters.AddWithValue("@userId", userId);
                seedSession.Parameters.AddWithValue("@familyId", Guid.NewGuid());
                seedSession.Parameters.AddWithValue("@tokenHash", Convert.ToHexString(SHA256.HashData(Guid.NewGuid().ToByteArray())));
                seedSession.Parameters.AddWithValue("@now", now);
                seedSession.Parameters.AddWithValue("@expiresAt", now.AddDays(1));
                await seedSession.ExecuteNonQueryAsync();
            }

            foreach (var file in migrationFiles.Where(file =>
                         string.Compare(Path.GetFileName(file), "20261128_010_ai_quotas_billing_onboarding.sql", StringComparison.OrdinalIgnoreCase) > 0))
            {
                await ExecuteGoBatchesAsync(connection, await File.ReadAllTextAsync(file));
            }

            {
                await using var invariantCheck = new SqlCommand("""
                    SELECT
                        (SELECT COUNT(*) FROM dbo.Companies WHERE CompanyId = @companyId AND CompanyName = N'Synthetic Upgrade Tenant'),
                        (SELECT COUNT(*) FROM dbo.Users WHERE UserId = @userId AND CompanyId = @companyId AND Email = N'upgrade-synthetic@tasktune.test'),
                        (SELECT COUNT(*) FROM dbo.UserSessions s JOIN dbo.Users u ON u.UserId = s.UserId WHERE s.UserId = @userId AND u.CompanyId = @companyId AND s.MfaAuthenticated = 0),
                        (SELECT COUNT(*) FROM dbo.SchemaMigrations);
                    """, connection);
                invariantCheck.Parameters.AddWithValue("@companyId", companyId);
                invariantCheck.Parameters.AddWithValue("@userId", userId);
                await using var invariantReader = await invariantCheck.ExecuteReaderAsync();
                Assert.True(await invariantReader.ReadAsync());
                Assert.Equal(1, invariantReader.GetInt32(0));
                Assert.Equal(1, invariantReader.GetInt32(1));
                Assert.Equal(1, invariantReader.GetInt32(2));
                Assert.Equal(12, invariantReader.GetInt32(3));
            }

            await AssertSqlServerBackupCanBeRestoredAsync(
                masterBuilder.ConnectionString, dbName, companyId, userId);
            rehearsalTimer.Stop();
            _output.WriteLine("Disposable upgrade from migration 010 through 022, synthetic row checks, checksum backup, VERIFYONLY, and restore completed in {0} ms.", rehearsalTimer.ElapsedMilliseconds);
        }
        finally
        {
            await using var masterCleanup = new SqlConnection(masterBuilder.ConnectionString);
            await masterCleanup.OpenAsync();
            await using var dropCmd = new SqlCommand($"""
                IF DB_ID(N'{dbName}') IS NOT NULL
                BEGIN
                    ALTER DATABASE [{dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
                    DROP DATABASE [{dbName}];
                END
                """, masterCleanup);
            await dropCmd.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task OnboardingController_GetAvailablePlansAndAnnualInterval_ReturnByokPlans()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));

        var now = DateTime.UtcNow;
        db.SubscriptionPlans.Add(new SubscriptionPlan
        {
            PlanId = 2,
            Code = "growth",
            Name = "Growth",
            Description = "BYOK multi-agent workspace",
            IsActive = true,
            MaxUsers = 25,
            MaxStorageBytes = 50L * 1024 * 1024 * 1024,
            MonthlyPriceCents = 19900,
            AnnualPriceCents = 199000,
            Currency = "USD",
            CreatedAt = now,
            UpdatedAt = now
        });
        db.SubscriptionPlanFeatures.Add(new SubscriptionPlanFeature
        {
            PlanId = 2,
            FeatureCode = "ai.chat",
            IsEnabled = true
        });
        await db.SaveChangesAsync();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:SecretKey"] = "unit-test-signing-key-with-more-than-32-bytes!",
                ["JwtSettings:Issuer"] = "TaskTuneAPI",
                ["JwtSettings:Audience"] = "TaskTuneFrontend",
                ["JwtSettings:AccessTokenExpirationMinutes"] = "60",
                ["JwtSettings:RefreshTokenExpirationDays"] = "7"
            })
            .Build();

        var controller = new OnboardingController(db, new AuthService(db, config))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        var plansResult = Assert.IsType<OkObjectResult>(await controller.GetAvailablePlans(CancellationToken.None));
        var plansJson = JsonSerializer.Serialize(plansResult.Value);
        Assert.Contains("growth", plansJson);
        Assert.Contains("byokRequired", plansJson, StringComparison.OrdinalIgnoreCase);

        var created = Assert.IsType<ObjectResult>(await controller.CreateWorkspace(
            new CreateWorkspaceRequest(
                "Annual Workspace", "Amira", "Saeed", "amira@annual.io",
                "SuperSecure!123", "SuperSecure!123", "growth", "Operations", "annual"),
            CancellationToken.None));
        Assert.Equal(StatusCodes.Status201Created, created.StatusCode);

        var sub = await db.TenantSubscriptions.IgnoreQueryFilters().SingleAsync();
        Assert.Equal("annual", sub.BillingInterval);
        Assert.Equal(199000, sub.PriceCents);
    }

    [Fact]
    public async Task AiQuotaReservationService_TracksPerApiKeySettlementAndFailoverAttempts()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(11));

        var now = DateTime.UtcNow;
        db.Companies.Add(new Company { CompanyId = 11, CompanyName = "KeyTrack Corp", Status = "Active", SettingsJson = "{}", CreatedAt = now, UpdatedAt = now });
        db.Users.Add(new User { UserId = 101, CompanyId = 11, Email = "k@track.test", PasswordHash = "x", FirstName = "K", LastName = "T", FullName = "K T", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now });
        db.SubscriptionPlans.Add(new SubscriptionPlan { PlanId = 11, Code = "byok-pro", Name = "Pro", IsActive = true, MonthlyAiTokenLimit = null, MonthlyPriceCents = 4900, AnnualPriceCents = 49000, Currency = "USD", CreatedAt = now, UpdatedAt = now });
        db.SubscriptionPlanFeatures.Add(new SubscriptionPlanFeature { PlanId = 11, FeatureCode = "ai.chat", IsEnabled = true });
        db.TenantSubscriptions.Add(new TenantSubscription { SubscriptionId = 11, CompanyId = 11, PlanId = 11, Status = "Active", StartsAt = now.AddDays(-1), CreatedAt = now, UpdatedAt = now });
        await db.SaveChangesAsync();

        var service = new TenantAiQuotaReservationService(db, new TenantEntitlementService(db), new TenantUsageMeterService(db));
        var res = await service.TryReserveAsync(11, 101, "chat_assistant", "ai.chat", 500);
        Assert.Equal(AiQuotaReservationStatus.Reserved, res.Status);

        await service.RecordKeyFailoverAttemptAsync(
            11, 101, "chat_assistant", "groq", "openai/gpt-oss-120b",
            18, "key_failover_http_429", "key_primary_1", "Primary Groq", "gsk_p...1111");

        await service.SettleAsync(
            res.ReservationId!.Value, 11, 101, "chat_assistant", "groq", "openai/gpt-oss-120b",
            120, 80, 200, 42, "key_backup_2", "Backup Groq", "gsk_b...2222");

        var ledgers = await db.AiProviderCostLedgers.OrderBy(l => l.LedgerId).ToListAsync();
        Assert.Equal(2, ledgers.Count);

        Assert.Equal("key_primary_1", ledgers[0].ApiKeyId);
        Assert.Equal("Primary Groq", ledgers[0].ApiKeyLabel);
        Assert.Equal("gsk_p...1111", ledgers[0].ApiKeyMasked);
        Assert.False(ledgers[0].Succeeded);
        Assert.Equal("key_failover_http_429", ledgers[0].ErrorCode);

        Assert.Equal("key_backup_2", ledgers[1].ApiKeyId);
        Assert.Equal("Backup Groq", ledgers[1].ApiKeyLabel);
        Assert.Equal("gsk_b...2222", ledgers[1].ApiKeyMasked);
        Assert.True(ledgers[1].Succeeded);
        Assert.Equal(120, ledgers[1].InputTokens);
        Assert.Equal(80, ledgers[1].OutputTokens);
        Assert.Equal(200, ledgers[1].TotalTokens);
    }

    private static string LocateScriptDatabaseDirectory()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            var candidate = Path.Combine(dir.FullName, "tasktune-backend", "Script Database");
            if (Directory.Exists(candidate)) return candidate;
            var sibling = Path.Combine(dir.FullName, "Script Database");
            if (Directory.Exists(sibling)) return sibling;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException("Could not locate Script Database directory.");
    }

    private static async Task AssertSqlServerBackupCanBeRestoredAsync(
        string masterConnectionString,
        string sourceDatabase,
        int? expectedCompanyId = null,
        int? expectedUserId = null)
    {
        var restoreDatabase = $"TaskTuneRestoreTest_{Guid.NewGuid():N}";
        var backupName = $"TaskTuneRestoreTest_{Guid.NewGuid():N}.bak";
        string? backupPath = null;
        var restoreBuilder = new SqlConnectionStringBuilder(masterConnectionString) { InitialCatalog = "master" };

        await using var connection = new SqlConnection(restoreBuilder.ConnectionString);
        await connection.OpenAsync();
        try
        {
            await using (var paths = new SqlCommand("SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)), CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(4000));", connection))
            await using (var reader = await paths.ExecuteReaderAsync())
            {
                Assert.True(await reader.ReadAsync());
                var backupDirectory = reader.IsDBNull(0) ? null : reader.GetString(0);
                var dataDirectory = reader.IsDBNull(1) ? null : reader.GetString(1);
                Assert.False(string.IsNullOrWhiteSpace(backupDirectory), "SQL Server must expose a backup directory for the restore drill.");
                Assert.False(string.IsNullOrWhiteSpace(dataDirectory), "SQL Server must expose a data directory for the restore drill.");
                backupPath = Path.Combine(backupDirectory!, backupName);
            }

            await using (var backup = new SqlCommand($"BACKUP DATABASE [{sourceDatabase}] TO DISK = N'{backupPath.Replace("'", "''")}' WITH INIT, CHECKSUM;", connection))
            {
                backup.CommandTimeout = 180;
                await backup.ExecuteNonQueryAsync();
            }
            await using (var verify = new SqlCommand($"RESTORE VERIFYONLY FROM DISK = N'{backupPath.Replace("'", "''")}' WITH CHECKSUM;", connection))
            {
                verify.CommandTimeout = 180;
                await verify.ExecuteNonQueryAsync();
            }

            string? logicalData = null;
            string? logicalLog = null;
            await using (var fileList = new SqlCommand($"RESTORE FILELISTONLY FROM DISK = N'{backupPath.Replace("'", "''")}';", connection))
            await using (var reader = await fileList.ExecuteReaderAsync())
            {
                while (await reader.ReadAsync())
                {
                    var logicalName = reader["LogicalName"] as string;
                    var fileType = reader["Type"] as string;
                    if (fileType == "D") logicalData ??= logicalName;
                    if (fileType == "L") logicalLog ??= logicalName;
                }
            }
            Assert.False(string.IsNullOrWhiteSpace(logicalData), "Backup must contain a data file.");
            Assert.False(string.IsNullOrWhiteSpace(logicalLog), "Backup must contain a log file.");

            var dataDirectoryPath = await GetSqlServerDefaultDataPathAsync(connection);
            var dataPath = Path.Combine(dataDirectoryPath, $"{restoreDatabase}.mdf");
            var logPath = Path.Combine(dataDirectoryPath, $"{restoreDatabase}_log.ldf");
            var restoreSql = $"RESTORE DATABASE [{restoreDatabase}] FROM DISK = N'{backupPath.Replace("'", "''")}' WITH MOVE N'{logicalData!.Replace("'", "''")}' TO N'{dataPath.Replace("'", "''")}', MOVE N'{logicalLog!.Replace("'", "''")}' TO N'{logPath.Replace("'", "''")}', RECOVERY;";
            await using (var restore = new SqlCommand(restoreSql, connection))
            {
                restore.CommandTimeout = 180;
                await restore.ExecuteNonQueryAsync();
            }

            await using var restoredCheck = new SqlCommand($"""
                SELECT
                    COL_LENGTH(N'[{restoreDatabase}].dbo.UserSessions', N'MfaAuthenticated'),
                    (SELECT COUNT(*) FROM [{restoreDatabase}].dbo.SchemaMigrations),
                    (SELECT COUNT(*) FROM [{restoreDatabase}].dbo.Companies WHERE CompanyId = @companyId),
                    (SELECT COUNT(*) FROM [{restoreDatabase}].dbo.Users WHERE UserId = @userId AND CompanyId = @companyId);
                """, connection);
            restoredCheck.Parameters.AddWithValue("@companyId", (object?)expectedCompanyId ?? DBNull.Value);
            restoredCheck.Parameters.AddWithValue("@userId", (object?)expectedUserId ?? DBNull.Value);
            await using var restoredReader = await restoredCheck.ExecuteReaderAsync();
            Assert.True(await restoredReader.ReadAsync());
            Assert.NotNull(restoredReader.GetValue(0));
            Assert.True(restoredReader.GetInt32(1) > 0, "Restored database must retain migration history.");
            if (expectedCompanyId.HasValue)
                Assert.Equal(1, restoredReader.GetInt32(2));
            if (expectedUserId.HasValue)
                Assert.Equal(1, restoredReader.GetInt32(3));
        }
        finally
        {
            await using (var cleanup = new SqlCommand($"IF DB_ID(N'{restoreDatabase}') IS NOT NULL BEGIN ALTER DATABASE [{restoreDatabase}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{restoreDatabase}]; END;", connection))
            {
                await cleanup.ExecuteNonQueryAsync();
            }
            if (backupPath is not null && File.Exists(backupPath)) File.Delete(backupPath);
        }
    }

    private static async Task<string> GetSqlServerDefaultDataPathAsync(SqlConnection connection)
    {
        await using var command = new SqlCommand("SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(4000));", connection);
        return (string?)await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("SQL Server default data path is unavailable.");
    }

    private static async Task ExecuteGoBatchesAsync(SqlConnection conn, string script)
    {
        var batches = System.Text.RegularExpressions.Regex.Split(
            script, @"^\s*GO\s*$",
            System.Text.RegularExpressions.RegexOptions.Multiline | System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        foreach (var batch in batches)
        {
            if (string.IsNullOrWhiteSpace(batch)) continue;
            await using var cmd = new SqlCommand(batch, conn);
            cmd.CommandTimeout = 60;
            await cmd.ExecuteNonQueryAsync();
        }
    }

    private static ControllerContext BuildControllerContext(int userId, int companyId, string role) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim("sub", userId.ToString()),
                new Claim("companyId", companyId.ToString()),
                new Claim("role", role)
            ], "Test"))
        }
    };

    private static ControllerContext BuildWebhookContext(string body, string signature)
    {
        var httpContext = new DefaultHttpContext();
        httpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        httpContext.Request.Headers["X-TaskTune-Webhook-Signature"] = signature;
        return new ControllerContext { HttpContext = httpContext };
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class FakeHostEnvironment : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "TaskTune.API";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = "";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
