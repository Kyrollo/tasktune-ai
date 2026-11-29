using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;

namespace TaskTune.Infrastructure.Services;

public sealed record SecurityChainVerificationResult(
    bool IsValid,
    int VerifiedCount,
    long? BrokenAtEventId,
    string Message);

/// <summary>
/// Append-only SHA-256 hash-chained security event logger.
/// </summary>
public static class SecurityEventLogger
{
    public static readonly string GenesisHash = new('0', 64);

    public static string ComputeEventHash(
        string prevHashHex,
        int? companyId,
        int? userId,
        string eventType,
        string severity,
        string? ipAddress,
        string? requestPath,
        string actionTaken,
        string? detailsJson,
        DateTime createdAtUtc)
    {
        var canonical = string.Join("|",
            prevHashHex,
            companyId?.ToString() ?? "null",
            userId?.ToString() ?? "null",
            eventType,
            severity,
            ipAddress ?? "",
            requestPath ?? "",
            actionTaken,
            detailsJson ?? "",
            createdAtUtc.ToUniversalTime().ToString("O"));

        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant();
    }

    public static async System.Threading.Tasks.Task<SecurityEvent> AppendAsync(
        TaskTuneDbContext db,
        int? companyId,
        int? userId,
        string eventType,
        string severity,
        string? ipAddress,
        string? userAgent,
        string? requestPath,
        string actionTaken,
        object? details = null,
        CancellationToken cancellationToken = default)
    {
        var lastHash = await db.SecurityEvents.AsNoTracking()
            .OrderByDescending(e => e.SecurityEventId)
            .Select(e => e.EventHashHex)
            .FirstOrDefaultAsync(cancellationToken) ?? GenesisHash;

        var now = DateTime.UtcNow;
        var detailsJson = details != null ? JsonSerializer.Serialize(details) : null;
        var normType = Truncate(eventType, 64) ?? "SecurityEvent";
        var normSeverity = Truncate(severity, 16) ?? "Info";
        var normIp = Truncate(ipAddress, 45);
        var normUa = Truncate(userAgent, 500);
        var normPath = Truncate(requestPath, 260);
        var normAction = Truncate(actionTaken, 64) ?? "Logged";

        var hash = ComputeEventHash(
            lastHash, companyId, userId, normType, normSeverity,
            normIp, normPath, normAction, detailsJson, now);

        var entry = new SecurityEvent
        {
            CompanyId = companyId,
            UserId = userId,
            EventType = normType,
            Severity = normSeverity,
            IpAddress = normIp,
            UserAgent = normUa,
            RequestPath = normPath,
            ActionTaken = normAction,
            DetailsJson = detailsJson,
            PrevHashHex = lastHash,
            EventHashHex = hash,
            CreatedAt = now
        };

        db.SecurityEvents.Add(entry);
        await db.SaveChangesAsync(cancellationToken);
        return entry;
    }

    public static async System.Threading.Tasks.Task<SecurityChainVerificationResult> VerifyChainIntegrityAsync(
        TaskTuneDbContext db,
        CancellationToken cancellationToken = default)
    {
        var events = await db.SecurityEvents.AsNoTracking()
            .OrderBy(e => e.SecurityEventId)
            .ToListAsync(cancellationToken);

        if (events.Count == 0)
            return new(true, 0, null, "No security events recorded yet; hash chain is intact.");

        var expectedPrev = GenesisHash;
        foreach (var ev in events)
        {
            if (!string.Equals(ev.PrevHashHex, expectedPrev, StringComparison.OrdinalIgnoreCase))
            {
                return new(false, 0, ev.SecurityEventId,
                    $"Chain link mismatch at event #{ev.SecurityEventId} (PrevHashHex does not match prior event).");
            }

            var recomputed = ComputeEventHash(
                ev.PrevHashHex,
                ev.CompanyId,
                ev.UserId,
                ev.EventType,
                ev.Severity,
                ev.IpAddress,
                ev.RequestPath,
                ev.ActionTaken,
                ev.DetailsJson,
                ev.CreatedAt);

            if (!string.Equals(ev.EventHashHex, recomputed, StringComparison.OrdinalIgnoreCase))
            {
                return new(false, 0, ev.SecurityEventId,
                    $"Digest tampering detected at event #{ev.SecurityEventId}.");
            }

            expectedPrev = ev.EventHashHex;
        }

        return new(true, events.Count, null, $"Verified {events.Count} tamper-evident hash-chained security event(s).");
    }

    private static string? Truncate(string? value, int maxLen) =>
        string.IsNullOrWhiteSpace(value) ? null : (value.Length <= maxLen ? value : value[..maxLen]);
}
