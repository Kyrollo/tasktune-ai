using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/ai")]
[Authorize]
public class AIConfigController : BaseApiController
{
    public sealed record DiscoveredModelItem(
        string Id,
        string Label,
        long Created,
        string OwnedBy,
        bool IsLatest,
        string Category = "chat");
    private sealed record CachedProviderModels(IReadOnlyList<DiscoveredModelItem> Models, DateTimeOffset FetchedAtUtc);

    private static readonly ConcurrentDictionary<string, CachedProviderModels> _modelCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly TimeSpan ModelCacheTtl = TimeSpan.FromMinutes(3);

    private readonly TaskTuneDbContext _db;
    private readonly IConfiguration _configuration;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IWebHostEnvironment? _hostEnvironment;

    public AIConfigController(
        TaskTuneDbContext db,
        IConfiguration configuration,
        IHttpClientFactory httpClientFactory,
        IWebHostEnvironment? hostEnvironment = null)
    {
        _db = db;
        _configuration = configuration;
        _httpClientFactory = httpClientFactory;
        _hostEnvironment = hostEnvironment;
    }

    private bool IsDevelopmentEnvironment() =>
        _hostEnvironment?.IsDevelopment() ??
        string.Equals(_configuration["ASPNETCORE_ENVIRONMENT"], "Development", StringComparison.OrdinalIgnoreCase);

