using System.Net.Mail;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support;

public enum CommunicationDeliveryResult { Sent, RetryScheduled, DeadLettered, LeaseLost }

/// <summary>Processes one already leased outbox row. Retry delays are deterministic and the
/// stable idempotency key is passed to the provider for duplicate suppression.</summary>
public static class CommunicationOutboxDeliveryProcessor
{
    public static async Task<CommunicationDeliveryResult> ProcessAsync(
        TaskTuneDbContext db,
        ITransactionalEmailSender sender,
        CommunicationOutbox item,
        int maxAttempts = 5,
        DateTime? nowUtc = null,
        CancellationToken cancellationToken = default)
    {
        maxAttempts = Math.Clamp(maxAttempts, 1, 20);
        var now = DateTime.SpecifyKind(nowUtc ?? DateTime.UtcNow, DateTimeKind.Utc);
        if (item.Status != "Processing" || item.LeaseToken == null || !await OwnsLeaseAsync(db, item, cancellationToken))
            return CommunicationDeliveryResult.LeaseLost;

        try
        {
            var cc = JsonSerializer.Deserialize<List<string>>(item.CcEmailsJson) ?? [];
            await sender.SendCommunicationAsync(
                item.RecipientEmail, cc, item.Subject, item.Body, item.IdempotencyKey, cancellationToken);

            var sentAt = now;
            var updated = await UpdateAsync(db, item, row =>
            {
                row.Status = "Sent";
                row.SentAt = sentAt;
                row.LastError = null;
                row.LeaseToken = null;
                row.LeaseExpiresAt = null;
            }, setters => setters
                .SetProperty(x => x.Status, "Sent")
                .SetProperty(x => x.SentAt, sentAt)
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
                : "Delivery adapter failed. Review worker diagnostics before manual replay.";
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
            if (!updated) return CommunicationDeliveryResult.LeaseLost;
            return deadLetter ? CommunicationDeliveryResult.DeadLettered : CommunicationDeliveryResult.RetryScheduled;
        }
    }

    private static async Task<bool> OwnsLeaseAsync(TaskTuneDbContext db, CommunicationOutbox item, CancellationToken ct) =>
        await db.CommunicationOutbox.IgnoreQueryFilters().AnyAsync(
            row => row.OutboxId == item.OutboxId && row.Status == "Processing" && row.LeaseToken == item.LeaseToken, ct);

    private static async Task<bool> UpdateAsync(
        TaskTuneDbContext db,
        CommunicationOutbox item,
        Action<CommunicationOutbox> applyInMemory,
        Action<Microsoft.EntityFrameworkCore.Query.UpdateSettersBuilder<CommunicationOutbox>> setters,
        CancellationToken ct)
    {
        var query = db.CommunicationOutbox.IgnoreQueryFilters().Where(row =>
            row.OutboxId == item.OutboxId && row.Status == "Processing" && row.LeaseToken == item.LeaseToken);
        if (db.Database.IsRelational())
            return await query.ExecuteUpdateAsync(setters, ct) == 1;

        var row = await query.SingleOrDefaultAsync(ct);
        if (row == null) return false;
        applyInMemory(row);
        await db.SaveChangesAsync(ct);
        return true;
    }
}

