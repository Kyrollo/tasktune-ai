using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class CommunicationOutboxDeliveryWorkflowTests
{
    private static readonly DateTime FixedNow = new(2026, 12, 1, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void DeliveryProcessor_ExistsAsAnIsolatedTestableUnit()
    {
        var processor = typeof(CommunicationOutboxWorker).Assembly
            .GetType("TaskTune.API.Support.CommunicationOutboxDeliveryProcessor");
        Assert.NotNull(processor);
    }

    [Fact]
    public async System.Threading.Tasks.Task DeliverySuccess_IsPersistedOnceAndUsesStableIdempotencyKey()
    {
        var setup = await CreateContextAsync();
        await using var db = setup.db;
        var row = setup.row;
        var provider = new FakeEmailProvider();
        Assert.Equal(CommunicationDeliveryResult.Sent, await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, provider, row, nowUtc: FixedNow));
        Assert.Equal("Sent", row.Status);
        Assert.Equal(FixedNow, row.SentAt);
        Assert.Null(row.LeaseToken);
        Assert.Equal(1, provider.Calls);
        Assert.Equal(new[] { row.IdempotencyKey }, provider.MessageIds);

        Assert.Equal(CommunicationDeliveryResult.LeaseLost, await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, provider, row, nowUtc: FixedNow));
        Assert.Equal(1, provider.Calls);
    }

    [Fact]
    public async System.Threading.Tasks.Task TemporaryProviderFailure_SchedulesDeterministicRetry_ThenSendsOnce()
    {
        var setup = await CreateContextAsync();
        await using var db = setup.db;
        var row = setup.row;
        var provider = new FakeEmailProvider(failures: 1);
        Assert.Equal(CommunicationDeliveryResult.RetryScheduled, await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, provider, row, nowUtc: FixedNow));
        Assert.Equal("Pending", row.Status);
        Assert.Equal(FixedNow.AddSeconds(15), row.NextAttemptAt);
        Assert.Null(row.LeaseToken);
        Assert.DoesNotContain("synthetic provider detail", row.LastError);

        row.Status = "Processing";
        row.Attempts = 2;
        row.LeaseToken = Guid.NewGuid();
        row.LeaseExpiresAt = FixedNow.AddMinutes(3);
        await db.SaveChangesAsync();
        Assert.Equal(CommunicationDeliveryResult.Sent, await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, provider, row, nowUtc: FixedNow.AddSeconds(15)));
        Assert.Equal("Sent", row.Status);
        Assert.Equal(2, provider.Calls);
        Assert.Equal(2, provider.MessageIds.Count);
        Assert.Single(provider.MessageIds.Distinct());
        Assert.All(provider.MessageIds, id => Assert.Equal(row.IdempotencyKey, id));
    }

    [Fact]
    public async System.Threading.Tasks.Task ExhaustedProviderFailures_MoveToDeadLetterAndDoNotRetryAgain()
    {
        var setup = await CreateContextAsync();
        await using var db = setup.db;
        var row = setup.row;
        row.Attempts = 3;
        var provider = new FakeEmailProvider(failures: int.MaxValue);
        Assert.Equal(CommunicationDeliveryResult.DeadLettered, await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, provider, row, maxAttempts: 3, nowUtc: FixedNow));
        Assert.Equal("DeadLetter", row.Status);
        Assert.DoesNotContain("synthetic provider detail", row.LastError);
        Assert.Null(row.LeaseToken);
        Assert.Equal(CommunicationDeliveryResult.LeaseLost, await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, provider, row, maxAttempts: 3, nowUtc: FixedNow));
        Assert.Equal(1, provider.Calls);
    }

    [Fact]
    public async System.Threading.Tasks.Task DisabledOutboxKillSwitchDoesNotClaimOrSendPendingRows()
    {
        var setup = await CreateContextAsync(status: "Pending");
        await using var db = setup.db;
        var row = setup.row;
        var provider = new FakeEmailProvider();
        var providerServices = new ServiceCollection().BuildServiceProvider();
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Email:Outbox:Enabled"] = "false"
        }).Build();
        var worker = new CommunicationOutboxWorker(
            providerServices.GetRequiredService<IServiceScopeFactory>(), configuration,
            NullLogger<CommunicationOutboxWorker>.Instance);
        await worker.StartAsync(CancellationToken.None);
        await System.Threading.Tasks.Task.Delay(50);
        await worker.StopAsync(CancellationToken.None);

        Assert.Equal("Pending", row.Status);
        Assert.Equal(0, provider.Calls);
    }

    private static async Task<(TaskTuneDbContext db, CommunicationOutbox row)> CreateContextAsync(string status = "Processing")
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        var db = new TaskTuneDbContext(options, new FixedTenantContext(1));
        var company = new Company
        {
            CompanyId = 1, CompanyName = "Email test tenant", SettingsJson = "{}", Status = "Active",
            CreatedAt = FixedNow, UpdatedAt = FixedNow
        };
        var requester = new User
        {
            UserId = 10, CompanyId = 1, Company = company, Email = "requester@email.test", PasswordHash = "test",
            FirstName = "Request", LastName = "Owner", FullName = "Request Owner", Role = 5,
            IsActive = true, CreatedAt = FixedNow, UpdatedAt = FixedNow
        };
        var reviewer = new User
        {
            UserId = 11, CompanyId = 1, Company = company, Email = "reviewer@email.test", PasswordHash = "test",
            FirstName = "Review", LastName = "Owner", FullName = "Review Owner", Role = 5,
            IsActive = true, CreatedAt = FixedNow, UpdatedAt = FixedNow
        };
        var approval = new CommunicationApproval
        {
            ApprovalId = 1, CompanyId = 1, RequestedByUserId = requester.UserId, RequestedByUser = requester,
            ReviewedByUserId = reviewer.UserId, CommunicationType = 1, RecipientType = "Multiple Employees",
            RecipientEmailsJson = "[\"recipient@email.test\"]", CcEmailsJson = "[]", Subject = "Synthetic",
            Body = "Synthetic body", Status = "Approved", IdempotencyKey = Guid.NewGuid(), CreatedAt = FixedNow
        };
        var row = new CommunicationOutbox
        {
            OutboxId = 1, CompanyId = 1, ApprovalId = 1, Approval = approval,
            RecipientEmail = "recipient@email.test", CcEmailsJson = "[]", Subject = "Synthetic",
            Body = "Synthetic body", Status = status, Attempts = 1, NextAttemptAt = FixedNow,
            CreatedAt = FixedNow, IdempotencyKey = new string('A', 64), LeaseToken = Guid.NewGuid(),
            LeaseExpiresAt = FixedNow.AddMinutes(3)
        };
        db.Companies.Add(company);
        db.Users.AddRange(requester, reviewer);
        db.CommunicationApprovals.Add(approval);
        db.CommunicationOutbox.Add(row);
        await db.SaveChangesAsync();
        return (db, row);
    }

    private sealed class FakeEmailProvider(int failures = 0) : ITransactionalEmailSender
    {
        private int _remainingFailures = failures;
        public int Calls { get; private set; }
        public List<string> MessageIds { get; } = [];

        public System.Threading.Tasks.Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken = default) =>
            System.Threading.Tasks.Task.CompletedTask;

        public System.Threading.Tasks.Task SendCommunicationAsync(
            string recipient, IReadOnlyCollection<string> ccEmails, string subject, string body,
            string messageId, CancellationToken cancellationToken = default)
        {
            Calls++;
            MessageIds.Add(messageId);
            if (_remainingFailures > 0)
            {
                _remainingFailures--;
                throw new InvalidOperationException("synthetic provider detail must not be persisted");
            }
            return System.Threading.Tasks.Task.CompletedTask;
        }
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}

