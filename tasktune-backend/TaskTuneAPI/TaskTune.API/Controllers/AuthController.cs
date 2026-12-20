using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Mvc;
using System.IdentityModel.Tokens.Jwt;
using System.Text.Json;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Application.Interfaces;
using TaskTune.API.Support;
using TaskTune.API.Support.Security;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AuthController : ControllerBase
{
    private readonly IAuthService _authService;
    private readonly AccountSecurityWorkflowService _accountWorkflow;
    private readonly TaskTuneDbContext _db;
    private readonly TotpMfaService? _mfaService;
    private readonly IConfiguration _configuration;
    private readonly IWebHostEnvironment? _environment;

    public AuthController(
        IAuthService authService,
        AccountSecurityWorkflowService accountWorkflow,
        TaskTuneDbContext db,
        IConfiguration configuration,
        TotpMfaService? mfaService = null,
        IWebHostEnvironment? environment = null)
    {
        _authService = authService;
        _accountWorkflow = accountWorkflow;
        _db = db;
        _configuration = configuration;
        _mfaService = mfaService;
        _environment = environment;
    }

    private bool IsDevEnvironment => _environment?.IsDevelopment() ?? true;

    [HttpPost("login")]
    [EnableRateLimiting("auth")]
    [AllowAnonymous]
    public async Task<IActionResult> Login([FromBody] LoginRequestDto dto)
    {
        var attempt = await _authService.LoginWithMfaAsync(
            dto,
            Request.Headers.UserAgent.ToString(),
            HttpContext.Connection.RemoteIpAddress?.ToString());

        if (attempt.Outcome == LoginOutcome.Succeeded && attempt.Tokens != null)
        {
            RefreshTokenCookieHelper.AppendRefreshCookie(
                HttpContext, _configuration, attempt.Tokens.RefreshToken, IsDevEnvironment, dto.RememberMe);
            return Ok(RefreshTokenCookieHelper.RedactIfBrowserClient(attempt.Tokens, HttpContext, _configuration));
        }

        if (attempt.Outcome == LoginOutcome.MfaRequired)
        {
            HttpContext.Items["MfaChallengeIssued"] = true;
            return Unauthorized(new
            {
                mfaRequired = true,
                message = "Two-factor authentication code required."
            });
        }

        return attempt.Outcome switch
        {
            LoginOutcome.InvalidMfaCode => Unauthorized(new
            {
                mfaRequired = true,
                message = "Invalid authenticator or recovery code."
            }),
            _ => Unauthorized(new { message = "Invalid credentials." })
        };
    }

    [HttpPost("refresh-token")]
    [EnableRateLimiting("auth")]
    [AllowAnonymous]
    public async Task<IActionResult> RefreshToken([FromBody] RefreshTokenRequestDto? dto = null)
    {
        string? rawRefreshToken = null;
        var usingCookie = RefreshTokenCookieHelper.IsCookieModeEnabled(_configuration) &&
            Request.Cookies.TryGetValue(RefreshTokenCookieHelper.CookieName, out var cookieVal) &&
            !string.IsNullOrWhiteSpace(cookieVal);

        if (usingCookie)
        {
            var (csrfOk, csrfReason) = RefreshTokenCookieHelper.ValidateCookieCsrf(HttpContext, _configuration, IsDevEnvironment);
            if (!csrfOk)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    code = "csrf_validation_failed",
                    message = csrfReason
                });
            }
            rawRefreshToken = Request.Cookies[RefreshTokenCookieHelper.CookieName];
        }
        else if (!_configuration.GetValue<bool>("Auth:RequireRefreshCookieOnly"))
        {
            rawRefreshToken = dto?.RefreshToken;
        }

        if (string.IsNullOrWhiteSpace(rawRefreshToken))
        {
            RefreshTokenCookieHelper.ClearRefreshCookie(HttpContext, _configuration, IsDevEnvironment);
            return Unauthorized(new { message = "Invalid or expired refresh token." });
        }

        var result = await _authService.RefreshTokenAsync(
            rawRefreshToken,
            Request.Headers.UserAgent.ToString(),
            HttpContext.Connection.RemoteIpAddress?.ToString());

        if (result == null)
        {
            RefreshTokenCookieHelper.ClearRefreshCookie(HttpContext, _configuration, IsDevEnvironment);
            return Unauthorized(new { message = "Invalid or expired refresh token." });
        }

        RefreshTokenCookieHelper.AppendRefreshCookie(
            HttpContext, _configuration, result.RefreshToken, IsDevEnvironment, rememberMe: true);
        return Ok(RefreshTokenCookieHelper.RedactIfBrowserClient(result, HttpContext, _configuration));
    }

    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        var claim = User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
                 ?? User.FindFirst("sub")?.Value;
        if (!int.TryParse(claim, out int userId))
            return Unauthorized();

        var sessionClaim = User.FindFirst("sid")?.Value;
        if (!Guid.TryParse(sessionClaim, out var sessionId))
            return Unauthorized();

        await _authService.LogoutAsync(userId, sessionId);
        RefreshTokenCookieHelper.ClearRefreshCookie(HttpContext, _configuration, IsDevEnvironment);
        return Ok(new { message = "Logged out successfully." });
    }

    [HttpPost("forgot-password")]
    [EnableRateLimiting("auth")]
    [AllowAnonymous]
    public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordDto dto, CancellationToken cancellationToken)
    {
        await _accountWorkflow.RequestPasswordResetAsync(dto.Email, cancellationToken);
        return Ok(new { message = "If the email exists, a reset link will be sent." });
    }

    [HttpPost("reset-password")]
    [EnableRateLimiting("auth")]
    [AllowAnonymous]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto dto, CancellationToken cancellationToken)
    {
        var result = await _accountWorkflow.ResetPasswordAsync(
            dto.Token, dto.Password, dto.ConfirmPassword, cancellationToken);
        if (!result.Success) return BadRequest(new { message = result.Error });
        return Ok(new { message = "Password reset successfully. Sign in with your new password." });
    }

    [HttpPost("register")]
    [EnableRateLimiting("auth")]
    [AllowAnonymous]
    public async Task<IActionResult> Register([FromBody] RegisterRequestDto dto, CancellationToken cancellationToken)
    {
        var result = await _accountWorkflow.CompleteInvitationAsync(
            dto.InviteCode ?? string.Empty,
            dto.Email,
            dto.FirstName,
            dto.LastName,
            dto.Password,
            dto.ConfirmPassword,
            cancellationToken);

        if (!result.Success) return BadRequest(new { message = result.Error });
        return Ok(new { message = "Account created. Your invitation email has been verified; you can now sign in." });
    }

    [Authorize]
    [HttpGet("sessions")]
    public async Task<IActionResult> GetSessions()
    {
        var userId = GetUserId();
        if (userId == null) return Unauthorized();
        Guid? currentSessionId = Guid.TryParse(User.FindFirst("sid")?.Value, out var parsedSession) ? parsedSession : null;
        var sessions = await _db.UserSessions
            .Where(s => s.UserId == userId.Value)
            .OrderByDescending(s => s.CreatedAt)
            .Select(s => new
            {
                s.SessionId,
                s.CreatedAt,
                s.ExpiresAt,
                s.RevokedAt,
                s.UserAgent,
                s.IpAddress,
                IsCurrent = currentSessionId.HasValue && s.SessionId == currentSessionId.Value,
                IsActive = s.RevokedAt == null && s.ConsumedAt == null && s.ExpiresAt > DateTime.UtcNow
            })
            .Take(50)
            .ToListAsync();
        return Ok(sessions);
    }

    [Authorize]
    [HttpDelete("sessions")]
    public async Task<IActionResult> RevokeAllOtherSessions()
    {
        var userId = GetUserId();
        if (userId == null) return Unauthorized();
        Guid? currentSessionId = Guid.TryParse(User.FindFirst("sid")?.Value, out var parsedSession) ? parsedSession : null;

        Guid? currentFamilyId = null;
        if (currentSessionId.HasValue)
        {
            currentFamilyId = await _db.UserSessions
                .Where(s => s.SessionId == currentSessionId.Value && s.UserId == userId.Value)
                .Select(s => (Guid?)s.FamilyId)
                .FirstOrDefaultAsync();
        }

        var others = await _db.UserSessions
            .Where(s => s.UserId == userId.Value &&
                        s.RevokedAt == null &&
                        (!currentFamilyId.HasValue || s.FamilyId != currentFamilyId.Value))
            .ToListAsync();

        var now = DateTime.UtcNow;
        foreach (var item in others)
        {
            item.RevokedAt = now;
        }

        await _db.SaveChangesAsync();
        return Ok(new { revokedCount = others.Count, message = "Other active devices have been signed out." });
    }

    [Authorize]
    [HttpDelete("sessions/{sessionId:guid}")]
    public async Task<IActionResult> RevokeSession(Guid sessionId)
    {
        var userId = GetUserId();
        if (userId == null) return Unauthorized();
        var session = await _db.UserSessions.FirstOrDefaultAsync(s =>
            s.SessionId == sessionId && s.UserId == userId.Value);
        if (session == null) return NotFound();

        var family = await _db.UserSessions.Where(s =>
            s.UserId == userId.Value && s.FamilyId == session.FamilyId && s.RevokedAt == null).ToListAsync();
        foreach (var item in family)
        {
            item.RevokedAt = DateTime.UtcNow;
        }
        await _db.SaveChangesAsync();
        return NoContent();
    }

    [Authorize]
    [HttpGet("mfa/status")]
    public async Task<IActionResult> GetMfaStatus()
    {
        var userId = GetUserId();
        var companyId = GetCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var mfa = await _db.UserMfaSettings.AsNoTracking()
            .FirstOrDefaultAsync(m => m.UserId == userId.Value && m.CompanyId == companyId.Value);

        var remainingRecovery = 0;
        if (mfa is { IsEnabled: true })
        {
            try
            {
                remainingRecovery = (JsonSerializer.Deserialize<List<string>>(mfa.RecoveryCodesHashesJson) ?? []).Count;
            }
            catch
            {
                remainingRecovery = 0;
            }
        }

        return Ok(new
        {
            enabled = mfa?.IsEnabled ?? false,
            enabledAt = mfa?.EnabledAt,
            lastVerifiedAt = mfa?.LastVerifiedAt,
            recoveryCodesRemaining = remainingRecovery
        });
    }

    [Authorize]
    [HttpPost("mfa/setup")]
    public async Task<IActionResult> SetupMfa()
    {
        var userId = GetUserId();
        var companyId = GetCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId.Value && u.CompanyId == companyId.Value && u.IsActive);
        if (user == null) return Unauthorized();

        var existing = await _db.UserMfaSettings.FirstOrDefaultAsync(m => m.UserId == user.UserId && m.CompanyId == companyId.Value);
        if (existing is { IsEnabled: true })
            return Conflict(new { message = "MFA is already enabled. Verify your current authenticator and password to disable it before setting up a new authenticator." });

        var helper = _mfaService ?? new TotpMfaService(_configuration);
        var secret = TotpMfaService.GenerateBase32Secret();
        var protectedSecret = helper.ProtectSecret(secret);
        var otpauthUri = TotpMfaService.BuildOtpAuthUri("TaskTune AI", user.Email, secret);

        var now = DateTime.UtcNow;
        if (existing == null)
        {
            _db.UserMfaSettings.Add(new UserMfaSetting
            {
                UserId = user.UserId,
                CompanyId = companyId.Value,
                SecretProtected = protectedSecret,
                RecoveryCodesHashesJson = "[]",
                IsEnabled = false,
                UpdatedAt = now
            });
        }
        else
        {
            existing.SecretProtected = protectedSecret;
            existing.IsEnabled = false;
            existing.UpdatedAt = now;
        }

        await _db.SaveChangesAsync();
        return Ok(new
        {
            manualKey = secret,
            otpauthUri
        });
    }

    [Authorize]
    [HttpPost("mfa/enable")]
    public async Task<IActionResult> EnableMfa([FromBody] MfaVerifyRequestDto dto)
    {
        var userId = GetUserId();
        var companyId = GetCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var setting = await _db.UserMfaSettings.FirstOrDefaultAsync(m => m.UserId == userId.Value && m.CompanyId == companyId.Value);
        if (setting == null || string.IsNullOrWhiteSpace(setting.SecretProtected))
            return BadRequest(new { message = "Initialize MFA setup first." });

        var helper = _mfaService ?? new TotpMfaService(_configuration);
        var secret = helper.UnprotectSecret(setting.SecretProtected);
        if (!TotpMfaService.VerifyCode(secret, dto.Code))
            return BadRequest(new { message = "Invalid 6-digit verification code from your authenticator app." });

        var (plainCodes, hashesJson) = TotpMfaService.GenerateRecoveryCodes(8);
        var now = DateTime.UtcNow;
        setting.IsEnabled = true;
        setting.RecoveryCodesHashesJson = hashesJson;
        setting.EnabledAt = now;
        setting.LastVerifiedAt = now;
        setting.UpdatedAt = now;
        await _db.SaveChangesAsync();

        await SecurityEventLogger.AppendAsync(
            _db, companyId.Value, userId.Value,
            "MfaEnabled", "Info",
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            Request.Headers.UserAgent.ToString(),
            "/api/auth/mfa/enable", "Enabled");

        return Ok(new
        {
            enabled = true,
            recoveryCodes = plainCodes,
            reauthenticationRequired = !User.HasClaim("mfa", "true"),
            message = User.HasClaim("mfa", "true")
                ? "Two-factor authentication is now enabled. Store your recovery codes in a safe place."
                : "Two-factor authentication is enabled. Store your recovery codes, then sign in again with an authenticator code to unlock privileged features."
        });
    }

    [Authorize]
    [HttpPost("mfa/disable")]
    public async Task<IActionResult> DisableMfa([FromBody] MfaDisableRequestDto dto)
    {
        var userId = GetUserId();
        var companyId = GetCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId.Value && u.CompanyId == companyId.Value && u.IsActive);
        if (user == null) return Unauthorized();

        if (string.IsNullOrWhiteSpace(dto.CurrentPassword) || !BCrypt.Net.BCrypt.Verify(dto.CurrentPassword, user.PasswordHash))
            return BadRequest(new { message = "Current password verification failed." });

        var setting = await _db.UserMfaSettings.FirstOrDefaultAsync(m => m.UserId == userId.Value && m.CompanyId == companyId.Value);
        if (setting == null || !setting.IsEnabled)
            return Ok(new { enabled = false });

        var helper = _mfaService ?? new TotpMfaService(_configuration);
        var secret = helper.UnprotectSecret(setting.SecretProtected);
        var codeValid = !string.IsNullOrWhiteSpace(dto.Code) && TotpMfaService.VerifyCode(secret, dto.Code);
        var recoveryValid = !codeValid && !string.IsNullOrWhiteSpace(dto.Code) &&
            TotpMfaService.TryConsumeRecoveryCode(setting.RecoveryCodesHashesJson, dto.Code, out _);

        if (!codeValid && !recoveryValid)
            return BadRequest(new { message = "Provide a valid 6-digit authenticator code or recovery code to disable 2FA." });

        setting.IsEnabled = false;
        setting.RecoveryCodesHashesJson = "[]";
        setting.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        await SecurityEventLogger.AppendAsync(
            _db, companyId.Value, userId.Value,
            "MfaDisabled", "Warning",
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            Request.Headers.UserAgent.ToString(),
            "/api/auth/mfa/disable", "Disabled");

        return Ok(new { enabled = false, message = "Two-factor authentication disabled." });
    }

    private int? GetUserId()
    {
        var claim = User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value
            ?? User.FindFirst("sub")?.Value;
        return int.TryParse(claim, out var userId) ? userId : null;
    }

    private int? GetCompanyId()
    {
        var claim = User.FindFirst("companyId")?.Value;
        return int.TryParse(claim, out var companyId) ? companyId : null;
    }
}

public record ForgotPasswordDto(string Email);
public record ResetPasswordDto(string Token, string Password, string ConfirmPassword);
public record MfaVerifyRequestDto(string Code);
public record MfaDisableRequestDto(string CurrentPassword, string Code);

public record RegisterRequestDto(
    string Email,
    string Password,
    string ConfirmPassword,
    string FirstName,
    string LastName,
    int? CompanyId,
    string? CompanyName,
    string? InviteCode
);
