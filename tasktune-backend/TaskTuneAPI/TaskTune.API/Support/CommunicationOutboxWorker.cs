using System.Text.Json;
using System.Net.Mail;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support;

/// <summary>
/// SQL Server-backed, leased outbox dispatcher. Disabled unless Email:Outbox:Enabled is true.
/// SMTP is at-least-once: a process/network failure after remote acceptance but before the
/// Sent state commits can cause a retry. A stable Message-ID helps downstream deduplication
/// but does not provide an exactly-once guarantee for SMTP.
/// </summary>
public sealed class CommunicationOutboxWorker(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    ILogger<CommunicationOutboxWorker> logger) : BackgroundService
{
    private const int DefaultLeaseSeconds = 180;
    private const int DefaultMaxAttempts = 5;

    protected override async System.Threading.Tasks.Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            if (!configuration.GetValue<bool>("Email:Outbox:Enabled"))
            {
                await DelayAsync(TimeSpan.FromSeconds(10), stoppingToken);
                continue;
            }

            try
            {
                using var scope = scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<TaskTuneDbContext>();
                var maxAttempts = Math.Clamp(
                    configuration.GetValue<int?>("Email:Outbox:MaxAttempts") ?? DefaultMaxAttempts, 1, 20);
                var leaseSeconds = configuration.GetValue<int?>("Email:Outbox:LeaseSeconds") ?? DefaultLeaseSeconds;
                await MoveExhaustedItemsToDeadLetterAsync(db, maxAttempts, stoppingToken);
                await SystemEmailOutboxService.MoveExhaustedItemsToDeadLetterAsync(db, maxAttempts, stoppingToken);

                var sender = scope.ServiceProvider.GetRequiredService<ITransactionalEmailSender>();
                var systemItem = await SystemEmailOutboxService.TryClaimNextAsync(
                    db, leaseSeconds, stoppingToken, maxAttempts);
                if (systemItem != null)
                {
                    var sysResult = await SystemEmailOutboxService.ProcessAsync(
                        db, sender, systemItem, maxAttempts, cancellationToken: stoppingToken);
                    LogSystemDeliveryResult(sysResult, systemItem);
                    continue;
                }

                var item = await TryClaimNextAsync(
                    db,
                    leaseSeconds,
                    stoppingToken,
                    maxAttempts);

                if (item == null)
                {
                    await DelayAsync(TimeSpan.FromSeconds(2), stoppingToken);
                    continue;
                }

                await DeliverAsync(db, sender, item, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(
                    "Communication outbox loop failed. Exception type: {ExceptionType}",
                    exception.GetType().Name);
                await DelayAsync(TimeSpan.FromSeconds(5), stoppingToken);
            }
        }
    }

    /// <summary>
    /// Atomically claims one due row with UPDLOCK/READPAST. Expired Processing leases
    /// are reclaimed; Attempts increments in the same statement that assigns the lease.
    /// </summary>
    public static async System.Threading.Tasks.Task<int> MoveExhaustedItemsToDeadLetterAsync(
        TaskTuneDbContext db,
        int maxAttempts = DefaultMaxAttempts,
        CancellationToken cancellationToken = default)
    {
        maxAttempts = Math.Clamp(maxAttempts, 1, 20);
        var now = DateTime.UtcNow;
        return await db.CommunicationOutbox.IgnoreQueryFilters()
            .Where(item =>
                item.Attempts >= maxAttempts &&
                ((item.Status == "Processing" && item.LeaseExpiresAt.HasValue && item.LeaseExpiresAt <= now) ||
                 (item.Status == "Pending" && item.NextAttemptAt <= now)))
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(item => item.Status, "DeadLetter")
                .SetProperty(item => item.LastError,
                    "Retry budget exhausted or delivery outcome unknown. Manual reconciliation is required before replay.")
                .SetProperty(item => item.LeaseToken, (Guid?)null)
                .SetProperty(item => item.LeaseExpiresAt, (DateTime?)null),
                cancellationToken);
    }

    public static async System.Threading.Tasks.Task<CommunicationOutbox?> TryClaimNextAsync(
        TaskTuneDbContext db,
        int leaseSeconds = DefaultLeaseSeconds,
        CancellationToken cancellationToken = default,
        int maxAttempts = DefaultMaxAttempts)
    {
        leaseSeconds = Math.Clamp(leaseSeconds, 30, 900);
        maxAttempts = Math.Clamp(maxAttempts, 1, 20);
        var leaseToken = Guid.NewGuid();

        await using var claimTx = db.Database.CurrentTransaction == null
            ? await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, cancellationToken)
            : null;
        var claimed = await db.CommunicationOutbox
            .FromSqlInterpolated($"""
                ;WITH next_row AS
                (
                    SELECT TOP (1) *
                    FROM dbo.CommunicationOutbox WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE
                        (
                            (Status = N'Pending' AND NextAttemptAt <= SYSUTCDATETIME())
                            OR
                            (Status = N'Processing' AND LeaseExpiresAt <= SYSUTCDATETIME())
                        )
                        AND Attempts < {maxAttempts}
                        AND EXISTS (
                            SELECT 1 FROM dbo.Companies c
                            WHERE c.CompanyId = dbo.CommunicationOutbox.CompanyId
                              AND c.Status = N'Active'
                        )
                    ORDER BY
                        CASE WHEN Status = N'Pending' THEN NextAttemptAt ELSE LeaseExpiresAt END,
                        OutboxId
                )
                UPDATE next_row
                SET
                    Status = N'Processing',
                    Attempts = Attempts + 1,
                    LeaseToken = {leaseToken},
                    LeaseExpiresAt = DATEADD(SECOND, {leaseSeconds}, SYSUTCDATETIME())
                OUTPUT INSERTED.*;
                """)
            .IgnoreQueryFilters()
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        if (claimTx != null)
            await claimTx.CommitAsync(cancellationToken);
        return claimed.SingleOrDefault();
    }

    private async System.Threading.Tasks.Task DeliverAsync(
        TaskTuneDbContext db,
        ITransactionalEmailSender sender,
        CommunicationOutbox item,
        CancellationToken cancellationToken)
    {
        var maxAttempts = Math.Clamp(
            configuration.GetValue<int?>("Email:Outbox:MaxAttempts") ?? DefaultMaxAttempts, 1, 20);
        var result = await CommunicationOutboxDeliveryProcessor.ProcessAsync(
            db, sender, item, maxAttempts, cancellationToken: cancellationToken);
        switch (result)
        {
            case CommunicationDeliveryResult.Sent:
                logger.LogInformation("Communication outbox item sent. OutboxId: {OutboxId}", item.OutboxId);
                break;
            case CommunicationDeliveryResult.RetryScheduled:
                logger.LogWarning("Communication outbox item scheduled for retry. OutboxId: {OutboxId}; Attempt: {Attempt}",
                    item.OutboxId, item.Attempts);
                break;
            case CommunicationDeliveryResult.DeadLettered:
                logger.LogError("Communication outbox item moved to DeadLetter. OutboxId: {OutboxId}", item.OutboxId);
                break;
            case CommunicationDeliveryResult.LeaseLost:
                logger.LogWarning("Communication outbox delivery skipped after lease loss. OutboxId: {OutboxId}", item.OutboxId);
                break;
        }
    }

    private void LogSystemDeliveryResult(CommunicationDeliveryResult result, SystemEmailOutbox item)
    {
        var recipientHash = EmailInputGuard.HashRecipientForLog(item.RecipientEmail);
        switch (result)
        {
            case CommunicationDeliveryResult.Sent:
                logger.LogInformation("System email outbox sent. EmailOutboxId: {EmailOutboxId}; Kind: {Kind}; RecipientHash: {RecipientHash}",
                    item.EmailOutboxId, item.EmailKind, recipientHash);
                break;
            case CommunicationDeliveryResult.RetryScheduled:
                logger.LogWarning("System email outbox scheduled for retry. EmailOutboxId: {EmailOutboxId}; Kind: {Kind}; Attempt: {Attempt}",
                    item.EmailOutboxId, item.EmailKind, item.Attempts);
                break;
            case CommunicationDeliveryResult.DeadLettered:
                logger.LogError("System email outbox moved to DeadLetter. EmailOutboxId: {EmailOutboxId}; Kind: {Kind}",
                    item.EmailOutboxId, item.EmailKind);
                break;
            case CommunicationDeliveryResult.LeaseLost:
                logger.LogWarning("System email outbox skipped after lease loss. EmailOutboxId: {EmailOutboxId}",
                    item.EmailOutboxId);
                break;
        }
    }

    private static System.Threading.Tasks.Task DelayAsync(TimeSpan delay, CancellationToken cancellationToken) =>
        System.Threading.Tasks.Task.Delay(delay, cancellationToken);
}
