using System.Security.Claims;
using Microsoft.AspNetCore.RateLimiting;
using TaskTune.API.Support.Security;

namespace TaskTune.API.Middleware;

public sealed class DistributedRateLimitMiddleware
{
    private sealed record Policy(int Limit, TimeSpan Window, bool UseAuthenticatedSubject);

    private static readonly IReadOnlyDictionary<string, Policy> Policies =
        new Dictionary<string, Policy>(StringComparer.Ordinal)
        {
            ["auth"] = new(8, TimeSpan.FromMinutes(5), false),
            ["ai"] = new(30, TimeSpan.FromMinutes(1), true),
            ["upload"] = new(12, TimeSpan.FromMinutes(1), true)
        };

    private readonly RequestDelegate _next;
    private readonly IDistributedRateLimitStore _store;
    private readonly int _authLimitOverride;

    public DistributedRateLimitMiddleware(
        RequestDelegate next,
        IDistributedRateLimitStore store,
        IConfiguration? configuration = null)
    {
        _next = next;
        _store = store;
        _authLimitOverride = Math.Max(1, configuration?.GetValue<int?>("RateLimits:AuthPermitLimit") ?? 8);
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var policyName = context.GetEndpoint()?.Metadata.GetMetadata<EnableRateLimitingAttribute>()?.PolicyName;
        if (policyName is null || !Policies.TryGetValue(policyName, out var policy))
        {
            await _next(context);
            return;
        }

        var ipAddress = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var subjectKey = policy.UseAuthenticatedSubject
            ? context.User.FindFirstValue("sub") ?? context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? ipAddress
            : ipAddress;

        var result = await _store.IncrementAsync(policyName, subjectKey, policy.Window, context.RequestAborted);
        if (!result.IsAvailable)
        {
            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            context.Response.Headers.RetryAfter = "5";
            context.Response.Headers["X-TaskTune-Error"] = "rate_limit_store_unavailable";
            await context.Response.WriteAsJsonAsync(new
            {
                code = "rate_limit_store_unavailable",
                message = "Request throttling is temporarily unavailable. Retry shortly."
            }, context.RequestAborted);
            return;
        }

        var effectiveLimit = policyName == "auth" ? _authLimitOverride : policy.Limit;
        if (result.Count > effectiveLimit)
        {
            context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
            context.Response.Headers.RetryAfter = result.RetryAfterSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
            await context.Response.WriteAsJsonAsync(new
            {
                code = "rate_limited",
                message = "Too many requests. Retry after the current rate-limit window."
            }, context.RequestAborted);
            return;
        }

        await _next(context);
    }
}
