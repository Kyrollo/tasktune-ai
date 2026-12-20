using System.IdentityModel.Tokens.Jwt;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

public sealed class AuthControllerWorkflowTests
{
    [Fact]
    public async System.Threading.Tasks.Task InvitationResetRefreshDeviceRevocationAndMfaRecoveryWorkThroughControllerActions()
    {
        await using var fixture = await DisposableSqlDatabase.CreateAsync();
        var db = fixture.Db;
        var now = DateTime.UtcNow;
        var company = new Company
        {
            CompanyName = "Auth workflow tenant", SettingsJson = "{}",
            Status = "Active", CreatedAt = now, UpdatedAt = now
        };
        var admin = new User
        {
            Company = company, Email = "owner@workflow.test",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("Owner-Password-Value-2026!"),
            FirstName = "Owner", LastName = "Test", FullName = "Owner Test", Role = 5,
            IsActive = true, CreatedAt = now, UpdatedAt = now
        };
        var plan = new SubscriptionPlan
        {
            Code = "test", Name = "Test", IsActive = true, MaxUsers = 10,
            CreatedAt = now, UpdatedAt = now
        };
        db.Companies.Add(company);
        db.Users.Add(admin);
        db.SubscriptionPlans.Add(plan);
        await db.SaveChangesAsync();
        fixture.SetTenant(company.CompanyId);
        db.TenantSubscriptions.Add(new TenantSubscription
        {
            CompanyId = company.CompanyId, PlanId = plan.PlanId, Plan = plan, Status = "Active", StartsAt = now.AddDays(-1),
            CreatedAt = now, UpdatedAt = now
        });
        await db.SaveChangesAsync();

        var config = CreateConfiguration();
        var email = new FakeEmailSender();
        var account = new AccountSecurityWorkflowService(db, email, config, new TenantSeatCapacityService(db));
        var auth = new AuthController(new AuthService(db, config), account, db, config, new TotpMfaService(config));
        UseContext(auth, new DefaultHttpContext());

        var invitation = await account.CreateInvitationAsync(company.CompanyId, admin.UserId, "employee@workflow.test", 0, null, null);
        Assert.True(invitation.Success);
        var inviteCode = Extract(email.LastBody!, "invite");
        var registered = Assert.IsType<OkObjectResult>(await auth.Register(new RegisterRequestDto(
            "employee@workflow.test", "Initial-Password-Value-2026!", "Initial-Password-Value-2026!",
            "Test", "Employee", null, null, inviteCode), CancellationToken.None));
        Assert.NotNull(registered);
        var replayInvitation = Assert.IsType<BadRequestObjectResult>(await auth.Register(new RegisterRequestDto(
            "employee@workflow.test", "Another-Password-Value-2026!", "Another-Password-Value-2026!",
            "Test", "Employee", null, null, inviteCode), CancellationToken.None));
        Assert.NotNull(replayInvitation);

        Assert.IsType<OkObjectResult>(await auth.ForgotPassword(new ForgotPasswordDto("employee@workflow.test"), CancellationToken.None));
        var resetToken = Extract(email.LastBody!, "token");
        Assert.IsType<OkObjectResult>(await auth.ResetPassword(
            new ResetPasswordDto(resetToken, "New-Password-Value-2026!", "New-Password-Value-2026!"), CancellationToken.None));
        Assert.IsType<BadRequestObjectResult>(await auth.ResetPassword(
            new ResetPasswordDto(resetToken, "Replay-Password-Value-2026!", "Replay-Password-Value-2026!"), CancellationToken.None));

        var login = Assert.IsType<OkObjectResult>(await auth.Login(new LoginRequestDto("employee@workflow.test", "New-Password-Value-2026!")));
        var firstTokens = Assert.IsType<TokenResponseDto>(login.Value);
        var rotated = Assert.IsType<OkObjectResult>(await auth.RefreshToken(new RefreshTokenRequestDto(firstTokens.RefreshToken)));
        var rotatedTokens = Assert.IsType<TokenResponseDto>(rotated.Value);
        Assert.NotEqual(firstTokens.RefreshToken, rotatedTokens.RefreshToken);
        Assert.IsType<UnauthorizedObjectResult>(await auth.RefreshToken(new RefreshTokenRequestDto(firstTokens.RefreshToken)));
        Assert.IsType<UnauthorizedObjectResult>(await auth.RefreshToken(new RefreshTokenRequestDto(rotatedTokens.RefreshToken)));

        var secondLogin = Assert.IsType<OkObjectResult>(await auth.Login(new LoginRequestDto("employee@workflow.test", "New-Password-Value-2026!")));
        var secondTokens = Assert.IsType<TokenResponseDto>(secondLogin.Value);
        var currentSessionId = ReadSessionId(secondTokens.AccessToken);
        var thirdLogin = Assert.IsType<OkObjectResult>(await auth.Login(new LoginRequestDto("employee@workflow.test", "New-Password-Value-2026!")));
        var thirdTokens = Assert.IsType<TokenResponseDto>(thirdLogin.Value);
        var employee = await db.Users.IgnoreQueryFilters().SingleAsync(x => x.Email == "employee@workflow.test");
        var revokeTargetId = ReadSessionId(thirdTokens.AccessToken);
        Assert.NotEqual(currentSessionId, revokeTargetId);
        UseContext(auth, AuthenticatedContext(secondTokens.AccessToken));
        Assert.IsType<NoContentResult>(await auth.RevokeSession(revokeTargetId));
        Assert.NotNull((await db.UserSessions.IgnoreQueryFilters().SingleAsync(x => x.SessionId == revokeTargetId)).RevokedAt);
        Assert.Null((await db.UserSessions.IgnoreQueryFilters().SingleAsync(x => x.SessionId == currentSessionId)).RevokedAt);
        Assert.Null((await db.UserSessions.IgnoreQueryFilters().SingleAsync(x => x.SessionId == currentSessionId)).RevokedAt);

        var setup = Assert.IsType<OkObjectResult>(await auth.SetupMfa());
        var manualKey = (string)setup.Value!.GetType().GetProperty("manualKey")!.GetValue(setup.Value)!;
        var enable = Assert.IsType<OkObjectResult>(await auth.EnableMfa(new MfaVerifyRequestDto(GenerateTotp(manualKey))));
        var codes = (IReadOnlyList<string>)enable.Value!.GetType().GetProperty("recoveryCodes")!.GetValue(enable.Value)!;
        Assert.NotEmpty(codes);
        UseContext(auth, new DefaultHttpContext());
        var recoveryLogin = Assert.IsType<OkObjectResult>(await auth.Login(new LoginRequestDto(
            "employee@workflow.test", "New-Password-Value-2026!", RecoveryCode: codes[0])));
        Assert.IsType<TokenResponseDto>(recoveryLogin.Value);
        Assert.IsType<UnauthorizedObjectResult>(await auth.Login(new LoginRequestDto(
            "employee@workflow.test", "New-Password-Value-2026!", RecoveryCode: codes[0])));
    }

