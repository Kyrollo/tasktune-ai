using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support.Knowledge;

public sealed record EmbeddingVectorResult(
    float[] Vector,
    string Provider,
    string Model,
    long? InputTokens);

public sealed class KnowledgeEmbeddingService
{
    public const int FallbackDimensions = 384;

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;
    private readonly TenantAiQuotaReservationService? _quota;

    public KnowledgeEmbeddingService(
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration,
        TenantAiQuotaReservationService? quota = null)
    {
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
        _quota = quota;
    }

    public async Task<EmbeddingVectorResult> EmbedTextAsync(
        TaskTuneDbContext db,
        int companyId,
        int userId,
        string text,
        bool isDevelopment,
        CancellationToken cancellationToken = default)
    {
        var normalized = text.Length > 8000 ? text[..8000] : text;

        var config = await AIConfigurationStore.LoadAsync(db, companyId, _configuration);
        var candidate = FindEmbeddingCapableCandidate(config);

        if (candidate != null)
        {
            var live = await TryRemoteEmbeddingAsync(db, companyId, userId, candidate.Value.Agent, candidate.Value.Key, normalized, isDevelopment, cancellationToken);
            if (live != null)
                return live;
        }

        return new EmbeddingVectorResult(
            ComputeLocalMultilingualVector(normalized),
            "local_hash",
            "local-hash-v1",
            Math.Max(1, normalized.Length / 4));
    }

    public static byte[] FloatArrayToBytes(ReadOnlySpan<float> vector)
    {
        var bytes = new byte[vector.Length * sizeof(float)];
        Buffer.BlockCopy(vector.ToArray(), 0, bytes, 0, bytes.Length);
        return bytes;
    }

    public static float[] BytesToFloatArray(byte[]? bytes)
    {
        if (bytes == null || bytes.Length == 0 || bytes.Length % sizeof(float) != 0)
            return [];
        var result = new float[bytes.Length / sizeof(float)];
        Buffer.BlockCopy(bytes, 0, result, 0, bytes.Length);
        return result;
    }

    public static float CosineSimilarity(ReadOnlySpan<float> a, ReadOnlySpan<float> b)
    {
        if (a.Length == 0 || a.Length != b.Length)
            return 0f;

        double dot = 0;
        double normA = 0;
        double normB = 0;
        for (var i = 0; i < a.Length; i++)
        {
            dot += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }

        if (normA <= 0 || normB <= 0)
            return 0f;
        return (float)(dot / (Math.Sqrt(normA) * Math.Sqrt(normB)));
    }

    /// <summary>
    /// Deterministic 384-dim L2-normalized multilingual signed feature-hashed embedding (supports English &amp; Arabic)
    /// when only chat-only BYOK providers (e.g. Groq) are configured or offline tests run.
    /// </summary>
    public static float[] ComputeLocalMultilingualVector(string text)
    {
        var vec = new float[FallbackDimensions];
        if (string.IsNullOrWhiteSpace(text))
            return vec;

        var cleaned = text.Normalize(NormalizationForm.FormKC).ToLowerInvariant();
        var tokens = new List<string>(64);
        var current = new StringBuilder();
        foreach (var ch in cleaned)
        {
            if (char.IsLetterOrDigit(ch))
            {
                current.Append(ch);
            }
            else if (current.Length > 0)
            {
                tokens.Add(current.ToString());
                current.Clear();
            }
        }
        if (current.Length > 0)
            tokens.Add(current.ToString());

        for (var i = 0; i < tokens.Count; i++)
        {
            var tok = tokens[i];
            AccumulateFeature(vec, $"w:{tok}", 2.0f);

            if (i + 1 < tokens.Count)
                AccumulateFeature(vec, $"b:{tok}_{tokens[i + 1]}", 1.5f);

            if (tok.Length >= 3)
            {
                for (var c = 0; c <= tok.Length - 3; c++)
                    AccumulateFeature(vec, $"c3:{tok.Substring(c, 3)}", 0.7f);
            }
        }

        double sumSq = 0;
        for (var i = 0; i < vec.Length; i++)
            sumSq += vec[i] * vec[i];
        if (sumSq > 0)
        {
            var inv = (float)(1.0 / Math.Sqrt(sumSq));
            for (var i = 0; i < vec.Length; i++)
                vec[i] *= inv;
        }
        return vec;
    }

