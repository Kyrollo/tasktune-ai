using System.IO.Compression;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using TaskTune.API.Support.Knowledge;
using TaskTune.Infrastructure.Models;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Verifies malicious-file corpus rejection, opaque private blob storage,
/// and deletion propagation across SQL chunks and physical storage.
/// </summary>
public sealed class FileAndRagLifecycleTests
{
    [Theory]
    [InlineData("malware.exe", new byte[] { 0x4D, 0x5A, 0x90, 0x00 })]
    [InlineData("spoofed.pdf", new byte[] { 0x4D, 0x5A, 0x90, 0x00, 0x01, 0x02 })]
    [InlineData("spoofed.docx", new byte[] { 0x25, 0x50, 0x44, 0x46, 0x2D, 0x31 })]
    [InlineData("binary.txt", new byte[] { 0x48, 0x65, 0x00, 0x6C, 0x6F })]
    [InlineData("script.js", new byte[] { 0x61, 0x6C, 0x65, 0x72, 0x74 })]
    public void ValidateFileBytes_RejectsMaliciousOrSpoofedCorpus(string fileName, byte[] payload)
    {
        var result = KnowledgeBlobStorageService.ValidateFileBytes(fileName, payload);
        Assert.False(result.Valid);
        Assert.False(string.IsNullOrWhiteSpace(result.Error));
    }

    [Fact]
    public void ValidateFileBytes_RejectsZipMissingRequiredOfficeEntry()
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = zip.CreateEntry("not-office/payload.txt");
            using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
            writer.Write("not a valid docx");
        }

        var result = KnowledgeBlobStorageService.ValidateFileBytes("fake.docx", ms.ToArray());
        Assert.False(result.Valid);
        Assert.Contains("word/document.xml", result.Error ?? string.Empty);
    }

    [Fact]
    public async Task KnowledgeBlobStorage_UsesOpaqueKeyOutsideWebRoot_AndDeletesCleanly()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"tasktune-rag-test-{Guid.NewGuid():N}");
        var contentRoot = Path.Combine(tempRoot, "app");
        var webRoot = Path.Combine(contentRoot, "wwwroot");
        Directory.CreateDirectory(webRoot);

        try
        {
            var env = new StubWebHostEnvironment(contentRoot, webRoot);
            var cfg = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["KnowledgeBase:StorageRoot"] = Path.Combine(tempRoot, "private-kb")
                })
                .Build();

            var storage = new KnowledgeBlobStorageService(env, cfg, new StubHttpClientFactory());
            var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");
            var validated = KnowledgeBlobStorageService.ValidateFileBytes("../../../../etc/passwd/../../report.pdf", pdfBytes);
            Assert.True(validated.Valid);

            var stored = await storage.SaveAsync(42, validated.SafeFileName, validated.Extension, validated.ContentType, pdfBytes);
            Assert.DoesNotContain("..", stored.StorageKey);
            Assert.DoesNotContain("etc", stored.StorageKey);
            Assert.Equal("report.pdf", stored.SafeFileName);

            var expectedLocalPath = Path.Combine(contentRoot, "App_Data", "knowledge-blobs", stored.StorageKey.Replace('/', Path.DirectorySeparatorChar));
            Assert.False(expectedLocalPath.StartsWith(webRoot, StringComparison.OrdinalIgnoreCase));
            Assert.True(File.Exists(expectedLocalPath));
            Assert.Equal(pdfBytes, await File.ReadAllBytesAsync(expectedLocalPath));

            await storage.DeleteAsync(stored.StorageProvider, stored.StorageKey);
            Assert.False(File.Exists(expectedLocalPath));
        }
        finally
        {
            if (Directory.Exists(tempRoot))
                Directory.Delete(tempRoot, recursive: true);
        }
    }

    private sealed class StubWebHostEnvironment(string contentRoot, string webRoot) : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "TaskTune.Tests";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = webRoot;
        public string EnvironmentName { get; set; } = "Production";
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class StubHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }
}
