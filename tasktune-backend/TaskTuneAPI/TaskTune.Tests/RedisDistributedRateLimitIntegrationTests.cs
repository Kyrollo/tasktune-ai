using StackExchange.Redis;
using TaskTune.API.Support.Security;
using Xunit;

namespace TaskTune.Tests;

public sealed class RedisIntegrationFactAttribute : FactAttribute
{
    public RedisIntegrationFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TASKTUNE_REDIS_TEST_CONNECTION")))
            Skip = "Set TASKTUNE_REDIS_TEST_CONNECTION to run Redis integration coverage.";
    }
}

public sealed class RedisDistributedRateLimitIntegrationTests
{
    [RedisIntegrationFact]
    public async Task SeparateStoreInstancesShareCounterAndLimitStateThroughRedis()
    {
        var connectionString = Environment.GetEnvironmentVariable("TASKTUNE_REDIS_TEST_CONNECTION")!;
        using var redis = await ConnectionMultiplexer.ConnectAsync(connectionString);
        var instanceOne = new RedisDistributedRateLimitStore(redis);
        var instanceTwo = new RedisDistributedRateLimitStore(redis);
        var uniqueSubject = $"integration-{Guid.NewGuid():N}";

        var first = await instanceOne.IncrementAsync("ai", uniqueSubject, TimeSpan.FromMinutes(1));
        var second = await instanceTwo.IncrementAsync("ai", uniqueSubject, TimeSpan.FromMinutes(1));

        Assert.True(first.IsAvailable);
        Assert.True(second.IsAvailable);
        Assert.Equal(1, first.Count);
        Assert.Equal(2, second.Count);
        Assert.InRange(first.RetryAfterSeconds, 1, 60);
        Assert.InRange(second.RetryAfterSeconds, 1, 60);
    }
}