    [HttpGet("models")]
    public async Task<IActionResult> GetModels([FromQuery] bool refresh = false, CancellationToken cancellationToken = default)
    {
        if (!await HasPageAccessAsync(_db, "ai", "CEO", "Admin"))
            return Forbid();

        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var config = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var definitions = AIProviderRegistry.All;
        var providerResults = new List<object>(definitions.Count);

        foreach (var def in definitions)
        {
            var keys = CollectProviderKeys(config, def.Provider);
            var storedBaseUrl = config.Agents.Values
                .FirstOrDefault(a => string.Equals(a.Provider, def.Provider, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(a.ProviderBaseUrl))
                ?.ProviderBaseUrl;

            if (keys.Count == 0 && def.Provider != "ollama")
            {
                providerResults.Add(new
                {
                    provider = def.Provider,
                    label = def.Label,
                    defaultBaseUrl = def.DefaultBaseUrl ?? "",
                    requiresBaseUrl = def.RequiresBaseUrl,
                    allowsOptionalBaseUrl = def.AllowsOptionalBaseUrl,
                    supportsEmbeddings = def.SupportsEmbeddings,
                    apiKeyPlaceholder = def.ApiKeyPlaceholder,
                    hasConfiguredKey = false,
                    requiresApiKey = true,
                    fetchedLive = false,
                    fetchedAtUtc = (DateTimeOffset?)null,
                    error = (string?)null,
                    models = Array.Empty<DiscoveredModelItem>()
                });
                continue;
            }

            var (validBase, normalizedBaseUrl, baseErr) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync(
                def.Provider, storedBaseUrl, IsDevelopmentEnvironment(), _configuration, cancellationToken);
            if (!validBase || string.IsNullOrWhiteSpace(normalizedBaseUrl))
            {
                providerResults.Add(new
                {
                    provider = def.Provider,
                    label = def.Label,
                    defaultBaseUrl = def.DefaultBaseUrl ?? "",
                    requiresBaseUrl = def.RequiresBaseUrl,
                    allowsOptionalBaseUrl = def.AllowsOptionalBaseUrl,
                    supportsEmbeddings = def.SupportsEmbeddings,
                    apiKeyPlaceholder = def.ApiKeyPlaceholder,
                    hasConfiguredKey = keys.Count > 0,
                    requiresApiKey = keys.Count == 0 && def.Provider != "ollama",
                    fetchedLive = false,
                    fetchedAtUtc = (DateTimeOffset?)null,
                    error = baseErr,
                    models = Array.Empty<DiscoveredModelItem>()
                });
                continue;
            }

            var cacheKey = $"{companyId.Value}:{def.Provider}:{normalizedBaseUrl}";
            if (!refresh &&
                _modelCache.TryGetValue(cacheKey, out var cached) &&
                DateTimeOffset.UtcNow - cached.FetchedAtUtc < ModelCacheTtl)
            {
                providerResults.Add(new
                {
                    provider = def.Provider,
                    label = def.Label,
                    defaultBaseUrl = def.DefaultBaseUrl ?? "",
                    requiresBaseUrl = def.RequiresBaseUrl,
                    allowsOptionalBaseUrl = def.AllowsOptionalBaseUrl,
                    supportsEmbeddings = def.SupportsEmbeddings,
                    apiKeyPlaceholder = def.ApiKeyPlaceholder,
                    hasConfiguredKey = keys.Count > 0 || def.Provider == "ollama",
                    requiresApiKey = false,
                    fetchedLive = true,
                    fetchedAtUtc = (DateTimeOffset?)cached.FetchedAtUtc,
                    error = (string?)null,
                    models = cached.Models
                });
                continue;
            }

            var queryKeys = keys.Count > 0 ? keys : ["ollama"];
            var (success, models, errorMessage) = await FetchLiveProviderModelsAsync(
                def.Provider, normalizedBaseUrl, queryKeys, cancellationToken);
            if (success)
            {
                var entry = new CachedProviderModels(models, DateTimeOffset.UtcNow);
                _modelCache[cacheKey] = entry;
                providerResults.Add(new
                {
                    provider = def.Provider,
                    label = def.Label,
                    defaultBaseUrl = def.DefaultBaseUrl ?? "",
                    requiresBaseUrl = def.RequiresBaseUrl,
                    allowsOptionalBaseUrl = def.AllowsOptionalBaseUrl,
                    supportsEmbeddings = def.SupportsEmbeddings,
                    apiKeyPlaceholder = def.ApiKeyPlaceholder,
                    hasConfiguredKey = keys.Count > 0 || def.Provider == "ollama",
                    requiresApiKey = false,
                    fetchedLive = true,
                    fetchedAtUtc = (DateTimeOffset?)entry.FetchedAtUtc,
                    error = (string?)null,
                    models = entry.Models
                });
            }
            else
            {
                providerResults.Add(new
                {
                    provider = def.Provider,
                    label = def.Label,
                    defaultBaseUrl = def.DefaultBaseUrl ?? "",
                    requiresBaseUrl = def.RequiresBaseUrl,
                    allowsOptionalBaseUrl = def.AllowsOptionalBaseUrl,
                    supportsEmbeddings = def.SupportsEmbeddings,
                    apiKeyPlaceholder = def.ApiKeyPlaceholder,
                    hasConfiguredKey = keys.Count > 0 || def.Provider == "ollama",
                    requiresApiKey = false,
                    fetchedLive = false,
                    fetchedAtUtc = (DateTimeOffset?)null,
                    error = errorMessage,
                    models = Array.Empty<DiscoveredModelItem>()
                });
            }
        }

        return Ok(new
        {
            providers = providerResults,
            systemManagedTuning = true,
            dynamicOnly = true
        });
    }

    [HttpPost("models/discover")]
    public async Task<IActionResult> DiscoverProviderModels([FromBody] DiscoverModelsRequest request, CancellationToken cancellationToken)
    {
        if (!await HasPageAccessAsync(_db, "ai", "CEO", "Admin"))
            return Forbid();

        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var provider = (request?.Provider ?? "groq").Trim().ToLowerInvariant();
        if (!AIProviderRegistry.IsAllowedProvider(provider))
            return BadRequest(new { message = $"Unsupported AI provider '{provider}'." });

        var config = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var rawBaseUrl = request?.ProviderBaseUrl;
        if (string.IsNullOrWhiteSpace(rawBaseUrl) && !string.IsNullOrWhiteSpace(request?.AgentKey))
            rawBaseUrl = config.GetAgent(request.AgentKey).ProviderBaseUrl;
        if (string.IsNullOrWhiteSpace(rawBaseUrl))
            rawBaseUrl = config.Agents.Values.FirstOrDefault(a => string.Equals(a.Provider, provider, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(a.ProviderBaseUrl))?.ProviderBaseUrl;

        var (validBase, normalizedBaseUrl, baseErr) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync(
            provider, rawBaseUrl, IsDevelopmentEnvironment(), _configuration, cancellationToken);
        if (!validBase || string.IsNullOrWhiteSpace(normalizedBaseUrl))
            return BadRequest(new { message = baseErr ?? $"Invalid base URL for {provider}." });

        var hasInlineKey = !string.IsNullOrWhiteSpace(request?.ApiKey);
        List<string> candidateKeys = hasInlineKey
            ? [request!.ApiKey!.Trim()]
            : CollectProviderKeys(config, provider, request?.AgentKey, request?.KeyId);

        if (candidateKeys.Count == 0 && provider == "ollama")
            candidateKeys = ["ollama"];

        if (candidateKeys.Count == 0)
            return BadRequest(new { message = $"Enter or add a {provider} API key first to fetch live models." });

        var cacheKey = $"{companyId.Value}:{provider}:{normalizedBaseUrl}";
        var forceRefresh = request?.ForceRefresh ?? true;
        if (!forceRefresh &&
            !hasInlineKey &&
            _modelCache.TryGetValue(cacheKey, out var cached) &&
            DateTimeOffset.UtcNow - cached.FetchedAtUtc < ModelCacheTtl)
        {
            return Ok(new
            {
                provider,
                fetchedLive = true,
                fetchedAtUtc = cached.FetchedAtUtc,
                models = cached.Models
            });
        }

        var (success, models, errorMessage) = await FetchLiveProviderModelsAsync(
            provider, normalizedBaseUrl, candidateKeys, cancellationToken);
        if (!success)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new
            {
                message = errorMessage ?? $"Unable to reach {provider} models endpoint."
            });
        }

        var now = DateTimeOffset.UtcNow;
        if (!hasInlineKey)
        {
            _modelCache[cacheKey] = new CachedProviderModels(models, now);
        }

        return Ok(new
        {
            provider,
            fetchedLive = true,
            fetchedAtUtc = now,
            models
        });
    }

