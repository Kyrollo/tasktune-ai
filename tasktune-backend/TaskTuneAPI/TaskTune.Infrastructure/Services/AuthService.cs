using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using TaskTune.Application.DTOs;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Infrastructure.Services;

public class AuthService : IAuthService
{
    private readonly TaskTuneDbContext _context;
    private readonly IConfiguration _configuration;
    private readonly MembershipValidationCache? _membershipCache;
    private readonly TotpMfaService? _mfaService;

    private static readonly Dictionary<byte, string> RoleMap = new()
    {
        { 0, "Employee" },
        { 1, "Supervisor" },
        { 2, "Manager" },
        { 3, "HR" },
        { 4, "CEO" },
        { 5, "Admin" }
    };

    public AuthService(
        TaskTuneDbContext context,
        IConfiguration configuration,
        MembershipValidationCache? membershipCache = null,
        TotpMfaService? mfaService = null)
    {
        _context = context;
        _configuration = configuration;
        _membershipCache = membershipCache;
        _mfaService = mfaService;
    }

    public async Task<TokenResponseDto?> LoginAsync(LoginRequestDto request, string? userAgent = null, string? ipAddress = null)
    {
        var attempt = await LoginWithMfaAsync(request, userAgent, ipAddress);
        return attempt.Outcome == LoginOutcome.Succeeded ? attempt.Tokens : null;
    }

    public async Task<LoginAttemptResult> LoginWithMfaAsync(LoginRequestDto request, string? userAgent = null, string? ipAddress = null)
    {
        var normalizedEmail = request.Email?.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(normalizedEmail) || string.IsNullOrEmpty(request.Password))
            return new(LoginOutcome.InvalidCredentials);

        var user = await _context.Users.IgnoreQueryFilters().FirstOrDefaultAsync(
            u => u.Email.ToLower() == normalizedEmail && u.IsActive);
        if (user == null || string.IsNullOrWhiteSpace(user.PasswordHash))
            return new(LoginOutcome.InvalidCredentials);

        var tenantActive = await _context.Companies.IgnoreQueryFilters()
            .AnyAsync(company => company.CompanyId == user.CompanyId && company.Status == "Active");
        if (!tenantActive && !IsConfiguredPlatformAdmin(user))
            return new(LoginOutcome.InvalidCredentials);

