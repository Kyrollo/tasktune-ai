using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Support;
using TaskTune.API.Support.Knowledge;
using TaskTune.Infrastructure.Models;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

public sealed class QdrantIntegrationFactAttribute : FactAttribute
{
    public QdrantIntegrationFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TASKTUNE_QDRANT_TEST_URL")))
            Skip = "Set TASKTUNE_QDRANT_TEST_URL to run live Qdrant integration coverage.";
    }
}

/// <summary>
/// Verifies vector insertion, retrieval, tenant filtering, ACL grant/revoke propagation,
/// and post-deletion retrieval denial against a real Qdrant container and disposable SQL Server.
/// </summary>
public sealed class QdrantVectorLifecycleTests
{
    [QdrantIntegrationFact]
    public async Task Qdrant_EnforcesTenantFiltering_AclChanges_AndDeletionPropagation()
    {
        var qdrantUrl = Environment.GetEnvironmentVariable("TASKTUNE_QDRANT_TEST_URL")!;
        var sqlSource = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(sqlSource), "TASKTUNE_SQLSERVER_TEST_CONNECTION must be set.");

        var csb = new SqlConnectionStringBuilder(sqlSource!) { InitialCatalog = $"TaskTuneQdrant_{Guid.NewGuid():N}" };
        var dbOptions = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(csb.ConnectionString).Options;
        var qdrantCollection = $"tt_test_{Guid.NewGuid():N}";

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["VectorStore:Provider"] = "Qdrant",
                ["VectorStore:QdrantUrl"] = qdrantUrl,
                ["VectorStore:CollectionName"] = qdrantCollection
            })
            .Build();

        try
        {
            int companyA, companyB, userA, empA, colAId, docAId;
            string vectorId = Guid.NewGuid().ToString();

            await using (var seed = new TaskTuneDbContext(dbOptions, new FixedTenantContext(null)))
            {
                await seed.Database.EnsureCreatedAsync();

                var compA = new Company { CompanyName = "Qdrant Tenant A", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var compB = new Company { CompanyName = "Qdrant Tenant B", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.Companies.AddRange(compA, compB);
                await seed.SaveChangesAsync();
                companyA = compA.CompanyId;
                companyB = compB.CompanyId;

                var mgrA = CreateUser(compA, "mgr-a@qdrant.test", 4);
                var employeeA = CreateUser(compA, "emp-a@qdrant.test", 0);
                seed.Users.AddRange(mgrA, employeeA);
                await seed.SaveChangesAsync();
                userA = mgrA.UserId;
                empA = employeeA.UserId;

                var colA = new KnowledgeCollection
                {
                    CompanyId = companyA,
                    Name = "Qdrant Confidential A",
                    CreatedByUserId = userA,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };
                seed.KnowledgeCollections.Add(colA);
                await seed.SaveChangesAsync();
                colAId = colA.CollectionId;

                var docA = new KnowledgeDocument
                {
                    CompanyId = companyA,
                    CollectionId = colAId,
                    UploadedByUserId = userA,
                    FileName = "qdrant-policy.txt",
                    ContentType = "text/plain",
                    StorageProvider = "local",
                    StorageKey = $"kb/{companyA}/{Guid.NewGuid():N}.txt",
                    Sha256Hex = new string('B', 64),
                    SizeBytes = 128,
                    Status = "Ready",
                    PageCount = 1,
                    ChunkCount = 1,
                    CreatedAt = DateTime.UtcNow
                };
                seed.KnowledgeDocuments.Add(docA);
                await seed.SaveChangesAsync();
                docAId = docA.DocumentId;

                seed.KnowledgeChunks.Add(new KnowledgeChunk
                {
                    CompanyId = companyA,
                    CollectionId = colAId,
                    DocumentId = docAId,
                    ChunkIndex = 0,
                    PageLabel = "Section 1",
                    Content = "Quarterly security incident escalation policy for Alpha workspace.",
                    TokenCount = 10,
                    VectorId = vectorId,
                    EmbeddingDimensions = 256,
                    CreatedAt = DateTime.UtcNow
                });
                await seed.SaveChangesAsync();
            }

            await using var ctxA = new TaskTuneDbContext(dbOptions, new FixedTenantContext(companyA));
            var httpFactory = new DirectHttpClientFactory();
            var usageMeter = new TenantUsageMeterService(ctxA);
            var entitlements = new TenantEntitlementService(ctxA);
            var quota = new TenantAiQuotaReservationService(ctxA, entitlements, usageMeter);
            var embeddings = new KnowledgeEmbeddingService(httpFactory, config, quota);
            var store = new KnowledgeVectorStore(embeddings, httpFactory, config);

            // Generate deterministic local embedding matching SearchAsync's local fallback dimensions
            var docEntity = await ctxA.KnowledgeDocuments.Include(d => d.Chunks).SingleAsync(d => d.DocumentId == docAId);
            var chunkEntity = docEntity.Chunks.Single();
            var embedResult = await embeddings.EmbedTextAsync(ctxA, companyA, userA, chunkEntity.Content, isDevelopment: true);
            chunkEntity.EmbeddingDimensions = embedResult.Vector.Length;
            chunkEntity.EmbeddingBinary = KnowledgeEmbeddingService.FloatArrayToBytes(embedResult.Vector);
            await ctxA.SaveChangesAsync();

            // 1. Insert vector into real Qdrant
            await store.UpsertDocumentVectorsAsync(docEntity, [(chunkEntity, embedResult.Vector)]);

            // 2. Retrieve as authorized manager in Tenant A
            var hitsA = await store.SearchAsync(ctxA, companyA, userA, [colAId], "security incident escalation", topK: 5, isDevelopment: true);
            Assert.NotEmpty(hitsA);
            Assert.Contains(hitsA, h => h.DocumentId == docAId);

            // 3. Tenant B filtering: querying with Tenant B companyId must return 0 hits even if attacker guesses colAId
            await using var ctxB = new TaskTuneDbContext(dbOptions, new FixedTenantContext(companyB));
            var hitsB = await store.SearchAsync(ctxB, companyB, 999, [colAId], "security incident escalation", topK: 5, isDevelopment: true);
            Assert.Empty(hitsB);

            // 4. ACL lifecycle: Employee A has no access before grant, gains access on grant, loses access on revoke
            var kbAccess = new KnowledgeAccessService(ctxA);
            var empEntity = await ctxA.Users.SingleAsync(u => u.UserId == empA);
            Assert.Empty(await kbAccess.GetAccessibleCollectionIdsAsync(empEntity, "Read"));

            var grant = new KnowledgeCollectionAccess
            {
                CompanyId = companyA,
                CollectionId = colAId,
                GranteeType = "User",
                GranteeId = empA,
                Permission = "Read",
                GrantedByUserId = userA,
                CreatedAt = DateTime.UtcNow
            };
            ctxA.KnowledgeCollectionAccesses.Add(grant);
            await ctxA.SaveChangesAsync();

            var empColsAfterGrant = await kbAccess.GetAccessibleCollectionIdsAsync(empEntity, "Read");
            Assert.Contains(colAId, empColsAfterGrant);
            var empHits = await store.SearchAsync(ctxA, companyA, empA, empColsAfterGrant, "security incident escalation", topK: 5, isDevelopment: true);
            Assert.NotEmpty(empHits);

            // Revoke ACL grant -> immediate denial
            ctxA.KnowledgeCollectionAccesses.Remove(grant);
            await ctxA.SaveChangesAsync();
            Assert.Empty(await kbAccess.GetAccessibleCollectionIdsAsync(empEntity, "Read"));

            // 5. Deletion propagation: delete Qdrant vectors + SQL chunks/doc -> post-deletion retrieval returns 0 hits
            await store.DeleteDocumentVectorsAsync(companyA, docAId);
            ctxA.KnowledgeChunks.RemoveRange(ctxA.KnowledgeChunks.Where(c => c.DocumentId == docAId));
            ctxA.KnowledgeDocuments.Remove(docEntity);
            await ctxA.SaveChangesAsync();

            var hitsAfterDelete = await store.SearchAsync(ctxA, companyA, userA, [colAId], "security incident escalation", topK: 5, isDevelopment: true);
            Assert.Empty(hitsAfterDelete);
        }
        finally
        {
            await using var cleanup = new TaskTuneDbContext(dbOptions, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    private static User CreateUser(Company company, string email, byte role) => new()
    {
        Company = company,
        CompanyId = company.CompanyId,
        Email = email,
        PasswordHash = "qdrant-test-only-hash",
        FirstName = "Qdrant",
        LastName = "User",
        Role = role,
        IsActive = true,
        CreatedAt = DateTime.UtcNow,
        UpdatedAt = DateTime.UtcNow
    };

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class DirectHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }
}
