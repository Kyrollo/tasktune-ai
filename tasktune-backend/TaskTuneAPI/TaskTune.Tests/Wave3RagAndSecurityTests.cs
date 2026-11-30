using System.IO.Compression;
using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using TaskTune.API.Controllers;
using TaskTune.API.Middleware;
using TaskTune.API.Support;
using TaskTune.API.Support.Knowledge;
using TaskTune.API.Support.Security;
using TaskTune.Application.DTOs;
using TaskTune.Application.DTOs.Auth;
using TaskTune.Application.DTOs.Tasks;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

public sealed class Wave3RagAndSecurityTests
{
    private static IConfiguration BuildConfig() => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["JwtSettings:SecretKey"] = "unit-test-super-secret-signing-key-at-least-32-bytes!",
            ["JwtSettings:Issuer"] = "TaskTuneTest",
            ["JwtSettings:Audience"] = "TaskTuneTestClient",
            ["JwtSettings:AccessTokenExpirationMinutes"] = "20",
            ["JwtSettings:RefreshTokenExpirationDays"] = "7",
            ["AISecrets:EncryptionKey"] = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)i).ToArray()),
            ["ThreatGuard:LoginFailureThreshold"] = "3",
        })
        .Build();

    private static TaskTuneDbContext CreateDb(int? tenantId = 1, string? dbName = null)
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(dbName ?? Guid.NewGuid().ToString("N"))
            .Options;
        return new TaskTuneDbContext(options, new FixedTenantContext(tenantId));
    }

    [Fact]
    public async Task AIProviderRegistry_SupportsAll11Providers_EnforcesSsrf_AndParsesUnfilteredModels()
    {
        Assert.Equal(11, AIProviderRegistry.All.Count);
        foreach (var p in new[] { "groq", "openai", "anthropic", "gemini", "mistral", "openrouter", "together", "deepseek", "azure_openai", "ollama", "custom" })
            Assert.True(AIProviderRegistry.IsAllowedProvider(p));

        var cfg = BuildConfig();

        var (httpOk, _, httpErr) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync("custom", "http://evil.example.com/v1", isDevelopment: true, cfg);
        Assert.False(httpOk);
        Assert.Contains("HTTPS", httpErr!, StringComparison.OrdinalIgnoreCase);

        var (loopbackOk, _, _) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync("custom", "https://127.0.0.1/v1", isDevelopment: true, cfg);
        Assert.False(loopbackOk);

        var (metaOk, _, _) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync("custom", "https://169.254.169.254/latest", isDevelopment: true, cfg);
        Assert.False(metaOk);

        var (privateOk, _, _) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync("custom", "https://10.0.0.5/v1", isDevelopment: true, cfg);
        Assert.False(privateOk);

        var (validCustomOk, customNorm, _) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync("custom", "https://8.8.8.8/v1/", isDevelopment: false, cfg);
        Assert.True(validCustomOk);
        Assert.Equal("https://8.8.8.8/v1", customNorm);

        var (ollamaDevOk, _, _) = await AIProviderRegistry.ValidateAndNormalizeBaseUrlAsync("ollama", "http://localhost:11434/v1", isDevelopment: true, cfg);
        Assert.True(ollamaDevOk);

        // Verify ParseProviderModels never truncates to 4 items.
        var manyModels = Enumerable.Range(1, 14)
            .Select(i => new { id = $"model-{i}", created = 1_700_000_000 + i, owned_by = "vendor" })
            .ToArray();
        using var openAiDoc = JsonDocument.Parse(JsonSerializer.Serialize(new { data = manyModels }));
        var parsedOpenAi = AIConfigController.ParseProviderModels("openai", openAiDoc.RootElement);
        Assert.Equal(14, parsedOpenAi.Count);

        using var geminiDoc = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            models = Enumerable.Range(1, 9).Select(i => new
            {
                name = $"models/gemini-2.{i}",
                displayName = $"Gemini 2.{i}",
                supportedGenerationMethods = new[] { "generateContent" }
            })
        }));
        var parsedGemini = AIConfigController.ParseProviderModels("gemini", geminiDoc.RootElement);
        Assert.Equal(9, parsedGemini.Count);
        Assert.Contains(parsedGemini, m => m.Id == "gemini-2.9");
    }

    [Fact]
    public void AIProviderHttpHandler_RejectsPrivateDnsRebindingAndAllowsOnlyExactConfiguredDestination()
    {
        var cfg = BuildConfig();
        Assert.Throws<HttpRequestException>(() => AIProviderHttpHandlerFactory.ValidateResolvedAddresses(
            "provider.example", [IPAddress.Parse("127.0.0.1")], cfg));
        Assert.Throws<HttpRequestException>(() => AIProviderHttpHandlerFactory.ValidateResolvedAddresses(
            "provider.example", [IPAddress.Parse("8.8.8.8"), IPAddress.Parse("10.0.0.4")], cfg));
        Assert.Throws<HttpRequestException>(() => AIProviderHttpHandlerFactory.ValidateResolvedAddresses(
            "provider.example", [IPAddress.Parse("192.0.2.10")], cfg));
        Assert.Throws<HttpRequestException>(() => AIProviderHttpHandlerFactory.ValidateResolvedAddresses(
            "provider.example", [IPAddress.Parse("2001:0000:4136:e378:8000:63bf:3fff:fdd2")], cfg));

        AIProviderHttpHandlerFactory.ValidateResolvedAddresses("provider.example", [IPAddress.Parse("8.8.8.8")], cfg);

        var allowlisted = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AI:AllowedPrivateProviderDestinations"] = "provider.internal=10.20.0.12"
            })
            .Build();
        AIProviderHttpHandlerFactory.ValidateResolvedAddresses("provider.internal", [IPAddress.Parse("10.20.0.12")], allowlisted);
        Assert.Throws<HttpRequestException>(() => AIProviderHttpHandlerFactory.ValidateResolvedAddresses(
            "other.internal", [IPAddress.Parse("10.20.0.12")], allowlisted));
    }

    [Fact]
    public void AIProviderHttpHandler_DisablesAmbientProxyAndUsesConnectionCallback()
    {
        using var handler = AIProviderHttpHandlerFactory.Create(BuildConfig());
        Assert.False(handler.UseProxy);
        Assert.False(handler.UseCookies);
        Assert.False(handler.AllowAutoRedirect);
        Assert.NotNull(handler.ConnectCallback);
    }

    [Fact]
    public async Task AIProviderHttpHandler_PropagatesConnectionCancellationIntoDnsResolution()
    {
        var resolverStarted = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var handler = AIProviderHttpHandlerFactory.Create(
            BuildConfig(),
            async (_, cancellationToken) =>
            {
                resolverStarted.TrySetResult(cancellationToken);
                if (!cancellationToken.CanBeCanceled)
                    return await Task.FromCanceled<IPAddress[]>(new CancellationToken(canceled: true));

                await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken);
                return [];
            });
        using var cancellation = new CancellationTokenSource();
        using var client = new HttpClient(handler);
        var request = client.GetAsync("https://provider.example/v1/models", cancellation.Token);
        var resolverToken = await resolverStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        cancellation.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            await request);

        Assert.True(resolverToken.CanBeCanceled);
    }

    [Fact]
    public async Task KnowledgeEmbedding_UsesPinnedProviderEgressClient()
    {
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AISecrets:EncryptionKey"] = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)i).ToArray())
            })
            .Build();
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        var factory = new RecordingHttpClientFactory();
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var company = new Company
        {
            CompanyName = "Embedding Egress Test",
            SettingsJson = "{}",
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        db.Companies.Add(company);
        await db.SaveChangesAsync();

        var aiConfig = TaskTuneAIConfiguration.CreateDefault(company.CompanyId);
        var chatAgent = aiConfig.Agents["chat_assistant"];
        chatAgent.Provider = "openai";
        chatAgent.ProviderBaseUrl = "https://8.8.8.8/v1";
        chatAgent.ApiKey = "synthetic-provider-key-for-egress-test";
        await AIConfigurationStore.SaveAsync(db, company.CompanyId, aiConfig, cfg);

        factory.ResponseBody = """{"data":[{"embedding":[0.1,0.2]}],"usage":{"total_tokens":2}}""";
        var service = new KnowledgeEmbeddingService(factory, cfg);
        var result = await service.EmbedTextAsync(db, company.CompanyId, 1, "synthetic text", isDevelopment: false);

        Assert.Equal("openai", result.Provider);
        Assert.Equal("AIProviderEgress", factory.LastClientName);
    }

    [Fact]
    public async Task AIProviderHttpHandler_ConnectsToValidatedIpWithoutResolvingHostnameAgain()
    {
        IPAddress? connectedAddress = null;
        using var stream = await AIProviderHttpHandlerFactory.ConnectToProviderAsync(
            "provider.example",
            443,
            BuildConfig(),
            (_, _) => Task.FromResult(new[] { IPAddress.Parse("8.8.8.8") }),
            (address, _, _) =>
            {
                connectedAddress = address;
                return ValueTask.FromResult<Stream>(new MemoryStream());
            });

        Assert.NotNull(stream);
        Assert.Equal(IPAddress.Parse("8.8.8.8"), connectedAddress);
    }

    [Fact]
    public async Task AIProviderHttpHandler_RejectsPrivateDnsAnswerBeforeOpeningSocket()
    {
        var socketOpened = false;
        await Assert.ThrowsAsync<HttpRequestException>(async () =>
            await AIProviderHttpHandlerFactory.ConnectToProviderAsync(
                "provider.example",
                443,
                BuildConfig(),
                (_, _) => Task.FromResult(new[] { IPAddress.Parse("10.0.0.7") }),
                (_, _, _) =>
                {
                    socketOpened = true;
                    return ValueTask.FromResult<Stream>(new MemoryStream());
                }));

        Assert.False(socketOpened);
    }

    [Fact]
    public async Task KnowledgeAccessService_DoesNotHonorGrantWhoseCollectionBelongsToAnotherTenant()
    {
        var now = DateTime.UtcNow;
        await using var db = CreateDb(tenantId: 1);
        var tenantUser = new User
        {
            UserId = 501, CompanyId = 1, Email = "employee@alpha.test", PasswordHash = "x",
            FirstName = "A", LastName = "User", FullName = "A User", Role = 0,
            IsActive = true, CreatedAt = now, UpdatedAt = now
        };
        var foreignCollection = new KnowledgeCollection
        {
            CollectionId = 990, CompanyId = 2, Name = "Beta private collection",
            CreatedByUserId = 900, IsActive = true, CreatedAt = now, UpdatedAt = now
        };
        db.KnowledgeCollections.Add(foreignCollection);
        db.KnowledgeCollectionAccesses.Add(new KnowledgeCollectionAccess
        {
            CompanyId = 1,
            CollectionId = foreignCollection.CollectionId,
            GranteeType = "User",
            GranteeId = tenantUser.UserId,
            Permission = "Read",
            GrantedByUserId = tenantUser.UserId,
            CreatedAt = now
        });
        await db.SaveChangesAsync();

        var allowed = await new KnowledgeAccessService(db).GetAccessibleCollectionIdsAsync(tenantUser, "Read");

        Assert.DoesNotContain(foreignCollection.CollectionId, allowed);
    }

    [Fact]
    public async Task KnowledgeBase_EnforcesRolePositionDepartmentUserAccessMatrix_AndExtractsOfficeAndPdf()
    {
        var dbName = Guid.NewGuid().ToString("N");
        await using var db = CreateDb(1, dbName);
        var now = DateTime.UtcNow;

        db.Companies.Add(new Company { CompanyId = 1, CompanyName = "Alpha Corp", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now });
        db.Companies.Add(new Company { CompanyId = 2, CompanyName = "Beta Corp", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now });

        var engDept = new Department { DepartmentId = 10, CompanyId = 1, DepartmentName = "Engineering", CreatedAt = now, UpdatedAt = now };
        var hrDept = new Department { DepartmentId = 11, CompanyId = 1, DepartmentName = "HR", CreatedAt = now, UpdatedAt = now };
        db.Departments.AddRange(engDept, hrDept);

        var qaPos = new Position { PositionId = 20, CompanyId = 1, DepartmentId = 10, PositionTitle = "QA Lead", HierarchyLevel = 2, CreatedAt = now, UpdatedAt = now };
        var devPos = new Position { PositionId = 21, CompanyId = 1, DepartmentId = 10, PositionTitle = "Developer", HierarchyLevel = 3, CreatedAt = now, UpdatedAt = now };
        db.Positions.AddRange(qaPos, devPos);

        var creatorCeo = new User { UserId = 100, CompanyId = 1, Email = "ceo@a.test", PasswordHash = "x", FirstName = "C", LastName = "EO", FullName = "C EO", Role = 4, DepartmentId = 11, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var qaEmployee = new User { UserId = 101, CompanyId = 1, Email = "qa@a.test", PasswordHash = "x", FirstName = "Q", LastName = "A", FullName = "Q A", Role = 0, DepartmentId = 10, PositionId = 20, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var engDev = new User { UserId = 102, CompanyId = 1, Email = "dev@a.test", PasswordHash = "x", FirstName = "D", LastName = "Ev", FullName = "D Ev", Role = 0, DepartmentId = 10, PositionId = 21, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var hrUser = new User { UserId = 103, CompanyId = 1, Email = "hr@a.test", PasswordHash = "x", FirstName = "H", LastName = "R", FullName = "H R", Role = 3, DepartmentId = 11, PositionId = 21, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var betaUser = new User { UserId = 200, CompanyId = 2, Email = "ceo@b.test", PasswordHash = "x", FirstName = "B", LastName = "User", FullName = "B User", Role = 4, IsActive = true, CreatedAt = now, UpdatedAt = now };
        db.Users.AddRange(creatorCeo, qaEmployee, engDev, hrUser, betaUser);

        var colPosition = new KnowledgeCollection { CollectionId = 50, CompanyId = 1, Name = "QA Playbook", CreatedByUserId = 100, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var colDept = new KnowledgeCollection { CollectionId = 51, CompanyId = 1, Name = "Eng Architecture", CreatedByUserId = 100, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var colRoleHr = new KnowledgeCollection { CollectionId = 52, CompanyId = 1, Name = "HR Benefits", CreatedByUserId = 100, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var colUserOnly = new KnowledgeCollection { CollectionId = 53, CompanyId = 1, Name = "Special Brief", CreatedByUserId = 100, IsActive = true, CreatedAt = now, UpdatedAt = now };
        db.KnowledgeCollections.AddRange(colPosition, colDept, colRoleHr, colUserOnly);

        db.KnowledgeCollectionAccesses.AddRange(
            new KnowledgeCollectionAccess { CompanyId = 1, CollectionId = 50, GranteeType = "Position", GranteeId = 20, Permission = "Read", GrantedByUserId = 100, CreatedAt = now },
            new KnowledgeCollectionAccess { CompanyId = 1, CollectionId = 51, GranteeType = "Department", GranteeId = 10, Permission = "Read", GrantedByUserId = 100, CreatedAt = now },
            new KnowledgeCollectionAccess { CompanyId = 1, CollectionId = 52, GranteeType = "Role", GranteeId = 3, Permission = "Manage", GrantedByUserId = 100, CreatedAt = now },
            new KnowledgeCollectionAccess { CompanyId = 1, CollectionId = 53, GranteeType = "User", GranteeId = 102, Permission = "Read", GrantedByUserId = 100, CreatedAt = now }
        );

        await db.SaveChangesAsync();

        var access = new KnowledgeAccessService(db);

        // QA Lead has Position(50) + Department(51), NOT 52 or 53.
        var qaAllowed = await access.GetAccessibleCollectionIdsAsync(qaEmployee, "Read");
        Assert.Equal([50, 51], qaAllowed.OrderBy(x => x).ToArray());

        // Eng Developer has Department(51) + User(53), NOT QA Position(50) or HR Role(52).
        var devAllowed = await access.GetAccessibleCollectionIdsAsync(engDev, "Read");
        Assert.Equal([51, 53], devAllowed.OrderBy(x => x).ToArray());

        // HR user has Role(52) with Manage.
        var hrManage = await access.GetAccessibleCollectionIdsAsync(hrUser, "Manage");
        Assert.Equal([52], hrManage.ToArray());

        // Beta tenant CEO has zero access to Company 1 collections.
        var betaAllowed = await access.GetAccessibleCollectionIdsAsync(betaUser, "Read");
        Assert.Empty(betaAllowed);

        // Verify Office/Markdown/PDF extraction & hybrid vector retrieval strictly filtered by allowedCollectionIds.
        var docxBytes = BuildSampleDocx("Annual travel reimbursement policy covers flights and hotels up to 1500 USD.");
        var pptxBytes = BuildSamplePptx("Quarterly OKR presentation highlights zero downtime SLO targets.");
        var xlsxBytes = BuildSampleXlsx("CloudBudget", "25000");
        var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj<<>>endobj\nstream\n(Quarterly security audit schedule and incident playbook) Tj\nendstream\n%%EOF");

        Assert.True(KnowledgeBlobStorageService.ValidateFileBytes("policy.docx", docxBytes).Valid);
        Assert.True(KnowledgeBlobStorageService.ValidateFileBytes("deck.pptx", pptxBytes).Valid);
        Assert.True(KnowledgeBlobStorageService.ValidateFileBytes("budget.xlsx", xlsxBytes).Valid);
        Assert.True(KnowledgeBlobStorageService.ValidateFileBytes("audit.pdf", pdfBytes).Valid);
        Assert.False(KnowledgeBlobStorageService.ValidateFileBytes("fake.pdf", "NOT_PDF"u8.ToArray()).Valid);

        var extractor = new DocumentTextExtractor(new DummyHttpClientFactory(), BuildConfig());
        var docxPages = await extractor.ExtractPagesAsync(".docx", docxBytes);
        var pptxPages = await extractor.ExtractPagesAsync(".pptx", pptxBytes);
        var xlsxPages = await extractor.ExtractPagesAsync(".xlsx", xlsxBytes);
        var pdfPages = await extractor.ExtractPagesAsync(".pdf", pdfBytes);

        Assert.Contains("reimbursement", docxPages.Single().Text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("downtime", pptxPages.Single().Text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("CloudBudget", xlsxPages.Single().Text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("security audit", pdfPages.Single().Text, StringComparison.OrdinalIgnoreCase);

        var embedSvc = new KnowledgeEmbeddingService(new DummyHttpClientFactory(), BuildConfig());
        var vecStore = new KnowledgeVectorStore(embedSvc, new DummyHttpClientFactory(), BuildConfig());

        var docHr = new KnowledgeDocument
        {
            DocumentId = 900, CompanyId = 1, CollectionId = 52, UploadedByUserId = 100,
            FileName = "hr_travel.docx", ContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            SizeBytes = docxBytes.Length, StorageProvider = "local", StorageKey = "kb/1/hr.docx",
            Sha256Hex = new string('a', 64), Status = "Ready", PageCount = 1, ChunkCount = 1, CreatedAt = now
        };
        var hrChunks = DocumentTextExtractor.ChunkPages(docxPages);
        var emb = await embedSvc.EmbedTextAsync(db, 1, 100, hrChunks[0].Content, true);
        db.KnowledgeDocuments.Add(docHr);
        db.KnowledgeChunks.Add(new KnowledgeChunk
        {
            CompanyId = 1, CollectionId = 52, DocumentId = 900, ChunkIndex = 0, PageLabel = hrChunks[0].PageLabel,
            Content = hrChunks[0].Content, TokenCount = hrChunks[0].TokenCount, VectorId = Guid.NewGuid().ToString("D"),
            EmbeddingDimensions = emb.Vector.Length, EmbeddingBinary = KnowledgeEmbeddingService.FloatArrayToBytes(emb.Vector), CreatedAt = now
        });
        await db.SaveChangesAsync();

        // HR user (has Collection 52) gets the hit; Engineering Dev (only 51 & 53) gets 0 hits!
        var hrHits = await vecStore.SearchAsync(db, 1, hrUser.UserId, hrManage, "reimbursement hotels");
        Assert.NotEmpty(hrHits);
        Assert.Equal("hr_travel.docx", hrHits[0].FileName);

        var devHits = await vecStore.SearchAsync(db, 1, engDev.UserId, devAllowed, "reimbursement hotels");
        Assert.Empty(devHits);
    }

    [Fact]
    public void KnowledgeUpload_RejectsOfficeArchiveWithOversizedExpandedXml()
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = archive.CreateEntry("word/document.xml", CompressionLevel.Optimal);
            using var stream = entry.Open();
            using var writer = new StreamWriter(stream, Encoding.UTF8, leaveOpen: false);
            writer.Write("<document>");
            writer.Write(new string('x', 17 * 1024 * 1024));
            writer.Write("</document>");
        }

        var result = KnowledgeBlobStorageService.ValidateFileBytes("expanded.docx", ms.ToArray());

        Assert.False(result.Valid);
        Assert.Contains("expanded", result.Error!, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task TasksController_UpdateGuidance_SavesEditedBlueprint_ForSameTenantOnly()
    {
        await using var db = CreateDb(1);
        var now = DateTime.UtcNow;
        var company = new Company { CompanyId = 1, CompanyName = "Task Corp", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
        var project = new Project { ProjectId = 10, CompanyId = 1, ProjectName = "Launch", ManagerId = 1, Status = 1, CreatedAt = now, UpdatedAt = now };
        var user = new User { UserId = 1, CompanyId = 1, Email = "pm@task.test", PasswordHash = "x", FirstName = "P", LastName = "M", FullName = "P M", Role = 2, IsActive = true, CreatedAt = now, UpdatedAt = now };
        var task = new TaskTune.Infrastructure.Models.Task
        {
            TaskId = 77, ProjectId = 10, TaskName = "Ship UI", AssignedTo = 1, CreatedBy = 1,
            Priority = 1, Status = 1, StartDate = DateOnly.FromDateTime(now), DueDate = DateOnly.FromDateTime(now.AddDays(5)),
            CreatedAt = now, UpdatedAt = now
        };
        db.Companies.Add(company);
        db.Projects.Add(project);
        db.Users.Add(user);
        db.Tasks.Add(task);
        await db.SaveChangesAsync();

        var quota = new TenantAiQuotaReservationService(db, new TenantEntitlementService(db), new TenantUsageMeterService(db));
        var controller = new TasksController(new FakeTaskService(allowAccess: true), db, BuildConfig(), quota, new DummyHttpClientFactory())
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([
                        new Claim("sub", "1"), new Claim("companyId", "1"), new Claim("role", "Manager")
                    ], "Test"))
                }
            }
        };

        var payload = new UpdateTaskGuidanceRequest(
            GuidanceText: "Updated architect notes",
            EstimatedTime: "4 hours",
            DefinitionOfDone: "All Vitest & xUnit checks green",
            SuggestedSubtasks: ["Write component", "Run Vitest"],
            TaskBreakdown: [new TaskBreakdownPhaseDto("Phase 1", "high", ["Setup"])],
            RiskFactors: ["Regression"],
            Resources: ["Design System Spec"],
            SuccessCriteria: new TaskSuccessCriteriaDto(
                ["Compiled dist"],
                ["WCAG AA"],
                ["PR reviewed"]));

        var result = await controller.UpdateGuidance(77, payload);
        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.NotNull(ok.Value);

        var updatedTask = await db.Tasks.FirstAsync(t => t.TaskId == 77);
        Assert.Equal("All Vitest & xUnit checks green", updatedTask.DefinitionOfDone);

        var savedLog = await db.AIActionsLogs.OrderByDescending(l => l.AiLogId).FirstAsync(l => l.TaskId == 77);
        Assert.Contains("Updated architect notes", savedLog.OutputData);
        Assert.Equal("user_edited", savedLog.ModelVersion);

        // Unauthorized caller receives fail-closed NotFound
        var deniedController = new TasksController(new FakeTaskService(allowAccess: false), db, BuildConfig(), quota, new DummyHttpClientFactory())
        {
            ControllerContext = controller.ControllerContext
        };
        var deniedResult = await deniedController.UpdateGuidance(77, payload);
        Assert.IsType<NotFoundResult>(deniedResult);
    }

    [Fact]
    public async Task TotpMfa_And_AuthService_EnforceChallenge_AndConsumeSingleUseRecoveryCode()
    {
        await using var db = CreateDb(1);
        var now = DateTime.UtcNow;
        var company = new Company { CompanyId = 1, CompanyName = "MFA Corp", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
        var user = new User
        {
            UserId = 1, CompanyId = 1, Company = company, Email = "mfa@corp.test",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword("StrongPassword123!"),
            FirstName = "M", LastName = "FA", FullName = "M FA", Role = 5, IsActive = true, CreatedAt = now, UpdatedAt = now
        };
        db.Companies.Add(company);
        db.Users.Add(user);

        var cfg = BuildConfig();
        var totp = new TotpMfaService(cfg);
        var secret = TotpMfaService.GenerateBase32Secret();
        var (plainRecovery, hashesJson) = TotpMfaService.GenerateRecoveryCodes(4);

        db.UserMfaSettings.Add(new UserMfaSetting
        {
            UserId = 1, CompanyId = 1,
            SecretProtected = totp.ProtectSecret(secret),
            RecoveryCodesHashesJson = hashesJson,
            IsEnabled = true, EnabledAt = now, UpdatedAt = now
        });
        await db.SaveChangesAsync();

        var auth = new AuthService(db, cfg, totp);

        // 1. Password only -> MfaRequired
        var step1 = await auth.LoginWithMfaAsync(new LoginRequestDto("mfa@corp.test", "StrongPassword123!"));
        Assert.Equal(LoginOutcome.MfaRequired, step1.Outcome);
        Assert.Null(step1.Tokens);

        // 2. Wrong TOTP -> InvalidMfaCode
        var stepBad = await auth.LoginWithMfaAsync(new LoginRequestDto("mfa@corp.test", "StrongPassword123!", TotpCode: "000000"));
        Assert.Equal(LoginOutcome.InvalidMfaCode, stepBad.Outcome);

        // 3. Valid live RFC 6238 code -> Succeeded
        var validCode = TotpMfaService.ComputeCode(secret, DateTimeOffset.UtcNow);
        var stepOk = await auth.LoginWithMfaAsync(new LoginRequestDto("mfa@corp.test", "StrongPassword123!", TotpCode: validCode));
        Assert.Equal(LoginOutcome.Succeeded, stepOk.Outcome);
        Assert.NotNull(stepOk.Tokens);

        // 4. Single-use recovery code works once, rejected on replay
        var stepRecOk = await auth.LoginWithMfaAsync(new LoginRequestDto("mfa@corp.test", "StrongPassword123!", RecoveryCode: plainRecovery[0]));
        Assert.Equal(LoginOutcome.Succeeded, stepRecOk.Outcome);

        var stepRecReplay = await auth.LoginWithMfaAsync(new LoginRequestDto("mfa@corp.test", "StrongPassword123!", RecoveryCode: plainRecovery[0]));
        Assert.Equal(LoginOutcome.InvalidMfaCode, stepRecReplay.Outcome);
    }

    [Fact]
    public async Task ThreatGuard_HashChain_And_MembershipCache_EnforceIntrusionBlocksAndInvalidation()
    {
        await using var db = CreateDb(1);
        var now = DateTime.UtcNow;
        var company = new Company { CompanyId = 1, CompanyName = "Sec Corp", SettingsJson = "{}", Status = "Active", CreatedAt = now, UpdatedAt = now };
        var user = new User
        {
            UserId = 10, CompanyId = 1, Company = company, Email = "sec@corp.test",
            PasswordHash = "x", FirstName = "Sec", LastName = "User", FullName = "Sec User", Role = 5, IsActive = true, CreatedAt = now, UpdatedAt = now
        };
        var sid = Guid.NewGuid();
        db.Companies.Add(company);
        db.Users.Add(user);
        db.UserSessions.Add(new UserSession
        {
            SessionId = sid, UserId = 10, User = user, FamilyId = Guid.NewGuid(),
            TokenHash = new string('B', 64), CreatedAt = now, ExpiresAt = now.AddHours(1)
        });
        await db.SaveChangesAsync();

        // 1. ThreatGuard exploit signature detection & brute-force auto-block
        Assert.True(ThreatGuardService.ContainsExploitProbe("/api/tasks/../../.env", ""));
        Assert.True(ThreatGuardService.ContainsExploitProbe("/api/tasks", "?q=<script>alert(1)</script>"));
        Assert.False(ThreatGuardService.ContainsExploitProbe("/api/tasks", "?page=1&pageSize=20"));

        var threatGuard = new ThreatGuardService(BuildConfig(), new DummyHttpClientFactory());
        Assert.False(await threatGuard.RecordLoginFailureAndMaybeBlockAsync(db, "203.0.113.9", "ua", "/api/auth/login"));
        Assert.False(await threatGuard.RecordLoginFailureAndMaybeBlockAsync(db, "203.0.113.9", "ua", "/api/auth/login"));
        Assert.True(await threatGuard.RecordLoginFailureAndMaybeBlockAsync(db, "203.0.113.9", "ua", "/api/auth/login"));
        Assert.True(threatGuard.IsFastBlocked("203.0.113.9"));

        // Verify tamper-evident hash chain
        var verifyOk = await SecurityEventLogger.VerifyChainIntegrityAsync(db);
        Assert.True(verifyOk.IsValid);
        Assert.True(verifyOk.VerifiedCount >= 1);

        var firstEv = await db.SecurityEvents.OrderBy(e => e.SecurityEventId).FirstAsync();
        firstEv.ActionTaken = "TamperedAction";
        await db.SaveChangesAsync();

        var verifyTampered = await SecurityEventLogger.VerifyChainIntegrityAsync(db);
        Assert.False(verifyTampered.IsValid);
        Assert.Equal(firstEv.SecurityEventId, verifyTampered.BrokenAtEventId);

        // 2. Middleware reads revocation state from the shared database on each request.
        var mw = new TenantMembershipMiddleware(_ => Task.CompletedTask);
        DefaultHttpContext BuildAuthHttp() => new()
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("sub", "10"), new Claim("companyId", "1"), new Claim("sid", sid.ToString())
            ], "Test"))
        };

        var ctx1 = BuildAuthHttp();
        await mw.InvokeAsync(ctx1, db);
        Assert.Equal(StatusCodes.Status200OK, ctx1.Response.StatusCode);

        // Revocation takes effect on the next request without process-local invalidation.
        var sessionRow = await db.UserSessions.IgnoreQueryFilters().SingleAsync(s => s.SessionId == sid);
        sessionRow.RevokedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();

        var ctx2 = BuildAuthHttp();
        await mw.InvokeAsync(ctx2, db);
        Assert.Equal(StatusCodes.Status401Unauthorized, ctx2.Response.StatusCode);
    }

    private static byte[] BuildSampleDocx(string text)
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var entry = zip.CreateEntry("word/document.xml");
            using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
            writer.Write($"""<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body></w:document>""");
        }
        return ms.ToArray();
    }

    private static byte[] BuildSamplePptx(string text)
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var pres = zip.CreateEntry("ppt/presentation.xml");
            using (var w0 = new StreamWriter(pres.Open(), Encoding.UTF8))
                w0.Write("<p:presentation xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"/>");

            var slide = zip.CreateEntry("ppt/slides/slide1.xml");
            using var writer = new StreamWriter(slide.Open(), Encoding.UTF8);
            writer.Write($"""<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>""");
        }
        return ms.ToArray();
    }

    private static byte[] BuildSampleXlsx(string cellLabel, string numericVal)
    {
        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var wb = zip.CreateEntry("xl/workbook.xml");
            using (var w0 = new StreamWriter(wb.Open(), Encoding.UTF8))
                w0.Write("""<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Finance" sheetId="1"/></sheets></workbook>""");

            var sst = zip.CreateEntry("xl/sharedStrings.xml");
            using (var w1 = new StreamWriter(sst.Open(), Encoding.UTF8))
                w1.Write($"""<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>{cellLabel}</t></si></sst>""");

            var sheet = zip.CreateEntry("xl/worksheets/sheet1.xml");
            using var w2 = new StreamWriter(sheet.Open(), Encoding.UTF8);
            w2.Write($"""<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>{numericVal}</v></c></row></sheetData></worksheet>""");
        }
        return ms.ToArray();
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class DummyHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private sealed class RecordingHttpClientFactory : IHttpClientFactory
    {
        public string? LastClientName { get; private set; }
        public string ResponseBody { get; set; } = "{}";

        public HttpClient CreateClient(string name)
        {
            LastClientName = name;
            return new HttpClient(new StaticResponseHandler(() => ResponseBody));
        }
    }

    private sealed class StaticResponseHandler(Func<string> responseBody) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(responseBody(), Encoding.UTF8, "application/json")
            });
    }

    private sealed class FakeTaskService(bool allowAccess) : ITaskService
    {
        public Task<bool> CanAccessTaskAsync(int taskId, int requestedBy) => Task.FromResult(allowAccess);
        public Task<PagedResultDto<TaskResponseDto>> GetTasksAsync(int userId, int page, int pageSize) => throw new NotImplementedException();
        public Task<TaskResponseDto?> GetByIdAsync(int taskId, int requestedBy) => Task.FromResult<TaskResponseDto?>(allowAccess
            ? new TaskResponseDto(taskId, 10, "Launch", "Ship UI", "desc", 1, 1, 1, "PM", 1,
                DateOnly.FromDateTime(DateTime.UtcNow), DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5)),
                0, DateTime.UtcNow, DateTime.UtcNow, null, null, null)
            : null);
        public Task<TaskResponseDto> CreateAsync(CreateTaskDto dto, int createdBy) => throw new NotImplementedException();
        public Task<TaskResponseDto?> UpdateAsync(int taskId, CreateTaskDto dto, int updatedBy) => throw new NotImplementedException();
        public Task<bool> DeleteAsync(int taskId, int deletedBy) => throw new NotImplementedException();
        public Task<bool> SubmitProgressAsync(int taskId, SubmitProgressDto dto, int userId) => throw new NotImplementedException();
        public Task<object> GetProgressAsync(int taskId, int requestedBy) => throw new NotImplementedException();
    }
}