        bool passwordValid;
        try { passwordValid = BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash); }
        catch { passwordValid = false; }
        if (!passwordValid) return new(LoginOutcome.InvalidCredentials);

        var mfa = await _context.UserMfaSettings.IgnoreQueryFilters()
            .FirstOrDefaultAsync(m => m.UserId == user.UserId && m.CompanyId == user.CompanyId && m.IsEnabled);
        if (mfa != null)
        {
            if (string.IsNullOrWhiteSpace(request.TotpCode) && string.IsNullOrWhiteSpace(request.RecoveryCode))
                return new(LoginOutcome.MfaRequired);

            var mfaHelper = _mfaService ?? new TotpMfaService(_configuration);
            var secret = mfaHelper.UnprotectSecret(mfa.SecretProtected);
            var valid = !string.IsNullOrWhiteSpace(request.TotpCode) && TotpMfaService.VerifyCode(secret, request.TotpCode);
            if (!valid && !string.IsNullOrWhiteSpace(request.RecoveryCode))
            {
                if (TotpMfaService.TryConsumeRecoveryCode(mfa.RecoveryCodesHashesJson, request.RecoveryCode, out var updatedJson))
                {
                    mfa.RecoveryCodesHashesJson = updatedJson;
                    valid = true;
                }
            }

            if (!valid)
            {
                await SecurityEventLogger.AppendAsync(
                    _context, user.CompanyId, user.UserId,
                    "MfaVerificationFailed", "Warning", ipAddress, userAgent,
                    "/api/auth/login", "Rejected", new { email = user.Email });
                return new(LoginOutcome.InvalidMfaCode);
            }

            mfa.LastVerifiedAt = DateTime.UtcNow;
            mfa.UpdatedAt = DateTime.UtcNow;
        }

        var tokens = await IssueSessionAsync(user, userAgent, ipAddress);
        return new(LoginOutcome.Succeeded, tokens);
    }

    public async Task<TokenResponseDto?> IssueSessionForUserAsync(int userId, string? userAgent = null, string? ipAddress = null)
    {
        var user = await _context.Users.IgnoreQueryFilters()
            .FirstOrDefaultAsync(u => u.UserId == userId && u.IsActive);
        if (user == null) return null;
        return await IssueSessionAsync(user, userAgent, ipAddress);
    }

    public async Task<TokenResponseDto> IssueSessionAsync(User user, string? userAgent = null, string? ipAddress = null)
    {
        var now = DateTime.UtcNow;
        var sessionId = Guid.NewGuid();
        var familyId = Guid.NewGuid();
        var refreshToken = CreateRefreshToken();
        var expiresAt = now.AddDays(GetRefreshTokenExpirationDays());

        // Legacy single-refresh-token columns are deliberately cleared. All new sessions
        // are represented in UserSessions, with only a SHA-256 digest persisted.
        user.RefreshToken = null;
        user.RefreshTokenExpiry = null;
        user.LastLogin = now;
        user.UpdatedAt = now;
        _context.UserSessions.Add(new UserSession
        {
            SessionId = sessionId,
            UserId = user.UserId,
            FamilyId = familyId,
            TokenHash = HashRefreshToken(refreshToken),
            CreatedAt = now,
            ExpiresAt = expiresAt,
            UserAgent = NormalizeUserAgent(userAgent),
            IpAddress = NormalizeIpAddress(ipAddress)
        });

        var (accessToken, accessExpiresAt) = GenerateJwtToken(user, sessionId);
        await _context.SaveChangesAsync();
        return BuildResponse(user, accessToken, refreshToken, accessExpiresAt);
    }

    public async Task<TokenResponseDto?> RefreshTokenAsync(string refreshToken, string? userAgent = null, string? ipAddress = null)
    {
        if (string.IsNullOrWhiteSpace(refreshToken) || refreshToken.Length > 256)
            return null;

        var tokenHash = HashRefreshToken(refreshToken);
        var session = await _context.UserSessions.IgnoreQueryFilters()
            .FirstOrDefaultAsync(s => s.TokenHash == tokenHash);
        if (session == null)
            return null;

        if (session.ConsumedAt.HasValue)
        {
            // Reuse of an already-rotated token is a replay signal. Revoke every session
            // in the family, including the most recently issued replacement.
            await RevokeFamilyAsync(session.UserId, session.FamilyId);
            await SecurityEventLogger.AppendAsync(
                _context, null, session.UserId,
                "RefreshTokenReuseDetected", "Critical", ipAddress, userAgent,
                "/api/auth/refresh-token", "RevokedSessionFamily", new { familyId = session.FamilyId });
            return null;
        }

        if (session.RevokedAt.HasValue || session.ExpiresAt <= DateTime.UtcNow)
            return null;

        var user = await _context.Users.IgnoreQueryFilters()
            .FirstOrDefaultAsync(u => u.UserId == session.UserId);
        if (user == null || !user.IsActive)
        {
            await RevokeFamilyAsync(session.UserId, session.FamilyId);
            return null;
        }

        var tenantActive = await _context.Companies.IgnoreQueryFilters()
            .AnyAsync(company => company.CompanyId == user.CompanyId && company.Status == "Active");
        if (!tenantActive && !IsConfiguredPlatformAdmin(user))
        {
            await RevokeFamilyAsync(session.UserId, session.FamilyId);
            return null;
        }

        var now = DateTime.UtcNow;
        var nextSessionId = Guid.NewGuid();
        var nextRefreshToken = CreateRefreshToken();
        var nextExpiry = now.AddDays(GetRefreshTokenExpirationDays());
        var nextSession = new UserSession
        {
            SessionId = nextSessionId,
            UserId = user.UserId,
            FamilyId = session.FamilyId,
            TokenHash = HashRefreshToken(nextRefreshToken),
            CreatedAt = now,
            ExpiresAt = nextExpiry,
            UserAgent = NormalizeUserAgent(userAgent),
            IpAddress = NormalizeIpAddress(ipAddress)
        };

        var relational = _context.Database.IsRelational();
        if (relational)
            await _context.Database.BeginTransactionAsync();

        session.ConsumedAt = now;
        session.ReplacedBySessionId = nextSessionId;
        user.UpdatedAt = now;
        _context.UserSessions.Add(nextSession);

        var (accessToken, accessExpiresAt) = GenerateJwtToken(user, nextSessionId);
        try
        {
            await _context.SaveChangesAsync();
            if (relational)
                await _context.Database.CommitTransactionAsync();
        }
        catch (DbUpdateConcurrencyException)
        {
            if (relational)
                await _context.Database.RollbackTransactionAsync();
            _context.ChangeTracker.Clear();
            await RevokeFamilyAsync(user.UserId, session.FamilyId);
            return null;
        }
        catch
        {
            if (relational)
                await _context.Database.RollbackTransactionAsync();
            throw;
        }

        return BuildResponse(user, accessToken, nextRefreshToken, accessExpiresAt);
    }

    public async Task<bool> LogoutAsync(int userId, Guid? sessionId)
    {
        var user = await _context.Users.IgnoreQueryFilters().FirstOrDefaultAsync(u => u.UserId == userId && u.IsActive);
        if (user == null) return false;

        var now = DateTime.UtcNow;
        var sessions = _context.UserSessions.IgnoreQueryFilters().Where(s => s.UserId == userId && s.RevokedAt == null);
        if (sessionId.HasValue)
        {
            var current = await _context.UserSessions.IgnoreQueryFilters().FirstOrDefaultAsync(s =>
                s.SessionId == sessionId.Value && s.UserId == userId);
            if (current == null) return true;
            sessions = _context.UserSessions.IgnoreQueryFilters().Where(s =>
                s.UserId == userId && s.FamilyId == current.FamilyId && s.RevokedAt == null);
        }

        var activeSessions = await sessions.ToListAsync();
        foreach (var session in activeSessions)
            session.RevokedAt = now;

        user.RefreshToken = null;
        user.RefreshTokenExpiry = null;
        user.UpdatedAt = now;
        await _context.SaveChangesAsync();
        if (sessionId.HasValue) _membershipCache?.InvalidateSession(sessionId.Value);
        else _membershipCache?.InvalidateUser(userId);
        return true;
    }

    private async System.Threading.Tasks.Task RevokeFamilyAsync(int userId, Guid familyId)
    {
        var now = DateTime.UtcNow;
        var sessions = await _context.UserSessions.IgnoreQueryFilters()
            .Where(s => s.UserId == userId && s.FamilyId == familyId && s.RevokedAt == null)
            .ToListAsync();
        foreach (var session in sessions)
        {
            session.RevokedAt = now;
            _membershipCache?.InvalidateSession(session.SessionId);
        }
        _membershipCache?.InvalidateUser(userId);
        await _context.SaveChangesAsync();
    }


    private static string? NormalizeUserAgent(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value[..Math.Min(value.Length, 500)];

    private static string? NormalizeIpAddress(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value[..Math.Min(value.Length, 45)];

    private TokenResponseDto BuildResponse(User user, string accessToken, string refreshToken, DateTime expiresAt) =>
        new(
            accessToken,
            refreshToken,
            expiresAt,
            new UserSummaryDto(
                user.UserId,
                user.FullName ?? $"{user.FirstName} {user.LastName}",
                user.Email,
                RoleMap.GetValueOrDefault(user.Role, "Employee")));

    private (string Token, DateTime ExpiresAt) GenerateJwtToken(User user, Guid sessionId)
    {
        var jwtSettings = _configuration.GetRequiredSection("JwtSettings");
        var secretKey = jwtSettings["SecretKey"]
            ?? throw new InvalidOperationException("JwtSettings:SecretKey is not configured.");
        var keyBytes = Encoding.UTF8.GetBytes(secretKey);
        if (keyBytes.Length < 32)
            throw new InvalidOperationException("JwtSettings:SecretKey must contain at least 32 UTF-8 bytes.");

        var signingKey = new SymmetricSecurityKey(keyBytes);
        var credentials = new SigningCredentials(signingKey, SecurityAlgorithms.HmacSha256);
        var issuedAt = DateTime.UtcNow;
        var expiresAt = issuedAt.AddMinutes(GetAccessTokenExpirationMinutes());

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.UserId.ToString()),
            new(JwtRegisteredClaimNames.Email, user.Email),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
            new("sid", sessionId.ToString()),
            new("role", RoleMap.GetValueOrDefault(user.Role, "Employee")),
            new("companyId", user.CompanyId.ToString())
        };
        if (IsConfiguredPlatformAdmin(user))
            claims.Add(new Claim("platform_admin", "true"));

        var token = new JwtSecurityToken(
            issuer: jwtSettings["Issuer"],
            audience: jwtSettings["Audience"],
            claims: claims,
            notBefore: issuedAt,
            expires: expiresAt,
            signingCredentials: credentials);

        return (new JwtSecurityTokenHandler().WriteToken(token), expiresAt);
    }

    private bool IsConfiguredPlatformAdmin(User user)
    {
        var configuredIds = _configuration["PlatformAdmin:UserIdsCsv"];
        if (!string.IsNullOrWhiteSpace(configuredIds) &&
            configuredIds.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Any(value => int.TryParse(value, out var configuredId) && configuredId == user.UserId))
        {
            return true;
        }

        var configuredEmails = _configuration["PlatformAdmin:EmailsCsv"];
        return !string.IsNullOrWhiteSpace(configuredEmails) &&
            !string.IsNullOrWhiteSpace(user.Email) &&
            configuredEmails.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Any(email => string.Equals(email, user.Email.Trim(), StringComparison.OrdinalIgnoreCase));
    }

    private int GetAccessTokenExpirationMinutes()
    {
        var minutes = _configuration.GetValue<int?>("JwtSettings:AccessTokenExpirationMinutes") ?? 60;
        return minutes > 0 ? minutes
            : throw new InvalidOperationException("JwtSettings:AccessTokenExpirationMinutes must be positive.");
    }

    private int GetRefreshTokenExpirationDays()
    {
        var days = _configuration.GetValue<int?>("JwtSettings:RefreshTokenExpirationDays") ?? 7;
        return days > 0 ? days
            : throw new InvalidOperationException("JwtSettings:RefreshTokenExpirationDays must be positive.");
    }

    private static string CreateRefreshToken() =>
        Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(64));

    private static string HashRefreshToken(string refreshToken) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(refreshToken)));
}
