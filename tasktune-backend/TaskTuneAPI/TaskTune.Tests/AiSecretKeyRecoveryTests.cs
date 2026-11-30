using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

/// <summary>
/// Verifies P0-06 AISecrets:EncryptionKey backup & restore drill against encrypted company provider configs.
/// </summary>
public sealed class AiSecretKeyRecoveryTests
{
    [Fact]
    public async System.Threading.Tasks.Task EncryptionKeyRestore_DecryptsSavedProviderKeysLosslessly()
    {
        var backedUpKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        const string originalApiKey = "synthetic-provider-key-for-backup-restore-test";

        var originalConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:EncryptionKey"] = backedUpKey
            })
            .Build();

        var dbOptions = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;

        int companyId;
        await using (var db = new TaskTuneDbContext(dbOptions, new FixedTenantContext(null)))
        {
            var company = new Company
            {
                CompanyName = "Key Recovery Corp",
                SettingsJson = "{}",
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };
            db.Companies.Add(company);
            await db.SaveChangesAsync();
            companyId = company.CompanyId;

            var payload = TaskTuneAIConfiguration.CreateDefault(companyId);
            var agentKey = payload.Agents.Keys.First();
            payload.Agents[agentKey].Provider = "groq";
            payload.Agents[agentKey].Model = "llama-3.3-70b-versatile";
            payload.Agents[agentKey].ApiKey = originalApiKey;

            await AIConfigurationStore.SaveAsync(db, companyId, payload, originalConfig);

            // Confirm plaintext key is NOT stored raw in database
            var stored = await db.Companies.IgnoreQueryFilters().SingleAsync(c => c.CompanyId == companyId);
            Assert.DoesNotContain(originalApiKey, stored.SettingsJson ?? string.Empty);
        }

        // Simulate disaster recovery: fresh IConfiguration populated from backed-up key
        var restoredConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:EncryptionKey"] = backedUpKey
            })
            .Build();

        await using (var restoredDb = new TaskTuneDbContext(dbOptions, new FixedTenantContext(companyId)))
        {
            var loaded = await AIConfigurationStore.LoadAsync(restoredDb, companyId, restoredConfig);
            var agentKey = loaded.Agents.Keys.First();
            Assert.Equal(originalApiKey, loaded.Agents[agentKey].ApiKey);
        }
    }

    [Fact]
    public async System.Threading.Tasks.Task EncryptionKeyRotation_ReencryptsSyntheticProviderKeysUnderNewActiveKey()
    {
        var oldKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        var newKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        const string originalApiKey = "synthetic-provider-key-for-rotation-test";
        var oldOnlyConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:EncryptionKey"] = oldKey
            })
            .Build();
        var rotatingConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:ActiveKeyId"] = "rotation-2026",
                ["AISecrets:KeyRingJson"] = System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["default"] = oldKey,
                    ["rotation-2026"] = newKey
                })
            })
            .Build();
        var newOnlyConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:ActiveKeyId"] = "rotation-2026",
                ["AISecrets:KeyRingJson"] = System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["rotation-2026"] = newKey
                })
            })
            .Build();
        var dbOptions = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;

        int companyId;
        await using (var db = new TaskTuneDbContext(dbOptions, new FixedTenantContext(null)))
        {
            var company = new Company
            {
                CompanyName = "Synthetic Rotation Corp",
                SettingsJson = "{}",
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };
            db.Companies.Add(company);
            await db.SaveChangesAsync();
            companyId = company.CompanyId;

            var config = TaskTuneAIConfiguration.CreateDefault(companyId);
            var agentKey = config.Agents.Keys.First();
            config.Agents[agentKey].Provider = "groq";
            config.Agents[agentKey].ApiKey = originalApiKey;
            await AIConfigurationStore.SaveAsync(db, companyId, config, oldOnlyConfig);
        }

        await using (var db = new TaskTuneDbContext(dbOptions, new FixedTenantContext(companyId)))
        {
            var config = await AIConfigurationStore.LoadAsync(db, companyId, oldOnlyConfig);
            await AIConfigurationStore.SaveAsync(db, companyId, config, rotatingConfig);

            var stored = await db.Companies.IgnoreQueryFilters().SingleAsync(c => c.CompanyId == companyId);
            Assert.DoesNotContain(originalApiKey, stored.SettingsJson ?? string.Empty);
            Assert.Contains("rotation-2026", stored.SettingsJson ?? string.Empty);
        }

        await using (var db = new TaskTuneDbContext(dbOptions, new FixedTenantContext(companyId)))
        {
            var restored = await AIConfigurationStore.LoadAsync(db, companyId, newOnlyConfig);
            var agentKey = restored.Agents.Keys.First();
            Assert.Equal(originalApiKey, restored.Agents[agentKey].ApiKey);
        }
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
