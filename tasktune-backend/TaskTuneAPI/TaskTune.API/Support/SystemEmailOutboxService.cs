using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support;

public sealed record SystemEmailQueueMetrics(
    int PendingCount,
    int ProcessingCount,
    int DeadLetterCount,
    double OldestPendingAgeSeconds);

/// <summary>
/// Transactional outbox operations, lease claiming, delivery, retry backoff, and dead-letter replay
/// for system emails (invitations, password resets, billing &amp; security notifications).
/// </summary>
public static class SystemEmailOutboxService
{
    public const int DefaultLeaseSeconds = 180;
    public const int DefaultMaxAttempts = 5;

    public static SystemEmailOutbox CreateEnqueuedRow(
        int companyId,
        string emailKind,
        string recipientEmail,
        string subject,
        string body,
        string idempotencySource,
        DateTime? nowUtc = null)
    {
        EmailInputGuard.ValidateEnvelope(recipientEmail, [], subject);
        var now = DateTime.SpecifyKind(nowUtc ?? DateTime.UtcNow, DateTimeKind.Utc);
        var keyHex = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(idempotencySource))).ToLowerInvariant();
        return new SystemEmailOutbox
        {
            CompanyId = companyId,
            EmailKind = emailKind.Trim(),
            RecipientEmail = recipientEmail.Trim(),
            Subject = subject.Trim(),
            Body = body,
            Status = "Pending",
            Attempts = 0,
            NextAttemptAt = now,
            CreatedAt = now,
            IdempotencyKey = keyHex
        };
    }

    public static async Task<int> MoveExhaustedItemsToDeadLetterAsync(
        TaskTuneDbContext db,
        int maxAttempts = DefaultMaxAttempts,
        CancellationToken cancellationToken = default)
    {
        maxAttempts = Math.Clamp(maxAttempts, 1, 20);
        var now = DateTime.UtcNow;
        var query = db.SystemEmailOutbox.IgnoreQueryFilters()
            .Where(item =>
                item.Attempts >= maxAttempts &&
                ((item.Status == "Processing" && item.LeaseExpiresAt.HasValue && item.LeaseExpiresAt <= now) ||
                 (item.Status == "Pending" && item.NextAttemptAt <= now)));

        if (db.Database.IsRelational())
        {
            return await query.ExecuteUpdateAsync(setters => setters
                .SetProperty(item => item.Status, "DeadLetter")
                .SetProperty(item => item.LastError, "Retry budget exhausted. Manual reconciliation required before replay.")
                .SetProperty(item => item.LeaseToken, (Guid?)null)
                .SetProperty(item => item.LeaseExpiresAt, (DateTime?)null),
                cancellationToken);
        }

        var rows = await query.ToListAsync(cancellationToken);
        foreach (var row in rows)
        {
            row.Status = "DeadLetter";
            row.LastError = "Retry budget exhausted. Manual reconciliation required before replay.";
            row.LeaseToken = null;
            row.LeaseExpiresAt = null;
        }
        if (rows.Count > 0)
            await db.SaveChangesAsync(cancellationToken);
        return rows.Count;
    }

    public static async Task<SystemEmailOutbox?> TryClaimNextAsync(
        TaskTuneDbContext db,
        int leaseSeconds = DefaultLeaseSeconds,
        CancellationToken cancellationToken = default,
        int maxAttempts = DefaultMaxAttempts)
    {
        leaseSeconds = Math.Clamp(leaseSeconds, 30, 900);
        maxAttempts = Math.Clamp(maxAttempts, 1, 20);
        var leaseToken = Guid.NewGuid();

        if (db.Database.IsRelational())
        {
            await using var claimTx = db.Database.CurrentTransaction == null
                ? await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, cancellationToken)
                : null;
            var claimed = await db.SystemEmailOutbox
                .FromSqlInterpolated($"""
                    ;WITH next_row AS
                    (
                        SELECT TOP (1) *
                        FROM dbo.SystemEmailOutbox WITH (UPDLOCK, READPAST, ROWLOCK)
                        WHERE
                            (
                                (Status = N'Pending' AND NextAttemptAt <= SYSUTCDATETIME())
                                OR
                                (Status = N'Processing' AND LeaseExpiresAt <= SYSUTCDATETIME())
                            )
                            AND Attempts < {maxAttempts}
                            AND EXISTS (
                                SELECT 1 FROM dbo.Companies c
                                WHERE c.CompanyId = dbo.SystemEmailOutbox.CompanyId
                                  AND c.Status = N'Active'
                            )
                        ORDER BY
                            CASE WHEN Status = N'Pending' THEN NextAttemptAt ELSE LeaseExpiresAt END,
                            EmailOutboxId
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

        var now = DateTime.UtcNow;
        var candidate = await db.SystemEmailOutbox.IgnoreQueryFilters()
            .Where(item =>
                item.Attempts < maxAttempts &&
                ((item.Status == "Pending" && item.NextAttemptAt <= now) ||
                 (item.Status == "Processing" && item.LeaseExpiresAt <= now)))
            .OrderBy(item => item.NextAttemptAt)
            .ThenBy(item => item.EmailOutboxId)
            .FirstOrDefaultAsync(cancellationToken);

        if (candidate == null)
            return null;

        candidate.Status = "Processing";
        candidate.Attempts += 1;
        candidate.LeaseToken = leaseToken;
        candidate.LeaseExpiresAt = now.AddSeconds(leaseSeconds);
        await db.SaveChangesAsync(cancellationToken);
        return candidate;
    }

    public static async Task<CommunicationDeliveryResult> ProcessAsync(
        TaskTuneDbContext db,
        ITransactionalEmailSender sender,
        SystemEmailOutbox item,
        int maxAttempts = DefaultMaxAttempts,
        DateTime? nowUtc = null,
        CancellationToken cancellationToken = default)
    {
        maxAttempts = Math.Clamp(maxAttempts, 1, 20);
        var now = DateTime.SpecifyKind(nowUtc ?? DateTime.UtcNow, DateTimeKind.Utc);
        if (item.Status != "Processing" || item.LeaseToken == null || !await OwnsLeaseAsync(db, item, cancellationToken))
            return CommunicationDeliveryResult.LeaseLost;

        try
        {
            await sender.SendCommunicationAsync(
                item.RecipientEmail, [], item.Subject, item.Body, item.IdempotencyKey, cancellationToken);

            var updated = await UpdateAsync(db, item, row =>
            {
                row.Status = "Sent";
                row.SentAt = now;
                row.LastError = null;
                row.LeaseToken = null;
                row.LeaseExpiresAt = null;
            }, setters => setters
                .SetProperty(x => x.Status, "Sent")
                .SetProperty(x => x.SentAt, now)
                .SetProperty(x => x.LastError, (string?)null)
                .SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.LeaseExpiresAt, (DateTime?)null), cancellationToken);

            return updated ? CommunicationDeliveryResult.Sent : CommunicationDeliveryResult.LeaseLost;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            var deadLetter = item.Attempts >= maxAttempts;
            var exponent = Math.Clamp(item.Attempts - 1, 0, 8);
            var retryAt = now.AddSeconds(Math.Min(3600, 15 * Math.Pow(2, exponent)));
            var safeError = exception is SmtpException
                ? "SMTP delivery failed; remote acceptance may be uncertain. Review provider logs before manual replay."
                : "System email delivery adapter failed. Review worker diagnostics before manual replay.";

            var updated = await UpdateAsync(db, item, row =>
            {
                row.Status = deadLetter ? "DeadLetter" : "Pending";
                row.NextAttemptAt = retryAt;
                row.LastError = safeError;
                row.LeaseToken = null;
                row.LeaseExpiresAt = null;
            }, setters => setters
                .SetProperty(x => x.Status, deadLetter ? "DeadLetter" : "Pending")
                .SetProperty(x => x.NextAttemptAt, retryAt)
                .SetProperty(x => x.LastError, safeError)
                .SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.LeaseExpiresAt, (DateTime?)null), cancellationToken);

            if (!updated)
                return CommunicationDeliveryResult.LeaseLost;
            return deadLetter ? CommunicationDeliveryResult.DeadLettered : CommunicationDeliveryResult.RetryScheduled;
        }
    }

    public static async Task<bool> ReplayDeadLetterAsync(
        TaskTuneDbContext db,
        long emailOutboxId,
        CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var query = db.SystemEmailOutbox.IgnoreQueryFilters()
            .Where(x => x.EmailOutboxId == emailOutboxId && x.Status == "DeadLetter");

        if (db.Database.IsRelational())
        {
            return await query.ExecuteUpdateAsync(setters => setters
                .SetProperty(x => x.Status, "Pending")
                .SetProperty(x => x.Attempts, 0)
                .SetProperty(x => x.NextAttemptAt, now)
                .SetProperty(x => x.LastError, (string?)null)
                .SetProperty(x => x.LeaseToken, (Guid?)null)
                .SetProperty(x => x.LeaseExpiresAt, (DateTime?)null),
                cancellationToken) == 1;
        }

        var row = await query.SingleOrDefaultAsync(cancellationToken);
        if (row == null) return false;
        row.Status = "Pending";
        row.Attempts = 0;
        row.NextAttemptAt = now;
        row.LastError = null;
        row.LeaseToken = null;
        row.LeaseExpiresAt = null;
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    public static async Task<SystemEmailQueueMetrics> GetMetricsAsync(
        TaskTuneDbContext db,
        DateTime? nowUtc = null,
        CancellationToken cancellationToken = default)
    {
        var now = DateTime.SpecifyKind(nowUtc ?? DateTime.UtcNow, DateTimeKind.Utc);
        var pending = await db.SystemEmailOutbox.IgnoreQueryFilters().CountAsync(x => x.Status == "Pending", cancellationToken);
        var processing = await db.SystemEmailOutbox.IgnoreQueryFilters().CountAsync(x => x.Status == "Processing", cancellationToken);
        var deadLetter = await db.SystemEmailOutbox.IgnoreQueryFilters().CountAsync(x => x.Status == "DeadLetter", cancellationToken);
        var oldestCreated = await db.SystemEmailOutbox.IgnoreQueryFilters()
            .Where(x => x.Status == "Pending")
            .OrderBy(x => x.CreatedAt)
            .Select(x => (DateTime?)x.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);

        var ageSec = oldestCreated.HasValue ? Math.Max(0, (now - oldestCreated.Value).TotalSeconds) : 0;
        return new SystemEmailQueueMetrics(pending, processing, deadLetter, Math.Round(ageSec, 2));
    }

    private static async Task<bool> OwnsLeaseAsync(TaskTuneDbContext db, SystemEmailOutbox item, CancellationToken ct) =>
        await db.SystemEmailOutbox.IgnoreQueryFilters().AnyAsync(
            row => row.EmailOutboxId == item.EmailOutboxId && row.Status == "Processing" && row.LeaseToken == item.LeaseToken, ct);

    private static async Task<bool> UpdateAsync(
        TaskTuneDbContext db,
        SystemEmailOutbox item,
        Action<SystemEmailOutbox> applyInMemory,
        Action<Microsoft.EntityFrameworkCore.Query.UpdateSettersBuilder<SystemEmailOutbox>> setters,
        CancellationToken ct)
    {
        var query = db.SystemEmailOutbox.IgnoreQueryFilters().Where(row =>
            row.EmailOutboxId == item.EmailOutboxId && row.Status == "Processing" && row.LeaseToken == item.LeaseToken);
        if (db.Database.IsRelational())
            return await query.ExecuteUpdateAsync(setters, ct) == 1;

        var row = await query.SingleOrDefaultAsync(ct);
        if (row == null) return false;
        applyInMemory(row);
        await db.SaveChangesAsync(ct);
        return true;
    }
}
