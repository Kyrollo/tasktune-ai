using System.Globalization;
using System.IO.Compression;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.Infrastructure.Models;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.API.Support.Knowledge;

public sealed record StoredKnowledgeBlob(
    string StorageProvider,
    string StorageKey,
    string Sha256Hex,
    long SizeBytes,
    string SafeFileName,
    string NormalizedExtension,
    string ContentType);

public sealed class KnowledgeBlobStorageService
{
    public const long MaxDocumentBytes = 25 * 1024 * 1024;
    public const long MaxOfficeArchiveExpandedBytes = 100 * 1024 * 1024;
    public const long MaxOfficeXmlEntryBytes = 16 * 1024 * 1024;
    public const int MaxOfficeArchiveEntries = 2048;

    private static readonly IReadOnlyDictionary<string, string> AllowedExtensions =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            [".pdf"] = "application/pdf",
            [".docx"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            [".xlsx"] = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            [".pptx"] = "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            [".txt"] = "text/plain",
            [".md"] = "text/markdown",
            [".csv"] = "text/csv",
        };

    private readonly IWebHostEnvironment _env;
    private readonly IConfiguration _configuration;
    private readonly IHttpClientFactory _httpClientFactory;

    public KnowledgeBlobStorageService(
        IWebHostEnvironment env,
        IConfiguration configuration,
        IHttpClientFactory httpClientFactory)
    {
        _env = env;
        _configuration = configuration;
        _httpClientFactory = httpClientFactory;
    }

    public static (bool Valid, string SafeFileName, string Extension, string ContentType, string? Error) ValidateFileBytes(
        string? rawFileName,
        ReadOnlyMemory<byte> bytes)
    {
        if (bytes.Length <= 0)
            return (false, string.Empty, string.Empty, string.Empty, "Uploaded document is empty.");
        if (bytes.Length > MaxDocumentBytes)
            return (false, string.Empty, string.Empty, string.Empty, "Document exceeds the 25 MB limit per file.");

        var safeName = Path.GetFileName((rawFileName ?? string.Empty).Replace('\\', '/')).Trim();
        if (string.IsNullOrWhiteSpace(safeName) || safeName.Length > 250 || safeName.Any(char.IsControl))
            return (false, string.Empty, string.Empty, string.Empty, "Invalid document file name.");

        var ext = Path.GetExtension(safeName).ToLowerInvariant();
        if (!AllowedExtensions.TryGetValue(ext, out var canonicalMime))
            return (false, safeName, ext, string.Empty,
                "Unsupported document type. Allowed formats: PDF, DOCX, XLSX, PPTX, TXT, MD, CSV.");

        var span = bytes.Span;
        switch (ext)
        {
            case ".pdf":
                if (span.Length < 5 || !span[..5].SequenceEqual("%PDF-"u8))
                    return (false, safeName, ext, canonicalMime, "File magic bytes do not match a valid PDF document.");
                break;

            case ".docx":
            case ".xlsx":
            case ".pptx":
                if (span.Length < 4 || span[0] != 0x50 || span[1] != 0x4B || span[2] != 0x03 || span[3] != 0x04)
                    return (false, safeName, ext, canonicalMime, $"File magic bytes do not match a valid {ext.ToUpperInvariant()} archive.");

                var requiredEntry = ext switch
                {
                    ".docx" => "word/document.xml",
                    ".xlsx" => "xl/workbook.xml",
                    _ => "ppt/presentation.xml"
                };
                try
                {
                    using var ms = new MemoryStream(bytes.ToArray(), writable: false);
                    using var archive = new ZipArchive(ms, ZipArchiveMode.Read, leaveOpen: false);
                    if (archive.GetEntry(requiredEntry) == null)
                        return (false, safeName, ext, canonicalMime,
                            $"The uploaded {ext.ToUpperInvariant()} archive is missing '{requiredEntry}'.");
                    var archiveError = GetOfficeArchiveExpansionError(archive);
                    if (archiveError != null)
                        return (false, safeName, ext, canonicalMime, archiveError);
                }
                catch
                {
                    return (false, safeName, ext, canonicalMime, $"The uploaded {ext.ToUpperInvariant()} file is corrupted.");
                }
                break;

            case ".txt":
            case ".md":
            case ".csv":
                if (span.IndexOf((byte)0) >= 0)
                    return (false, safeName, ext, canonicalMime, "Text document contains invalid binary null bytes.");
                break;
        }

        return (true, safeName, ext, canonicalMime, null);
    }

    public static string? ValidateOfficeArchiveExpansion(ReadOnlyMemory<byte> bytes)
    {
        try
        {
            using var ms = new MemoryStream(bytes.ToArray(), writable: false);
            using var archive = new ZipArchive(ms, ZipArchiveMode.Read, leaveOpen: false);
            return GetOfficeArchiveExpansionError(archive);
        }
        catch
        {
            return "The Office archive is invalid.";
        }
    }

