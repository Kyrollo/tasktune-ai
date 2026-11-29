using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;

namespace TaskTune.Infrastructure.Services;

/// <summary>
/// RFC 6238 HMAC-SHA1 TOTP authenticator + SHA-256 recovery code helper with AES-256-GCM secret protection.
/// </summary>
public sealed class TotpMfaService
{
    private const string Base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    private readonly IConfiguration _configuration;

    public TotpMfaService(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public static string GenerateBase32Secret(int byteLength = 20)
    {
        var bytes = RandomNumberGenerator.GetBytes(byteLength);
        return ToBase32(bytes);
    }

    public static string BuildOtpAuthUri(string issuer, string email, string base32Secret)
    {
        var escapedIssuer = Uri.EscapeDataString(issuer);
        var escapedAccount = Uri.EscapeDataString(email);
        return $"otpauth://totp/{escapedIssuer}:{escapedAccount}?secret={Uri.EscapeDataString(base32Secret)}&issuer={escapedIssuer}&algorithm=SHA1&digits=6&period=30";
    }

    public static string ComputeCode(string base32Secret, DateTimeOffset utcNow, long stepOffset = 0)
    {
        var secretBytes = FromBase32(base32Secret);
        var timeStep = (utcNow.ToUnixTimeSeconds() / 30L) + stepOffset;
        Span<byte> counter = stackalloc byte[8];
        for (var i = 7; i >= 0; i--)
        {
            counter[i] = (byte)(timeStep & 0xFF);
            timeStep >>= 8;
        }

        using var hmac = new HMACSHA1(secretBytes);
        var hash = hmac.ComputeHash(counter.ToArray());
        var offset = hash[^1] & 0x0F;
        var binaryCode =
            ((hash[offset] & 0x7F) << 24) |
            ((hash[offset + 1] & 0xFF) << 16) |
            ((hash[offset + 2] & 0xFF) << 8) |
            (hash[offset + 3] & 0xFF);

        var otp = binaryCode % 1_000_000;
        return otp.ToString("D6");
    }

    public static bool VerifyCode(string base32Secret, string? code, DateTimeOffset? utcNow = null)
    {
        if (string.IsNullOrWhiteSpace(base32Secret) || string.IsNullOrWhiteSpace(code))
            return false;

        var normalized = code.Trim().Replace(" ", "").Replace("-", "");
        if (normalized.Length != 6 || !normalized.All(char.IsDigit))
            return false;

        var now = utcNow ?? DateTimeOffset.UtcNow;
        var targetBytes = Encoding.ASCII.GetBytes(normalized);
        for (long drift = -1; drift <= 1; drift++)
        {
            var expectedBytes = Encoding.ASCII.GetBytes(ComputeCode(base32Secret, now, drift));
            if (CryptographicOperations.FixedTimeEquals(expectedBytes, targetBytes))
                return true;
        }
        return false;
    }

    public static (IReadOnlyList<string> PlainCodes, string HashesJson) GenerateRecoveryCodes(int count = 8)
    {
        var plain = new List<string>(count);
        var hashes = new List<string>(count);
        for (var i = 0; i < count; i++)
        {
            var hex = Convert.ToHexString(RandomNumberGenerator.GetBytes(4));
            var formatted = $"{hex[..4]}-{hex[4..]}";
            plain.Add(formatted);
            hashes.Add(HashRecoveryCode(formatted));
        }
        return (plain, JsonSerializer.Serialize(hashes));
    }

    public static bool TryConsumeRecoveryCode(string hashesJson, string? candidate, out string updatedHashesJson)
    {
        updatedHashesJson = hashesJson;
        if (string.IsNullOrWhiteSpace(candidate))
            return false;

        List<string>? hashes;
        try
        {
            hashes = JsonSerializer.Deserialize<List<string>>(string.IsNullOrWhiteSpace(hashesJson) ? "[]" : hashesJson);
        }
        catch
        {
            hashes = null;
        }
        if (hashes == null || hashes.Count == 0)
            return false;

        var candidateHash = HashRecoveryCode(candidate);
        var idx = hashes.FindIndex(h => CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(h),
            Encoding.ASCII.GetBytes(candidateHash)));
        if (idx < 0)
            return false;

        hashes.RemoveAt(idx);
        updatedHashesJson = JsonSerializer.Serialize(hashes);
        return true;
    }

