using TaskTune.Application.DTOs.Auth;

namespace TaskTune.Application.Interfaces;

public enum LoginOutcome
{
    Succeeded,
    InvalidCredentials,
    MfaRequired,
    InvalidMfaCode
}

public sealed record LoginAttemptResult(
    LoginOutcome Outcome,
    TokenResponseDto? Tokens = null);

public interface IAuthService
{
    Task<TokenResponseDto?> LoginAsync(LoginRequestDto request, string? userAgent = null, string? ipAddress = null);
    Task<LoginAttemptResult> LoginWithMfaAsync(LoginRequestDto request, string? userAgent = null, string? ipAddress = null);
    Task<TokenResponseDto?> RefreshTokenAsync(string refreshToken, string? userAgent = null, string? ipAddress = null);
    Task<bool> LogoutAsync(int userId, Guid? sessionId);
    Task<TokenResponseDto?> IssueSessionForUserAsync(int userId, string? userAgent = null, string? ipAddress = null);
}
