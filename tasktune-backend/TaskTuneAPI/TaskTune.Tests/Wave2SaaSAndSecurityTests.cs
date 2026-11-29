using System.IO.Compression;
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
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

public sealed class Wave2SaaSAndSecurityTests
{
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
        var webhookControllerInvalid = new BillingWebhooksController(db, config)
        {
            ControllerContext = BuildWebhookContext(payloadJson, "deadbeef")
        };
        Assert.IsType<UnauthorizedObjectResult>(await webhookControllerInvalid.ReceiveWebhook(CancellationToken.None));

        // Valid HMAC signature upgrades tenant and mints invoice idempotently
        var validSig = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(webhookSecret), Encoding.UTF8.GetBytes(payloadJson)));
        var webhookControllerValid = new BillingWebhooksController(db, config)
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
        var webhookReplay = new BillingWebhooksController(db, config)
        {
            ControllerContext = BuildWebhookContext(payloadJson, validSig)
        };
        Assert.IsType<OkObjectResult>(await webhookReplay.ReceiveWebhook(CancellationToken.None));
        Assert.Single(await db.BillingInvoices.ToListAsync());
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

                for (var pass = 0; pass < 2; pass++)
                {
                    foreach (var file in migrationFiles)
                    {
                        var sql = await File.ReadAllTextAsync(file);
                        await ExecuteGoBatchesAsync(dbConn, sql);
                    }
                }

                await using var checkCmd = new SqlCommand("""
                    SELECT
                        (SELECT COUNT(*) FROM dbo.SubscriptionPlans WHERE Code IN (N'starter', N'growth', N'enterprise')),
                        (SELECT COUNT(*) FROM sys.tables WHERE name IN (N'SchemaMigrations', N'PlatformAuditLogs', N'TenantAiUsageReservations', N'BillingInvoices', N'TenantOnboardingStates', N'TenantDataExportRequests'));
                    """, dbConn);
                await using var reader = await checkCmd.ExecuteReaderAsync();
                Assert.True(await reader.ReadAsync());
                Assert.Equal(3, reader.GetInt32(0));
                Assert.Equal(6, reader.GetInt32(1));
            }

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
