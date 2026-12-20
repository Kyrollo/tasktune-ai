using System.Security.Claims;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.API.Support.Security;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

/// <summary>
/// Phase 5 backend security tests verifying HttpOnly/Secure/SameSite=Strict/Path cookie flags (FE-2),
/// CSRF custom-header + Origin + Sec-Fetch-Site rejection (FE-3), body refreshToken redaction for browser clients,
/// and refresh-token reuse family revocation under cookie transport (FE-4).
/// </summary>
public sealed class FrontendCookieAndCsrfSecurityTests
{
    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class StubWebHostEnv(string environmentName) : IWebHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "TaskTune.API";
        public string WebRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private static IConfiguration BuildConfig() =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["JwtSettings:SecretKey"] = "Frontend_Cookie_CSRF_Test_Secret_Key_32_Bytes_Long!!",
            ["JwtSettings:Issuer"] = "TaskTuneTest",
            ["JwtSettings:Audience"] = "TaskTuneTestClients",
            ["JwtSettings:AccessTokenExpirationMinutes"] = "15",
            ["JwtSettings:RefreshTokenExpirationDays"] = "7",
            ["Cors:AllowedOrigins:0"] = "https://app.tasktune.ai"
        }).Build();

    private static async System.Threading.Tasks.Task<(TaskTuneDbContext Db, AuthService Auth, AccountSecurityWorkflowService Workflow)> BuildHarnessAsync(IConfiguration cfg)
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var db = new TaskTuneDbContext(options, new FixedTenantContext(1));
        var company = new Company
        {
            CompanyId = 1,
            CompanyName = "Cookie Security Tenant",
            Status = "Active",
            SettingsJson = "{}",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        var user = new User
        {
            UserId = 10,
            CompanyId = 1,
            Email = "employee@cookie.test",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("Strong-Cookie-Password-2026!"),
            FirstName = "Safe",
            LastName = "Browser",
            FullName = "Safe Browser",
            Role = 0,
            IsActive = true,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        db.Companies.Add(company);
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var auth = new AuthService(db, cfg);
        var sink = new InMemoryEmailSink();
        var email = new SmtpTransactionalEmailSender(cfg, sink);
        var workflow = new AccountSecurityWorkflowService(db, email, cfg, new TenantSeatCapacityService(db));
        return (db, auth, workflow);
    }

    [Fact]
    public async System.Threading.Tasks.Task BrowserLogin_SetsHttpOnlySecureSameSiteStrictCookie_AndRedactsBodyRefreshToken()
    {
        var cfg = BuildConfig();
        var (db, auth, workflow) = await BuildHarnessAsync(cfg);
        await using var _ = db;

        var httpCtx = new DefaultHttpContext();
        httpCtx.Request.Scheme = "https";
        httpCtx.Request.Host = new HostString("app.tasktune.ai");
        httpCtx.Request.Headers[RefreshTokenCookieHelper.CsrfHeaderName] = "1";

        var controller = new AuthController(auth, workflow, db, cfg, environment: new StubWebHostEnv(Environments.Production))
        {
            ControllerContext = new ControllerContext { HttpContext = httpCtx }
        };

        var loginResult = Assert.IsType<OkObjectResult>(await controller.Login(
            new LoginRequestDto("employee@cookie.test", "Strong-Cookie-Password-2026!", RememberMe: true)));
        var body = Assert.IsType<TokenResponseDto>(loginResult.Value);

        // FE-2: Body refreshToken redacted for browser clients; Set-Cookie carries HttpOnly, Secure, SameSite=Strict, Path=/api/auth
        Assert.False(string.IsNullOrWhiteSpace(body.AccessToken));
        Assert.Equal(string.Empty, body.RefreshToken);

        var setCookie = httpCtx.Response.Headers.SetCookie.ToString();
        Assert.Contains("tt_refresh=", setCookie);
        Assert.Contains("httponly", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("secure", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/api/auth", setCookie, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async System.Threading.Tasks.Task CookieRefresh_EnforcesCsrfHeaderOriginAndSecFetchSite_AndRotatesWithReuseDetection()
    {
        var cfg = BuildConfig();
        var (db, auth, workflow) = await BuildHarnessAsync(cfg);
        await using var _ = db;

        var issued = await auth.LoginAsync(new LoginRequestDto("employee@cookie.test", "Strong-Cookie-Password-2026!"));
        Assert.NotNull(issued);
        var cookieToken1 = issued!.RefreshToken;

        // 1. Missing X-TaskTune-CSRF header -> 403 Forbidden (FE-3)
        var missingCsrfCtx = new DefaultHttpContext();
        missingCsrfCtx.Request.Headers.Cookie = $"tt_refresh={cookieToken1}";
        var c1 = new AuthController(auth, workflow, db, cfg, environment: new StubWebHostEnv(Environments.Production))
        {
            ControllerContext = new ControllerContext { HttpContext = missingCsrfCtx }
        };
        var res1 = Assert.IsType<ObjectResult>(await c1.RefreshToken());
        Assert.Equal(StatusCodes.Status403Forbidden, res1.StatusCode);

        // 2. Cross-site Sec-Fetch-Site -> 403 Forbidden (FE-3)
        var crossSiteCtx = new DefaultHttpContext();
        crossSiteCtx.Request.Headers.Cookie = $"tt_refresh={cookieToken1}";
        crossSiteCtx.Request.Headers[RefreshTokenCookieHelper.CsrfHeaderName] = "1";
        crossSiteCtx.Request.Headers["Sec-Fetch-Site"] = "cross-site";
        var c2 = new AuthController(auth, workflow, db, cfg, environment: new StubWebHostEnv(Environments.Production))
        {
            ControllerContext = new ControllerContext { HttpContext = crossSiteCtx }
        };
        var res2 = Assert.IsType<ObjectResult>(await c2.RefreshToken());
        Assert.Equal(StatusCodes.Status403Forbidden, res2.StatusCode);

        // 3. Untrusted Origin -> 403 Forbidden (FE-3)
        var evilOriginCtx = new DefaultHttpContext();
        evilOriginCtx.Request.Headers.Cookie = $"tt_refresh={cookieToken1}";
        evilOriginCtx.Request.Headers[RefreshTokenCookieHelper.CsrfHeaderName] = "1";
        evilOriginCtx.Request.Headers.Origin = "https://evil-attacker.example";
        var c3 = new AuthController(auth, workflow, db, cfg, environment: new StubWebHostEnv(Environments.Production))
        {
            ControllerContext = new ControllerContext { HttpContext = evilOriginCtx }
        };
        var res3 = Assert.IsType<ObjectResult>(await c3.RefreshToken());
        Assert.Equal(StatusCodes.Status403Forbidden, res3.StatusCode);

        // 4. Valid same-origin + X-TaskTune-CSRF: 1 -> rotates refresh cookie & redacts body token
        var validCtx = new DefaultHttpContext();
        validCtx.Request.Scheme = "https";
        validCtx.Request.Headers.Cookie = $"tt_refresh={cookieToken1}";
        validCtx.Request.Headers[RefreshTokenCookieHelper.CsrfHeaderName] = "1";
        validCtx.Request.Headers.Origin = "https://app.tasktune.ai";
        validCtx.Request.Headers["Sec-Fetch-Site"] = "same-origin";
        var c4 = new AuthController(auth, workflow, db, cfg, environment: new StubWebHostEnv(Environments.Production))
        {
            ControllerContext = new ControllerContext { HttpContext = validCtx }
        };
        var okRes = Assert.IsType<OkObjectResult>(await c4.RefreshToken());
        var rotatedDto = Assert.IsType<TokenResponseDto>(okRes.Value);
        Assert.Equal(string.Empty, rotatedDto.RefreshToken);
        var rotatedSetCookie = validCtx.Response.Headers.SetCookie.ToString();
        Assert.Contains("tt_refresh=", rotatedSetCookie);

        // 5. FE-4: Replaying old cookieToken1 triggers reuse detection and revokes the entire session family!
        var replayCtx = new DefaultHttpContext();
        replayCtx.Request.Headers.Cookie = $"tt_refresh={cookieToken1}";
        replayCtx.Request.Headers[RefreshTokenCookieHelper.CsrfHeaderName] = "1";
        replayCtx.Request.Headers.Origin = "https://app.tasktune.ai";
        var c5 = new AuthController(auth, workflow, db, cfg, environment: new StubWebHostEnv(Environments.Production))
        {
            ControllerContext = new ControllerContext { HttpContext = replayCtx }
        };
        Assert.IsType<UnauthorizedObjectResult>(await c5.RefreshToken());
        var allRevoked = await db.UserSessions.IgnoreQueryFilters().AllAsync(s => s.RevokedAt != null);
        Assert.True(allRevoked);
    }
}
