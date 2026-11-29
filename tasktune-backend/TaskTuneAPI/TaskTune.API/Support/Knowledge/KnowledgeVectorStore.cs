using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.Infrastructure.Models;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.API.Support.Knowledge;

public sealed record KnowledgeSearchHit(
    int CollectionId,
    string CollectionName,
    int DocumentId,
    string FileName,
    string PageLabel,
    string Content,
    double Score);

public sealed class KnowledgeVectorStore
{
    private readonly KnowledgeEmbeddingService _embeddings;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;

    public KnowledgeVectorStore(
        KnowledgeEmbeddingService embeddings,
        IHttpClientFactory httpClientFactory,
        IConfiguration configuration)
    {
        _embeddings = embeddings;
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
    }

    public async Task UpsertDocumentVectorsAsync(
        KnowledgeDocument doc,
        IReadOnlyList<(KnowledgeChunk Chunk, float[] Vector)> vectors,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetQdrantSettings(out var qdrantUrl, out var collectionName, out var apiKey))
            return;

        if (vectors.Count == 0) return;

        try
        {
            var client = CreateQdrantClient(apiKey);
            var dim = vectors[0].Vector.Length;
            await EnsureQdrantCollectionAsync(client, qdrantUrl, collectionName, dim, cancellationToken);

            var points = vectors.Select(v => new
            {
                id = v.Chunk.VectorId,
                vector = v.Vector,
                payload = new
                {
                    companyId = doc.CompanyId,
                    collectionId = doc.CollectionId,
                    documentId = doc.DocumentId,
                    fileName = doc.FileName,
                    pageLabel = v.Chunk.PageLabel ?? "Section 1",
                    content = v.Chunk.Content
                }
            }).ToArray();

            await client.PutAsJsonAsync($"{qdrantUrl}/collections/{collectionName}/points?wait=true", new { points }, cancellationToken);
        }
        catch
        {
            // SQL Server KnowledgeChunks remain the guaranteed consistent store when Qdrant is offline.
        }
    }

    public async Task DeleteDocumentVectorsAsync(int companyId, int documentId, CancellationToken cancellationToken = default)
    {
        if (!TryGetQdrantSettings(out var qdrantUrl, out var collectionName, out var apiKey))
            return;

        try
        {
            var client = CreateQdrantClient(apiKey);
            await client.PostAsJsonAsync($"{qdrantUrl}/collections/{collectionName}/points/delete?wait=true", new
            {
                filter = new
                {
                    must = new object[]
                    {
                        new { key = "companyId", match = new { value = companyId } },
                        new { key = "documentId", match = new { value = documentId } }
                    }
                }
            }, cancellationToken);
        }
        catch
        {
            // Ignore when Qdrant is not active.
        }
    }

    public async Task DeleteCollectionVectorsAsync(int companyId, int collectionId, CancellationToken cancellationToken = default)
    {
        if (!TryGetQdrantSettings(out var qdrantUrl, out var collectionName, out var apiKey))
            return;

        try
        {
            var client = CreateQdrantClient(apiKey);
            await client.PostAsJsonAsync($"{qdrantUrl}/collections/{collectionName}/points/delete?wait=true", new
            {
                filter = new
                {
                    must = new object[]
                    {
                        new { key = "companyId", match = new { value = companyId } },
                        new { key = "collectionId", match = new { value = collectionId } }
                    }
                }
            }, cancellationToken);
        }
        catch
        {
            // Ignore when Qdrant is not active.
        }
    }

    public async Task<IReadOnlyList<KnowledgeSearchHit>> SearchAsync(
        TaskTuneDbContext db,
        int companyId,
        int userId,
        IReadOnlyCollection<int> allowedCollectionIds,
        string query,
        int topK = 6,
        bool isDevelopment = true,
        CancellationToken cancellationToken = default)
    {
        if (allowedCollectionIds.Count == 0 || string.IsNullOrWhiteSpace(query))
            return [];

        var clampedTopK = Math.Clamp(topK, 1, 20);
        var allowedSet = allowedCollectionIds.ToHashSet();
        var queryEmbed = await _embeddings.EmbedTextAsync(db, companyId, userId, query, isDevelopment, cancellationToken);

        // Optional Qdrant remote retrieval (must strictly enforce companyId + allowedCollectionIds payload filter).
        if (TryGetQdrantSettings(out var qdrantUrl, out var collectionName, out var apiKey))
        {
            var remoteHits = await TrySearchQdrantAsync(
                db, qdrantUrl, collectionName, apiKey, companyId, allowedSet, queryEmbed.Vector, clampedTopK, cancellationToken);
            if (remoteHits.Count > 0)
                return remoteHits;
        }

        // Hybrid SQL Server vector + lexical scoring strictly scoped by CompanyId and allowedCollectionIds.
        var queryTerms = TokenizeTerms(query);
        var chunks = await db.KnowledgeChunks
            .AsNoTracking()
            .Where(c => c.CompanyId == companyId && allowedSet.Contains(c.CollectionId))
            .Join(
                db.KnowledgeDocuments.AsNoTracking().Where(d => d.CompanyId == companyId && d.Status == "Ready"),
                chunk => chunk.DocumentId,
                doc => doc.DocumentId,
                (chunk, doc) => new { chunk, doc.FileName, doc.CollectionId })
            .Join(
                db.KnowledgeCollections.AsNoTracking().Where(col => col.CompanyId == companyId && col.IsActive),
                cd => cd.CollectionId,
                col => col.CollectionId,
                (cd, col) => new
                {
                    cd.chunk.CollectionId,
                    CollectionName = col.Name,
                    cd.chunk.DocumentId,
                    cd.FileName,
                    PageLabel = cd.chunk.PageLabel ?? "Section 1",
                    cd.chunk.Content,
                    cd.chunk.EmbeddingBinary
                })
            .Take(1500)
            .ToListAsync(cancellationToken);

        var scored = new List<KnowledgeSearchHit>(chunks.Count);
        foreach (var row in chunks)
        {
            var chunkVec = KnowledgeEmbeddingService.BytesToFloatArray(row.EmbeddingBinary);
            var cos = chunkVec.Length == queryEmbed.Vector.Length
                ? KnowledgeEmbeddingService.CosineSimilarity(queryEmbed.Vector, chunkVec)
                : 0f;

            var lexical = ComputeLexicalScore(row.Content, query, queryTerms);
            var hybrid = Math.Round((cos * 0.65) + (lexical * 0.35), 4);
            if (hybrid > 0.03)
            {
                scored.Add(new KnowledgeSearchHit(
                    row.CollectionId,
                    row.CollectionName,
                    row.DocumentId,
                    row.FileName,
                    row.PageLabel,
                    row.Content,
                    hybrid));
            }
        }

        return scored
            .OrderByDescending(h => h.Score)
            .Take(clampedTopK)
            .ToList();
    }

    private async Task<IReadOnlyList<KnowledgeSearchHit>> TrySearchQdrantAsync(
        TaskTuneDbContext db,
        string qdrantUrl,
        string collectionName,
        string? apiKey,
        int companyId,
        HashSet<int> allowedCollectionIds,
        float[] vector,
        int limit,
        CancellationToken cancellationToken)
    {
        try
        {
            var client = CreateQdrantClient(apiKey);
            var payload = new
            {
                vector,
                limit,
                with_payload = true,
                filter = new
                {
                    must = new object[]
                    {
                        new { key = "companyId", match = new { value = companyId } },
                        new { key = "collectionId", match = new { any = allowedCollectionIds.ToArray() } }
                    }
                }
            };
            using var res = await client.PostAsJsonAsync($"{qdrantUrl}/collections/{collectionName}/points/search", payload, cancellationToken);
            if (!res.IsSuccessStatusCode)
                return [];

            var namesByCollectionId = await db.KnowledgeCollections.AsNoTracking()
                .Where(c => c.CompanyId == companyId && allowedCollectionIds.Contains(c.CollectionId))
                .ToDictionaryAsync(c => c.CollectionId, c => c.Name, cancellationToken);

            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(cancellationToken));
            if (!doc.RootElement.TryGetProperty("result", out var results) || results.ValueKind != JsonValueKind.Array)
                return [];

            var hits = new List<KnowledgeSearchHit>();
            foreach (var item in results.EnumerateArray())
            {
                if (!item.TryGetProperty("payload", out var p)) continue;
                var colId = p.TryGetProperty("collectionId", out var cEl) && cEl.TryGetInt32(out var cid) ? cid : 0;
                if (!allowedCollectionIds.Contains(colId)) continue;
                var docId = p.TryGetProperty("documentId", out var dEl) && dEl.TryGetInt32(out var did) ? did : 0;
                var fileName = p.TryGetProperty("fileName", out var fEl) ? fEl.GetString() ?? "Document" : "Document";
                var pageLabel = p.TryGetProperty("pageLabel", out var pEl) ? pEl.GetString() ?? "Section" : "Section";
                var content = p.TryGetProperty("content", out var txtEl) ? txtEl.GetString() ?? string.Empty : string.Empty;
                var score = item.TryGetProperty("score", out var sEl) ? sEl.GetDouble() : 0.0;
                hits.Add(new KnowledgeSearchHit(
                    colId,
                    namesByCollectionId.GetValueOrDefault(colId, "Knowledge Base"),
                    docId,
                    fileName,
                    pageLabel,
                    content,
                    Math.Round(score, 4)));
            }
            return hits;
        }
        catch
        {
            return [];
        }
    }

    private HttpClient CreateQdrantClient(string? apiKey)
    {
        var client = _httpClientFactory.CreateClient();
        client.Timeout = TimeSpan.FromSeconds(10);
        if (!string.IsNullOrWhiteSpace(apiKey))
            client.DefaultRequestHeaders.TryAddWithoutValidation("api-key", apiKey);
        return client;
    }

    private static async Task EnsureQdrantCollectionAsync(
        HttpClient client, string qdrantUrl, string collectionName, int dim, CancellationToken ct)
    {
        using var check = await client.GetAsync($"{qdrantUrl}/collections/{collectionName}", ct);
        if (check.IsSuccessStatusCode) return;

        await client.PutAsJsonAsync($"{qdrantUrl}/collections/{collectionName}", new
        {
            vectors = new { size = dim, distance = "Cosine" }
        }, ct);
    }

    private bool TryGetQdrantSettings(out string qdrantUrl, out string collectionName, out string? apiKey)
    {
        var provider = _configuration["VectorStore:Provider"];
        qdrantUrl = (_configuration["VectorStore:QdrantUrl"] ?? string.Empty).Trim().TrimEnd('/');
        collectionName = (_configuration["VectorStore:CollectionName"] ?? "tasktune_knowledge").Trim();
        apiKey = _configuration["VectorStore:QdrantApiKey"]?.Trim();
        return string.Equals(provider, "Qdrant", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(qdrantUrl);
    }

    private static List<string> TokenizeTerms(string text)
    {
        return Regex.Matches(text.ToLowerInvariant(), @"[\p{L}\p{N}]{2,}")
            .Select(m => m.Value)
            .Distinct()
            .ToList();
    }

    private static double ComputeLexicalScore(string content, string rawQuery, IReadOnlyList<string> terms)
    {
        if (terms.Count == 0 || string.IsNullOrWhiteSpace(content))
            return 0;

        var lowerContent = content.ToLowerInvariant();
        var matches = 0;
        foreach (var term in terms)
        {
            if (lowerContent.Contains(term, StringComparison.Ordinal))
                matches++;
        }

        var coverage = (double)matches / terms.Count;
        if (lowerContent.Contains(rawQuery.Trim().ToLowerInvariant(), StringComparison.Ordinal))
            coverage = Math.Min(1.0, coverage + 0.35);

        return coverage;
    }
}