    private static List<string> CollectProviderKeys(
        TaskTuneAIConfiguration config,
        string provider,
        string? preferredAgentKey = null,
        string? preferredKeyId = null)
    {
        var keys = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);

        void TryAdd(string? value)
        {
            if (string.IsNullOrWhiteSpace(value))
                return;
            var trimmed = value.Trim();
            if (seen.Add(trimmed))
                keys.Add(trimmed);
        }

        if (!string.IsNullOrWhiteSpace(preferredKeyId))
        {
            foreach (var match in config.Agents.Values
                .SelectMany(a => a.ApiKeys.Select(k => new { Agent = a, Entry = k }))
                .Where(x => string.Equals(x.Entry.KeyId, preferredKeyId.Trim(), StringComparison.OrdinalIgnoreCase) &&
                            string.Equals(string.IsNullOrWhiteSpace(x.Entry.Provider) ? x.Agent.Provider : x.Entry.Provider, provider, StringComparison.OrdinalIgnoreCase)))
            {
                TryAdd(match.Entry.ApiKey);
            }
        }

        if (!string.IsNullOrWhiteSpace(preferredAgentKey))
        {
            var agent = config.GetAgent(preferredAgentKey);
            foreach (var entry in agent.ApiKeys
                .Where(k => k.Enabled &&
                            string.Equals(string.IsNullOrWhiteSpace(k.Provider) ? agent.Provider : k.Provider, provider, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(k => k.IsPrimary)
                .ThenBy(k => k.CreatedAt))
            {
                TryAdd(entry.ApiKey);
            }

            if (string.Equals(agent.Provider, provider, StringComparison.OrdinalIgnoreCase))
            {
                TryAdd(agent.ApiKey);
            }
        }

        foreach (var agent in config.Agents.Values)
        {
            foreach (var entry in agent.ApiKeys
                .Where(k => k.Enabled &&
                            string.Equals(string.IsNullOrWhiteSpace(k.Provider) ? agent.Provider : k.Provider, provider, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(k => k.IsPrimary)
                .ThenBy(k => k.CreatedAt))
            {
                TryAdd(entry.ApiKey);
            }

            if (string.Equals(agent.Provider, provider, StringComparison.OrdinalIgnoreCase))
            {
                TryAdd(agent.ApiKey);
            }
        }

        return keys;
    }

    private async Task<(bool Success, IReadOnlyList<DiscoveredModelItem> Models, string? ErrorMessage)> FetchLiveProviderModelsAsync(
        string provider,
        string normalizedBaseUrl,
        IReadOnlyList<string> candidateKeys,
        CancellationToken cancellationToken)
    {
        var desc = AIProviderRegistry.Get(provider);
        var cleanBase = normalizedBaseUrl.TrimEnd('/');
        var modelsUrl = desc.Provider switch
        {
            "gemini" => "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
            "anthropic" => $"{cleanBase}/models?limit=100",
            "azure_openai" => cleanBase.EndsWith("/models", StringComparison.OrdinalIgnoreCase)
                ? cleanBase
                : cleanBase.Contains("/openai/v1", StringComparison.OrdinalIgnoreCase)
                    ? $"{cleanBase}/models"
                    : $"{cleanBase}/openai/models?api-version=2024-10-21",
            _ => cleanBase.EndsWith("/models", StringComparison.OrdinalIgnoreCase)
                ? cleanBase
                : $"{cleanBase}/models"
        };

        string? lastError = null;
        var client = _httpClientFactory.CreateClient(AIProviderHttpHandlerFactory.HttpClientName);
        client.Timeout = TimeSpan.FromSeconds(8);

        foreach (var apiKey in candidateKeys)
        {
            try
            {
                using var msg = new HttpRequestMessage(HttpMethod.Get, modelsUrl);
                msg.Headers.UserAgent.ParseAdd("TaskTune-API/1.0");
                if (desc.Provider == "anthropic")
                {
                    msg.Headers.TryAddWithoutValidation("x-api-key", apiKey);
                    msg.Headers.TryAddWithoutValidation("anthropic-version", "2023-06-01");
                }
                else if (desc.Provider == "gemini")
                {
                    msg.Headers.TryAddWithoutValidation("x-goog-api-key", apiKey);
                }
                else if (desc.Provider == "azure_openai")
                {
                    msg.Headers.TryAddWithoutValidation("api-key", apiKey);
                }
                else
                {
                    msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
                }

                using var res = await client.SendAsync(msg, cancellationToken);
                if (!res.IsSuccessStatusCode)
                {
                    lastError = $"Provider rejected live model lookup ({(int)res.StatusCode}). Verify your {desc.Label} key or base URL.";
                    continue;
                }

                var doc = await res.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: cancellationToken);
                var models = ParseProviderModels(desc.Provider, doc);
                return (true, models, null);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                lastError = $"Timed out while fetching live models from {desc.Label}.";
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch
            {
                lastError = $"Unable to reach {desc.Label} models endpoint. Check network connectivity or enter a custom model ID.";
            }
        }

        return (false, Array.Empty<DiscoveredModelItem>(), lastError ?? $"Unable to query {desc.Label} models.");
    }

    private static string ClassifyModelCategory(string id)
    {
        var lower = id.ToLowerInvariant();
        if (lower.Contains("embedding") || lower.Contains("-embed") || lower.Contains("bge-"))
            return "embedding";
        if (lower.Contains("whisper") || lower.Contains("transcribe") || lower.Contains("tts") || lower.Contains("orpheus") || lower.Contains("-audio") || lower.Contains("realtime"))
            return "audio";
        if (lower.Contains("dall-e") || lower.Contains("gpt-image") || lower.Contains("sora") || lower.Contains("flux"))
            return "image";
        if (lower.Contains("moderation") || lower.Contains("prompt-guard") || lower.Contains("safeguard"))
            return "moderation";
        return "chat";
    }

    public static IReadOnlyList<DiscoveredModelItem> ParseProviderModels(string provider, JsonElement doc)
    {
        var byId = new Dictionary<string, (string Label, long Created, string OwnedBy, string Category)>(StringComparer.OrdinalIgnoreCase);

        if (string.Equals(provider, "gemini", StringComparison.OrdinalIgnoreCase) &&
            doc.ValueKind == JsonValueKind.Object &&
            doc.TryGetProperty("models", out var geminiArr) &&
            geminiArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in geminiArr.EnumerateArray())
            {
                if (!item.TryGetProperty("name", out var nameEl) || nameEl.GetString() is not string rawName || string.IsNullOrWhiteSpace(rawName))
                    continue;
                var id = rawName.StartsWith("models/", StringComparison.OrdinalIgnoreCase)
                    ? rawName["models/".Length..].Trim()
                    : rawName.Trim();
                var display = item.TryGetProperty("displayName", out var dispEl) ? dispEl.GetString() : null;
                var label = string.IsNullOrWhiteSpace(display) || string.Equals(display, id, StringComparison.OrdinalIgnoreCase)
                    ? id
                    : $"{id} — {display}";
                var category = ClassifyModelCategory(id);
                byId[id] = (label, 0L, "google", category);
            }
        }
        else if (doc.ValueKind == JsonValueKind.Object &&
                 doc.TryGetProperty("data", out var dataArr) &&
                 dataArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in dataArr.EnumerateArray())
            {
                if (!item.TryGetProperty("id", out var idEl) || idEl.GetString() is not string id || string.IsNullOrWhiteSpace(id))
                    continue;

                if (item.TryGetProperty("active", out var activeEl) && activeEl.ValueKind == JsonValueKind.False)
                    continue;

                var trimmedId = id.Trim();
                var display = item.TryGetProperty("display_name", out var dispEl)
                    ? dispEl.GetString()
                    : item.TryGetProperty("name", out var nmEl) ? nmEl.GetString() : null;
                var label = string.IsNullOrWhiteSpace(display) || string.Equals(display, trimmedId, StringComparison.OrdinalIgnoreCase)
                    ? trimmedId
                    : $"{trimmedId} — {display}";

                long created = 0L;
                if (item.TryGetProperty("created", out var createdEl) && createdEl.TryGetInt64(out var cVal))
                    created = cVal;
                else if (item.TryGetProperty("created_at", out var createdAtEl) && createdAtEl.ValueKind == JsonValueKind.String &&
                         DateTimeOffset.TryParse(createdAtEl.GetString(), out var dto))
                    created = dto.ToUnixTimeSeconds();

                var ownedBy = item.TryGetProperty("owned_by", out var ownerEl)
                    ? ownerEl.GetString() ?? ""
                    : provider;
                var category = ClassifyModelCategory(trimmedId);

                if (!byId.TryGetValue(trimmedId, out var existing) || created > existing.Created)
                {
                    byId[trimmedId] = (label, created, ownedBy, category);
                }
            }
        }
        else if (doc.ValueKind == JsonValueKind.Object &&
                 doc.TryGetProperty("models", out var ollamaArr) &&
                 ollamaArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in ollamaArr.EnumerateArray())
            {
                var id = (item.TryGetProperty("model", out var mEl) ? mEl.GetString() : null)
                         ?? (item.TryGetProperty("name", out var nEl) ? nEl.GetString() : null);
                if (string.IsNullOrWhiteSpace(id)) continue;
                var trimmed = id.Trim();
                byId[trimmed] = (trimmed, 0L, "ollama", ClassifyModelCategory(trimmed));
            }
        }

        // Return ALL models (no artificial cap), newest-first, marking top 5 latest
        return byId
            .OrderByDescending(kv => kv.Value.Category == "chat")
            .ThenByDescending(kv => kv.Value.Created)
            .ThenBy(kv => kv.Key, StringComparer.OrdinalIgnoreCase)
            .Select((kv, idx) => new DiscoveredModelItem(kv.Key, kv.Value.Label, kv.Value.Created, kv.Value.OwnedBy, idx < 5, kv.Value.Category))
            .ToList();
    }

