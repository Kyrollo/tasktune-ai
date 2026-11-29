using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.API.Support.Security;

public sealed class ThreatGuardService
{
    private sealed class WindowBucket
    {
        public readonly object Sync = new();
        public int Count;
        public DateTimeOffset WindowStartUtc;
    }

    private static readonly string[] ExploitSignatures =
    [
        "../",
        "..\\",
        "%2e%2e",
        "<script",
        "javascript:",
        "union select",
        "union+select",
        "' or '1'='1",
        ";--",
        "/.env",
        "/.git",
        "/wp-admin",
        "/phpmyadmin"
    ];

    private readonly ConcurrentDictionary<string, WindowBucket> _loginFailures = new();
    private readonly ConcurrentDictionary<string, WindowBucket> _scannerBursts = new();
    private readonly ConcurrentDictionary<string, WindowBucket> _probeBursts = new();
    private readonly ConcurrentDictionary<string, DateTimeOffset> _blockedIpsCache = new(StringComparer.OrdinalIgnoreCase);

    private readonly IConfiguration _configuration;
    private readonly IHttpClientFactory _httpClientFactory;

    public ThreatGuardService(IConfiguration configuration, IHttpClientFactory httpClientFactory)
    {
        _configuration = configuration;
        _httpClientFactory = httpClientFactory;
    }

    public static bool ContainsExploitProbe(string? path, string? query)
    {
        var raw = $"{path}{query}";
        if (string.IsNullOrWhiteSpace(raw)) return false;

        string decoded;
        try
        {
            decoded = Uri.UnescapeDataString(raw);
        }
        catch
        {
            decoded = raw;
        }

        var lower = decoded.ToLowerInvariant();
        var rawLower = raw.ToLowerInvariant();
        foreach (var sig in ExploitSignatures)
        {
            if (lower.Contains(sig, StringComparison.Ordinal) || rawLower.Contains(sig, StringComparison.Ordinal))
                return true;
        }
        return false;
    }

    public async Task<SecurityBlockedTarget?> GetActiveIpBlockAsync(
        TaskTuneDbContext db,
        string? ipAddress,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(ipAddress))
            return null;

        var now = DateTime.UtcNow;
        if (_blockedIpsCache.TryGetValue(ipAddress, out var cachedExpiry) && cachedExpiry <= DateTimeOffset.UtcNow)
        {
            _blockedIpsCache.TryRemove(ipAddress, out _);
        }

        var active = await db.SecurityBlockedTargets
            .Where(b => b.TargetType == "IP" &&
                        b.TargetValue == ipAddress &&
                        b.UnblockedAt == null &&
                        b.ExpiresAt > now)
            .OrderByDescending(b => b.ExpiresAt)
            .FirstOrDefaultAsync(cancellationToken);

        if (active != null)
        {
            _blockedIpsCache[ipAddress] = new DateTimeOffset(DateTime.SpecifyKind(active.ExpiresAt, DateTimeKind.Utc));
        }

