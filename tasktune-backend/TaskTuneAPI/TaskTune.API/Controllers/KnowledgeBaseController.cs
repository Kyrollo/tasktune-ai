using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.API.Support.Knowledge;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/knowledge")]
[Authorize]
public class KnowledgeBaseController : BaseApiController
{
    private static readonly HashSet<string> ValidGranteeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "Position", "Department", "Role", "User"
    };

    private static readonly IReadOnlyDictionary<byte, string> RoleNames = new Dictionary<byte, string>
    {
        [0] = "Employee",
        [1] = "Supervisor",
        [2] = "Manager",
        [3] = "HR",
        [4] = "CEO",
        [5] = "Admin"
    };

    private readonly TaskTuneDbContext _db;
    private readonly IWebHostEnvironment _env;
    private readonly KnowledgeAccessService _access;
    private readonly KnowledgeBlobStorageService _storage;
    private readonly DocumentTextExtractor _extractor;
    private readonly KnowledgeEmbeddingService _embeddings;
    private readonly KnowledgeVectorStore _vectors;
    private readonly IMalwareScanner? _malwareScanner;

    public KnowledgeBaseController(
        TaskTuneDbContext db,
        IWebHostEnvironment env,
        KnowledgeAccessService access,
        KnowledgeBlobStorageService storage,
        DocumentTextExtractor extractor,
        KnowledgeEmbeddingService embeddings,
        KnowledgeVectorStore vectors,
        IMalwareScanner? malwareScanner = null)
    {
        _db = db;
        _env = env;
        _access = access;
        _storage = storage;
        _extractor = extractor;
        _embeddings = embeddings;
        _vectors = vectors;
        _malwareScanner = malwareScanner;
    }

    [HttpGet("assignees")]
    public async Task<IActionResult> GetAssignees(CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var departments = await _db.Departments.AsNoTracking()
            .Where(d => d.CompanyId == companyId.Value)
            .OrderBy(d => d.DepartmentName)
            .Select(d => new { d.DepartmentId, d.DepartmentName })
            .ToListAsync(cancellationToken);

        var positions = await _db.Positions.AsNoTracking()
            .Where(p => p.CompanyId == companyId.Value)
            .OrderBy(p => p.PositionTitle)
            .Select(p => new { p.PositionId, p.PositionTitle })
            .ToListAsync(cancellationToken);

        var rawUsers = await _db.Users.AsNoTracking()
            .Where(u => u.CompanyId == companyId.Value && u.IsActive)
            .OrderBy(u => u.FirstName).ThenBy(u => u.LastName)
            .Select(u => new
            {
                u.UserId,
                FullName = u.FullName ?? (u.FirstName + " " + u.LastName),
                u.Email,
                u.Role,
                DepartmentName = u.Department != null ? u.Department.DepartmentName : "Unassigned",
                PositionTitle = u.Position != null ? u.Position.PositionTitle : "N/A"
            })
            .ToListAsync(cancellationToken);

        var users = rawUsers.Select(u => new
        {
            u.UserId,
            u.FullName,
            u.Email,
            RoleName = RoleNames.GetValueOrDefault(u.Role, "Employee"),
            u.DepartmentName,
            u.PositionTitle
        }).ToList();

        var roles = RoleNames
            .Select(kvp => new { RoleId = (int)kvp.Key, Name = kvp.Value })
            .OrderBy(r => r.RoleId)
            .ToList();

        return Ok(new { departments, positions, roles, users });
    }

    [HttpGet("collections")]
    public async Task<IActionResult> GetCollections(CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.UserId == userId.Value && u.CompanyId == companyId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();

        var readableIds = await _access.GetAccessibleCollectionIdsAsync(user, "Read", cancellationToken);
        var manageableIds = await _access.GetAccessibleCollectionIdsAsync(user, "Manage", cancellationToken);

        if (readableIds.Count == 0)
        {
            return Ok(new
            {
                canCreate = KnowledgeAccessService.CanCreateCollection(user),
                items = Array.Empty<object>()
            });
        }

        var collections = await _db.KnowledgeCollections.AsNoTracking()
            .Where(c => c.CompanyId == companyId.Value && c.IsActive && readableIds.Contains(c.CollectionId))
            .OrderByDescending(c => c.UpdatedAt)
            .Select(c => new
            {
                c.CollectionId,
                c.Name,
                c.Description,
                c.CreatedByUserId,
                c.IsActive,
                c.CreatedAt,
                c.UpdatedAt,
                DocumentCount = c.Documents.Count,
                ChunkCount = c.Documents.Sum(d => (int?)d.ChunkCount) ?? 0,
                TotalBytes = c.Documents.Sum(d => (long?)d.SizeBytes) ?? 0L,
                Grants = c.AccessGrants.Select(g => new
                {
                    g.AccessId,
                    g.GranteeType,
                    g.GranteeId,
                    g.Permission
                }).ToList()
            })
            .ToListAsync(cancellationToken);

        var items = collections.Select(c => new
        {
            c.CollectionId,
            c.Name,
            c.Description,
            c.CreatedByUserId,
            c.IsActive,
            c.CreatedAt,
            c.UpdatedAt,
            c.DocumentCount,
            c.ChunkCount,
            c.TotalBytes,
            CanManage = manageableIds.Contains(c.CollectionId),
            Grants = manageableIds.Contains(c.CollectionId) ? c.Grants : []
        }).ToList();

        return Ok(new
        {
            canCreate = KnowledgeAccessService.CanCreateCollection(user),
            items
        });
    }

    [HttpPost("collections")]
    public async Task<IActionResult> CreateCollection([FromBody] UpsertCollectionRequest request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();
        if (!KnowledgeAccessService.CanCreateCollection(user))
            return Forbid();

        var name = (request.Name ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(name) || name.Length > 160)
            return BadRequest(new { message = "Collection name must be between 1 and 160 characters." });

        var validationError = await ValidateGrantsAsync(companyId.Value, request.Grants, cancellationToken);
        if (validationError != null)
            return BadRequest(new { message = validationError });

        var now = DateTime.UtcNow;
        var collection = new KnowledgeCollection
        {
            CompanyId = companyId.Value,
            Name = name,
            Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim()[..Math.Min(request.Description.Trim().Length, 1000)],
            CreatedByUserId = user.UserId,
            IsActive = true,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.KnowledgeCollections.Add(collection);
        await _db.SaveChangesAsync(cancellationToken);

        foreach (var grant in NormalizeGrants(request.Grants))
        {
            _db.KnowledgeCollectionAccesses.Add(new KnowledgeCollectionAccess
            {
                CompanyId = companyId.Value,
                CollectionId = collection.CollectionId,
                GranteeType = grant.GranteeType,
                GranteeId = grant.GranteeId,
                Permission = grant.Permission,
                GrantedByUserId = user.UserId,
                CreatedAt = now
            });
        }

        await _db.SaveChangesAsync(cancellationToken);
        await AuditLogWriter.WriteAsync(
            _db,
            HttpContext,
            user.UserId,
            action: "KNOWLEDGE_COLLECTION_CREATED",
            resourceType: "KnowledgeCollection",
            resourceId: collection.CollectionId,
            after: new { collection.Name, grantsCount = request.Grants?.Count ?? 0 });

        return StatusCode(201, new
        {
            collection.CollectionId,
            collection.Name,
            collection.Description,
            collection.IsActive,
            collection.CreatedAt,
            collection.UpdatedAt,
            CanManage = true
        });
    }

    [HttpPut("collections/{collectionId:int}")]
    public async Task<IActionResult> UpdateCollection(int collectionId, [FromBody] UpsertCollectionRequest request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();
        if (!await _access.HasAccessAsync(user, collectionId, "Manage", cancellationToken))
            return Forbid();

        var collection = await _db.KnowledgeCollections
            .Include(c => c.AccessGrants)
            .FirstOrDefaultAsync(c => c.CollectionId == collectionId && c.CompanyId == companyId.Value, cancellationToken);
        if (collection == null) return NotFound();

        var name = (request.Name ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(name) || name.Length > 160)
            return BadRequest(new { message = "Collection name must be between 1 and 160 characters." });

        var validationError = await ValidateGrantsAsync(companyId.Value, request.Grants, cancellationToken);
        if (validationError != null)
            return BadRequest(new { message = validationError });

        var now = DateTime.UtcNow;
        collection.Name = name;
        collection.Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim()[..Math.Min(request.Description.Trim().Length, 1000)];
        collection.UpdatedAt = now;

        if (request.Grants != null)
        {
            _db.KnowledgeCollectionAccesses.RemoveRange(collection.AccessGrants);
            foreach (var grant in NormalizeGrants(request.Grants))
            {
                _db.KnowledgeCollectionAccesses.Add(new KnowledgeCollectionAccess
                {
                    CompanyId = companyId.Value,
                    CollectionId = collection.CollectionId,
                    GranteeType = grant.GranteeType,
                    GranteeId = grant.GranteeId,
                    Permission = grant.Permission,
                    GrantedByUserId = user.UserId,
                    CreatedAt = now
                });
            }
        }

        await _db.SaveChangesAsync(cancellationToken);
        return Ok(new { message = "Collection access and settings updated.", collectionId = collection.CollectionId });
    }

    [HttpDelete("collections/{collectionId:int}")]
    public async Task<IActionResult> DeleteCollection(int collectionId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();
        if (!await _access.HasAccessAsync(user, collectionId, "Manage", cancellationToken))
            return Forbid();

        var collection = await _db.KnowledgeCollections
            .Include(c => c.Documents)
            .FirstOrDefaultAsync(c => c.CollectionId == collectionId && c.CompanyId == companyId.Value, cancellationToken);
        if (collection == null) return NotFound();

        foreach (var doc in collection.Documents)
        {
            await _storage.DeleteAsync(doc.StorageProvider, doc.StorageKey, cancellationToken);
        }
        await _vectors.DeleteCollectionVectorsAsync(companyId.Value, collection.CollectionId, cancellationToken);

        _db.KnowledgeCollections.Remove(collection);
        await _db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpGet("collections/{collectionId:int}/documents")]
    public async Task<IActionResult> GetDocuments(int collectionId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();
        if (!await _access.HasAccessAsync(user, collectionId, "Read", cancellationToken))
            return Forbid();

        var docs = await _db.KnowledgeDocuments.AsNoTracking()
            .Where(d => d.CompanyId == companyId.Value && d.CollectionId == collectionId)
            .OrderByDescending(d => d.CreatedAt)
            .Select(d => new
            {
                d.DocumentId,
                d.CollectionId,
                d.FileName,
                d.ContentType,
                d.SizeBytes,
                d.StorageProvider,
                d.Status,
                d.ErrorMessage,
                d.PageCount,
                d.ChunkCount,
                d.EmbeddingProvider,
                d.EmbeddingModel,
                d.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items = docs });
    }

    [HttpPost("collections/{collectionId:int}/documents")]
    [RequestSizeLimit(KnowledgeBlobStorageService.MaxDocumentBytes)]
    [EnableRateLimiting("upload")]
    public async Task<IActionResult> UploadDocument(int collectionId, IFormFile? file, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();
        if (!await _access.HasAccessAsync(user, collectionId, "Manage", cancellationToken))
            return Forbid();

        var collection = await _db.KnowledgeCollections
            .FirstOrDefaultAsync(c => c.CollectionId == collectionId && c.CompanyId == companyId.Value && c.IsActive, cancellationToken);
        if (collection == null) return NotFound(new { message = "Knowledge collection not found." });

        if (file == null || file.Length <= 0)
            return BadRequest(new { message = "Select a non-empty file to upload." });
        if (file.Length > KnowledgeBlobStorageService.MaxDocumentBytes)
            return BadRequest(new { message = "Document exceeds the 25 MB limit per file." });

        await using var ms = new MemoryStream((int)Math.Min(file.Length, KnowledgeBlobStorageService.MaxDocumentBytes));
        await file.CopyToAsync(ms, cancellationToken);
        var rawBytes = ms.ToArray();

        var (valid, safeName, ext, contentType, fileError) = KnowledgeBlobStorageService.ValidateFileBytes(file.FileName, rawBytes);
        if (!valid)
            return BadRequest(new { message = fileError });

        if (_malwareScanner is not null)
        {
            var scan = await _malwareScanner.ScanAndQuarantineIfInfectedAsync(
                companyId.Value, safeName, rawBytes, cancellationToken);
            if (scan.Outcome == MalwareScanOutcome.Infected)
                return UnprocessableEntity(new { code = "malware_detected", message = "Document rejected by malware policy." });
            if (scan.Outcome == MalwareScanOutcome.Unavailable)
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new { code = "malware_scanner_unavailable", message = "Document upload temporarily unavailable because malware scanning is unreachable." });
        }

        var (quotaAllowed, quotaError) = await _storage.CheckTenantQuotaAsync(_db, companyId.Value, rawBytes.Length, cancellationToken);
        if (!quotaAllowed)
            return StatusCode(StatusCodes.Status409Conflict, new { message = quotaError });

        var pages = await _extractor.ExtractPagesAsync(ext, rawBytes, cancellationToken);
        var chunks = DocumentTextExtractor.ChunkPages(pages);
        if (chunks.Count == 0)
        {
            return BadRequest(new
            {
                message = "No readable text could be extracted from this document. For scanned image PDFs, run OCR first or upload searchable text/Office files."
            });
        }

        var blob = await _storage.SaveAsync(companyId.Value, safeName, ext, contentType, rawBytes, cancellationToken);

        var doc = new KnowledgeDocument
        {
            CompanyId = companyId.Value,
            CollectionId = collection.CollectionId,
            UploadedByUserId = user.UserId,
            FileName = blob.SafeFileName,
            ContentType = blob.ContentType,
            SizeBytes = blob.SizeBytes,
            StorageProvider = blob.StorageProvider,
            StorageKey = blob.StorageKey,
            Sha256Hex = blob.Sha256Hex,
            Status = "Ready",
            PageCount = Math.Max(1, pages.Count),
            ChunkCount = chunks.Count,
            CreatedAt = DateTime.UtcNow
        };
        _db.KnowledgeDocuments.Add(doc);
        collection.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(cancellationToken);

        var vectorPairs = new List<(KnowledgeChunk Chunk, float[] Vector)>(chunks.Count);
        string? embedProvider = null;
        string? embedModel = null;

        try
        {
            foreach (var ch in chunks)
            {
                var embedded = await _embeddings.EmbedTextAsync(
                    _db, companyId.Value, user.UserId, ch.Content, _env.IsDevelopment(), cancellationToken);
                embedProvider ??= embedded.Provider;
                embedModel ??= embedded.Model;

                var chunkEntity = new KnowledgeChunk
                {
                    CompanyId = companyId.Value,
                    CollectionId = collection.CollectionId,
                    DocumentId = doc.DocumentId,
                    ChunkIndex = ch.ChunkIndex,
                    PageLabel = ch.PageLabel,
                    Content = ch.Content,
                    TokenCount = ch.TokenCount,
                    VectorId = Guid.NewGuid().ToString("D"),
                    EmbeddingDimensions = embedded.Vector.Length,
                    EmbeddingBinary = KnowledgeEmbeddingService.FloatArrayToBytes(embedded.Vector),
                    CreatedAt = DateTime.UtcNow
                };
                _db.KnowledgeChunks.Add(chunkEntity);
                vectorPairs.Add((chunkEntity, embedded.Vector));
            }

            doc.EmbeddingProvider = embedProvider;
            doc.EmbeddingModel = embedModel;
            await _db.SaveChangesAsync(cancellationToken);

            await _vectors.UpsertDocumentVectorsAsync(doc, vectorPairs, cancellationToken);
        }
        catch
        {
            await _storage.DeleteAsync(blob.StorageProvider, blob.StorageKey, cancellationToken);
            _db.KnowledgeDocuments.Remove(doc);
            await _db.SaveChangesAsync(cancellationToken);
            throw;
        }

        return StatusCode(201, new
        {
            doc.DocumentId,
            doc.CollectionId,
            doc.FileName,
            doc.SizeBytes,
            doc.PageCount,
            doc.ChunkCount,
            doc.Status,
            doc.EmbeddingProvider,
            doc.EmbeddingModel,
            doc.CreatedAt
        });
    }

    [HttpDelete("documents/{documentId:int}")]
    public async Task<IActionResult> DeleteDocument(int documentId, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();

        var doc = await _db.KnowledgeDocuments
            .FirstOrDefaultAsync(d => d.DocumentId == documentId && d.CompanyId == companyId.Value, cancellationToken);
        if (doc == null) return NotFound();

        if (!await _access.HasAccessAsync(user, doc.CollectionId, "Manage", cancellationToken))
            return Forbid();

        await _storage.DeleteAsync(doc.StorageProvider, doc.StorageKey, cancellationToken);
        await _vectors.DeleteDocumentVectorsAsync(companyId.Value, doc.DocumentId, cancellationToken);

        _db.KnowledgeDocuments.Remove(doc);
        await _db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpPost("query")]
    public async Task<IActionResult> Query([FromBody] KnowledgeQueryRequest request, CancellationToken cancellationToken)
    {
        var userId = GetCurrentUserId();
        var companyId = GetCurrentCompanyId();
        if (userId == null || companyId == null) return Unauthorized();
        if (string.IsNullOrWhiteSpace(request.Query))
            return BadRequest(new { message = "Query text is required." });

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserId == userId.Value && u.IsActive, cancellationToken);
        if (user == null) return Unauthorized();

        var allowed = await _access.GetAccessibleCollectionIdsAsync(user, "Read", cancellationToken);
        if (request.CollectionIds is { Count: > 0 })
        {
            allowed = allowed.Where(id => request.CollectionIds.Contains(id)).ToHashSet();
        }

        if (allowed.Count == 0)
            return Ok(new { matches = Array.Empty<object>() });

        var hits = await _vectors.SearchAsync(
            _db,
            companyId.Value,
            user.UserId,
            allowed,
            request.Query.Trim(),
            request.TopK ?? 6,
            _env.IsDevelopment(),
            cancellationToken);

        return Ok(new { matches = hits });
    }

    private async Task<string?> ValidateGrantsAsync(int companyId, List<CollectionAccessGrantDto>? grants, CancellationToken ct)
    {
        if (grants == null || grants.Count == 0)
            return null;

        foreach (var g in grants)
        {
            if (!ValidGranteeTypes.Contains(g.GranteeType ?? string.Empty))
                return $"Invalid grantee type '{g.GranteeType}'. Must be Position, Department, Role, or User.";
            if (g.GranteeId < 0)
                return "GranteeId cannot be negative.";

            if (g.GranteeType!.Equals("Position", StringComparison.OrdinalIgnoreCase))
            {
                if (!await _db.Positions.AnyAsync(p => p.CompanyId == companyId && p.PositionId == g.GranteeId, ct))
                    return $"Position {g.GranteeId} does not belong to your company.";
            }
            else if (g.GranteeType.Equals("Department", StringComparison.OrdinalIgnoreCase))
            {
                if (!await _db.Departments.AnyAsync(d => d.CompanyId == companyId && d.DepartmentId == g.GranteeId, ct))
                    return $"Department {g.GranteeId} does not belong to your company.";
            }
            else if (g.GranteeType.Equals("User", StringComparison.OrdinalIgnoreCase))
            {
                if (!await _db.Users.AnyAsync(u => u.CompanyId == companyId && u.UserId == g.GranteeId && u.IsActive, ct))
                    return $"User {g.GranteeId} does not belong to your company.";
            }
            else if (g.GranteeType.Equals("Role", StringComparison.OrdinalIgnoreCase) && !RoleNames.ContainsKey((byte)g.GranteeId))
            {
                return $"Unknown role ID {g.GranteeId}.";
            }
        }

        return null;
    }

    private static IEnumerable<(string GranteeType, int GranteeId, string Permission)> NormalizeGrants(List<CollectionAccessGrantDto>? grants)
    {
        if (grants == null) yield break;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var g in grants)
        {
            var type = ValidGranteeTypes.First(t => t.Equals(g.GranteeType, StringComparison.OrdinalIgnoreCase));
            var perm = string.Equals(g.Permission, "Manage", StringComparison.OrdinalIgnoreCase) ? "Manage" : "Read";
            var key = $"{type}:{g.GranteeId}";
            if (seen.Add(key))
                yield return (type, g.GranteeId, perm);
        }
    }
}

public sealed record CollectionAccessGrantDto(string GranteeType, int GranteeId, string? Permission);

public sealed record UpsertCollectionRequest(string Name, string? Description, List<CollectionAccessGrantDto>? Grants);

public sealed record KnowledgeQueryRequest(string Query, List<int>? CollectionIds, int? TopK);
