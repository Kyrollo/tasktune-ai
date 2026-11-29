using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;

namespace TaskTune.API.Middleware;

public sealed class TenantMembershipMiddleware
{
    private readonly RequestDelegate _next;
    private readonly MembershipValidationCache? _cache;

    public TenantMembershipMiddleware(RequestDelegate next, MembershipValidationCache? cache = null)
    {
        _next = next;
        _cache = cache;
    }

    public async System.Threading.Tasks.Task InvokeAsync(HttpContext context, TaskTuneDbContext db)
    {
        if (context.User.Identity?.IsAuthenticated != true)
        {
            await _next(context);
            return;
        }

        var sub = context.User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
            ?? context.User.FindFirst("sub")?.Value
            ?? context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        var company = context.User.FindFirst("companyId")?.Value;
        var sessionClaim = context.User.FindFirst("sid")?.Value;
        if (!int.TryParse(sub, out var userId) || !int.TryParse(company, out var companyId)
            || !Guid.TryParse(sessionClaim, out var sessionId)
            || userId <= 0 || companyId <= 0)
        {
            await WriteUnauthorizedAsync(context);
            return;
        }

        bool sessionValid;
        if (_cache != null && _cache.TryGetSession(sessionId, userId, companyId, out var cachedSessionValid))
        {
            sessionValid = cachedSessionValid;
        }
        else
        {
            var userActive = await db.Users.AnyAsync(
                u => u.UserId == userId && u.CompanyId == companyId && u.IsActive,
                context.RequestAborted);
            var activeSession = userActive && await db.UserSessions.AnyAsync(s =>
                s.SessionId == sessionId && s.UserId == userId &&
                s.RevokedAt == null && s.ConsumedAt == null && s.ExpiresAt > DateTime.UtcNow,
                context.RequestAborted);
            sessionValid = userActive && activeSession;
            _cache?.SetSession(sessionId, userId, companyId, sessionValid);
        }

        if (!sessionValid)
        {
            await WriteUnauthorizedAsync(context);
            return;
        }

        var platformAdmin = context.User.HasClaim("platform_admin", "true");
        bool tenantActive;
        if (_cache != null && _cache.TryGetTenantActive(companyId, out var cachedTenantActive))
        {
            tenantActive = cachedTenantActive;
        }
        else
        {
            tenantActive = await db.Companies.IgnoreQueryFilters()
                .AnyAsync(item => item.CompanyId == companyId && item.Status == "Active", context.RequestAborted);
            _cache?.SetTenantActive(companyId, tenantActive);
        }

        if (!tenantActive && !platformAdmin)
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            await context.Response.WriteAsJsonAsync(
                new { message = "This tenant is suspended. Contact platform support." },
                context.RequestAborted);
            return;
        }

        await _next(context);
    }

    private static System.Threading.Tasks.Task WriteUnauthorizedAsync(HttpContext context)
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return context.Response.WriteAsJsonAsync(
            new { message = "The authenticated session is inactive, revoked, expired, or no longer belongs to this company." },
            context.RequestAborted);
    }
}
