using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using System.IdentityModel.Tokens.Jwt;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

/// <summary>
/// Covers P1-05: TOTP MFA lifecycle, single-use recovery codes, replay rejection, and login challenge enforcement.
/// </summary>
public sealed class MfaLifecycleAndStepUpTests
{
    private static IConfiguration BuildConfig() => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["JwtSettings:SecretKey"] = "unit-test-super-secret-signing-key-at-least-32-bytes!",
            ["JwtSettings:Issuer"] = "TaskTuneTest",
            ["JwtSettings:Audience"] = "TaskTuneTestClient",
            ["JwtSettings:AccessTokenExpirationMinutes"] = "20",
            ["JwtSettings:RefreshTokenExpirationDays"] = "7",
            ["AISecrets:EncryptionKey"] = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)i).ToArray())
        })
        .Build();

    [Fact]
    public void TotpAndRecoveryCodes_ValidateCorrectlyAndRejectReplay()
    {
        var secret = TotpMfaService.GenerateBase32Secret();
        var uri = TotpMfaService.BuildOtpAuthUri("TaskTune AI", "admin@mfa.test", secret);
        Assert.Contains("otpauth://totp/", uri);
        Assert.Contains("TaskTune%20AI", uri);

        var now = DateTimeOffset.UtcNow;
        var validCode = TotpMfaService.ComputeCode(secret, now);
        Assert.True(TotpMfaService.VerifyCode(secret, validCode, now));
        Assert.False(TotpMfaService.VerifyCode(secret, "000000", now.AddHours(2)));

        var (plainCodes, hashesJson) = TotpMfaService.GenerateRecoveryCodes(4);
        Assert.Equal(4, plainCodes.Count);

        // First use succeeds
        Assert.True(TotpMfaService.TryConsumeRecoveryCode(hashesJson, plainCodes[0], out var updatedJson));
        // Replay of the same recovery code fails
        Assert.False(TotpMfaService.TryConsumeRecoveryCode(updatedJson, plainCodes[0], out _));
        // Second unused code still works
        Assert.True(TotpMfaService.TryConsumeRecoveryCode(updatedJson, plainCodes[1], out _));
    }

    [Fact]
    public async System.Threading.Tasks.Task LoginAsync_EnforcesMfaChallengeAndAcceptsValidTotp()
    {
        var cfg = BuildConfig();
        var totpService = new TotpMfaService(cfg);
        var secret = TotpMfaService.GenerateBase32Secret();
        var (_, hashesJson) = TotpMfaService.GenerateRecoveryCodes(4);

        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;

        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var company = new Company { CompanyName = "MFA Corp", Status = "Active", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        db.Companies.Add(company);
        await db.SaveChangesAsync();

        var user = new User
        {
            CompanyId = company.CompanyId,
            Email = "mfa-admin@corp.test",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"),
            FirstName = "Mfa", LastName = "Admin", FullName = "Mfa Admin",
            Role = 5, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        db.UserMfaSettings.Add(new UserMfaSetting
        {
            UserId = user.UserId,
            CompanyId = company.CompanyId,
            SecretProtected = totpService.ProtectSecret(secret),
            RecoveryCodesHashesJson = hashesJson,
            IsEnabled = true,
            EnabledAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var authService = new AuthService(db, cfg, mfaService: totpService);

        // 1. Password without TOTP -> MfaRequired
        var noCode = await authService.LoginWithMfaAsync(new LoginRequestDto("mfa-admin@corp.test", "StrongPass!2026"));
        Assert.Equal(LoginOutcome.MfaRequired, noCode.Outcome);
        Assert.Null(noCode.Tokens);

        // 2. Wrong TOTP -> InvalidMfaCode
        var badCode = await authService.LoginWithMfaAsync(new LoginRequestDto("mfa-admin@corp.test", "StrongPass!2026", TotpCode: "999999"));
        Assert.Equal(LoginOutcome.InvalidMfaCode, badCode.Outcome);

        // 3. Valid TOTP -> Succeeded with JWT
        var goodTotp = TotpMfaService.ComputeCode(secret, DateTimeOffset.UtcNow);
        var ok = await authService.LoginWithMfaAsync(new LoginRequestDto("mfa-admin@corp.test", "StrongPass!2026", TotpCode: goodTotp));
        Assert.Equal(LoginOutcome.Succeeded, ok.Outcome);
        Assert.NotNull(ok.Tokens);
        var authenticatedToken = new JwtSecurityTokenHandler().ReadJwtToken(ok.Tokens!.AccessToken);
        Assert.Equal("true", authenticatedToken.Claims.Single(c => c.Type == "mfa").Value);

        var refreshed = await authService.RefreshTokenAsync(ok.Tokens.RefreshToken);
        Assert.NotNull(refreshed);
        var refreshedToken = new JwtSecurityTokenHandler().ReadJwtToken(refreshed!.AccessToken);
        Assert.Equal("true", refreshedToken.Claims.Single(c => c.Type == "mfa").Value);
    }

    [Fact]
    public async System.Threading.Tasks.Task PrivilegedLoginWithoutMfa_IssuesRestrictedTokenForEnrollment()
    {
        var cfg = BuildConfig();
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;

        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var company = new Company { CompanyName = "MFA Enrollment Corp", Status = "Active", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        db.Companies.Add(company);
        await db.SaveChangesAsync();
        var user = new User
        {
            CompanyId = company.CompanyId,
            Email = "admin-enroll@corp.test",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPass!2026"),
            FirstName = "Admin", LastName = "Enroll", FullName = "Admin Enroll",
            Role = 5, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        var authService = new AuthService(db, cfg);
        var result = await authService.LoginWithMfaAsync(new LoginRequestDto(user.Email, "StrongPass!2026"));

        Assert.Equal(LoginOutcome.Succeeded, result.Outcome);
        Assert.NotNull(result.Tokens);
        var token = new JwtSecurityTokenHandler().ReadJwtToken(result.Tokens!.AccessToken);
        Assert.Equal("false", token.Claims.Single(c => c.Type == "mfa").Value);
        Assert.Equal("Admin", token.Claims.Single(c => c.Type == "role").Value);
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