    private static void AccumulateFeature(float[] vec, string feature, float weight)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(feature));
        var bucket = (int)(BitConverter.ToUInt32(hash, 0) % (uint)vec.Length);
        var sign = (hash[4] & 1) == 0 ? 1f : -1f;
        vec[bucket] += sign * weight;
    }

    private static (AIAgentConfig Agent, AIAgentApiKeyCandidate Key)? FindEmbeddingCapableCandidate(TaskTuneAIConfiguration config)
    {
        var preferredAgents = config.Agents.Values
            .OrderByDescending(a => string.Equals(a.Key, "chat_assistant", StringComparison.OrdinalIgnoreCase))
            .ToList();

        foreach (var agent in preferredAgents)
        {
            var desc = AIProviderRegistry.Get(agent.Provider);
            if (!desc.SupportsEmbeddings)
                continue;
            var key = agent.GetOrderedCandidateKeys().FirstOrDefault(k => !string.IsNullOrWhiteSpace(k.ApiKey) || desc.Provider == "ollama");
            if (key != null)
                return (agent, key);
        }

        // Also inspect any stored embedding-capable key even if agent was switched to Groq
        foreach (var agent in preferredAgents)
        {
            foreach (var k in agent.ApiKeys.Where(k => k.Enabled && !string.IsNullOrWhiteSpace(k.ApiKey)))
            {
                var desc = AIProviderRegistry.Get(k.Provider);
                if (desc.SupportsEmbeddings)
                {
                    var cloned = new AIAgentConfig
                    {
                        Key = agent.Key,
                        Provider = desc.Provider,
                        ProviderBaseUrl = agent.ProviderBaseUrl,
                        ApiKeys = agent.ApiKeys
                    };
                    return (cloned, new AIAgentApiKeyCandidate(k.KeyId, k.Label, k.MaskedHint, k.ApiKey));
                }
            }
        }

        return null;
    }

    private async Task<EmbeddingVectorResult?> TryRemoteEmbeddingAsync(
        TaskTuneDbContext db,
        int companyId,
        int userId,
        AIAgentConfig agent,
        AIAgentApiKeyCandidate key,
        string text,
        bool isDevelopment,
        CancellationToken cancellationToken)
    {
        var desc = AIProviderRegistry.Get(agent.Provider);
        var (valid, baseUrl, _) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync(
            desc.Provider, agent.ProviderBaseUrl, isDevelopment, _configuration, cancellationToken);
        if (!valid || string.IsNullOrWhiteSpace(baseUrl))
            return null;

        var embedModel = desc.Provider switch
        {
            "openai" => "text-embedding-3-small",
            "mistral" => "mistral-embed",
            "gemini" => "text-embedding-004",
            "together" => "togethercomputer/m2-bert-80M-8k-retrieval",
            _ => "text-embedding-3-small"
        };

        AiQuotaReservationResult? reservation = null;
        try
        {
            if (_quota != null)
            {
                reservation = await _quota.TryReserveAsync(
                    companyId,
                    userId,
                    "knowledge_embeddings",
                    featureCode: null,
                    reserveTokens: Math.Max(1L, (text.Length + 3L) / 4L),
                    cancellationToken: cancellationToken);
                if (reservation.Status != AiQuotaReservationStatus.Reserved || !reservation.ReservationId.HasValue)
                    return null;
            }

            var client = _httpClientFactory.CreateClient(AIProviderHttpHandlerFactory.HttpClientName);
            client.Timeout = TimeSpan.FromSeconds(15);
            HttpResponseMessage response;

            if (desc.Provider == "gemini")
            {
                var geminiUrl = $"https://generativelanguage.googleapis.com/v1beta/models/{embedModel}:embedContent?key={Uri.EscapeDataString(key.ApiKey ?? string.Empty)}";
                response = await client.PostAsJsonAsync(geminiUrl, new
                {
                    content = new { parts = new[] { new { text } } }
                }, cancellationToken);
            }
            else
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl.TrimEnd('/')}/embeddings")
                {
                    Content = JsonContent.Create(new { model = embedModel, input = text })
                };
                if (desc.AuthStyle == "AzureApiKey" && !string.IsNullOrWhiteSpace(key.ApiKey))
                    req.Headers.TryAddWithoutValidation("api-key", key.ApiKey);
                else if (!string.IsNullOrWhiteSpace(key.ApiKey))
                    req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key.ApiKey);

                response = await client.SendAsync(req, cancellationToken);
            }

            using (response)
            {
                if (!response.IsSuccessStatusCode)
                    return null;

                using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
                float[]? vec = null;
                long? inputTokens = null;

                if (desc.Provider == "gemini")
                {
                    if (doc.RootElement.TryGetProperty("embedding", out var emb) &&
                        emb.TryGetProperty("values", out var vals) &&
                        vals.ValueKind == JsonValueKind.Array)
                    {
                        vec = vals.EnumerateArray().Select(v => v.GetSingle()).ToArray();
                    }
                    if (doc.RootElement.TryGetProperty("usageMetadata", out var usageMetadata) &&
                        usageMetadata.TryGetProperty("promptTokenCount", out var promptTokenCount) &&
                        promptTokenCount.TryGetInt64(out var geminiTokens))
                    {
                        inputTokens = geminiTokens;
                    }
                }
                else
                {
                    if (doc.RootElement.TryGetProperty("data", out var dataArr) &&
                        dataArr.ValueKind == JsonValueKind.Array &&
                        dataArr.GetArrayLength() > 0 &&
                        dataArr[0].TryGetProperty("embedding", out var embArr) &&
                        embArr.ValueKind == JsonValueKind.Array)
                    {
                        vec = embArr.EnumerateArray().Select(v => v.GetSingle()).ToArray();
                    }
                    if (doc.RootElement.TryGetProperty("usage", out var usage) &&
                        usage.TryGetProperty("total_tokens", out var tot) &&
                        tot.TryGetInt64(out var tVal))
                    {
                        inputTokens = tVal;
                    }
                }

                if (reservation?.ReservationId is long reservationId)
                {
                    await _quota!.SettleAsync(
                        reservationId,
                        companyId,
                        userId,
                        "knowledge_embeddings",
                        desc.Provider,
                        embedModel,
                        inputTokens,
                        outputTokens: 0,
                        totalTokens: inputTokens,
                        latencyMs: 0,
                        apiKeyId: key.KeyId,
                        apiKeyLabel: key.Label,
                        apiKeyMasked: key.MaskedHint,
                        cancellationToken: cancellationToken);
                }

                if (vec == null || vec.Length == 0)
                    return null;

                return new EmbeddingVectorResult(vec, desc.Provider, embedModel, inputTokens);
            }
        }
        catch
        {
            return null;
        }
    }
}
