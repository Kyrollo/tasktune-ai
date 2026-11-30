using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using StackExchange.Redis;

namespace TaskTune.API.Support.Security;

public sealed record DistributedRateLimitCounterResult(bool IsAvailable, long Count, int RetryAfterSeconds);

public interface IDistributedRateLimitStore
{
    Task<DistributedRateLimitCounterResult> IncrementAsync(
        string policyName,
        string subjectKey,
        TimeSpan window,
        CancellationToken cancellationToken = default);
}

public sealed class InMemoryDistributedRateLimitStore : IDistributedRateLimitStore
{
    private sealed class CounterWindow
    {
        public readonly object Sync = new();
        public DateTimeOffset StartedAt;
        public long Count;
    }

    private readonly ConcurrentDictionary<string, CounterWindow> _windows = new(StringComparer.Ordinal);

    public Task<DistributedRateLimitCounterResult> IncrementAsync(
        string policyName,
        string subjectKey,
        TimeSpan window,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var now = DateTimeOffset.UtcNow;
        var key = $"{policyName}:{subjectKey}";
        if (_windows.Count > 50_000)
        {
            foreach (var stale in _windows.Where(pair => now - pair.Value.StartedAt >= window).Select(pair => pair.Key))
                _windows.TryRemove(stale, out _);
        }

        var bucket = _windows.GetOrAdd(key, _ => new CounterWindow { StartedAt = now });
        lock (bucket.Sync)
        {
            if (now - bucket.StartedAt >= window)
            {
                bucket.StartedAt = now;
                bucket.Count = 0;
            }

            bucket.Count++;
            var remaining = Math.Max(1, (int)Math.Ceiling((window - (now - bucket.StartedAt)).TotalSeconds));
            return Task.FromResult(new DistributedRateLimitCounterResult(true, bucket.Count, remaining));
        }
    }
}

public sealed class RedisDistributedRateLimitStore : IDistributedRateLimitStore
{
    private const string IncrementScript = """
        local count = redis.call('INCR', KEYS[1])
        local ttl = redis.call('PTTL', KEYS[1])
        if count == 1 or ttl < 0 then
            redis.call('PEXPIRE', KEYS[1], ARGV[1])
            ttl = ARGV[1]
        end
        return { count, ttl }
        """;

    private readonly IConnectionMultiplexer _redis;

    public RedisDistributedRateLimitStore(IConnectionMultiplexer redis) => _redis = redis;

    public async Task<DistributedRateLimitCounterResult> IncrementAsync(
        string policyName,
        string subjectKey,
        TimeSpan window,
        CancellationToken cancellationToken = default)
    {
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            var subjectHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(subjectKey))).ToLowerInvariant();
            var key = (RedisKey)$"tasktune:rate:{policyName}:{subjectHash}";
            var result = await _redis.GetDatabase().ScriptEvaluateAsync(
                IncrementScript,
                [key],
                [(RedisValue)Math.Max(1L, (long)window.TotalMilliseconds)]);
            cancellationToken.ThrowIfCancellationRequested();

            var values = (RedisResult[])result!;
            var count = (long)values[0];
            var ttlMilliseconds = Math.Max(1L, (long)values[1]);
            var retryAfterSeconds = Math.Max(1, (int)Math.Ceiling(ttlMilliseconds / 1000d));
            return new DistributedRateLimitCounterResult(true, count, retryAfterSeconds);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            // Production rate-limited routes fail closed when Redis cannot enforce a shared counter.
            return new DistributedRateLimitCounterResult(false, 0, 0);
        }
    }
}
