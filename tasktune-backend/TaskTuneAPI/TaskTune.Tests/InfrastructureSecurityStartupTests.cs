using System.Net;
using System.Net.Http;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using TaskTune.API.Support.Knowledge;
using TaskTune.API.Support.Security;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class InfrastructureSecurityStartupTests
{
    private sealed class StubHostEnv(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "TaskTune.API";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private static IConfiguration BuildProdConfig(Dictionary<string, string?> overrides)
    {
        var defaults = new Dictionary<string, string?>
        {
            ["Redis:ConnectionString"] = "redis:6379,password=prod_redis_secret_32_bytes_minimum,abortConnect=false",
            ["VectorStore:Provider"] = "Qdrant",
            ["VectorStore:QdrantApiKey"] = "prod_qdrant_api_key_at_least_32_bytes_long",
            ["Security:TrustedProxies:0"] = "172.28.10.10",
        };
        foreach (var kv in overrides)
            defaults[kv.Key] = kv.Value;

        return new ConfigurationBuilder().AddInMemoryCollection(defaults).Build();
    }

    [Fact]
    public void ProductionValidator_RejectsUnauthenticatedRedisConnection()
    {
        var cfg = BuildProdConfig(new() { ["Redis:ConnectionString"] = "redis:6379" });
        var ex = Assert.Throws<InvalidOperationException>(() =>
            ProductionSecurityConfigValidator.Validate(cfg, new StubHostEnv(Environments.Production)));
        Assert.Contains("password=", ex.Message);
    }

    [Fact]
    public void ProductionValidator_RejectsMissingOrShortQdrantApiKey()
    {
        var cfg = BuildProdConfig(new() { ["VectorStore:QdrantApiKey"] = "too-short" });
        var ex = Assert.Throws<InvalidOperationException>(() =>
            ProductionSecurityConfigValidator.Validate(cfg, new StubHostEnv(Environments.Production)));
        Assert.Contains("QdrantApiKey", ex.Message);
    }

    [Fact]
    public void ProductionValidator_RejectsMissingTrustedProxies()
    {
        var cfg = BuildProdConfig(new() { ["Security:TrustedProxies:0"] = "" });
        var ex = Assert.Throws<InvalidOperationException>(() =>
            ProductionSecurityConfigValidator.Validate(cfg, new StubHostEnv(Environments.Production)));
        Assert.Contains("TrustedProxies", ex.Message);
    }

    [Fact]
    public void KeyPerFileSecrets_LoadIntoConfiguration_AndPassProductionValidation()
    {
        var secretDir = Path.Combine(Path.GetTempPath(), $"tt-secrets-{Guid.NewGuid():N}");
        Directory.CreateDirectory(secretDir);
        try
        {
            File.WriteAllText(Path.Combine(secretDir, "Redis__ConnectionString"),
                "redis:6379,password=file_mounted_redis_secret_32_chars");
            File.WriteAllText(Path.Combine(secretDir, "VectorStore__QdrantApiKey"),
                "file_mounted_qdrant_secret_key_32_chars_min");

            var cfg = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["VectorStore:Provider"] = "Qdrant",
                    ["Security:TrustedProxies:0"] = "172.28.10.10"
                })
                .AddKeyPerFile(secretDir, optional: false)
                .Build();

            ProductionSecurityConfigValidator.Validate(cfg, new StubHostEnv(Environments.Production));
            Assert.Contains("file_mounted_redis_secret_32_chars", cfg["Redis:ConnectionString"]);
        }
        finally
        {
            Directory.Delete(secretDir, recursive: true);
        }
    }

    [Fact]
    public async System.Threading.Tasks.Task KnowledgeVectorStore_AttachesQdrantApiKeyHeader_OnUpsertAndDelete()
    {
        var capturedHeaders = new List<string?>();
        var handler = new RecordingHandler(req =>
        {
            req.Headers.TryGetValues("api-key", out var values);
            capturedHeaders.Add(values?.FirstOrDefault());
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":{}}", Encoding.UTF8, "application/json")
            };
        });

        var factory = new SingleClientFactory(handler);
        var cfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["VectorStore:Provider"] = "Qdrant",
            ["VectorStore:QdrantUrl"] = "http://qdrant.internal:6333",
            ["VectorStore:QdrantApiKey"] = "qdrant_test_secret_key_32_bytes_minimum_value"
        }).Build();

        var embeddings = new KnowledgeEmbeddingService(factory, cfg);
        var store = new KnowledgeVectorStore(embeddings, factory, cfg);
        var doc = new KnowledgeDocument
        {
            DocumentId = 7,
            CompanyId = 1,
            CollectionId = 2,
            FileName = "policy.md"
        };
        var chunk = new KnowledgeChunk
        {
            ChunkId = 1,
            CompanyId = 1,
            CollectionId = 2,
            DocumentId = 7,
            VectorId = Guid.NewGuid().ToString(),
            Content = "Security policy text"
        };

        await store.UpsertDocumentVectorsAsync(doc, [(chunk, new[] { 0.1f, 0.2f, 0.3f })]);
        await store.DeleteDocumentVectorsAsync(1, 7);

        Assert.NotEmpty(capturedHeaders);
        Assert.All(capturedHeaders, h => Assert.Equal("qdrant_test_secret_key_32_bytes_minimum_value", h));
    }

    private sealed class SingleClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class RecordingHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            System.Threading.Tasks.Task.FromResult(responder(request));
    }
}
