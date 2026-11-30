using System.Collections.Concurrent;
using StackExchange.Redis;

namespace TaskTune.API.Support.Security;

/// <summary>
/// Backing store for sliding/fixed-window security counters used by <see cref="ThreatGuardService"/>.
/// Uses Redis in multi-replica deployments and falls back to in-memory for single-instance/unit tests.
/// </summary>
public interface IThreatGuardCounterStore
{
    Task<int> IncrementWindowAsync(string bucketName, string key, TimeSpan window, CancellationToken cancellationToken = default);
}

public sealed class InMemoryThreatGuardCounterStore : IThreatGuardCounterStore
{
    private sealed class WindowBucket
    {
        public readonly object Sync = new();
        public int Count;
        public DateTimeOffset WindowStartUtc;
    }

    private readonly ConcurrentDictionary<string, WindowBucket> _buckets = new(StringComparer.Ordinal);

    public Task<int> IncrementWindowAsync(string bucketName, string key, TimeSpan window, CancellationToken cancellationToken = default)
    {
        if (_buckets.Count > 50_000)
            _buckets.Clear();

        var compositeKey = $"{bucketName}:{key}";
        var now = DateTimeOffset.UtcNow;
        var bucket = _buckets.GetOrAdd(compositeKey, _ => new WindowBucket { Count = 0, WindowStartUtc = now });
        lock (bucket.Sync)
        {
            if (now - bucket.WindowStartUtc > window)
            {
                bucket.WindowStartUtc = now;
                bucket.Count = 0;
            }

            bucket.Count++;
            return Task.FromResult(bucket.Count);
        }
    }
}

public sealed class RedisThreatGuardCounterStore : IThreatGuardCounterStore
{
    private readonly IConnectionMultiplexer _redis;
    private readonly InMemoryThreatGuardCounterStore _fallback = new();

    public RedisThreatGuardCounterStore(IConnectionMultiplexer redis)
    {
        _redis = redis;
    }

    public async Task<int> IncrementWindowAsync(string bucketName, string key, TimeSpan window, CancellationToken cancellationToken = default)
    {
        try
        {
            var db = _redis.GetDatabase();
            var redisKey = $"tasktune:tg:{bucketName}:{key}";
            var count = await db.StringIncrementAsync(redisKey);
            if (count == 1)
                await db.KeyExpireAsync(redisKey, window);
            return (int)Math.Min(count, int.MaxValue);
        }
        catch
        {
            // Fail open to in-memory counter if Redis is transiently unavailable rather than taking down auth/API.
            return await _fallback.IncrementWindowAsync(bucketName, key, window, cancellationToken);
        }
    }
}
