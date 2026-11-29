using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Configuration;

namespace TaskTune.API.Support;

public static class AgentServiceSecurity
{
    private const string HeaderName = "X-TaskTune-Service-Key";

    private static readonly IReadOnlyDictionary<string, (string ConfigKey, string DevFallbackUrl, string Endpoint)> Registry =
        new Dictionary<string, (string, string, string)>(StringComparer.OrdinalIgnoreCase)
        {
            ["chat_assistant"] = ("AgentServices:ChatbotUrl", "http://localhost:8001", "/api/chat"),
            ["task_guidance"] = ("AgentServices:TaskGuidanceUrl", "http://localhost:5050", "/api/guidance"),
            ["progress_tracking"] = ("AgentServices:ProgressTrackingUrl", "http://localhost:8003", "/api/ai/progress-tracking"),
            ["report_generation"] = ("AgentServices:ReportAgentUrl", "http://localhost:8004", "/api/report/generate"),
            ["email_assistant"] = ("AgentServices:EmailAgentUrl", "http://localhost:8005", "/api/email/recommendation")
        };

    public static string ResolveBaseUrl(IConfiguration configuration, string agentKey)
    {
        if (!Registry.TryGetValue(agentKey, out var meta))
            throw new InvalidOperationException($"Unsupported AI agent '{agentKey}'.");

        var configured = configuration[meta.ConfigKey];
        var candidate = string.IsNullOrWhiteSpace(configured) ? meta.DevFallbackUrl : configured.Trim();
        return candidate.TrimEnd('/');
    }

    public static string ResolveEndpoint(string agentKey)
    {
        if (!Registry.TryGetValue(agentKey, out var meta))
            throw new InvalidOperationException($"Unsupported AI agent '{agentKey}'.");

        return meta.Endpoint;
    }

    public static string ResolveFullEndpointUrl(IConfiguration configuration, string agentKey) =>
        $"{ResolveBaseUrl(configuration, agentKey)}{ResolveEndpoint(agentKey)}";

    public static bool TryConfigure(HttpClient client, IConfiguration configuration, string? destinationUrl = null)
    {
        if (!string.IsNullOrWhiteSpace(destinationUrl))
        {
            if (!Uri.TryCreate(destinationUrl, UriKind.Absolute, out var destination))
                return false;
            if (!string.Equals(destination.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) &&
                !destination.IsLoopback)
                return false;
        }

        var key = configuration["AgentServices:ServiceApiKey"];
        if (string.IsNullOrWhiteSpace(key) ||
            Encoding.UTF8.GetByteCount(key) < 32 ||
            key.Any(character => !char.IsAsciiLetterOrDigit(character) && character is not '-' and not '_'))
        {
            return false;
        }

        client.DefaultRequestHeaders.Remove(HeaderName);
        return client.DefaultRequestHeaders.TryAddWithoutValidation(HeaderName, key);
    }

    public static string RedactSensitiveFields(object payload)
    {
        try
        {
            var node = JsonSerializer.SerializeToNode(payload);
            RedactNode(node);
            return node?.ToJsonString() ?? "{}";
        }
        catch
        {
            return "{}";
        }
    }

    private static void RedactNode(JsonNode? node)
    {
        if (node is JsonObject obj)
        {
            foreach (var key in obj.Select(kvp => kvp.Key).ToList())
            {
                if (key.Contains("api_key", StringComparison.OrdinalIgnoreCase) ||
                    key.Contains("apikey", StringComparison.OrdinalIgnoreCase) ||
                    key.Contains("secret", StringComparison.OrdinalIgnoreCase) ||
                    key.Contains("token", StringComparison.OrdinalIgnoreCase) && key.Contains("refresh", StringComparison.OrdinalIgnoreCase))
                {
                    obj[key] = "[REDACTED]";
                }
                else
                {
                    RedactNode(obj[key]);
                }
            }
        }
        else if (node is JsonArray arr)
        {
            foreach (var item in arr)
                RedactNode(item);
        }
    }

    public static (long? InputTokens, long? OutputTokens, long? TotalTokens) ExtractTokenUsage(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object ||
            !root.TryGetProperty("token_usage", out var usage) ||
            usage.ValueKind != JsonValueKind.Object)
        {
            return (null, null, null);
        }

