namespace TaskTune.Application.DTOs.Auth;

public record LoginRequestDto(
    string Email,
    string Password,
    string? TotpCode = null,
    string? RecoveryCode = null,
    bool RememberMe = true);