    public string ProtectSecret(string plaintextSecret)
    {
        var key = DeriveMfaKey();
        var nonce = RandomNumberGenerator.GetBytes(12);
        var plainBytes = Encoding.UTF8.GetBytes(plaintextSecret);
        var cipherBytes = new byte[plainBytes.Length];
        var tag = new byte[16];

        using var aes = new AesGcm(key, 16);
        aes.Encrypt(nonce, plainBytes, cipherBytes, tag);
        return $"v1:{Convert.ToBase64String(nonce)}:{Convert.ToBase64String(cipherBytes)}:{Convert.ToBase64String(tag)}";
    }

    public string UnprotectSecret(string protectedSecret)
    {
        if (string.IsNullOrWhiteSpace(protectedSecret))
            return string.Empty;

        var parts = protectedSecret.Split(':');
        if (parts.Length != 4 || parts[0] != "v1")
            return string.Empty;

        var key = DeriveMfaKey();
        var nonce = Convert.FromBase64String(parts[1]);
        var cipher = Convert.FromBase64String(parts[2]);
        var tag = Convert.FromBase64String(parts[3]);
        var plain = new byte[cipher.Length];

        using var aes = new AesGcm(key, 16);
        aes.Decrypt(nonce, cipher, tag, plain);
        return Encoding.UTF8.GetString(plain);
    }

    private byte[] DeriveMfaKey()
    {
        var aiKeyB64 = _configuration["AISecrets:EncryptionKey"];
        byte[] ikm;
        if (!string.IsNullOrWhiteSpace(aiKeyB64))
        {
            try
            {
                ikm = Convert.FromBase64String(aiKeyB64);
            }
            catch
            {
                ikm = Encoding.UTF8.GetBytes(aiKeyB64);
            }
        }
        else
        {
            var jwtKey = _configuration["JwtSettings:SecretKey"] ?? "dev-fallback-totp-key-material-32bytes!";
            ikm = Encoding.UTF8.GetBytes(jwtKey);
        }

        return HKDF.DeriveKey(
            HashAlgorithmName.SHA256,
            ikm,
            outputLength: 32,
            salt: "TaskTune.MFA.TOTP.v1"u8.ToArray(),
            info: "AesGcmSecretProtection"u8.ToArray());
    }

    private static string HashRecoveryCode(string rawCode)
    {
        var canonical = rawCode.Trim().Replace("-", "").Replace(" ", "").ToUpperInvariant();
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    private static string ToBase32(ReadOnlySpan<byte> data)
    {
        var sb = new StringBuilder((data.Length * 8 + 4) / 5);
        int buffer = data[0];
        int next = 1;
        int bitsLeft = 8;
        while (bitsLeft > 0 || next < data.Length)
        {
            if (bitsLeft < 5)
            {
                if (next < data.Length)
                {
                    buffer <<= 8;
                    buffer |= data[next++] & 0xFF;
                    bitsLeft += 8;
                }
                else
                {
                    int pad = 5 - bitsLeft;
                    buffer <<= pad;
                    bitsLeft += pad;
                }
            }

            int index = 0x1F & (buffer >> (bitsLeft - 5));
            bitsLeft -= 5;
            sb.Append(Base32Alphabet[index]);
        }
        return sb.ToString();
    }

    private static byte[] FromBase32(string base32)
    {
        var cleaned = base32.Trim().Replace(" ", "").Replace("=", "").ToUpperInvariant();
        var bytes = new List<byte>(cleaned.Length * 5 / 8);
        int buffer = 0;
        int bitsLeft = 0;

        foreach (var ch in cleaned)
        {
            var val = Base32Alphabet.IndexOf(ch);
            if (val < 0) continue;
            buffer <<= 5;
            buffer |= val & 0x1F;
            bitsLeft += 5;
            if (bitsLeft >= 8)
            {
                bytes.Add((byte)((buffer >> (bitsLeft - 8)) & 0xFF));
                bitsLeft -= 8;
            }
        }
        return bytes.ToArray();
    }
}