    [HttpGet("config")]
    public async Task<IActionResult> GetConfig()
    {
        if (!await HasPageAccessAsync(_db, "ai", "CEO", "Admin"))
            return Forbid();

        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var config = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        return Ok(AIConfigurationStore.ToClientResponse(config));
    }

    [HttpPut("config")]
    public async Task<IActionResult> UpdateConfig([FromBody] TaskTuneAIConfiguration incoming)
    {
        if (!await HasPageAccessAsync(_db, "ai", "CEO", "Admin"))
            return Forbid();

        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });
        if (userId == null) return Unauthorized();
        if (incoming == null) return BadRequest(new { message = "Configuration payload is required." });

        foreach (var (key, agent) in incoming.Agents ?? [])
        {
            if (!string.IsNullOrWhiteSpace(agent.Provider) && !AIConfigurationStore.IsAllowedProvider(agent.Provider))
                return BadRequest(new { message = $"Provider '{agent.Provider}' for agent '{key}' is not supported." });

            var (validUrl, normalizedUrl, urlErr) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync(
                agent.Provider, agent.ProviderBaseUrl, IsDevelopmentEnvironment(), _configuration, HttpContext.RequestAborted);
            if (!validUrl)
                return BadRequest(new { message = urlErr ?? $"Invalid provider base URL for agent '{key}'." });
            agent.ProviderBaseUrl = normalizedUrl;

            foreach (var keyEntry in agent.ApiKeys ?? [])
            {
                if (!string.IsNullOrWhiteSpace(keyEntry.Provider) && !AIConfigurationStore.IsAllowedProvider(keyEntry.Provider))
                    return BadRequest(new { message = $"Key provider '{keyEntry.Provider}' for agent '{key}' is not supported." });
            }

            if (!string.IsNullOrWhiteSpace(agent.BaseUrl))
            {
                var managed = AgentServiceSecurity.ResolveBaseUrl(_configuration, key);
                if (!string.Equals(agent.BaseUrl.TrimEnd('/'), managed, StringComparison.OrdinalIgnoreCase))
                    return BadRequest(new { message = "Custom AI agent service URLs cannot be overridden by tenant configuration." });
            }
        }

        var before = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var saved = await AIConfigurationStore.SaveAsync(_db, companyId.Value, incoming, _configuration);

        var tenantPrefix = $"{companyId.Value}:";
        foreach (var cachedKey in _modelCache.Keys.Where(k => k.StartsWith(tenantPrefix, StringComparison.OrdinalIgnoreCase)).ToList())
            _modelCache.TryRemove(cachedKey, out _);

        _db.AIActionsLogs.Add(new AIActionsLog
        {
            ActionType = 6,
            UserId = userId.Value,
            InputData = System.Text.Json.JsonSerializer.Serialize(AIConfigurationStore.ToAuditSnapshot(before)),
            OutputData = System.Text.Json.JsonSerializer.Serialize(AIConfigurationStore.ToAuditSnapshot(saved)),
            ModelVersion = "ai_control_panel",
            Timestamp = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            userId,
            action: "UPDATE",
            resourceType: "AI_Config",
            resourceId: companyId.Value,
            before: AIConfigurationStore.ToAuditSnapshot(before),
            after: AIConfigurationStore.ToAuditSnapshot(saved));

        return Ok(new
        {
            message = "AI configuration updated successfully.",
            config = AIConfigurationStore.ToClientResponse(saved)
        });
    }

    [HttpGet("logs")]
    public async Task<IActionResult> GetAILogs([FromQuery] int page = 1, [FromQuery] int pageSize = 20)
    {
        if (!await HasPageAccessAsync(_db, "ai", "CEO", "Admin"))
            return Forbid();

        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);

        var query = _db.AIActionsLogs
            .Include(l => l.User)
            .Include(l => l.Task)
                .ThenInclude(t => t.Project)
            .Where(l =>
                (l.User != null && l.User.CompanyId == companyId.Value) ||
                (l.Task != null && l.Task.Project != null && l.Task.Project.CompanyId == companyId.Value));

        var total = await query.CountAsync();
        var rawItems = await query
            .OrderByDescending(l => l.Timestamp)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(l => new
            {
                l.AiLogId,
                l.TaskId,
                TaskName = l.Task != null ? l.Task.TaskName : null,
                l.UserId,
                UserName = l.User != null ? (l.User.FullName ?? (l.User.FirstName + " " + l.User.LastName)) : null,
                l.ActionType,
                l.InputData,
                l.OutputData,
                l.ModelVersion,
                l.Timestamp
            })
            .ToListAsync();

        var items = rawItems.Select(l => new
        {
            l.AiLogId,
            l.TaskId,
            l.TaskName,
            l.UserId,
            l.UserName,
            l.ActionType,
            ActionTypeName = GetActionTypeName(l.ActionType),
            l.InputData,
            InputPreview = l.InputData != null && l.InputData.Length > 160 ? l.InputData.Substring(0, 160) + "..." : l.InputData,
            l.OutputData,
            OutputPreview = l.OutputData != null && l.OutputData.Length > 160 ? l.OutputData.Substring(0, 160) + "..." : l.OutputData,
            l.ModelVersion,
            l.Timestamp
        });

        var usage = await query
            .GroupBy(l => 1)
            .Select(g => new
            {
                TotalActions = g.Count(),
                MonthActions = g.Count(x => x.Timestamp >= DateTime.UtcNow.AddDays(-30))
            })
            .FirstOrDefaultAsync();

        return Ok(new
        {
            items,
            totalCount = total,
            usage = new
            {
                totalActions = usage?.TotalActions ?? 0,
                monthActions = usage?.MonthActions ?? 0
            }
        });
    }

    [HttpGet("usage-by-key")]
    public async Task<IActionResult> GetUsageByKey(CancellationToken cancellationToken)
    {
        if (!await HasPageAccessAsync(_db, "ai", "CEO", "Admin"))
            return Forbid();

        var companyId = GetCurrentCompanyId();
        if (companyId == null) return BadRequest(new { message = "Company ID not found in token." });

        var config = await AIConfigurationStore.LoadAsync(_db, companyId.Value, _configuration);
        var nowUtc = DateTime.UtcNow;
        var monthStartUtc = new DateTime(nowUtc.Year, nowUtc.Month, 1, 0, 0, 0, DateTimeKind.Utc);

        var rows = await _db.AiProviderCostLedgers
            .AsNoTracking()
            .Where(l => l.CompanyId == companyId.Value)
            .Select(l => new
            {
                l.AgentCode,
                l.Provider,
                l.Model,
                l.InputTokens,
                l.OutputTokens,
                l.TotalTokens,
                l.EstimatedCostMicrosUsd,
                l.Succeeded,
                l.ErrorCode,
                l.CreatedAt,
                l.ApiKeyId,
                l.ApiKeyLabel,
                l.ApiKeyMasked
            })
            .ToListAsync(cancellationToken);

        var configuredById = new Dictionary<string, (
            string KeyId,
            string Label,
            string Provider,
            string MaskedHint,
            bool Enabled,
            bool IsPrimary,
            HashSet<string> Agents)>(StringComparer.OrdinalIgnoreCase);

        foreach (var agent in config.Agents.Values)
        {
            foreach (var entry in agent.ApiKeys)
            {
                if (string.IsNullOrWhiteSpace(entry.KeyId))
                    continue;
                if (!configuredById.TryGetValue(entry.KeyId, out var existing))
                {
                    existing = (
                        entry.KeyId,
                        string.IsNullOrWhiteSpace(entry.Label) ? "Stored Key" : entry.Label,
                        string.IsNullOrWhiteSpace(entry.Provider) ? agent.Provider : entry.Provider,
                        entry.MaskedHint ?? "",
                        entry.Enabled,
                        entry.IsPrimary,
                        new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                    );
                    configuredById[entry.KeyId] = existing;
                }
                else
                {
                    existing = (
                        existing.KeyId,
                        existing.Label,
                        existing.Provider,
                        string.IsNullOrWhiteSpace(existing.MaskedHint) ? entry.MaskedHint ?? "" : existing.MaskedHint,
                        existing.Enabled || entry.Enabled,
                        existing.IsPrimary || entry.IsPrimary,
                        existing.Agents
                    );
                    configuredById[entry.KeyId] = existing;
                }

                if (!string.IsNullOrWhiteSpace(agent.Key))
                    existing.Agents.Add(agent.Key);
            }
        }

        var keyStats = rows
            .GroupBy(r =>
            {
                var prov = string.IsNullOrWhiteSpace(r.Provider) ? "groq" : r.Provider.Trim().ToLowerInvariant();
                return string.IsNullOrWhiteSpace(r.ApiKeyId) ? $"legacy:{prov}" : r.ApiKeyId.Trim();
            }, StringComparer.OrdinalIgnoreCase)
            .Select(g =>
            {
                var ordered = g.OrderByDescending(x => x.CreatedAt).ToList();
                var latest = ordered[0];
                var provider = string.IsNullOrWhiteSpace(latest.Provider) ? "groq" : latest.Provider.Trim().ToLowerInvariant();
                var hasMeta = configuredById.TryGetValue(g.Key, out var meta);
                var label = hasMeta
                    ? meta.Label
                    : ordered.Select(x => x.ApiKeyLabel).FirstOrDefault(x => !string.IsNullOrWhiteSpace(x))
                        ?? (g.Key.StartsWith("legacy:", StringComparison.OrdinalIgnoreCase) ? $"Primary {provider} key" : "Removed Key");
                var maskedHint = hasMeta && !string.IsNullOrWhiteSpace(meta.MaskedHint)
                    ? meta.MaskedHint
                    : ordered.Select(x => x.ApiKeyMasked).FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "";

                var agentSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (hasMeta)
                {
                    foreach (var ag in meta.Agents)
                        agentSet.Add(ag);
                }
                foreach (var r in ordered.Where(x => !string.IsNullOrWhiteSpace(x.AgentCode)))
                    agentSet.Add(r.AgentCode);

                return new
                {
                    keyId = g.Key,
                    label,
                    maskedHint,
                    provider,
                    agents = agentSet.OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToList(),
                    requestsTotal = ordered.Count,
                    requestsSucceeded = ordered.Count(x => x.Succeeded),
                    requestsFailed = ordered.Count(x => !x.Succeeded),
                    inputTokens = ordered.Sum(x => (long)(x.InputTokens ?? 0L)),
                    outputTokens = ordered.Sum(x => (long)(x.OutputTokens ?? 0L)),
                    totalTokens = ordered.Sum(x => (long)(x.TotalTokens ?? 0L)),
                    monthTokens = ordered.Where(x => x.CreatedAt >= monthStartUtc).Sum(x => (long)(x.TotalTokens ?? 0L)),
                    estimatedCostUsd = Math.Round((ordered.Sum(x => x.EstimatedCostMicrosUsd ?? 0)) / 1_000_000m, 4),
                    lastUsedAt = (DateTime?)latest.CreatedAt,
                    lastErrorCode = ordered.FirstOrDefault(x => !x.Succeeded && !string.IsNullOrWhiteSpace(x.ErrorCode))?.ErrorCode,
                    isConfigured = hasMeta,
                    enabled = !hasMeta || meta.Enabled,
                    isPrimary = hasMeta && meta.IsPrimary
                };
            })
            .ToList();

        var seenKeyIds = new HashSet<string>(keyStats.Select(k => k.keyId), StringComparer.OrdinalIgnoreCase);
        foreach (var meta in configuredById.Values.Where(m => !seenKeyIds.Contains(m.KeyId)))
        {
            keyStats.Add(new
            {
                keyId = meta.KeyId,
                label = meta.Label,
                maskedHint = meta.MaskedHint,
                provider = meta.Provider,
                agents = meta.Agents.OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToList(),
                requestsTotal = 0,
                requestsSucceeded = 0,
                requestsFailed = 0,
                inputTokens = 0L,
                outputTokens = 0L,
                totalTokens = 0L,
                monthTokens = 0L,
                estimatedCostUsd = 0m,
                lastUsedAt = (DateTime?)null,
                lastErrorCode = (string?)null,
                isConfigured = true,
                enabled = meta.Enabled,
                isPrimary = meta.IsPrimary
            });
        }

        var orderedKeys = keyStats
            .OrderByDescending(k => k.totalTokens)
            .ThenByDescending(k => k.requestsTotal)
            .ThenBy(k => k.label, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var byAgent = rows
            .GroupBy(r => new
            {
                AgentCode = string.IsNullOrWhiteSpace(r.AgentCode) ? "unknown" : r.AgentCode.Trim().ToLowerInvariant(),
                KeyId = string.IsNullOrWhiteSpace(r.ApiKeyId)
                    ? $"legacy:{(string.IsNullOrWhiteSpace(r.Provider) ? "groq" : r.Provider.Trim().ToLowerInvariant())}"
                    : r.ApiKeyId.Trim()
            })
            .Select(g =>
            {
                var ordered = g.OrderByDescending(x => x.CreatedAt).ToList();
                var latest = ordered[0];
                var provider = string.IsNullOrWhiteSpace(latest.Provider) ? "groq" : latest.Provider.Trim().ToLowerInvariant();
                var hasMeta = configuredById.TryGetValue(g.Key.KeyId, out var meta);
                return new
                {
                    agentCode = g.Key.AgentCode,
                    keyId = g.Key.KeyId,
                    label = hasMeta
                        ? meta.Label
                        : ordered.Select(x => x.ApiKeyLabel).FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "Stored Key",
                    maskedHint = hasMeta && !string.IsNullOrWhiteSpace(meta.MaskedHint)
                        ? meta.MaskedHint
                        : ordered.Select(x => x.ApiKeyMasked).FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "",
                    provider,
                    requestsTotal = ordered.Count,
                    requestsSucceeded = ordered.Count(x => x.Succeeded),
                    requestsFailed = ordered.Count(x => !x.Succeeded),
                    inputTokens = ordered.Sum(x => (long)(x.InputTokens ?? 0L)),
                    outputTokens = ordered.Sum(x => (long)(x.OutputTokens ?? 0L)),
                    totalTokens = ordered.Sum(x => (long)(x.TotalTokens ?? 0L)),
                    monthTokens = ordered.Where(x => x.CreatedAt >= monthStartUtc).Sum(x => (long)(x.TotalTokens ?? 0L)),
                    lastUsedAt = (DateTime?)latest.CreatedAt
                };
            })
            .OrderBy(x => x.agentCode, StringComparer.OrdinalIgnoreCase)
            .ThenByDescending(x => x.totalTokens)
            .ToList();

        return Ok(new
        {
            keys = orderedKeys,
            byAgent
        });
    }

    private static string GetActionTypeName(byte actionType) => actionType switch
    {
        1 => "Task Guidance",
        2 => "Progress Analysis",
        3 => "Report Generation",
        4 => "Chat Assistant",
        5 => "Email Assistant",
        6 => "AI Configuration",
        _ => "AI Action"
    };
}

public sealed record DiscoverModelsRequest(
    string Provider,
    string? AgentKey = null,
    string? ApiKey = null,
    string? KeyId = null,
    bool ForceRefresh = true,
    string? ProviderBaseUrl = null);
