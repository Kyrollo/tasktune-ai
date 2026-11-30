using System.Security.Claims;

namespace TaskTune.API.Middleware;

/// <summary>Restricts privileged sessions until they complete MFA enrollment and authenticate again.</summary>
public sealed class MfaStepUpMiddleware(RequestDelegate next)
{
    private static readonly HashSet<string> PrivilegedRoles = new(StringComparer.OrdinalIgnoreCase)
    {
        "HR", "CEO", "Admin"
    };

    public async Task InvokeAsync(HttpContext context)
    {
        if (!context.User.Identity?.IsAuthenticated ?? true)
        {
            await next(context);
            return;
        }

        var role = context.User.FindFirstValue("role") ?? context.User.FindFirstValue(ClaimTypes.Role);
        var isPlatformAdmin = string.Equals(context.User.FindFirstValue("platform_admin"), "true", StringComparison.OrdinalIgnoreCase);
        var hasMfa = string.Equals(context.User.FindFirstValue("mfa"), "true", StringComparison.OrdinalIgnoreCase);
        if ((!isPlatformAdmin && !PrivilegedRoles.Contains(role ?? string.Empty)) || hasMfa || IsEnrollmentOrRecoveryRoute(context.Request))
        {
            await next(context);
            return;
        }

        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        await context.Response.WriteAsJsonAsync(new
        {
            code = "mfa_setup_required",
            mfaSetupRequired = true,
            message = "Set up and enable multi-factor authentication, then sign in again to access privileged features."
        }, context.RequestAborted);
    }

    private static bool IsEnrollmentOrRecoveryRoute(HttpRequest request)
    {
        var path = request.Path;
        return (HttpMethods.IsGet(request.Method) && path.Equals("/api/auth/mfa/status"))
            || (HttpMethods.IsPost(request.Method) && path.Equals("/api/auth/mfa/setup"))
            || (HttpMethods.IsPost(request.Method) && path.Equals("/api/auth/mfa/enable"))
            || (HttpMethods.IsPost(request.Method) && path.Equals("/api/auth/refresh-token"))
            || (HttpMethods.IsPost(request.Method) && path.Equals("/api/auth/logout"));
    }
}
