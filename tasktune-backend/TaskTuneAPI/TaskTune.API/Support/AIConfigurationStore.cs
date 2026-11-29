using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Configuration;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support;

public class TaskTuneAIConfiguration
{
    public int CompanyId { get; set; }
    public bool Enabled { get; set; } = true;
    public AIFeaturesConfig Features { get; set; } = new();
    public Dictionary<string, AIAgentConfig> Agents { get; set; } = BuildDefaultAgents();

    public AIAgentConfig GetAgent(string key)
    {
        if (Agents.TryGetValue(key, out var config))
        {
            config.Key ??= key;
            return config;
        }

        var defaults = BuildDefaultAgents();
        var fallback = defaults.GetValueOrDefault(key) ?? new AIAgentConfig { Key = key, Name = key };
        Agents[key] = fallback;
        return fallback;
    }

    public static TaskTuneAIConfiguration CreateDefault(int companyId)
    {
        return new TaskTuneAIConfiguration
        {
            CompanyId = companyId,
            Enabled = true,
            Features = new AIFeaturesConfig(),
            Agents = BuildDefaultAgents()
        };
    }

    public static Dictionary<string, AIAgentConfig> BuildDefaultAgents() => new(StringComparer.OrdinalIgnoreCase)
    {
        ["chat_assistant"] = new AIAgentConfig
        {
            Key = "chat_assistant",
            Name = "TaskTune AI Assistant",
            Provider = "groq",
            Model = "openai/gpt-oss-120b",
            BaseUrl = "http://localhost:8001",
            Endpoint = "/api/chat",
            Temperature = 0.2,
            MaxTokens = 1024,
            Enabled = true
        },
        ["task_guidance"] = new AIAgentConfig
        {
            Key = "task_guidance",
            Name = "Task Guidance",
            Provider = "groq",
            Model = "openai/gpt-oss-120b",
            BaseUrl = "http://localhost:5050",
            Endpoint = "/api/guidance",
            Temperature = 0.4,
            MaxTokens = 2048,
            Enabled = true
        },
        ["progress_tracking"] = new AIAgentConfig
        {
            Key = "progress_tracking",
            Name = "Progress Tracking",
            Provider = "groq",
            Model = "openai/gpt-oss-120b",
            BaseUrl = "http://localhost:8003",
            Endpoint = "/api/ai/progress-tracking",
            Temperature = 0.25,
            MaxTokens = 2048,
            Enabled = true
        },
        ["report_generation"] = new AIAgentConfig
        {
            Key = "report_generation",
            Name = "Report Generation",
            Provider = "groq",
            Model = "openai/gpt-oss-120b",
            BaseUrl = "http://localhost:8004",
            Endpoint = "/api/report/generate",
            Temperature = 0.2,
            MaxTokens = 2000,
            Enabled = true
        },
        ["email_assistant"] = new AIAgentConfig
        {
            Key = "email_assistant",
            Name = "Email Assistant",
            Provider = "groq",
            Model = "openai/gpt-oss-120b",
            BaseUrl = "http://localhost:8005",
            Endpoint = "/api/email/recommendation",
            Temperature = 0.3,
            MaxTokens = 1200,
            Enabled = true
        }
    };
}

public class AIFeaturesConfig
{
    public bool TaskGuidance { get; set; } = true;
    public bool AutoEvaluation { get; set; } = true;
    public bool RiskDetection { get; set; } = true;
    public bool PerformanceInsights { get; set; } = true;
    public bool SmartSuggestions { get; set; } = true;
    public bool ChatAssistant { get; set; } = true;
    public bool ReportGeneration { get; set; } = true;
    public bool EmailAssistant { get; set; } = true;
}