        return active;
    }

    public bool IsFastBlocked(string? ipAddress)
    {
        if (string.IsNullOrWhiteSpace(ipAddress)) return false;
        if (_blockedIpsCache.TryGetValue(ipAddress, out var expiry))
        {
            if (expiry > DateTimeOffset.UtcNow)
                return true;
            _blockedIpsCache.TryRemove(ipAddress, out _);
        }
        return false;
    }

    public void InvalidateIpCache(string ipAddress)
    {
        _blockedIpsCache.TryRemove(ipAddress, out _);
    }

    public async Task<bool> RecordLoginFailureAndMaybeBlockAsync(
        TaskTuneDbContext db,
        string ipAddress,
        string? userAgent,
        string? path,
        CancellationToken cancellationToken = default)
    {
        var threshold = _configuration.GetValue<int?>("ThreatGuard:LoginFailureThreshold") ?? 8;
        var count = IncrementWindow(_loginFailures, ipAddress, TimeSpan.FromMinutes(5));
        if (count < threshold)
            return false;

        await BlockIpAsync(
            db,
            companyId: null,
            ipAddress: ipAddress,
            reason: $"Auto-blocked after {count} failed login attempts in 5 minutes.",
            source: "ThreatGuard",
            duration: TimeSpan.FromMinutes(15),
            eventType: "BruteForceAutoBlocked",
            severity: "High",
            userAgent: userAgent,
            path: path,
            cancellationToken: cancellationToken);
        return true;
    }

    public async Task<bool> RecordExploitProbeAndMaybeBlockAsync(
        TaskTuneDbContext db,
        int? companyId,
        int? userId,
        string ipAddress,
        string? userAgent,
        string? path,
        string? query,
        CancellationToken cancellationToken = default)
    {
        var count = IncrementWindow(_probeBursts, ipAddress, TimeSpan.FromMinutes(10));
        await SecurityEventLogger.AppendAsync(
            db, companyId, userId,
            "ExploitProbeDetected", "High", ipAddress, userAgent, path,
            count >= 3 ? "BlockedAndAutoBanned" : "Rejected",
            new { query = Truncate(query, 200), probeCount = count },
            cancellationToken);

        if (count < 3)
            return false;

        await BlockIpAsync(
            db,
            companyId: companyId,
            ipAddress: ipAddress,
            reason: $"Auto-blocked after {count} exploit probe attempts (traversal/XSS/SQLi).",
            source: "ThreatGuard",
            duration: TimeSpan.FromMinutes(30),
            eventType: "ExploitProbeAutoBlocked",
            severity: "Critical",
            userAgent: userAgent,
            path: path,
            cancellationToken: cancellationToken);
        return true;
    }

    public async Task<bool> RecordSuspiciousStatusAndMaybeBlockAsync(
        TaskTuneDbContext db,
        int? companyId,
        int? userId,
        string ipAddress,
        string? userAgent,
        string? path,
        int statusCode,
        CancellationToken cancellationToken = default)
    {
        var threshold = _configuration.GetValue<int?>("ThreatGuard:ScannerBurstThreshold") ?? 45;
        var count = IncrementWindow(_scannerBursts, ipAddress, TimeSpan.FromMinutes(1));
        if (count < threshold)
            return false;

        await BlockIpAsync(
            db,
            companyId: companyId,
            ipAddress: ipAddress,
            reason: $"Auto-blocked after {count} unauthorized/not-found scanner responses ({statusCode}) in 1 minute.",
            source: "ThreatGuard",
            duration: TimeSpan.FromMinutes(10),
            eventType: "ScannerBurstAutoBlocked",
            severity: "High",
            userAgent: userAgent,
            path: path,
            cancellationToken: cancellationToken);
        return true;
    }

    public async Task<SecurityBlockedTarget> BlockIpAsync(
        TaskTuneDbContext db,
        int? companyId,
        string ipAddress,
        string reason,
        string source,
        TimeSpan duration,
        string eventType = "IpBlocked",
        string severity = "High",
        string? userAgent = null,
        string? path = null,
        CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var expiresAt = now.Add(duration);

        var existing = await db.SecurityBlockedTargets
            .Where(b => b.TargetType == "IP" &&
                        b.TargetValue == ipAddress &&
                        b.UnblockedAt == null &&
                        b.ExpiresAt > now)
            .FirstOrDefaultAsync(cancellationToken);

        if (existing != null)
        {
            existing.HitCount += 1;
            if (expiresAt > existing.ExpiresAt)
                existing.ExpiresAt = expiresAt;
            existing.Reason = reason;
            await db.SaveChangesAsync(cancellationToken);
            _blockedIpsCache[ipAddress] = new DateTimeOffset(DateTime.SpecifyKind(existing.ExpiresAt, DateTimeKind.Utc));
            return existing;
        }

        var cloudflareRuleId = await TrySyncCloudflareBlockAsync(ipAddress, reason, cancellationToken);
        var entry = new SecurityBlockedTarget
        {
            CompanyId = companyId,
            TargetType = "IP",
            TargetValue = ipAddress,
            Reason = reason,
            Source = source,
            HitCount = 1,
            CloudflareRuleId = cloudflareRuleId,
            BlockedAt = now,
            ExpiresAt = expiresAt
        };
        db.SecurityBlockedTargets.Add(entry);
        await db.SaveChangesAsync(cancellationToken);

        _blockedIpsCache[ipAddress] = new DateTimeOffset(DateTime.SpecifyKind(expiresAt, DateTimeKind.Utc));

        await SecurityEventLogger.AppendAsync(
            db, companyId, null, eventType, severity, ipAddress, userAgent, path,
            "AutoBlockedIP",
            new { blockId = entry.BlockId, expiresAt, cloudflareSynced = cloudflareRuleId != null },
            cancellationToken);

        return entry;
    }

    public async Task<bool> UnblockAsync(
        TaskTuneDbContext db,
        SecurityBlockedTarget block,
        int actorUserId,
        CancellationToken cancellationToken = default)
    {
        block.UnblockedAt = DateTime.UtcNow;
        block.UnblockedByUserId = actorUserId;
        await db.SaveChangesAsync(cancellationToken);

        if (string.Equals(block.TargetType, "IP", StringComparison.OrdinalIgnoreCase))
            _blockedIpsCache.TryRemove(block.TargetValue, out _);

        if (!string.IsNullOrWhiteSpace(block.CloudflareRuleId))
            await TryDeleteCloudflareRuleAsync(block.CloudflareRuleId, cancellationToken);

        await SecurityEventLogger.AppendAsync(
            db, block.CompanyId, actorUserId,
            "IpUnblocked", "Info", block.TargetValue, null, "/api/security/blocks",
            "ManualUnblock", new { block.BlockId },
            cancellationToken);

        return true;
    }

    private async Task<string?> TrySyncCloudflareBlockAsync(string ipAddress, string reason, CancellationToken cancellationToken)
    {
        var zoneId = _configuration["Cloudflare:ZoneId"]?.Trim();
        var apiToken = _configuration["Cloudflare:ApiToken"]?.Trim();
        if (string.IsNullOrWhiteSpace(zoneId) || string.IsNullOrWhiteSpace(apiToken))
            return null;

        try
        {
            var client = _httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(5);
            using var req = new HttpRequestMessage(
                HttpMethod.Post,
                $"https://api.cloudflare.com/client/v4/zones/{zoneId}/firewall/access_rules/rules")
            {
                Content = JsonContent.Create(new
                {
                    mode = "block",
                    configuration = new { target = "ip", value = ipAddress },
                    notes = $"TaskTune ThreatGuard: {Truncate(reason, 120)}"
                })
            };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiToken);
            using var res = await client.SendAsync(req, cancellationToken);
            if (!res.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(cancellationToken));
            if (doc.RootElement.TryGetProperty("result", out var result) &&
                result.TryGetProperty("id", out var idEl))
            {
                return idEl.GetString();
            }
        }
        catch
        {
            // Never let Cloudflare sync failure prevent local ThreatGuard enforcement.
        }
        return null;
    }

    private async Task TryDeleteCloudflareRuleAsync(string ruleId, CancellationToken cancellationToken)
    {
        var zoneId = _configuration["Cloudflare:ZoneId"]?.Trim();
        var apiToken = _configuration["Cloudflare:ApiToken"]?.Trim();
        if (string.IsNullOrWhiteSpace(zoneId) || string.IsNullOrWhiteSpace(apiToken))
            return;

        try
        {
            var client = _httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(5);
            using var req = new HttpRequestMessage(
                HttpMethod.Delete,
                $"https://api.cloudflare.com/client/v4/zones/{zoneId}/firewall/access_rules/rules/{ruleId}");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiToken);
            await client.SendAsync(req, cancellationToken);
        }
        catch
        {
            // Ignore cleanup errors.
        }
    }

    private static int IncrementWindow(ConcurrentDictionary<string, WindowBucket> map, string key, TimeSpan window)
    {
        if (map.Count > 50_000)
            map.Clear();

        var now = DateTimeOffset.UtcNow;
        var bucket = map.GetOrAdd(key, _ => new WindowBucket { Count = 0, WindowStartUtc = now });
        lock (bucket.Sync)
        {
            if (now - bucket.WindowStartUtc > window)
            {
                bucket.WindowStartUtc = now;
                bucket.Count = 1;
            }
            else
            {
                bucket.Count += 1;
            }
            return bucket.Count;
        }
    }

    private static string? Truncate(string? value, int maxLen) =>
        string.IsNullOrWhiteSpace(value) ? null : (value.Length <= maxLen ? value : value[..maxLen]);
}