        long? input = usage.TryGetProperty("input_tokens", out var iEl) && iEl.TryGetInt64(out var iVal) && iVal >= 0 ? iVal : null;
        long? output = usage.TryGetProperty("output_tokens", out var oEl) && oEl.TryGetInt64(out var oVal) && oVal >= 0 ? oVal : null;
        long? total = usage.TryGetProperty("total_tokens", out var tEl) && tEl.TryGetInt64(out var tVal) && tVal > 0 ? tVal : null;
        return (input, output, total);
    }

    public static (int StatusCode, object Body) MapReservationDenied(AiQuotaReservationResult reservation)
    {
        var statusCode = reservation.Status switch
        {
            AiQuotaReservationStatus.QuotaExceeded => StatusCodes.Status429TooManyRequests,
            AiQuotaReservationStatus.InvalidRequest => StatusCodes.Status400BadRequest,
            _ => StatusCodes.Status403Forbidden
        };

        var code = reservation.Status switch
        {
            AiQuotaReservationStatus.AiSuspended => "ai_suspended",
            AiQuotaReservationStatus.TenantSuspended => "tenant_suspended",
            AiQuotaReservationStatus.QuotaExceeded => "ai_quota_exceeded",
            AiQuotaReservationStatus.FeatureDisabled => "feature_disabled",
            AiQuotaReservationStatus.NoActiveSubscription => "no_active_subscription",
            _ => "ai_access_denied"
        };

        return (statusCode, new
        {
            code,
            message = reservation.Message,
            reservation.UsedTokens,
            reservation.ActiveReservedTokens,
            reservation.MonthlyTokenLimit
        });
    }

    public static string ExtractUpstreamErrorMessage(string? rawBody, string fallback)
    {
        if (string.IsNullOrWhiteSpace(rawBody))
            return fallback;

        var candidate = rawBody.Trim();
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(candidate);
            if (doc.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object)
            {
                if (doc.RootElement.TryGetProperty("detail", out var detailProp))
                {
                    candidate = detailProp.ValueKind == System.Text.Json.JsonValueKind.String
                        ? detailProp.GetString() ?? candidate
                        : detailProp.ToString();
                }
                else if (doc.RootElement.TryGetProperty("message", out var msgProp))
                {
                    candidate = msgProp.ValueKind == System.Text.Json.JsonValueKind.String
                        ? msgProp.GetString() ?? candidate
                        : msgProp.ToString();
                }
                else if (doc.RootElement.TryGetProperty("error", out var errProp))
                {
                    candidate = errProp.ValueKind == System.Text.Json.JsonValueKind.String
                        ? errProp.GetString() ?? candidate
                        : errProp.ToString();
                }
            }
        }
        catch (System.Text.Json.JsonException)
        {
            // Non-JSON upstream error body; use trimmed text directly.
        }

        candidate = candidate.Replace('\r', ' ').Replace('\n', ' ').Trim();
        if (string.IsNullOrWhiteSpace(candidate))
            return fallback;

        candidate = System.Text.RegularExpressions.Regex.Replace(
            candidate,
            @"\b(gsk_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,})\b",
            "[REDACTED_KEY]",
            System.Text.RegularExpressions.RegexOptions.CultureInvariant);

        return candidate.Length > 300 ? $"{candidate[..297]}..." : candidate;
    }

    public static async Task<(HttpResponseMessage Response, AIAgentApiKeyCandidate UsedKey, int ElapsedMs)> PostWithKeyFailoverAsync(
        HttpClient http,
        string endpointUrl,
        AIAgentConfig agentConfig,
        Func<string?, object> payloadFactory,
        Func<AIAgentApiKeyCandidate, int, string, Task>? onFailoverAttempt = null,
        CancellationToken cancellationToken = default)
    {
        var candidates = agentConfig.GetOrderedCandidateKeys();
        var totalSw = System.Diagnostics.Stopwatch.StartNew();
        for (var i = 0; i < candidates.Count; i++)
        {
            var candidate = candidates[i];
            var attemptSw = System.Diagnostics.Stopwatch.StartNew();
            var response = await http.PostAsJsonAsync(endpointUrl, payloadFactory(candidate.ApiKey), cancellationToken);
            attemptSw.Stop();

            var isLast = i == candidates.Count - 1;
            if (response.IsSuccessStatusCode || isLast)
            {
                totalSw.Stop();
                return (response, candidate, (int)totalSw.ElapsedMilliseconds);
            }

            var statusNum = (int)response.StatusCode;
            var retryable = statusNum is 401 or 403 or 429 or 502 or 503;
            if (!retryable)
            {
                totalSw.Stop();
                return (response, candidate, (int)totalSw.ElapsedMilliseconds);
            }

            if (onFailoverAttempt != null)
            {
                await onFailoverAttempt(candidate, (int)attemptSw.ElapsedMilliseconds, $"key_failover_http_{statusNum}");
            }

            response.Dispose();
        }

        throw new InvalidOperationException("No candidate API keys available for agent invocation.");
    }
}
