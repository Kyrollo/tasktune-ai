using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

/// <summary>
/// Adversarial cross-tenant, suspended-context, and secret-redaction tests
/// executed against real SQL Server (W3 / P0-05).
/// </summary>
public sealed class CrossTenantAdversarialTests
{
    [Fact]
    public async System.Threading.Tasks.Task CrossTenant_QueriesAndTaskAccess_AreStrictlyDeniedOnSqlServer()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source),
            "TASKTUNE_SQLSERVER_TEST_CONNECTION must be set for SQL Server adversarial tests.");

        var connection = new SqlConnectionStringBuilder(source!)
        {
            InitialCatalog = $"TaskTuneAdversarial_{Guid.NewGuid():N}"
        };
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseSqlServer(connection.ConnectionString)
            .Options;

        try
        {
            int companyAId, companyBId;
            int userAId, userBId;
            int taskBId;

            await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                await seed.Database.EnsureCreatedAsync();

                var companyA = new Company { CompanyName = "Adversarial Tenant A", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var companyB = new Company { CompanyName = "Adversarial Tenant B", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.Companies.AddRange(companyA, companyB);
                await seed.SaveChangesAsync();

                companyAId = companyA.CompanyId;
                companyBId = companyB.CompanyId;

                var userA = new User
                {
                    CompanyId = companyAId, Email = "ceo-a@adv.test", PasswordHash = "hash",
                    FirstName = "Ceo", LastName = "A", FullName = "Ceo A", Role = 1, IsActive = true,
                    CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
                };
                var userB = new User
                {
                    CompanyId = companyBId, Email = "ceo-b@adv.test", PasswordHash = "hash",
                    FirstName = "Ceo", LastName = "B", FullName = "Ceo B", Role = 1, IsActive = true,
                    CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
                };
                seed.Users.AddRange(userA, userB);
                await seed.SaveChangesAsync();

                userAId = userA.UserId;
                userBId = userB.UserId;

                var projectB = new Project
                {
                    CompanyId = companyBId, ProjectName = "Secret Project B", ManagerId = userBId,
                    Status = 0, StartDate = new DateOnly(2026, 1, 1), EndDate = new DateOnly(2026, 12, 31),
                    CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
                };
                seed.Projects.Add(projectB);
                await seed.SaveChangesAsync();

                var taskB = new TaskTune.Infrastructure.Models.Task
                {
                    ProjectId = projectB.ProjectId, TaskName = "Confidential Task B",
                    Priority = 1, Status = 0, AssignedTo = userBId, CreatedBy = userBId,
                    StartDate = new DateOnly(2026, 1, 1), DueDate = new DateOnly(2026, 2, 1),
                    CompletionPercentage = 0, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
                };
                seed.Tasks.Add(taskB);
                await seed.SaveChangesAsync();
                taskBId = taskB.TaskId;

                seed.TaskAttachments.Add(new TaskAttachment
                {
                    TaskId = taskBId, FileName = "secret.pdf", FilePath = $"{companyBId}/secret.pdf",
                    FileSize = 1024, MimeType = "application/pdf", UploadedBy = userBId, UploadedAt = DateTime.UtcNow
                });
                await seed.SaveChangesAsync();
            }

            // Act as Tenant A
            await using var tenantADb = new TaskTuneDbContext(options, new FixedTenantContext(companyAId));

            // 1. Tenant A cannot see Tenant B's company, users, projects, tasks, or attachments
            Assert.DoesNotContain(await tenantADb.Companies.Select(c => c.CompanyId).ToListAsync(), id => id == companyBId);
            Assert.DoesNotContain(await tenantADb.Users.Select(u => u.UserId).ToListAsync(), id => id == userBId);
            Assert.Empty(await tenantADb.Projects.ToListAsync());
            Assert.Empty(await tenantADb.Tasks.ToListAsync());
            Assert.Empty(await tenantADb.TaskAttachments.ToListAsync());

            // 2. TaskService denies Tenant A's CEO access to Tenant B's task
            var taskService = new TaskService(tenantADb);
            Assert.False(await taskService.CanAccessTaskAsync(taskBId, userAId));

            // 3. Missing tenant context fails closed on all queries
            await using var unscopedDb = new TaskTuneDbContext(options, new FixedTenantContext(null));
            Assert.Empty(await unscopedDb.Companies.ToListAsync());
            Assert.Empty(await unscopedDb.Users.ToListAsync());
            Assert.Empty(await unscopedDb.Tasks.ToListAsync());
            Assert.Empty(await unscopedDb.TaskAttachments.ToListAsync());
        }
        finally
        {
            await using var cleanup = new TaskTuneDbContext(options, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    [Fact]
    public void CompanySettingsSanitizer_StripsEncryptedAndRawProviderSecrets()
    {
        const string rawJson = """
        {
          "theme": "dark",
          "aiConfig": {
            "provider": "groq",
            "apiKey": "gsk_super_secret_should_never_export",
            "encryptedApiKey": "v1:base64ciphertext"
          }
        }
        """;

        var sanitized = AIConfigurationStore.SanitizeCompanySettingsJson(rawJson);

        Assert.DoesNotContain("gsk_super_secret_should_never_export", sanitized);
        Assert.DoesNotContain("v1:base64ciphertext", sanitized);
        Assert.Contains("dark", sanitized);
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
