using System.Data;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support;

public enum AiQuotaReservationStatus
{
    Reserved,
    AiSuspended,
    TenantSuspended,
    FeatureDisabled,
    NoActiveSubscription,
    QuotaExceeded,
    InvalidRequest,
    TenantContextMismatch
}

public sealed record AiQuotaReservationResult(
    AiQuotaReservationStatus Status,
    long? ReservationId,
    string IdempotencyKey,
    long UsedTokens,
    long ActiveReservedTokens,
    long? MonthlyTokenLimit,
    string Message);

public sealed class TenantAiQuotaReservationService(
    TaskTuneDbContext db,
    TenantEntitlementService entitlements,
    TenantUsageMeterService usageMeter)
{
    public async Task<AiQuotaReservationResult> TryReserveAsync(
        int companyId,
        int userId,
        string agentCode,
        string? featureCode,
        long reserveTokens = 2000,
        string? idempotencyKey = null,
        CancellationToken cancellationToken = default)
    {
        if (companyId <= 0 || userId <= 0 || string.IsNullOrWhiteSpace(agentCode) || reserveTokens <= 0)
            return new(AiQuotaReservationStatus.InvalidRequest, null, string.Empty, 0, 0, null, "Invalid AI quota reservation request.");

        if (!db.CurrentTenantId.HasValue || db.CurrentTenantId.Value != companyId)
            return new(AiQuotaReservationStatus.TenantContextMismatch, null, string.Empty, 0, 0, null, "Authenticated tenant context mismatch.");

        var company = await db.Companies
            .AsNoTracking()
            .Where(c => c.CompanyId == companyId)
            .Select(c => new { c.CompanyId, c.Status, c.AiSuspended, c.AiSuspensionReason })
            .FirstOrDefaultAsync(cancellationToken);

        if (company == null || !string.Equals(company.Status, "Active", StringComparison.OrdinalIgnoreCase))
            return new(AiQuotaReservationStatus.TenantSuspended, null, string.Empty, 0, 0, null, "Company workspace is suspended or inactive.");

        if (company.AiSuspended)
            return new(AiQuotaReservationStatus.AiSuspended, null, string.Empty, 0, 0, null,
                string.IsNullOrWhiteSpace(company.AiSuspensionReason)
                    ? "AI features are temporarily suspended for this workspace."
                    : company.AiSuspensionReason);

        if (!string.IsNullOrWhiteSpace(featureCode))
        {
            var featureAccess = await entitlements.GetFeatureAccessAsync(companyId, featureCode, cancellationToken);
            if (!featureAccess.Enabled)
                return new(AiQuotaReservationStatus.FeatureDisabled, null, string.Empty, 0, 0, null, featureAccess.Reason);
        }

        var normalizedKey = string.IsNullOrWhiteSpace(idempotencyKey)
            ? $"{agentCode}:{Guid.NewGuid():N}"
            : idempotencyKey.Trim();
        if (normalizedKey.Length < 16)
            normalizedKey = $"{normalizedKey}:{Guid.NewGuid():N}";
        if (normalizedKey.Length > 128)
            normalizedKey = normalizedKey[..128];

        await using var transaction = db.Database.IsRelational()
            ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken)
            : null;

        TenantSubscription? subscription;
        if (db.Database.IsRelational())
        {
            subscription = await db.TenantSubscriptions
                .FromSqlInterpolated($"SELECT * FROM dbo.TenantSubscriptions WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = {companyId}")
                .Include(item => item.Plan)
                .SingleOrDefaultAsync(cancellationToken);
        }
        else
        {
            subscription = await db.TenantSubscriptions
                .Include(item => item.Plan)
                .SingleOrDefaultAsync(item => item.CompanyId == companyId, cancellationToken);
        }

        var now = DateTime.UtcNow;
        if (subscription == null ||
            (!string.Equals(subscription.Status, "Active", StringComparison.OrdinalIgnoreCase) &&
             !string.Equals(subscription.Status, "Trial", StringComparison.OrdinalIgnoreCase)) ||
            subscription.StartsAt > now ||
            (subscription.EndsAt.HasValue && subscription.EndsAt.Value <= now) ||
            !subscription.Plan.IsActive)
        {
            if (transaction != null) await transaction.RollbackAsync(cancellationToken);
            return new(AiQuotaReservationStatus.NoActiveSubscription, null, normalizedKey, 0, 0, null,
                "An active or trial subscription is required to use AI agents.");
        }

        var existing = await db.TenantAiUsageReservations
            .SingleOrDefaultAsync(r => r.CompanyId == companyId && r.IdempotencyKey == normalizedKey, cancellationToken);
        if (existing != null)
        {
            if (transaction != null) await transaction.CommitAsync(cancellationToken);
            return new(AiQuotaReservationStatus.Reserved, existing.ReservationId, normalizedKey, 0, existing.ReservedTokens,
                subscription.Plan.MonthlyAiTokenLimit, "Existing reservation reused.");
        }

        var monthStart = new DateTime(now.Year, now.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var monthEnd = monthStart.AddMonths(1);
        var yearMonth = now.Year * 100 + now.Month;

        var usedTokens = await db.TenantUsageEvents
            .Where(u => u.CompanyId == companyId && u.MeterCode == "ai.tokens" && u.OccurredAt >= monthStart && u.OccurredAt < monthEnd)
            .Select(u => (long?)u.Quantity)
            .SumAsync(cancellationToken) ?? 0L;

        // Successful provider calls without usage metadata remain "not reported" in the usage
        // ledger. Keep their original reservation as a conservative quota charge so missing
        // metadata cannot silently make the monthly cap unlimited.
        var settledWithoutUsage = await db.TenantAiUsageReservations
            .Where(r => r.CompanyId == companyId && r.PeriodYearMonth == yearMonth &&
                        r.Status == "Settled" && r.SettledTokens == null &&
                        r.CreatedAt >= monthStart && r.CreatedAt < monthEnd)
            .Select(r => (long?)r.ReservedTokens)
            .SumAsync(cancellationToken) ?? 0L;
        usedTokens += settledWithoutUsage;

        var activeReserved = await db.TenantAiUsageReservations
            .Where(r => r.CompanyId == companyId && r.PeriodYearMonth == yearMonth && r.Status == "Reserved" && r.ExpiresAt > now)
            .Select(r => (long?)r.ReservedTokens)
            .SumAsync(cancellationToken) ?? 0L;

        var limit = subscription.Plan.MonthlyAiTokenLimit;
        if (limit.HasValue && usedTokens + activeReserved + reserveTokens > limit.Value)
        {
            if (transaction != null) await transaction.RollbackAsync(cancellationToken);
            return new(
                AiQuotaReservationStatus.QuotaExceeded,
                null,
                normalizedKey,
                usedTokens,
                activeReserved,
                limit,
                $"Monthly AI token quota reached ({usedTokens + activeReserved}/{limit.Value} tokens allocated). Upgrade your plan to continue.");
        }

        var reservation = new TenantAiUsageReservation
        {
            CompanyId = companyId,
            UserId = userId,
            AgentCode = agentCode,
            ReservedTokens = reserveTokens,
            Status = "Reserved",
            IdempotencyKey = normalizedKey,
            PeriodYearMonth = yearMonth,
            ExpiresAt = now.AddMinutes(5),
            CreatedAt = now
        };

        db.TenantAiUsageReservations.Add(reservation);
        await db.SaveChangesAsync(cancellationToken);
        if (transaction != null) await transaction.CommitAsync(cancellationToken);

        return new(
            AiQuotaReservationStatus.Reserved,
            reservation.ReservationId,
            normalizedKey,
            usedTokens,
            activeReserved + reserveTokens,
            limit,
            "AI quota reserved.");
    }

    public async System.Threading.Tasks.Task SettleAsync(
        long reservationId,
        int companyId,
        int? userId,
        string agentCode,
        string provider,
        string model,
        long? inputTokens,
        long? outputTokens,
        long? totalTokens,
        int latencyMs,
        string? apiKeyId = null,
        string? apiKeyLabel = null,
        string? apiKeyMasked = null,
        CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var reservation = await db.TenantAiUsageReservations
            .SingleOrDefaultAsync(r => r.ReservationId == reservationId && r.CompanyId == companyId, cancellationToken);

        if (reservation != null && reservation.Status == "Reserved")
        {
            reservation.Status = "Settled";
            reservation.SettledTokens = totalTokens;
            reservation.SettledAt = now;

            if (totalTokens is > 0)
            {
                var settleKey = $"settle:{reservation.IdempotencyKey}";
                if (settleKey.Length > 128) settleKey = settleKey[..128];
                usageMeter.AddAiTokenUsageEvent(totalTokens.Value, settleKey, agentCode, now);
            }
        }

        db.AiProviderCostLedgers.Add(new AiProviderCostLedger
        {
            CompanyId = companyId,
            UserId = userId,
            AgentCode = agentCode,
            Provider = string.IsNullOrWhiteSpace(provider) ? "groq" : provider,
            Model = string.IsNullOrWhiteSpace(model) ? "unknown" : model,
            InputTokens = inputTokens,
            OutputTokens = outputTokens,
            TotalTokens = totalTokens,
            EstimatedCostMicrosUsd = EstimateMicrosUsd(provider, inputTokens, outputTokens, totalTokens),
            LatencyMs = Math.Max(0, latencyMs),
            Succeeded = true,
            ApiKeyId = Truncate(apiKeyId, 64),
            ApiKeyLabel = Truncate(apiKeyLabel, 120),
            ApiKeyMasked = Truncate(apiKeyMasked, 40),
            CreatedAt = now
        });

        await db.SaveChangesAsync(cancellationToken);
    }

    public async System.Threading.Tasks.Task ReleaseAsync(
        long reservationId,
        int companyId,
        int? userId,
        string agentCode,
        string provider,
        string model,
        int latencyMs,
        string errorCode,
        string? apiKeyId = null,
        string? apiKeyLabel = null,
        string? apiKeyMasked = null,
        CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var reservation = await db.TenantAiUsageReservations
            .SingleOrDefaultAsync(r => r.ReservationId == reservationId && r.CompanyId == companyId, cancellationToken);

        if (reservation != null && reservation.Status == "Reserved")
        {
            reservation.Status = "Released";
            reservation.SettledAt = now;
        }

        db.AiProviderCostLedgers.Add(new AiProviderCostLedger
        {
            CompanyId = companyId,
            UserId = userId,
            AgentCode = agentCode,
            Provider = string.IsNullOrWhiteSpace(provider) ? "groq" : provider,
            Model = string.IsNullOrWhiteSpace(model) ? "unknown" : model,
            LatencyMs = Math.Max(0, latencyMs),
            Succeeded = false,
            ErrorCode = Truncate(errorCode, 100),
            ApiKeyId = Truncate(apiKeyId, 64),
            ApiKeyLabel = Truncate(apiKeyLabel, 120),
            ApiKeyMasked = Truncate(apiKeyMasked, 40),
            CreatedAt = now
        });

        await db.SaveChangesAsync(cancellationToken);
    }

    public async System.Threading.Tasks.Task RecordKeyFailoverAttemptAsync(
        int companyId,
        int? userId,
        string agentCode,
        string provider,
        string model,
        int latencyMs,
        string errorCode,
        string? apiKeyId,
        string? apiKeyLabel,
        string? apiKeyMasked,
        CancellationToken cancellationToken = default)
    {
        db.AiProviderCostLedgers.Add(new AiProviderCostLedger
        {
            CompanyId = companyId,
            UserId = userId,
            AgentCode = agentCode,
            Provider = string.IsNullOrWhiteSpace(provider) ? "groq" : provider,
            Model = string.IsNullOrWhiteSpace(model) ? "unknown" : model,
            LatencyMs = Math.Max(0, latencyMs),
            Succeeded = false,
            ErrorCode = Truncate(errorCode, 100),
            ApiKeyId = Truncate(apiKeyId, 64),
            ApiKeyLabel = Truncate(apiKeyLabel, 120),
            ApiKeyMasked = Truncate(apiKeyMasked, 40),
            CreatedAt = DateTime.UtcNow
        });

        await db.SaveChangesAsync(cancellationToken);
    }

    private static string? Truncate(string? value, int maxLen) =>
        string.IsNullOrWhiteSpace(value)
            ? null
            : value.Trim().Length > maxLen ? value.Trim()[..maxLen] : value.Trim();

    private static long? EstimateMicrosUsd(string? provider, long? inputTokens, long? outputTokens, long? totalTokens)
    {
        if (!totalTokens.HasValue && !inputTokens.HasValue && !outputTokens.HasValue)
            return null;

        // Rough blended micro-USD per 1M tokens: Groq (~$0.59 in / $0.79 out), OpenAI (~$2.50 in / $10 out).
        var isOpenAi = string.Equals(provider, "openai", StringComparison.OrdinalIgnoreCase);
        var inRate = isOpenAi ? 2.50m : 0.59m;
        var outRate = isOpenAi ? 10.00m : 0.79m;
        var inTok = inputTokens ?? 0;
        var outTok = outputTokens ?? Math.Max(0, (totalTokens ?? 0) - inTok);
        var usd = (inTok / 1_000_000m) * inRate + (outTok / 1_000_000m) * outRate;
        return (long)Math.Round(usd * 1_000_000m, MidpointRounding.AwayFromZero);
    }
}
