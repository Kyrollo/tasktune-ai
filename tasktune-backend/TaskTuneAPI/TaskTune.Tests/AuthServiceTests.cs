using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using System.Security.Cryptography;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

public sealed class AuthServiceTests
{
    [Fact]
    public async System.Threading.Tasks.Task Login_RejectsLegacyPlaintextPassword()
    {
        await using var context = CreateContext();
        context.Users.Add(CreateUser("legacy-password-value"));
        await context.SaveChangesAsync();

        var service = new AuthService(context, CreateConfiguration());
        var result = await service.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "legacy-password-value"));

        Assert.Null(result);
    }

    [Fact]
    public async System.Threading.Tasks.Task Login_CreatesSessionFamily_RefreshRotatesAndReplayRevokesFamily()
    {
        await using var context = CreateContext();
        context.Users.Add(CreateUser(BCrypt.Net.BCrypt.HashPassword("Correct-Horse-Battery-42!")));
        await context.SaveChangesAsync();

        var service = new AuthService(context, CreateConfiguration());
        var login = await service.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!"));

        Assert.NotNull(login);
        var firstSessionId = ReadSessionId(login.AccessToken);
        var storedAfterLogin = await context.UserSessions.IgnoreQueryFilters().SingleAsync();
        Assert.Equal(firstSessionId, storedAfterLogin.SessionId);
        Assert.Matches("^[A-F0-9]{64}$", storedAfterLogin.TokenHash);
        Assert.Null(storedAfterLogin.ConsumedAt);
        Assert.Null((await context.Users.IgnoreQueryFilters().SingleAsync()).RefreshToken);
        Assert.InRange((login.ExpiresAt - DateTime.UtcNow).TotalMinutes, 18, 20);

        var refreshed = await service.RefreshTokenAsync(login.RefreshToken);
        Assert.NotNull(refreshed);
        Assert.NotEqual(login.RefreshToken, refreshed.RefreshToken);

        var sessionsAfterRefresh = await context.UserSessions.IgnoreQueryFilters()
            .OrderBy(s => s.CreatedAt).ToListAsync();
        Assert.Equal(2, sessionsAfterRefresh.Count);
        Assert.Equal(sessionsAfterRefresh[0].FamilyId, sessionsAfterRefresh[1].FamilyId);
        Assert.NotNull(sessionsAfterRefresh[0].ConsumedAt);
        Assert.Equal(sessionsAfterRefresh[1].SessionId, sessionsAfterRefresh[0].ReplacedBySessionId);
        Assert.Null(sessionsAfterRefresh[1].ConsumedAt);
        Assert.Equal(ReadSessionId(refreshed.AccessToken), sessionsAfterRefresh[1].SessionId);

        // Reusing an already-consumed refresh token is treated as theft/replay.
        Assert.Null(await service.RefreshTokenAsync(login.RefreshToken));
        var familyAfterReplay = await context.UserSessions.IgnoreQueryFilters().ToListAsync();
        Assert.All(familyAfterReplay, session => Assert.NotNull(session.RevokedAt));
        Assert.Null(await service.RefreshTokenAsync(refreshed.RefreshToken));
    }

    [Fact]
    public async System.Threading.Tasks.Task LoginAndRefresh_RespectSuspendedTenantAndConfiguredPlatformAdmin()
    {
        await using var context = CreateContext();
        var user = CreateUser(BCrypt.Net.BCrypt.HashPassword("Correct-Horse-Battery-42!"));
        user.Company.Status = "Suspended";
        user.Company.SuspendedAt = DateTime.UtcNow;
        context.Users.Add(user);
        await context.SaveChangesAsync();

        var regularService = new AuthService(context, CreateConfiguration());
        Assert.Null(await regularService.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!")));

        var platformService = new AuthService(context, CreateConfiguration(platformAdminUserIds: "1"));
        var platformLogin = await platformService.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!"));
        Assert.NotNull(platformLogin);
        var platformJwt = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(platformLogin.AccessToken);
        Assert.Contains(platformJwt.Claims, claim => claim.Type == "platform_admin" && claim.Value == "true");

        user.Company.Status = "Active";
        user.Company.SuspendedAt = null;
        await context.SaveChangesAsync();
        var activeLogin = await regularService.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!"));
        Assert.NotNull(activeLogin);
        var activeSessionId = ReadSessionId(activeLogin.AccessToken);
        var familyId = await context.UserSessions.IgnoreQueryFilters()
            .Where(session => session.SessionId == activeSessionId)
            .Select(session => session.FamilyId).SingleAsync();

        user.Company.Status = "Suspended";
        user.Company.SuspendedAt = DateTime.UtcNow;
        await context.SaveChangesAsync();
        Assert.Null(await regularService.RefreshTokenAsync(activeLogin.RefreshToken));
        var family = await context.UserSessions.IgnoreQueryFilters()
            .Where(session => session.FamilyId == familyId).ToListAsync();
        Assert.NotEmpty(family);
        Assert.All(family, session => Assert.NotNull(session.RevokedAt));
    }

    [Fact]
    public async System.Threading.Tasks.Task Login_GrantsPlatformAdminClaimViaEmailsCsv()
    {
        await using var context = CreateContext();
        context.Users.Add(CreateUser(BCrypt.Net.BCrypt.HashPassword("Correct-Horse-Battery-42!")));
        await context.SaveChangesAsync();

        var service = new AuthService(context, CreateConfiguration(platformAdminEmails: "employee@tasktune.test"));
        var login = await service.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!"));

        Assert.NotNull(login);
        var jwt = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(login.AccessToken);
        Assert.Contains(jwt.Claims, claim => claim.Type == "platform_admin" && claim.Value == "true");
    }

    [Fact]
    public async System.Threading.Tasks.Task Logout_RevokesOnlyTheCurrentSessionFamily()
    {
        await using var context = CreateContext();
        context.Users.Add(CreateUser(BCrypt.Net.BCrypt.HashPassword("Correct-Horse-Battery-42!")));
        await context.SaveChangesAsync();

        var service = new AuthService(context, CreateConfiguration());
        var firstLogin = await service.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!"));
        var secondLogin = await service.LoginAsync(
            new LoginRequestDto("employee@tasktune.test", "Correct-Horse-Battery-42!"));

        Assert.NotNull(firstLogin);
        Assert.NotNull(secondLogin);
        var firstFamily = (await context.UserSessions.IgnoreQueryFilters()
            .SingleAsync(s => s.SessionId == ReadSessionId(firstLogin.AccessToken))).FamilyId;
        var secondFamily = (await context.UserSessions.IgnoreQueryFilters()
            .SingleAsync(s => s.SessionId == ReadSessionId(secondLogin.AccessToken))).FamilyId;

        Assert.True(await service.LogoutAsync(1, ReadSessionId(firstLogin.AccessToken)));
        var sessions = await context.UserSessions.IgnoreQueryFilters().ToListAsync();
        Assert.All(sessions.Where(s => s.FamilyId == firstFamily), s => Assert.NotNull(s.RevokedAt));
        Assert.All(sessions.Where(s => s.FamilyId == secondFamily), s => Assert.Null(s.RevokedAt));
    }

    private static Guid ReadSessionId(string accessToken)
    {
        var jwt = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().ReadJwtToken(accessToken);
        return Guid.Parse(jwt.Claims.Single(c => c.Type == "sid").Value);
    }

    private static TaskTuneDbContext CreateContext()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        return new TaskTuneDbContext(options);
    }

    private static User CreateUser(string passwordHash)
    {
        var now = DateTime.UtcNow;
        var company = new Company
        {
            CompanyId = 1, CompanyName = "Auth Test Tenant", SettingsJson = "{}",
            Status = "Active", CreatedAt = now, UpdatedAt = now
        };
        return new User
        {
            CompanyId = 1, Company = company,
            Email = "employee@tasktune.test", PasswordHash = passwordHash,
            FirstName = "Test", LastName = "Employee", FullName = "Test Employee",
            Role = 0, IsActive = true, CreatedAt = now, UpdatedAt = now
        };
    }

    private static IConfiguration CreateConfiguration(string? platformAdminUserIds = null, string? platformAdminEmails = null)
    {
        var key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));
        return new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:SecretKey"] = key,
                ["JwtSettings:Issuer"] = "TaskTuneTests",
                ["JwtSettings:Audience"] = "TaskTuneTestsClient",
                ["JwtSettings:AccessTokenExpirationMinutes"] = "20",
                ["JwtSettings:RefreshTokenExpirationDays"] = "7",
                ["PlatformAdmin:UserIdsCsv"] = platformAdminUserIds ?? string.Empty,
                ["PlatformAdmin:EmailsCsv"] = platformAdminEmails ?? string.Empty
            })
            .Build();
    }
}