    private static Guid ReadSessionId(string token)
    {
        var jwt = new JwtSecurityTokenHandler().ReadJwtToken(token);
        return Guid.Parse(jwt.Claims.Single(claim => claim.Type == "sid").Value);
    }

    private static DefaultHttpContext AuthenticatedContext(string token)
    {
        var context = new DefaultHttpContext();
        context.User = new JwtSecurityTokenHandler().ReadJwtToken(token).Claims.Aggregate(
            new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity("test")),
            (principal, claim) => { ((System.Security.Claims.ClaimsIdentity)principal.Identity!).AddClaim(claim); return principal; });
        return context;
    }

    private static void UseContext(AuthController controller, HttpContext context) =>
        controller.ControllerContext = new ControllerContext { HttpContext = context };

    private static string Extract(string body, string key)
    {
        var match = Regex.Match(body, $@"[?&]{Regex.Escape(key)}=([A-Za-z0-9_-]+)");
        Assert.True(match.Success, $"Expected the fake email body to contain {key}.");
        return match.Groups[1].Value;
    }

    private static string GenerateTotp(string base32Secret)
    {
        const string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        var bits = string.Concat(base32Secret.TrimEnd('=').Select(ch => Convert.ToString(alphabet.IndexOf(ch), 2).PadLeft(5, '0')));
        var keyBytes = Enumerable.Range(0, bits.Length / 8).Select(index => Convert.ToByte(bits.Substring(index * 8, 8), 2)).ToArray();
        var counter = BitConverter.GetBytes(System.Net.IPAddress.HostToNetworkOrder(DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30));
        var hash = HMACSHA1.HashData(keyBytes, counter);
        var offset = hash[^1] & 0x0f;
        var binary = ((hash[offset] & 0x7f) << 24) | ((hash[offset + 1] & 0xff) << 16) |
                     ((hash[offset + 2] & 0xff) << 8) | (hash[offset + 3] & 0xff);
        return (binary % 1_000_000).ToString("D6");
    }

    private static IConfiguration CreateConfiguration() => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["JwtSettings:SecretKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)),
            ["JwtSettings:Issuer"] = "TaskTuneTests",
            ["JwtSettings:Audience"] = "TaskTuneTestsClient",
            ["JwtSettings:AccessTokenExpirationMinutes"] = "20",
            ["JwtSettings:RefreshTokenExpirationDays"] = "7",
            ["Web:BaseUrl"] = "https://workflow.test",
            ["AISecrets:EncryptionKey"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
        }).Build();

    private sealed class FakeEmailSender : ITransactionalEmailSender
    {
        public string? LastBody { get; private set; }
        public System.Threading.Tasks.Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken = default)
        {
            LastBody = body;
            return System.Threading.Tasks.Task.CompletedTask;
        }
    }

    private sealed class DisposableSqlDatabase : IAsyncDisposable
    {
        private readonly DbContextOptions<TaskTuneDbContext> _options;
        private readonly MutableTenantContext _tenant;
        public TaskTuneDbContext Db { get; }

        private DisposableSqlDatabase(DbContextOptions<TaskTuneDbContext> options, MutableTenantContext tenant, TaskTuneDbContext db)
        { _options = options; _tenant = tenant; Db = db; }

        public void SetTenant(int companyId) => _tenant.CompanyId = companyId;

        public static async System.Threading.Tasks.Task<DisposableSqlDatabase> CreateAsync()
        {
            var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
            Assert.False(string.IsNullOrWhiteSpace(source), "TASKTUNE_SQLSERVER_TEST_CONNECTION must target a disposable SQL Server instance.");
            var connection = new SqlConnectionStringBuilder(source!) { InitialCatalog = $"TaskTuneAuthFlow_{Guid.NewGuid():N}" };
            var options = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(connection.ConnectionString).Options;
            var tenant = new MutableTenantContext();
            var db = new TaskTuneDbContext(options, tenant);
            await db.Database.EnsureCreatedAsync();
            return new DisposableSqlDatabase(options, tenant, db);
        }

        public async ValueTask DisposeAsync()
        {
            await Db.DisposeAsync();
            await using var cleanup = new TaskTuneDbContext(_options, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    private sealed class MutableTenantContext : ITenantContext
    {
        public int? CompanyId { get; set; }
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
