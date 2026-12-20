using System.IdentityModel.Tokens.Jwt;
using TaskTune.API.Support.Security;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Middleware;

public sealed class ThreatGuardMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ThreatGuardService _threatGuard;

    public ThreatGuardMiddleware(RequestDelegate next, ThreatGuardService threatGuard)
    {
        _next = next;
        _threatGuard = threatGuard;
    }

    public async System.Threading.Tasks.Task InvokeAsync(HttpContext context, TaskTuneDbContext db)
    {
        var path = context.Request.Path.Value ?? "/";
        if (path.Equals("/health", StringComparison.OrdinalIgnoreCase) ||
            path.StartsWith("/api/health", StringComparison.OrdinalIgnoreCase))
        {
            await _next(context);
            return;
        }

        var ip = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var userAgent = context.Request.Headers.UserAgent.ToString();
        var (companyId, userId) = ReadOptionalActor(context);

        if (_threatGuard.IsFastBlocked(ip) || await _threatGuard.GetActiveIpBlockAsync(db, ip, context.RequestAborted) != null)
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            context.Response.Headers["Retry-After"] = "900";
            await context.Response.WriteAsJsonAsync(new
            {
                code = "threat_guard_blocked",
                message = "Access temporarily blocked by TaskTune ThreatGuard due to suspicious activity."
            }, context.RequestAborted);
            return;
        }

        var query = context.Request.QueryString.Value;
        if (ThreatGuardService.ContainsExploitProbe(path, query))
        {
            await _threatGuard.RecordExploitProbeAndMaybeBlockAsync(
                db, companyId, userId, ip, userAgent, path, query, context.RequestAborted);
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            await context.Response.WriteAsJsonAsync(new
            {
                code = "malicious_request_pattern",
                message = "Request rejected due to unsafe path or payload syntax."
            }, context.RequestAborted);
            return;
        }

        await _next(context);

        (companyId, userId) = ReadOptionalActor(context);
        var status = context.Response.StatusCode;

        if (status == StatusCodes.Status401Unauthorized &&
            path.Equals("/api/auth/login", StringComparison.OrdinalIgnoreCase))
        {
            if (!context.Items.ContainsKey("MfaChallengeIssued"))
            {
                await _threatGuard.RecordLoginFailureAndMaybeBlockAsync(db, ip, userAgent, path, context.RequestAborted);
            }
        }
        else if (status is StatusCodes.Status401Unauthorized or StatusCodes.Status403Forbidden or StatusCodes.Status404NotFound &&
                 !path.StartsWith("/swagger", StringComparison.OrdinalIgnoreCase))
        {
            await _threatGuard.RecordSuspiciousStatusAndMaybeBlockAsync(
                db, companyId, userId, ip, userAgent, path, status, context.RequestAborted);
        }
    }

    private static (int? CompanyId, int? UserId) ReadOptionalActor(HttpContext context)
    {
        if (context.User.Identity?.IsAuthenticated != true)
            return (null, null);

        var compRaw = context.User.FindFirst("companyId")?.Value;
        var subRaw = context.User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value ?? context.User.FindFirst("sub")?.Value;
        return (
            int.TryParse(compRaw, out var cid) ? cid : null,
            int.TryParse(subRaw, out var uid) ? uid : null
        );
    }
}