    private static string? GetOfficeArchiveExpansionError(ZipArchive archive)
    {
        if (archive.Entries.Count > MaxOfficeArchiveEntries)
            return $"Office archive contains more than {MaxOfficeArchiveEntries} entries.";

        long expandedBytes = 0;
        foreach (var entry in archive.Entries)
        {
            if (entry.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase) &&
                entry.Length > MaxOfficeXmlEntryBytes)
            {
                return "Office archive contains an XML entry that exceeds the expanded-content limit.";
            }

            try
            {
                expandedBytes = checked(expandedBytes + entry.Length);
            }
            catch (OverflowException)
            {
                return "Office archive expanded content exceeds the supported limit.";
            }

            if (expandedBytes > MaxOfficeArchiveExpandedBytes)
                return "Office archive expanded content exceeds the supported limit.";
        }

        return null;
    }

    public async Task<(bool Allowed, string? Error)> CheckTenantQuotaAsync(
        TaskTuneDbContext db,
        int companyId,
        long requestedBytes,
        CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var subscription = await db.TenantSubscriptions.AsNoTracking()
            .Include(s => s.Plan)
            .Where(s => s.CompanyId == companyId &&
                (s.Status == "Active" || s.Status == "Trial") &&
                s.StartsAt <= now &&
                (!s.EndsAt.HasValue || s.EndsAt.Value > now) &&
                s.Plan.IsActive)
            .FirstOrDefaultAsync(cancellationToken);

        if (subscription?.Plan.MaxStorageBytes is not long limit)
            return (true, null);

        var taskBytes = await db.TaskAttachments
            .Select(a => (long?)a.FileSize)
            .SumAsync(cancellationToken) ?? 0L;
        var kbBytes = await db.KnowledgeDocuments
            .Where(d => d.CompanyId == companyId)
            .Select(d => (long?)d.SizeBytes)
            .SumAsync(cancellationToken) ?? 0L;

        var used = taskBytes + kbBytes;
        if (requestedBytes > limit || used > limit - requestedBytes)
        {
            return (false, $"Tenant storage quota exceeded ({used + requestedBytes:N0}/{limit:N0} bytes).");
        }

        return (true, null);
    }

    public async Task<StoredKnowledgeBlob> SaveAsync(
        int companyId,
        string safeFileName,
        string extension,
        string contentType,
        ReadOnlyMemory<byte> bytes,
        CancellationToken cancellationToken = default)
    {
        var sha256Hex = Convert.ToHexString(SHA256.HashData(bytes.Span)).ToLowerInvariant();
        var storageKey = $"kb/{companyId}/{Guid.NewGuid():N}{extension}";

        if (TryGetR2Config(out var r2))
        {
            await PutToR2Async(r2, storageKey, contentType, bytes, sha256Hex, cancellationToken);
            return new StoredKnowledgeBlob("r2", storageKey, sha256Hex, bytes.Length, safeFileName, extension, contentType);
        }

        var fullPath = ResolveSafeLocalPath(storageKey);
        Directory.CreateDirectory(Path.GetDirectoryName(fullPath)!);
        await File.WriteAllBytesAsync(fullPath, bytes.ToArray(), cancellationToken);
        return new StoredKnowledgeBlob("local", storageKey, sha256Hex, bytes.Length, safeFileName, extension, contentType);
    }

    public async Task DeleteAsync(string storageProvider, string storageKey, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(storageKey)) return;

        if (string.Equals(storageProvider, "r2", StringComparison.OrdinalIgnoreCase) && TryGetR2Config(out var r2))
        {
            await DeleteFromR2Async(r2, storageKey, cancellationToken);
            return;
        }

        try
        {
            var fullPath = ResolveSafeLocalPath(storageKey);
            if (File.Exists(fullPath))
                File.Delete(fullPath);
        }
        catch
        {
            // Ignore traversal or missing blob on cleanup.
        }
    }

    private string ResolveSafeLocalPath(string storageKey)
    {
        var root = Path.Combine(_env.ContentRootPath, "App_Data", "knowledge-blobs");
        Directory.CreateDirectory(root);
        var normalized = storageKey.Replace('\\', '/').TrimStart('/');
        if (Path.IsPathRooted(normalized) || normalized.Split('/').Any(seg => seg is "" or "." or ".."))
            throw new InvalidOperationException("Invalid knowledge storage key.");

        var fullRoot = Path.GetFullPath(root);
        var rootPrefix = fullRoot.EndsWith(Path.DirectorySeparatorChar)
            ? fullRoot
            : fullRoot + Path.DirectorySeparatorChar;
        var fullTarget = Path.GetFullPath(Path.Combine(fullRoot, normalized.Replace('/', Path.DirectorySeparatorChar)));
        var cmp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (!fullTarget.StartsWith(rootPrefix, cmp))
            throw new InvalidOperationException("Storage key escapes sandbox root.");
        return fullTarget;
    }

    private sealed record R2Config(string Endpoint, string Bucket, string AccessKeyId, string SecretAccessKey, string Region);

    private bool TryGetR2Config(out R2Config config)
    {
        var endpoint = _configuration["CloudflareR2:Endpoint"]?.Trim().TrimEnd('/');
        var bucket = _configuration["CloudflareR2:Bucket"]?.Trim();
        var accessKey = _configuration["CloudflareR2:AccessKeyId"]?.Trim();
        var secretKey = _configuration["CloudflareR2:SecretAccessKey"]?.Trim();
        var region = _configuration["CloudflareR2:Region"]?.Trim();
        if (string.IsNullOrWhiteSpace(region)) region = "auto";

        if (!string.IsNullOrWhiteSpace(endpoint) &&
            !string.IsNullOrWhiteSpace(bucket) &&
            !string.IsNullOrWhiteSpace(accessKey) &&
            !string.IsNullOrWhiteSpace(secretKey))
        {
            config = new R2Config(endpoint, bucket, accessKey, secretKey, region);
            return true;
        }

        config = default!;
        return false;
    }

    private async Task PutToR2Async(
        R2Config r2,
        string storageKey,
        string contentType,
        ReadOnlyMemory<byte> bytes,
        string sha256Hex,
        CancellationToken cancellationToken)
    {
        var requestUri = new Uri($"{r2.Endpoint}/{r2.Bucket}/{storageKey}");
        using var req = new HttpRequestMessage(HttpMethod.Put, requestUri)
        {
            Content = new ByteArrayContent(bytes.ToArray())
        };
        req.Content.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        SignSigV4(req, r2, sha256Hex);

        var client = _httpClientFactory.CreateClient();
        client.Timeout = TimeSpan.FromSeconds(45);
        using var res = await client.SendAsync(req, cancellationToken);
        res.EnsureSuccessStatusCode();
    }

    private async Task DeleteFromR2Async(R2Config r2, string storageKey, CancellationToken cancellationToken)
    {
        var emptyHash = Convert.ToHexString(SHA256.HashData([])).ToLowerInvariant();
        var requestUri = new Uri($"{r2.Endpoint}/{r2.Bucket}/{storageKey}");
        using var req = new HttpRequestMessage(HttpMethod.Delete, requestUri);
        SignSigV4(req, r2, emptyHash);

        var client = _httpClientFactory.CreateClient();
        client.Timeout = TimeSpan.FromSeconds(20);
        using var res = await client.SendAsync(req, cancellationToken);
    }

    private static void SignSigV4(HttpRequestMessage request, R2Config r2, string payloadHashHex)
    {
        var now = DateTime.UtcNow;
        var amzDate = now.ToString("yyyyMMddTHHmmssZ", CultureInfo.InvariantCulture);
        var dateStamp = now.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        var host = request.RequestUri!.Authority;
        var canonicalUri = request.RequestUri.AbsolutePath;

        request.Headers.Host = host;
        request.Headers.TryAddWithoutValidation("x-amz-date", amzDate);
        request.Headers.TryAddWithoutValidation("x-amz-content-sha256", payloadHashHex);

        var canonicalHeaders = $"host:{host}\nx-amz-content-sha256:{payloadHashHex}\nx-amz-date:{amzDate}\n";
        const string signedHeaders = "host;x-amz-content-sha256;x-amz-date";
        var canonicalRequest = $"{request.Method.Method}\n{canonicalUri}\n\n{canonicalHeaders}\n{signedHeaders}\n{payloadHashHex}";
        var canonicalRequestHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonicalRequest))).ToLowerInvariant();
        var scope = $"{dateStamp}/{r2.Region}/s3/aws4_request";
        var stringToSign = $"AWS4-HMAC-SHA256\n{amzDate}\n{scope}\n{canonicalRequestHash}";

        byte[] kDate = HmacSha256(Encoding.UTF8.GetBytes($"AWS4{r2.SecretAccessKey}"), dateStamp);
        byte[] kRegion = HmacSha256(kDate, r2.Region);
        byte[] kService = HmacSha256(kRegion, "s3");
        byte[] kSigning = HmacSha256(kService, "aws4_request");
        var signature = Convert.ToHexString(HmacSha256(kSigning, stringToSign)).ToLowerInvariant();

        request.Headers.TryAddWithoutValidation("Authorization",
            $"AWS4-HMAC-SHA256 Credential={r2.AccessKeyId}/{scope}, SignedHeaders={signedHeaders}, Signature={signature}");
    }

    private static byte[] HmacSha256(byte[] key, string data)
    {
        using var hmac = new HMACSHA256(key);
        return hmac.ComputeHash(Encoding.UTF8.GetBytes(data));
    }
}
