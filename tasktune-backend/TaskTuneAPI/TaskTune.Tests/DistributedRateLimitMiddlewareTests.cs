using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using TaskTune.API.Middleware;
using TaskTune.API.Support.Security;
using Xunit;

namespace TaskTune.Tests;

public sealed class DistributedRateLimitMiddlewareTests
{
    [Fact]
    public async Task AuthPolicySharesLimitAcrossMiddlewareInstances()
    {
        var store = new InMemoryDistributedRateLimitStore();
        var replicaOne = new DistributedRateLimitMiddleware(_ => Task.CompletedTask, store);
        var replicaTwo = new DistributedRateLimitMiddleware(_ => Task.CompletedTask, store);

        for (var i = 0; i < 4; i++)
            await replicaOne.InvokeAsync(CreateContext("auth"));
        for (var i = 0; i < 4; i++)
            await replicaTwo.InvokeAsync(CreateContext("auth"));

        var blocked = CreateContext("auth");
        await replicaOne.InvokeAsync(blocked);

        Assert.Equal(StatusCodes.Status429TooManyRequests, blocked.Response.StatusCode);
        Assert.Equal("300", blocked.Response.Headers.RetryAfter.ToString());
    }

    [Fact]
    public async Task RedisUnavailableFailsClosedForRateLimitedRequests()
    {
        var middleware = new DistributedRateLimitMiddleware(
            _ => throw new InvalidOperationException("The next delegate must not run."),
            new UnavailableDistributedRateLimitStore());
        var context = CreateContext("ai");

        await middleware.InvokeAsync(context);

        Assert.Equal(StatusCodes.Status503ServiceUnavailable, context.Response.StatusCode);
        Assert.Equal("rate_limit_store_unavailable", context.Response.Headers["X-TaskTune-Error"].ToString());
    }

    [Fact]
    public async Task AiPolicyUsesAuthenticatedSubjectInsteadOfClientIp()
    {
        var store = new InMemoryDistributedRateLimitStore();
        var middleware = new DistributedRateLimitMiddleware(_ => Task.CompletedTask, store);
        for (var i = 0; i < 31; i++)
        {
            var context = CreateContext("ai");
            context.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", $"user-{i}")], "test"));
            await middleware.InvokeAsync(context);
            Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        }
    }

    private static DefaultHttpContext CreateContext(string policy)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("198.51.100.20");
        context.SetEndpoint(new Endpoint(
            _ => Task.CompletedTask,
            new EndpointMetadataCollection(new EnableRateLimitingAttribute(policy)),
            "rate-limit-test"));
        return context;
    }

    private sealed class UnavailableDistributedRateLimitStore : IDistributedRateLimitStore
    {
        public Task<DistributedRateLimitCounterResult> IncrementAsync(
            string policyName,
            string subjectKey,
            TimeSpan window,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new DistributedRateLimitCounterResult(false, 0, 0));
    }
}
