using System.Security.Cryptography;
using System.Text;

namespace TaskTune.API.Support;

/// <summary>
/// Verifies incoming billing webhook signatures for both the TaskTune sandbox
/// HMAC header (<c>X-TaskTune-Webhook-Signature</c>) and Stripe's
/// <c>Stripe-Signature</c> (<c>t=...,v1=...</c>) with replay-window protection.
/// </summary>
public static class BillingWebhookVerifier
{
    public const int DefaultToleranceSeconds = 300;

    public static bool VerifySandboxSignature(string rawBody, string secret, string? providedHex)
    {
        if (string.IsNullOrWhiteSpace(rawBody) ||
            string.IsNullOrWhiteSpace(secret) ||
            string.IsNullOrWhiteSpace(providedHex))
            return false;

        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(rawBody));
        try
        {
            var normalized = providedHex.Trim().Replace("sha256=", "", StringComparison.OrdinalIgnoreCase);
            var providedBytes = Convert.FromHexString(normalized);
            return CryptographicOperations.FixedTimeEquals(expected, providedBytes);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    public static bool VerifyStripeSignature(
        string rawBody,
        string secret,
        string? stripeSignatureHeader,
        DateTimeOffset? utcNow = null,
        int toleranceSeconds = DefaultToleranceSeconds)
    {
        if (string.IsNullOrWhiteSpace(rawBody) ||
            string.IsNullOrWhiteSpace(secret) ||
            string.IsNullOrWhiteSpace(stripeSignatureHeader))
            return false;

        long? timestamp = null;
        var v1Signatures = new List<string>();

        foreach (var part in stripeSignatureHeader.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var kv = part.Split('=', 2);
            if (kv.Length != 2) continue;
            if (kv[0].Equals("t", StringComparison.OrdinalIgnoreCase) && long.TryParse(kv[1], out var parsedTs))
                timestamp = parsedTs;
            else if (kv[0].Equals("v1", StringComparison.OrdinalIgnoreCase))
                v1Signatures.Add(kv[1]);
        }

        if (!timestamp.HasValue || v1Signatures.Count == 0)
            return false;

        var now = (utcNow ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
        if (Math.Abs(now - timestamp.Value) > toleranceSeconds)
            return false;

        var signedPayload = $"{timestamp.Value}.{rawBody}";
        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(signedPayload));

        foreach (var candidate in v1Signatures)
        {
            try
            {
                var candidateBytes = Convert.FromHexString(candidate);
                if (CryptographicOperations.FixedTimeEquals(expected, candidateBytes))
                    return true;
            }
            catch (FormatException)
            {
                // Ignore malformed v1 entry and check remaining entries.
            }
        }

        return false;
    }
}
