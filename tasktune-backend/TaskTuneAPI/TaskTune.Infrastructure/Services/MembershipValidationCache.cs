using System.Collections.Concurrent;

namespace TaskTune.Infrastructure.Services;

public sealed record CachedSessionValidation(
    int UserId,
    int CompanyId,
    bool IsValid,
    DateTimeOffset ExpiresAtUtc);

public sealed record CachedTenantStatus(
    bool IsActive,
    DateTimeOffset ExpiresAtUtc);

/// <summary>
/// Thread-safe short-TTL validation cache cutting 3 per-request DB lookups down to 0
/// on warm requests while supporting instant invalidation on logout, revoke, deactivation,
/// password reset, or tenant suspension.
/// </summary>
public sealed class MembershipValidationCache
{
    public static readonly TimeSpan DefaultTtl = TimeSpan.FromSeconds(45);

    private readonly ConcurrentDictionary<Guid, CachedSessionValidation> _sessions = new();
    private readonly ConcurrentDictionary<int, CachedTenantStatus> _tenants = new();

    public bool TryGetSession(Guid sessionId, int userId, int companyId, out bool isValid)
    {
        if (_sessions.TryGetValue(sessionId, out var entry))
        {
            if (entry.ExpiresAtUtc > DateTimeOffset.UtcNow &&
                entry.UserId == userId &&
                entry.CompanyId == companyId)
            {
                isValid = entry.IsValid;
                return true;
            }
            _sessions.TryRemove(sessionId, out _);
        }

        isValid = false;
        return false;
    }

    public void SetSession(Guid sessionId, int userId, int companyId, bool isValid, TimeSpan? ttl = null)
    {
        var effectiveTtl = ttl ?? DefaultTtl;
        if (_sessions.Count > 50_000)
            PruneExpiredSessions();

        _sessions[sessionId] = new CachedSessionValidation(
            userId,
            companyId,
            isValid,
            DateTimeOffset.UtcNow.Add(effectiveTtl));
    }

    public bool TryGetTenantActive(int companyId, out bool isActive)
    {
        if (_tenants.TryGetValue(companyId, out var entry))
        {
            if (entry.ExpiresAtUtc > DateTimeOffset.UtcNow)
            {
                isActive = entry.IsActive;
                return true;
            }
            _tenants.TryRemove(companyId, out _);
        }

        isActive = false;
        return false;
    }

    public void SetTenantActive(int companyId, bool isActive, TimeSpan? ttl = null)
    {
        var effectiveTtl = ttl ?? DefaultTtl;
        _tenants[companyId] = new CachedTenantStatus(isActive, DateTimeOffset.UtcNow.Add(effectiveTtl));
    }

    public void InvalidateSession(Guid sessionId) => _sessions.TryRemove(sessionId, out _);

    public void InvalidateUser(int userId)
    {
        foreach (var kvp in _sessions)
        {
            if (kvp.Value.UserId == userId)
                _sessions.TryRemove(kvp.Key, out _);
        }
    }

    public void InvalidateTenant(int companyId)
    {
        _tenants.TryRemove(companyId, out _);
        foreach (var kvp in _sessions)
        {
            if (kvp.Value.CompanyId == companyId)
                _sessions.TryRemove(kvp.Key, out _);
        }
    }

    private void PruneExpiredSessions()
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var kvp in _sessions)
        {
            if (kvp.Value.ExpiresAtUtc <= now)
                _sessions.TryRemove(kvp.Key, out _);
        }
    }
}
