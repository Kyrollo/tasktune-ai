using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class AIConfigurationStoreTests
{
    [Fact]
    public async System.Threading.Tasks.Task ProviderKeys_AreEncryptedAtRestWithV2KeyRingAndNeverReturnedToClientOrAudit()
    {
        const int companyId = 41;
        const string providerKey = "provider-secret-for-test-only";
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var configuration = CreateConfiguration();
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(companyId));

        db.Companies.Add(new Company
        {
            CompanyId = companyId,
            CompanyName = "Secret Test Tenant",
            SettingsJson = "{}",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var config = TaskTuneAIConfiguration.CreateDefault(companyId);
        config.GetAgent("chat_assistant").ApiKey = providerKey;
        config.GetAgent("chat_assistant").BaseUrl = "https://evil-ssrf.example/steal";

        await AIConfigurationStore.SaveAsync(db, companyId, config, configuration);

        var storedSettings = db.Companies.Local.Single().SettingsJson;
        Assert.Contains("enc:v2:", storedSettings);
        Assert.DoesNotContain(providerKey, storedSettings);
        Assert.DoesNotContain("evil-ssrf.example", storedSettings);

        var loaded = await AIConfigurationStore.LoadAsync(db, companyId, configuration);
        Assert.Equal(providerKey, loaded.GetAgent("chat_assistant").ApiKey);
        Assert.Equal("http://localhost:8001", loaded.GetAgent("chat_assistant").BaseUrl);

        var clientJson = JsonSerializer.Serialize(AIConfigurationStore.ToClientResponse(loaded));
        var auditJson = JsonSerializer.Serialize(AIConfigurationStore.ToAuditSnapshot(loaded));
        Assert.Contains("\"hasApiKey\":true", clientJson);
        Assert.DoesNotContain(providerKey, clientJson);
        Assert.DoesNotContain(providerKey, auditJson);
        Assert.DoesNotContain("apiKey", clientJson);
        Assert.DoesNotContain("baseUrl", clientJson);

        var sanitizedCompanySettings = AIConfigurationStore.SanitizeCompanySettingsJson(storedSettings);
        Assert.DoesNotContain("enc:v2:", sanitizedCompanySettings);

        loaded.GetAgent("chat_assistant").ApiKey = null;
        loaded.Enabled = false;
        await AIConfigurationStore.SaveAsync(db, companyId, loaded, configuration);

        var reloaded = await AIConfigurationStore.LoadAsync(db, companyId, configuration);
        Assert.Equal(providerKey, reloaded.GetAgent("chat_assistant").ApiKey);
        Assert.False(reloaded.Enabled);
    }

    [Fact]
    public async System.Threading.Tasks.Task LegacyV1EncryptedKey_MigratesToV2OnLoad()
    {
        const int companyId = 52;
        const string legacySecret = "legacy-secret-value-123";
        var rawKey = RandomNumberGenerator.GetBytes(32);
        var keyB64 = Convert.ToBase64String(rawKey);
        var legacyEncrypted = EncryptLegacyV1(legacySecret, rawKey);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:EncryptionKey"] = keyB64,
                ["AISecrets:ActiveKeyId"] = "k2",
                ["AISecrets:KeyRingJson"] = JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["k2"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
                })
            })
            .Build();

        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(companyId));

        db.Companies.Add(new Company
        {
            CompanyId = companyId,
            CompanyName = "Legacy Secret Tenant",
            SettingsJson = JsonSerializer.Serialize(new
            {
                aiConfig = new
                {
                    companyId,
                    enabled = true,
                    agents = new Dictionary<string, object>
                    {
                        ["chat_assistant"] = new { key = "chat_assistant", provider = "groq", model = "openai/gpt-oss-120b", apiKey = legacyEncrypted }
                    }
                }
            }),
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var loaded = await AIConfigurationStore.LoadAsync(db, companyId, config);
        Assert.Equal(legacySecret, loaded.GetAgent("chat_assistant").ApiKey);
        Assert.Contains("enc:v2:k2:", db.Companies.Local.Single().SettingsJson);
    }

    [Fact]
    public async System.Threading.Tasks.Task NormalizeEnforcesSystemManagedTuningAndCatalogIncludesLatestProviders()
    {
        const int companyId = 77;
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var configuration = CreateConfiguration();
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(companyId));
        db.Companies.Add(new Company
        {
            CompanyId = companyId,
            CompanyName = "BYOK Tuning Test",
            SettingsJson = "{}",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var config = TaskTuneAIConfiguration.CreateDefault(companyId);
        var chat = config.GetAgent("chat_assistant");
        chat.Provider = "openai";
        chat.Model = "gpt-5.4-mini";
        chat.Temperature = 1.9;
        chat.MaxTokens = 999999;
        chat.ApiKey = "sk-test-1234567890abcdef";

        await AIConfigurationStore.SaveAsync(db, companyId, config, configuration);
        var reloaded = await AIConfigurationStore.LoadAsync(db, companyId, configuration);
        var savedChat = reloaded.GetAgent("chat_assistant");
        var defaultChat = TaskTuneAIConfiguration.CreateDefault(companyId).GetAgent("chat_assistant");

        Assert.Equal(defaultChat.Temperature, savedChat.Temperature);
        Assert.Equal(defaultChat.MaxTokens, savedChat.MaxTokens);
        Assert.Equal("openai", savedChat.Provider);
        Assert.Equal("gpt-5.4-mini", savedChat.Model);

        var providers = AIConfigurationStore.GetProviderDefinitions();
        Assert.Contains(providers, p => p.Provider == "groq");
        Assert.Contains(providers, p => p.Provider == "openai");
    }

    [Fact]
    public async System.Threading.Tasks.Task MultiKeyManagement_EncryptsAllKeysOrdersCandidatesAndPreservesSecretsOnPrimarySwitch()
    {
        const int companyId = 45;
        const string primarySecret = "gsk_primary_test_secret_9991";
        const string backupSecret = "gsk_backup_test_secret_8882";
        const string disabledSecret = "sk_disabled_other_prov_7773";

        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var configuration = CreateConfiguration();
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(companyId));

        db.Companies.Add(new Company
        {
            CompanyId = companyId,
            CompanyName = "MultiKey Tenant",
            SettingsJson = "{}",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var initial = TaskTuneAIConfiguration.CreateDefault(companyId);
        var chat = initial.GetAgent("chat_assistant");
        chat.Provider = "groq";
        chat.Model = "openai/gpt-oss-120b";
        chat.ReplaceApiKeys = true;
        chat.ApiKeys =
        [
            new AIAgentApiKeyEntry
            {
                Label = "Primary Groq",
                Provider = "groq",
                ApiKey = primarySecret,
                IsPrimary = true,
                Enabled = true
            },
            new AIAgentApiKeyEntry
            {
                Label = "Backup Groq",
                Provider = "groq",
                ApiKey = backupSecret,
                IsPrimary = false,
                Enabled = true
            },
            new AIAgentApiKeyEntry
            {
                Label = "Disabled OpenAI",
                Provider = "openai",
                ApiKey = disabledSecret,
                IsPrimary = false,
                Enabled = false
            }
        ];

        var saved = await AIConfigurationStore.SaveAsync(db, companyId, initial, configuration);
        var rawJson = (await db.Companies.AsNoTracking().SingleAsync(c => c.CompanyId == companyId)).SettingsJson;
        Assert.DoesNotContain(primarySecret, rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain(backupSecret, rawJson, StringComparison.Ordinal);
        Assert.DoesNotContain(disabledSecret, rawJson, StringComparison.Ordinal);

        var clientJson = JsonSerializer.Serialize(AIConfigurationStore.ToClientResponse(saved));
        var auditJson = JsonSerializer.Serialize(AIConfigurationStore.ToAuditSnapshot(saved));
        Assert.DoesNotContain(primarySecret, clientJson, StringComparison.Ordinal);
        Assert.DoesNotContain(backupSecret, clientJson, StringComparison.Ordinal);
        Assert.DoesNotContain("apiKey", clientJson, StringComparison.Ordinal);
        Assert.DoesNotContain("apiKey", auditJson, StringComparison.Ordinal);

        var loaded = await AIConfigurationStore.LoadAsync(db, companyId, configuration);
        var loadedChat = loaded.GetAgent("chat_assistant");
        Assert.Equal(3, loadedChat.ApiKeys.Count);
        var candidates = loadedChat.GetOrderedCandidateKeys();
        Assert.Equal(2, candidates.Count);
        Assert.Equal("Primary Groq", candidates[0].Label);
        Assert.Equal(primarySecret, candidates[0].ApiKey);
        Assert.Equal("Backup Groq", candidates[1].Label);
        Assert.Equal(backupSecret, candidates[1].ApiKey);

        // Remove primary and promote backup by KeyId without resending plaintext secret
        var backupKeyId = candidates[1].KeyId;
        var updated = TaskTuneAIConfiguration.CreateDefault(companyId);
        updated.GetAgent("chat_assistant").Provider = "groq";
        updated.GetAgent("chat_assistant").Model = "openai/gpt-oss-120b";
        updated.GetAgent("chat_assistant").ReplaceApiKeys = true;
        updated.GetAgent("chat_assistant").ApiKeys =
        [
            new AIAgentApiKeyEntry
            {
                KeyId = backupKeyId,
                Label = "Backup Promoted",
                Provider = "groq",
                ApiKey = null,
                IsPrimary = true,
                Enabled = true
            }
        ];

        await AIConfigurationStore.SaveAsync(db, companyId, updated, configuration);
        var reloaded = await AIConfigurationStore.LoadAsync(db, companyId, configuration);
        var reloadedCandidates = reloaded.GetAgent("chat_assistant").GetOrderedCandidateKeys();
        Assert.Single(reloadedCandidates);
        Assert.Equal(backupKeyId, reloadedCandidates[0].KeyId);
        Assert.Equal("Backup Promoted", reloadedCandidates[0].Label);
        Assert.Equal(backupSecret, reloadedCandidates[0].ApiKey);
    }

    private static string EncryptLegacyV1(string plaintext, byte[] key)
    {
        var nonce = RandomNumberGenerator.GetBytes(12);
        var clear = Encoding.UTF8.GetBytes(plaintext);
        var cipher = new byte[clear.Length];
        var tag = new byte[16];
        using var aes = new AesGcm(key, tag.Length);
        aes.Encrypt(nonce, clear, cipher, tag);
        var payload = new byte[nonce.Length + tag.Length + cipher.Length];
        Buffer.BlockCopy(nonce, 0, payload, 0, nonce.Length);
        Buffer.BlockCopy(tag, 0, payload, nonce.Length, tag.Length);
        Buffer.BlockCopy(cipher, 0, payload, nonce.Length + tag.Length, cipher.Length);
        return "enc:v1:" + Convert.ToBase64String(payload);
    }

    private static IConfiguration CreateConfiguration()
    {
        var key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        return new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:ActiveKeyId"] = "k1",
                ["AISecrets:KeyRingJson"] = JsonSerializer.Serialize(new Dictionary<string, string> { ["k1"] = key })
            })
            .Build();
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