public class AIAgentApiKeyEntry
{
    public string KeyId { get; set; } = "";
    public string Label { get; set; } = "";
    public string Provider { get; set; } = "groq";
    public string? ApiKey { get; set; }
    public string MaskedHint { get; set; } = "";
    public bool IsPrimary { get; set; }
    public bool Enabled { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public sealed record AIAgentApiKeyCandidate(
    string KeyId,
    string Label,
    string MaskedHint,
    string? ApiKey);

public class AIAgentConfig
{
    public string? Key { get; set; }
    public string Name { get; set; } = "";
    public string Provider { get; set; } = "groq";
    public string? ProviderBaseUrl { get; set; }
    public string Model { get; set; } = "openai/gpt-oss-120b";
    public string? ApiKey { get; set; }
    public List<AIAgentApiKeyEntry> ApiKeys { get; set; } = [];
    public bool ReplaceApiKeys { get; set; }
    public string? BaseUrl { get; set; } = "";
    public string? Endpoint { get; set; } = "";
    public double Temperature { get; set; } = 0.2;
    public int MaxTokens { get; set; } = 1024;
    public bool Enabled { get; set; } = true;

    public IReadOnlyList<AIAgentApiKeyCandidate> GetOrderedCandidateKeys()
    {
        var active = (ApiKeys ?? [])
            .Where(k => k.Enabled &&
                        string.Equals(k.Provider, Provider, StringComparison.OrdinalIgnoreCase) &&
                        !string.IsNullOrWhiteSpace(k.ApiKey))
            .OrderByDescending(k => k.IsPrimary)
            .ThenBy(k => k.CreatedAt)
            .Select(k => new AIAgentApiKeyCandidate(
                string.IsNullOrWhiteSpace(k.KeyId) ? AIConfigurationStore.ComputeKeyId(k.Provider, k.ApiKey!) : k.KeyId,
                string.IsNullOrWhiteSpace(k.Label) ? "API Key" : k.Label,
                string.IsNullOrWhiteSpace(k.MaskedHint) ? AIConfigurationStore.MaskApiKey(k.ApiKey) : k.MaskedHint,
                k.ApiKey))
            .ToList();

        if (active.Count > 0)
            return active;

        if (!string.IsNullOrWhiteSpace(ApiKey))
        {
            return
            [
                new AIAgentApiKeyCandidate(
                    AIConfigurationStore.ComputeKeyId(Provider, ApiKey),
                    "Primary Key",
                    AIConfigurationStore.MaskApiKey(ApiKey),
                    ApiKey)
            ];
        }

        return
        [
            new AIAgentApiKeyCandidate("env_default", "Environment Default", "env", null)
        ];
    }
}

public static class AIConfigurationStore
{
    private const string LegacyV1Prefix = "enc:v1:";
    private const string V2Prefix = "enc:v2:";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false
    };

    public static bool IsAllowedProvider(string? provider) =>
        AIProviderRegistry.IsAllowedProvider(provider);

    public sealed record ProviderDefinition(
        string Provider,
        string Label,
        string? DefaultBaseUrl = null,
        bool RequiresBaseUrl = false,
        bool AllowsOptionalBaseUrl = false,
        bool SupportsEmbeddings = false);

    public static IReadOnlyList<ProviderDefinition> GetProviderDefinitions() =>
        AIProviderRegistry.All
            .Select(p => new ProviderDefinition(
                p.Provider,
                p.Label,
                p.DefaultBaseUrl,
                p.RequiresBaseUrl,
                p.AllowsOptionalBaseUrl,
                p.SupportsEmbeddings))
            .ToList();

    public static string ComputeKeyId(string? provider, string plaintextKey)
    {
        var prov = string.IsNullOrWhiteSpace(provider) ? "groq" : provider.Trim().ToLowerInvariant();
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{prov}:{plaintextKey.Trim()}"));
        return $"key_{Convert.ToHexString(hash).ToLowerInvariant()[..12]}";
    }

    public static string MaskApiKey(string? plaintextKey)
    {
        if (string.IsNullOrWhiteSpace(plaintextKey))
            return string.Empty;

        var trimmed = plaintextKey.Trim();
        if (trimmed.Length <= 8)
            return new string('•', Math.Max(4, trimmed.Length));

        var prefixLen = Math.Min(4, trimmed.Length - 4);
        return $"{trimmed[..prefixLen]}••••{trimmed[^4..]}";
    }

    public static async Task<TaskTuneAIConfiguration> LoadAsync(
        TaskTuneDbContext db, int companyId, IConfiguration configuration)
    {
        var company = await db.Companies.FindAsync(companyId);
        if (company == null)
        {
            var fallback = TaskTuneAIConfiguration.CreateDefault(companyId);
            ApplyServerManagedEndpoints(fallback, configuration);
            return fallback;
        }

        var config = TryParse(company.SettingsJson, companyId) ?? TaskTuneAIConfiguration.CreateDefault(companyId);
        Normalize(config, companyId, configuration);

        var needsUpgrade = config.Agents.Values.Any(agent =>
            (!string.IsNullOrWhiteSpace(agent.ApiKey) && !agent.ApiKey.StartsWith(V2Prefix, StringComparison.Ordinal)) ||
            (agent.ApiKeys ?? []).Any(k => !string.IsNullOrWhiteSpace(k.ApiKey) && !k.ApiKey.StartsWith(V2Prefix, StringComparison.Ordinal)));

        foreach (var agent in config.Agents.Values)
            DecryptAgentKeys(agent, configuration);

        if (needsUpgrade)
        {
            var stored = CloneForStorage(config, configuration);
            var root = ParseSettingsObject(company.SettingsJson);
            root["aiConfig"] = JsonSerializer.SerializeToNode(stored, JsonOptions);
            company.SettingsJson = root.ToJsonString(JsonOptions);
            await db.SaveChangesAsync();
        }

        return config;
    }

    public static async Task<TaskTuneAIConfiguration> SaveAsync(
        TaskTuneDbContext db, int companyId, TaskTuneAIConfiguration config, IConfiguration configuration)
    {
        var company = await db.Companies.FindAsync(companyId)
            ?? throw new InvalidOperationException($"Company {companyId} was not found.");

        var existing = TryParse(company.SettingsJson, companyId) ?? TaskTuneAIConfiguration.CreateDefault(companyId);
        Normalize(existing, companyId, configuration);

        var existingSecretByKeyId = new Dictionary<string, (string Secret, string MaskedHint)>(StringComparer.OrdinalIgnoreCase);
        foreach (var oldAgent in existing.Agents.Values)
        {
            DecryptAgentKeys(oldAgent, configuration);
            foreach (var entry in oldAgent.ApiKeys)
            {
                if (!string.IsNullOrWhiteSpace(entry.KeyId) && !string.IsNullOrWhiteSpace(entry.ApiKey))
                    existingSecretByKeyId[entry.KeyId] = (entry.ApiKey!, entry.MaskedHint);
            }
        }

        Normalize(config, companyId, configuration);
        foreach (var (key, agent) in config.Agents)
        {
            existing.Agents.TryGetValue(key, out var oldAgent);

            if (agent.ReplaceApiKeys)
            {
                var rebuilt = new List<AIAgentApiKeyEntry>();
                foreach (var item in agent.ApiKeys ?? [])
                {
                    var prov = IsAllowedProvider(item.Provider) ? item.Provider.Trim().ToLowerInvariant() : agent.Provider;
                    var candidateSecret = item.ApiKey?.Trim();
                    string? resolvedSecret = null;
                    string maskedHint = item.MaskedHint?.Trim() ?? string.Empty;
                    string keyId = item.KeyId?.Trim() ?? string.Empty;

                    if (!string.IsNullOrWhiteSpace(candidateSecret))
                    {
                        resolvedSecret = candidateSecret;
                        keyId = ComputeKeyId(prov, resolvedSecret);
                        maskedHint = MaskApiKey(resolvedSecret);
                    }
                    else if (!string.IsNullOrWhiteSpace(keyId) &&
                             existingSecretByKeyId.TryGetValue(keyId, out var existingEntry))
                    {
                        resolvedSecret = existingEntry.Secret;
                        if (string.IsNullOrWhiteSpace(maskedHint))
                            maskedHint = string.IsNullOrWhiteSpace(existingEntry.MaskedHint)
                                ? MaskApiKey(resolvedSecret)
                                : existingEntry.MaskedHint;
                    }

                    if (string.IsNullOrWhiteSpace(resolvedSecret))
                        continue;

                    if (rebuilt.Any(r => string.Equals(r.KeyId, keyId, StringComparison.OrdinalIgnoreCase)))
                        continue;

                    rebuilt.Add(new AIAgentApiKeyEntry
                    {
                        KeyId = keyId,
                        Label = string.IsNullOrWhiteSpace(item.Label) ? $"Key {rebuilt.Count + 1}" : item.Label.Trim(),
                        Provider = prov,
                        ApiKey = resolvedSecret,
                        MaskedHint = maskedHint,
                        IsPrimary = item.IsPrimary,
                        Enabled = item.Enabled,
                        CreatedAt = item.CreatedAt == default ? DateTime.UtcNow : item.CreatedAt
                    });
                }

                agent.ApiKeys = rebuilt;
                agent.ReplaceApiKeys = false;
            }
            else
            {
                var merged = oldAgent?.ApiKeys != null
                    ? oldAgent.ApiKeys.Select(k => new AIAgentApiKeyEntry
                    {
                        KeyId = k.KeyId,
                        Label = k.Label,
                        Provider = k.Provider,
                        ApiKey = k.ApiKey,
                        MaskedHint = k.MaskedHint,
                        IsPrimary = k.IsPrimary,
                        Enabled = k.Enabled,
                        CreatedAt = k.CreatedAt
                    }).ToList()
                    : [];

                foreach (var item in agent.ApiKeys ?? [])
                {
                    if (string.IsNullOrWhiteSpace(item.ApiKey)) continue;
                    var prov = IsAllowedProvider(item.Provider) ? item.Provider.Trim().ToLowerInvariant() : agent.Provider;
                    var secret = item.ApiKey.Trim();
                    var kid = ComputeKeyId(prov, secret);
                    var existingIdx = merged.FindIndex(m => string.Equals(m.KeyId, kid, StringComparison.OrdinalIgnoreCase));
                    var entry = new AIAgentApiKeyEntry
                    {
                        KeyId = kid,
                        Label = string.IsNullOrWhiteSpace(item.Label) ? $"Key {merged.Count + 1}" : item.Label.Trim(),
                        Provider = prov,
                        ApiKey = secret,
                        MaskedHint = MaskApiKey(secret),
                        IsPrimary = item.IsPrimary,
                        Enabled = item.Enabled,
                        CreatedAt = item.CreatedAt == default ? DateTime.UtcNow : item.CreatedAt
                    };
                    if (existingIdx >= 0) merged[existingIdx] = entry;
                    else merged.Add(entry);
                }

                if (!string.IsNullOrWhiteSpace(agent.ApiKey))
                {
                    var secret = agent.ApiKey.Trim();
                    var kid = ComputeKeyId(agent.Provider, secret);
                    foreach (var m in merged.Where(m => string.Equals(m.Provider, agent.Provider, StringComparison.OrdinalIgnoreCase)))
                        m.IsPrimary = false;

                    var idx = merged.FindIndex(m => string.Equals(m.KeyId, kid, StringComparison.OrdinalIgnoreCase));
                    var entry = new AIAgentApiKeyEntry
                    {
                        KeyId = kid,
                        Label = idx >= 0 ? merged[idx].Label : "Primary Key",
                        Provider = agent.Provider,
                        ApiKey = secret,
                        MaskedHint = MaskApiKey(secret),
                        IsPrimary = true,
                        Enabled = true,
                        CreatedAt = idx >= 0 ? merged[idx].CreatedAt : DateTime.UtcNow
                    };
                    if (idx >= 0) merged[idx] = entry;
                    else merged.Add(entry);
                }

                agent.ApiKeys = merged;
            }

            SyncPrimaryFields(agent);
        }

        var stored = CloneForStorage(config, configuration);
        var root = ParseSettingsObject(company.SettingsJson);
        root["aiConfig"] = JsonSerializer.SerializeToNode(stored, JsonOptions);
        company.SettingsJson = root.ToJsonString(JsonOptions);
        await db.SaveChangesAsync();
        return config;
    }

    public static object ToClientResponse(TaskTuneAIConfiguration config) => new
    {
        config.CompanyId,
        config.Enabled,
        features = config.Features,
        agents = config.Agents.OrderBy(kvp => kvp.Key).Select(kvp => new
        {
            key = kvp.Key,
            kvp.Value.Name,
            kvp.Value.Provider,
            providerBaseUrl = kvp.Value.ProviderBaseUrl ?? "",
            kvp.Value.Model,
            hasApiKey = kvp.Value.GetOrderedCandidateKeys().Any(c => !string.IsNullOrWhiteSpace(c.ApiKey)) ||
                        !string.IsNullOrWhiteSpace(kvp.Value.ApiKey),
            providerKeys = (kvp.Value.ApiKeys ?? []).Select(k => new
            {
                keyId = k.KeyId,
                label = k.Label,
                provider = k.Provider,
                maskedHint = k.MaskedHint,
                hasSecret = !string.IsNullOrWhiteSpace(k.ApiKey),
                isPrimary = k.IsPrimary,
                enabled = k.Enabled,
                createdAt = k.CreatedAt
            }).ToList(),
            endpoint = kvp.Value.Endpoint,
            managedEndpoint = true,
            systemManagedTuning = true,
            kvp.Value.Temperature,
            kvp.Value.MaxTokens,
            kvp.Value.Enabled
        })
    };

    private static void DecryptAgentKeys(AIAgentConfig agent, IConfiguration configuration)
    {
        agent.ApiKey = Unprotect(agent.ApiKey, configuration);
        agent.ApiKeys ??= [];

        foreach (var entry in agent.ApiKeys)
        {
            entry.ApiKey = Unprotect(entry.ApiKey, configuration);
            entry.Provider = IsAllowedProvider(entry.Provider) ? entry.Provider.Trim().ToLowerInvariant() : agent.Provider;
            if (!string.IsNullOrWhiteSpace(entry.ApiKey))
            {
                if (string.IsNullOrWhiteSpace(entry.KeyId))
                    entry.KeyId = ComputeKeyId(entry.Provider, entry.ApiKey);
                if (string.IsNullOrWhiteSpace(entry.MaskedHint))
                    entry.MaskedHint = MaskApiKey(entry.ApiKey);
            }
        }

        if (agent.ApiKeys.Count == 0 && !string.IsNullOrWhiteSpace(agent.ApiKey))
        {
            agent.ApiKeys.Add(new AIAgentApiKeyEntry
            {
                KeyId = ComputeKeyId(agent.Provider, agent.ApiKey),
                Label = "Primary Key",
                Provider = agent.Provider,
                ApiKey = agent.ApiKey,
                MaskedHint = MaskApiKey(agent.ApiKey),
                IsPrimary = true,
                Enabled = true,
                CreatedAt = DateTime.UtcNow
            });
        }

        SyncPrimaryFields(agent);
    }

    private static void SyncPrimaryFields(AIAgentConfig agent)
    {
        agent.ApiKeys ??= [];
        foreach (var group in agent.ApiKeys.GroupBy(k => k.Provider, StringComparer.OrdinalIgnoreCase))
        {
            var items = group.ToList();
            if (items.Count > 0 && !items.Any(k => k.IsPrimary && k.Enabled))
            {
                foreach (var k in items) k.IsPrimary = false;
                var firstEnabled = items.FirstOrDefault(k => k.Enabled) ?? items[0];
                firstEnabled.IsPrimary = true;
            }
        }

        var primary = agent.GetOrderedCandidateKeys().FirstOrDefault(c => !string.IsNullOrWhiteSpace(c.ApiKey));
        agent.ApiKey = primary?.ApiKey;
    }

    public static object ToAuditSnapshot(TaskTuneAIConfiguration config) => ToClientResponse(config);

    /// <summary>
    /// Removes internal AI configuration secrets before returning Company SettingsJson to general endpoints.
    /// </summary>
    public static string? SanitizeCompanySettingsJson(string? settingsJson)
    {
        if (string.IsNullOrWhiteSpace(settingsJson))
            return settingsJson;

        try
        {
            var root = JsonNode.Parse(settingsJson)?.AsObject();
            if (root == null) return settingsJson;
            root.Remove("aiConfig");
            return root.ToJsonString(JsonOptions);
        }
        catch
        {
            return "{}";
        }
    }

    /// <summary>
    /// Updates general company SettingsJson while preserving server-managed encrypted aiConfig.
    /// </summary>
    public static string? MergeCompanySettingsPreservingAiConfig(string? existingSettingsJson, string? incomingSettingsJson)
    {
        JsonNode? existingAiConfig = null;
        try
        {
            existingAiConfig = JsonNode.Parse(existingSettingsJson ?? "{}")?["aiConfig"]?.DeepClone();
        }
        catch
        {
            existingAiConfig = null;
        }

        JsonObject target = ParseSettingsObject(incomingSettingsJson);
        target.Remove("aiConfig");
        if (existingAiConfig is not null)
            target["aiConfig"] = existingAiConfig;

        return target.ToJsonString(JsonOptions);
    }

    private static TaskTuneAIConfiguration CloneForStorage(TaskTuneAIConfiguration config, IConfiguration configuration)
    {
        var stored = JsonSerializer.Deserialize<TaskTuneAIConfiguration>(
            JsonSerializer.Serialize(config, JsonOptions), JsonOptions)
            ?? TaskTuneAIConfiguration.CreateDefault(config.CompanyId);

        foreach (var agent in stored.Agents.Values)
        {
            // Never persist tenant-provided URLs in SettingsJson; URLs are platform-managed.
            agent.BaseUrl = string.Empty;
            agent.ReplaceApiKeys = false;
            agent.ApiKey = Protect(agent.ApiKey, configuration);
            agent.ApiKeys ??= [];
            foreach (var entry in agent.ApiKeys)
            {
                entry.ApiKey = Protect(entry.ApiKey, configuration);
            }
        }

        return stored;
    }

    private static string? Protect(string? plaintext, IConfiguration configuration)
    {
        if (string.IsNullOrWhiteSpace(plaintext))
            return plaintext;

        var (keyId, key) = GetActiveEncryptionKey(configuration);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var clearBytes = Encoding.UTF8.GetBytes(plaintext);
        var ciphertext = new byte[clearBytes.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(key, tag.Length))
            aes.Encrypt(nonce, clearBytes, ciphertext, tag);

        var payload = new byte[nonce.Length + tag.Length + ciphertext.Length];
        Buffer.BlockCopy(nonce, 0, payload, 0, nonce.Length);
        Buffer.BlockCopy(tag, 0, payload, nonce.Length, tag.Length);
        Buffer.BlockCopy(ciphertext, 0, payload, nonce.Length + tag.Length, ciphertext.Length);
        CryptographicOperations.ZeroMemory(key);
        CryptographicOperations.ZeroMemory(clearBytes);
        return $"{V2Prefix}{keyId}:{Convert.ToBase64String(payload)}";
    }

    private static string? Unprotect(string? stored, IConfiguration configuration)
    {
        if (string.IsNullOrWhiteSpace(stored))
            return stored;

        if (stored.StartsWith(V2Prefix, StringComparison.Ordinal))
        {
            try
            {
                var rest = stored[V2Prefix.Length..];
                var sep = rest.IndexOf(':');
                if (sep <= 0) throw new CryptographicException("Invalid encrypted v2 secret header.");
                var keyId = rest[..sep];
                var payload = Convert.FromBase64String(rest[(sep + 1)..]);
                var key = ResolveKeyById(configuration, keyId);
                return DecryptPayload(payload, key);
            }
            catch (Exception ex) when (ex is FormatException or CryptographicException or InvalidOperationException)
            {
                throw new InvalidOperationException(
                    "An encrypted AI provider secret (v2) could not be decrypted. Verify AISecrets configuration.", ex);
            }
        }

        if (stored.StartsWith(LegacyV1Prefix, StringComparison.Ordinal))
        {
            try
            {
                var payload = Convert.FromBase64String(stored[LegacyV1Prefix.Length..]);
                var key = GetLegacyOrPrimaryKey(configuration);
                return DecryptPayload(payload, key);
            }
            catch (Exception ex) when (ex is FormatException or CryptographicException or InvalidOperationException)
            {
                throw new InvalidOperationException(
                    "An encrypted AI provider secret (v1) could not be decrypted. Verify AISecrets:EncryptionKey.", ex);
            }
        }

        return stored;
    }

    private static string DecryptPayload(byte[] payload, byte[] key)
    {
        try
        {
            if (payload.Length < 28) throw new CryptographicException("Invalid encrypted provider secret.");
            var plaintext = new byte[payload.Length - 28];
            using var aes = new AesGcm(key, 16);
            aes.Decrypt(payload.AsSpan(0, 12), payload.AsSpan(28), payload.AsSpan(12, 16), plaintext);
            return Encoding.UTF8.GetString(plaintext);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    private static (string KeyId, byte[] Key) GetActiveEncryptionKey(IConfiguration configuration)
    {
        var ring = LoadKeyRing(configuration);
        var activeId = configuration["AISecrets:ActiveKeyId"];
        if (!string.IsNullOrWhiteSpace(activeId) && ring.TryGetValue(activeId, out var activeKey))
            return (activeId, DecodeBase64Key(activeKey, $"AISecrets:KeyRingJson[{activeId}]"));

        var primary = configuration["AISecrets:EncryptionKey"];
        if (!string.IsNullOrWhiteSpace(primary))
            return ("default", DecodeBase64Key(primary, "AISecrets:EncryptionKey"));

        if (ring.Count > 0)
        {
            var first = ring.First();
            return (first.Key, DecodeBase64Key(first.Value, $"AISecrets:KeyRingJson[{first.Key}]"));
        }

        throw new InvalidOperationException("AISecrets:EncryptionKey or AISecrets:KeyRingJson is required to protect provider API keys.");
    }

    private static byte[] ResolveKeyById(IConfiguration configuration, string keyId)
    {
        var ring = LoadKeyRing(configuration);
        if (ring.TryGetValue(keyId, out var ringKey))
            return DecodeBase64Key(ringKey, $"AISecrets:KeyRingJson[{keyId}]");

        if (string.Equals(keyId, "default", StringComparison.Ordinal) ||
            string.Equals(keyId, configuration["AISecrets:ActiveKeyId"], StringComparison.Ordinal))
        {
            return GetLegacyOrPrimaryKey(configuration);
        }

        throw new InvalidOperationException($"Encryption key '{keyId}' was not found in AISecrets configuration.");
    }

    private static byte[] GetLegacyOrPrimaryKey(IConfiguration configuration)
    {
        var encoded = configuration["AISecrets:EncryptionKey"];
        if (!string.IsNullOrWhiteSpace(encoded))
            return DecodeBase64Key(encoded, "AISecrets:EncryptionKey");

        var ring = LoadKeyRing(configuration);
        if (ring.TryGetValue("default", out var def))
            return DecodeBase64Key(def, "AISecrets:KeyRingJson[default]");

        throw new InvalidOperationException("AISecrets:EncryptionKey is required to store or read provider API keys.");
    }

    private static Dictionary<string, string> LoadKeyRing(IConfiguration configuration)
    {
        var json = configuration["AISecrets:KeyRingJson"];
        if (string.IsNullOrWhiteSpace(json))
            return new Dictionary<string, string>(StringComparer.Ordinal);

        try
        {
            var parsed = JsonSerializer.Deserialize<Dictionary<string, string>>(json);
            return parsed ?? new Dictionary<string, string>(StringComparer.Ordinal);
        }
        catch
        {
            throw new InvalidOperationException("AISecrets:KeyRingJson must be a valid JSON object mapping keyId -> base64 32-byte key.");
        }
    }

    private static byte[] DecodeBase64Key(string encoded, string settingName)
    {
        try
        {
            var key = Convert.FromBase64String(encoded);
            if (key.Length != 32) throw new InvalidOperationException($"{settingName} must decode to exactly 32 bytes.");
            return key;
        }
        catch (FormatException ex)
        {
            throw new InvalidOperationException($"{settingName} must be a base64-encoded 32-byte key.", ex);
        }
    }

    private static JsonObject ParseSettingsObject(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return [];

        try
        {
            return JsonNode.Parse(json)?.AsObject() ?? [];
        }
        catch
        {
            return [];
        }
    }

    private static TaskTuneAIConfiguration? TryParse(string? settingsJson, int companyId)
    {
        if (string.IsNullOrWhiteSpace(settingsJson))
            return null;

        try
        {
            var root = JsonNode.Parse(settingsJson);
            var aiNode = root?["aiConfig"] ?? root;
            var config = aiNode?.Deserialize<TaskTuneAIConfiguration>(JsonOptions);
            if (config == null) return null;
            return config;
        }
        catch
        {
            return null;
        }
    }

    private static void Normalize(TaskTuneAIConfiguration config, int companyId, IConfiguration configuration)
    {
        config.CompanyId = companyId;
        config.Features ??= new AIFeaturesConfig();
        config.Agents ??= new Dictionary<string, AIAgentConfig>(StringComparer.OrdinalIgnoreCase);

        foreach (var (key, def) in TaskTuneAIConfiguration.BuildDefaultAgents())
        {
            if (!config.Agents.TryGetValue(key, out var existing))
            {
                existing = def;
                config.Agents[key] = existing;
            }

            existing.Key = key;
            existing.Name = string.IsNullOrWhiteSpace(existing.Name) ? def.Name : existing.Name.Trim();
            existing.Provider = IsAllowedProvider(existing.Provider) ? existing.Provider.Trim().ToLowerInvariant() : def.Provider;
            var providerDesc = AIProviderRegistry.Get(existing.Provider);
            existing.ProviderBaseUrl = string.IsNullOrWhiteSpace(existing.ProviderBaseUrl)
                ? providerDesc.DefaultBaseUrl
                : existing.ProviderBaseUrl.Trim().TrimEnd('/');
            existing.Model = string.IsNullOrWhiteSpace(existing.Model) ? def.Model : existing.Model.Trim();
            if (string.Equals(existing.Provider, "groq", StringComparison.OrdinalIgnoreCase) &&
                (string.Equals(existing.Model, "llama-3.3-70b-versatile", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(existing.Model, "llama-3.1-8b-instant", StringComparison.OrdinalIgnoreCase)))
            {
                existing.Model = def.Model;
            }
            existing.BaseUrl = AgentServiceSecurity.ResolveBaseUrl(configuration, key);
            existing.Endpoint = AgentServiceSecurity.ResolveEndpoint(key);
            // Temperature and MaxTokens are system-managed per agent to preserve schema reliability.
            existing.Temperature = def.Temperature;
            existing.MaxTokens = def.MaxTokens;
        }
    }

    private static void ApplyServerManagedEndpoints(TaskTuneAIConfiguration config, IConfiguration configuration)
    {
        foreach (var (key, agent) in config.Agents)
        {
            agent.BaseUrl = AgentServiceSecurity.ResolveBaseUrl(configuration, key);
            agent.Endpoint = AgentServiceSecurity.ResolveEndpoint(key);
        }
    }
}
