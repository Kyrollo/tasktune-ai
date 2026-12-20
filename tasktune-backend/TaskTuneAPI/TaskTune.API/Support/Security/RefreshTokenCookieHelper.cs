using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using TaskTune.Application.DTOs.Auth;

namespace TaskTune.API.Support.Security;

/// <summary>
/// Manages the HttpOnly refresh-token cookie (tt_refresh) and CSRF origin/custom-header defenses.
/// </summary>
public static class RefreshTokenCookieHelper
{
    public const string CookieName = "tt_refresh";
    public const string CookiePath = "/api/auth";
    public const string CsrfHeaderName = "X-TaskTune-CSRF";

    public static bool IsCookieModeEnabled(IConfiguration configuration) =>
        configuration.GetValue<bool?>("Auth:RefreshCookie") ?? true;

    public static bool IsBrowserCookieClient(HttpContext context, IConfiguration configuration) =>
        IsCookieModeEnabled(configuration) &&
        (context.Request.Headers.ContainsKey(CsrfHeaderName) ||
         configuration.GetValue<bool>("Auth:RequireRefreshCookieOnly"));

    public static void AppendRefreshCookie(
        HttpContext context,
        IConfiguration configuration,
        string refreshToken,
        bool isDevelopment,
        bool rememberMe = true)
    {
        if (!IsCookieModeEnabled(configuration) || string.IsNullOrWhiteSpace(refreshToken))
            return;

        var days = Math.Max(1, configuration.GetValue<int?>("JwtSettings:RefreshTokenExpirationDays") ?? 7);
        var options = BuildBaseCookieOptions(context, isDevelopment);
        if (rememberMe)
            options.Expires = DateTimeOffset.UtcNow.AddDays(days);

        context.Response.Cookies.Append(CookieName, refreshToken, options);
    }

    public static void ClearRefreshCookie(HttpContext context, IConfiguration configuration, bool isDevelopment)
    {
        if (!IsCookieModeEnabled(configuration))
            return;

        context.Response.Cookies.Delete(CookieName, BuildBaseCookieOptions(context, isDevelopment));
    }

    public static TokenResponseDto RedactIfBrowserClient(
        TokenResponseDto tokens,
        HttpContext context,
        IConfiguration configuration) =>
        IsBrowserCookieClient(context, configuration)
            ? tokens with { RefreshToken = string.Empty }
            : tokens;

    public static (bool Allowed, string? Reason) ValidateCookieCsrf(
        HttpContext context,
        IConfiguration configuration,
        bool isDevelopment)
    {
        var csrfHeader = context.Request.Headers[CsrfHeaderName].ToString().Trim();
        if (string.IsNullOrWhiteSpace(csrfHeader))
            return (false, $"Missing required {CsrfHeaderName} header for cookie-authenticated session refresh.");

        var secFetchSite = context.Request.Headers["Sec-Fetch-Site"].ToString().Trim();
        if (string.Equals(secFetchSite, "cross-site", StringComparison.OrdinalIgnoreCase))
            return (false, "Cross-site cookie refresh rejected (Sec-Fetch-Site=cross-site).");

        var origin = context.Request.Headers.Origin.ToString().Trim();
        if (!string.IsNullOrWhiteSpace(origin))
        {
            var allowedOrigins = configuration.GetSection("Cors:AllowedOrigins").GetChildren()
                .Select(c => c.Value?.Trim().TrimEnd('/'))
                .Where(v => !string.IsNullOrWhiteSpace(v))
                .Cast<string>()
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            if (isDevelopment && allowedOrigins.Count == 0)
            {
                foreach (var dev in new[]
                {
                    "http://localhost:5173", "http://localhost:5174", "http://localhost:3000",
                    "http://localhost:4173", "http://127.0.0.1:4173", "http://127.0.0.1:5173"
                })
                {
                    allowedOrigins.Add(dev);
                }
            }

            if (context.Request.Host.HasValue)
            {
                var selfOrigin = $"{context.Request.Scheme}://{context.Request.Host.Value}".TrimEnd('/');
                allowedOrigins.Add(selfOrigin);
            }

            if (!allowedOrigins.Contains(origin.TrimEnd('/')))
                return (false, $"Untrusted Origin '{origin}' rejected for cookie session refresh.");
        }

        return (true, null);
    }

    public static CookieOptions BuildBaseCookieOptions(HttpContext context, bool isDevelopment) =>
        new()
        {
            HttpOnly = true,
            Secure = !isDevelopment || context.Request.IsHttps,
            SameSite = SameSiteMode.Strict,
            Path = CookiePath,
            IsEssential = true
        };
}
