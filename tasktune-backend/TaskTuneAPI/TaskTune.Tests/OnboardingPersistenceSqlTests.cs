using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Controllers;
using TaskTune.API.Tenancy;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Proves that workspace onboarding against a real database initialized from setup_database.sql
/// plus migrations 002..022 persists the owner account with IsActive = true in dbo.Users
/// (verified at both the EF Core and raw SQL row levels) and supports immediate login.
/// </summary>
public sealed class OnboardingPersistenceSqlTests
{
    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "AGENTS.md")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException("Could not locate repository root.");
    }

    private static async Task ExecuteSqlBatchesAsync(string connectionString, string scriptText)
    {
        var batches = System.Text.RegularExpressions.Regex.Split(
            scriptText,
            @"^\s*GO\s*(?:--.*)?$",
            System.Text.RegularExpressions.RegexOptions.Multiline | System.Text.RegularExpressions.RegexOptions.IgnoreCase);

        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync();
        foreach (var batch in batches)
        {
            if (string.IsNullOrWhiteSpace(batch)) continue;
            await using var cmd = new SqlCommand(batch, conn) { CommandTimeout = 60 };
            await cmd.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task CreateWorkspace_OnSetupDatabaseSchema_PersistsOwnerIsActiveTrueInSql_AndAllowsLogin()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source), "TASKTUNE_SQLSERVER_TEST_CONNECTION must be configured.");

        var dbName = $"TaskTuneOnboardSql_{Guid.NewGuid():N}";
        var masterCsb = new SqlConnectionStringBuilder(source!) { InitialCatalog = "master" };
        var dbCsb = new SqlConnectionStringBuilder(source!) { InitialCatalog = dbName };

        var repoRoot = FindRepoRoot();
        var setupPath = Path.Combine(repoRoot, "tasktune-backend", "Script Database", "setup_database.sql");
        var migrationsDir = Path.Combine(repoRoot, "tasktune-backend", "Script Database", "Migrations");

        try
        {
            var setupSql = (await File.ReadAllTextAsync(setupPath)).Replace("TaskTuneAIDatabase", dbName);
            await ExecuteSqlBatchesAsync(masterCsb.ConnectionString, setupSql);

            foreach (var file in Directory.GetFiles(migrationsDir, "*.sql").OrderBy(f => f, StringComparer.Ordinal))
            {
                await ExecuteSqlBatchesAsync(dbCsb.ConnectionString, await File.ReadAllTextAsync(file));
            }

            var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
                .UseSqlServer(dbCsb.ConnectionString)
                .Options;

            var config = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["JwtSettings:SecretKey"] = "Test_Onboarding_JWT_Key_At_Least_32_Bytes_Long!!",
                    ["JwtSettings:Issuer"] = "TaskTuneTest",
                    ["JwtSettings:Audience"] = "TaskTuneTestClients",
                    ["JwtSettings:AccessTokenExpirationMinutes"] = "15",
                    ["JwtSettings:RefreshTokenExpirationDays"] = "7"
                })
                .Build();

            var ownerEmail = $"owner-{Guid.NewGuid():N}@onboard-verify.test";
            var password = "Strong!OnboardPassword#2026";

            await using (var db = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var authService = new AuthService(db, config);
                var controller = new OnboardingController(db, authService)
                {
                    ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
                };

                var result = await controller.CreateWorkspace(
                    new CreateWorkspaceRequest(
                        CompanyName: "Verified Onboarding Corp",
                        FirstName: "Layla",
                        LastName: "Owner",
                        Email: ownerEmail,
                        Password: password,
                        ConfirmPassword: password,
                        PlanCode: "starter",
                        InitialDepartment: "Engineering",
                        BillingInterval: "monthly"),
                    CancellationToken.None);

                var objResult = Assert.IsType<ObjectResult>(result);
                Assert.Equal(201, objResult.StatusCode);
            }

            // 1. Application-level EF Core read verifying persisted IsActive = true
            await using (var readDb = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var persistedUser = await readDb.Users.IgnoreQueryFilters().AsNoTracking()
                    .SingleOrDefaultAsync(u => u.Email == ownerEmail);
                Assert.NotNull(persistedUser);
                Assert.True(persistedUser!.IsActive);
                Assert.Equal((byte)4, persistedUser.Role);
            }

            // 2. Direct raw SQL row verification in dbo.Users
            await using (var conn = new SqlConnection(dbCsb.ConnectionString))
            {
                await conn.OpenAsync();
                await using var cmd = new SqlCommand("SELECT IsActive FROM dbo.Users WHERE Email = @email", conn);
                cmd.Parameters.AddWithValue("@email", ownerEmail);
                var scalar = await cmd.ExecuteScalarAsync();
                Assert.NotNull(scalar);
                Assert.True(Convert.ToBoolean(scalar));
            }

            // 3. Prove the persisted active user can authenticate immediately via AuthService
            await using (var loginDb = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var authService = new AuthService(loginDb, config);
                var loginResult = await authService.LoginAsync(
                    new TaskTune.Application.DTOs.Auth.LoginRequestDto(ownerEmail, password),
                    "TestAgent",
                    "127.0.0.1");
                Assert.NotNull(loginResult);
                Assert.False(string.IsNullOrWhiteSpace(loginResult!.AccessToken));
            }
        }
        finally
        {
            await ExecuteSqlBatchesAsync(masterCsb.ConnectionString,
                $"IF DB_ID(N'{dbName}') IS NOT NULL BEGIN ALTER DATABASE [{dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{dbName}]; END");
        }
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
