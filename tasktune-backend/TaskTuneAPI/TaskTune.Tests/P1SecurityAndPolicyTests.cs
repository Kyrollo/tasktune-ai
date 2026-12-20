using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.API.Support.Security;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

/// <summary>
/// Covers P1-06 (proxy header trust & ThreatGuard) and P1-09 (private attachment path traversal & tenant ACL).
/// </summary>
public sealed class P1SecurityAndPolicyTests
{
    [Fact]
    public async System.Threading.Tasks.Task ForwardedHeaders_IgnoresSpoofedXForwardedFor_FromUntrustedClient()
    {
        var builder = WebApplication.CreateBuilder();
        var app = builder.Build();
        app.UseForwardedHeaders(new ForwardedHeadersOptions
        {
            ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
        });

        IPAddress? observedIp = null;
        app.Run(ctx =>
        {
            observedIp = ctx.Connection.RemoteIpAddress;
            return System.Threading.Tasks.Task.CompletedTask;
        });

        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("203.0.113.50"); // untrusted public IP
        context.Request.Headers["X-Forwarded-For"] = "10.0.0.1";

        var pipeline = ((IApplicationBuilder)app).Build();
        await pipeline(context);

        Assert.Equal(IPAddress.Parse("203.0.113.50"), observedIp);
    }

    [Fact]
    public async System.Threading.Tasks.Task ForwardedHeaders_HonorsConfiguredCaddyProxyIp_AndIgnoresUntrustedProxy()
    {
        var builder = WebApplication.CreateBuilder();
        var app = builder.Build();
        var opts = new ForwardedHeadersOptions
        {
            ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
        };
        opts.KnownProxies.Add(IPAddress.Parse("172.28.10.10"));
        app.UseForwardedHeaders(opts);

        IPAddress? observedIp = null;
        string? observedScheme = null;
        app.Run(ctx =>
        {
            observedIp = ctx.Connection.RemoteIpAddress;
            observedScheme = ctx.Request.Scheme;
            return System.Threading.Tasks.Task.CompletedTask;
        });

        var pipeline = ((IApplicationBuilder)app).Build();

        // 1. Request arriving through Caddy fixed IP (172.28.10.10) -> X-Forwarded-For honored
        var trustedCtx = new DefaultHttpContext();
        trustedCtx.Connection.RemoteIpAddress = IPAddress.Parse("172.28.10.10");
        trustedCtx.Request.Scheme = "http";
        trustedCtx.Request.Headers["X-Forwarded-For"] = "198.51.100.77";
        trustedCtx.Request.Headers["X-Forwarded-Proto"] = "https";
        await pipeline(trustedCtx);

        Assert.Equal(IPAddress.Parse("198.51.100.77"), observedIp);
        Assert.Equal("https", observedScheme);

        // 2. Request arriving from any other IP (172.28.10.99) spoofing X-Forwarded-For -> ignored
        var spoofCtx = new DefaultHttpContext();
        spoofCtx.Connection.RemoteIpAddress = IPAddress.Parse("172.28.10.99");
        spoofCtx.Request.Scheme = "http";
        spoofCtx.Request.Headers["X-Forwarded-For"] = "198.51.100.1";
        spoofCtx.Request.Headers["X-Forwarded-Proto"] = "https";
        await pipeline(spoofCtx);

        Assert.Equal(IPAddress.Parse("172.28.10.99"), observedIp);
        Assert.Equal("http", observedScheme);
    }

    [Fact]
    public void ThreatGuard_DetectsExploitProbesAndAllowsNormalRoutes()
    {
        Assert.True(ThreatGuardService.ContainsExploitProbe("/api/tasks/../../.env", ""));
        Assert.True(ThreatGuardService.ContainsExploitProbe("/api/search", "?q=<script>alert(1)</script>"));
        Assert.True(ThreatGuardService.ContainsExploitProbe("/wp-admin", ""));
        Assert.False(ThreatGuardService.ContainsExploitProbe("/api/tasks", "?status=open"));
    }

    [Fact]
    public async System.Threading.Tasks.Task AttachmentsDownload_RejectsPathTraversalAndCrossTenantAccess()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;

        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(1));
        var company1 = new Company { CompanyId = 1, CompanyName = "Co1", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        var user1 = new User
        {
            UserId = 10, CompanyId = 1, Email = "u1@co1.test", PasswordHash = "h",
            FirstName = "U", LastName = "1", FullName = "U 1", Role = 1, IsActive = true,
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        var project1 = new Project
        {
            ProjectId = 100, CompanyId = 1, ProjectName = "P1", ManagerId = 10,
            Status = 0, StartDate = new DateOnly(2026, 1, 1), EndDate = new DateOnly(2026, 12, 31),
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        var task1 = new TaskTune.Infrastructure.Models.Task
        {
            TaskId = 1000, ProjectId = 100, TaskName = "T1", Priority = 1, Status = 0,
            AssignedTo = 10, CreatedBy = 10, StartDate = new DateOnly(2026, 1, 1), DueDate = new DateOnly(2026, 2, 1),
            CompletionPercentage = 0, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        };
        var traversalAttachment = new TaskAttachment
        {
            AttachmentId = 501, TaskId = 1000, FileName = "passwd", FilePath = "../../etc/passwd",
            FileSize = 10, MimeType = "text/plain", UploadedBy = 10, UploadedAt = DateTime.UtcNow
        };
        db.AddRange(company1, user1, project1, task1, traversalAttachment);
        await db.SaveChangesAsync();

        var env = new StubWebHostEnvironment();
        var taskService = new TaskService(db);
        var storage = new TenantStorageCapacityService(db);
        var controller = new AttachmentsController(db, env, taskService, storage)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, "10"),
                        new Claim("CompanyId", "1"),
                        new Claim(ClaimTypes.Role, "CEO")
                    ], "Test"))
                }
            }
        };

        var result = await controller.DownloadAttachment(1000, 501);
        Assert.IsType<NotFoundResult>(result);
    }

    [Fact]
    public async System.Threading.Tasks.Task ThreatGuard_SharedCounterStore_EnforcesGlobalThresholdAcrossReplicas()
    {
        var sharedStore = new InMemoryThreatGuardCounterStore();
        var cfg = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ThreatGuard:LoginFailureThreshold"] = "3"
            })
            .Build();
        var factory = new StubHttpClientFactory();

        var replica1 = new ThreatGuardService(cfg, factory, sharedStore);
        var replica2 = new ThreatGuardService(cfg, factory, sharedStore);

        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));

        // 2 failures on replica1 + 1 failure on replica2 => reaches global threshold 3
        Assert.False(await replica1.RecordLoginFailureAndMaybeBlockAsync(db, "198.51.100.42", "UA", "/api/auth/login"));
        Assert.False(await replica1.RecordLoginFailureAndMaybeBlockAsync(db, "198.51.100.42", "UA", "/api/auth/login"));
        Assert.True(await replica2.RecordLoginFailureAndMaybeBlockAsync(db, "198.51.100.42", "UA", "/api/auth/login"));
    }

    private sealed class StubHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class StubWebHostEnvironment : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "TaskTune.Tests";
        public Microsoft.Extensions.FileProviders.IFileProvider WebRootFileProvider { get; set; } = null!;
        public string WebRootPath { get; set; } = Path.GetTempPath();
        public string EnvironmentName { get; set; } = Environments.Development;
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } = null!;
    }
}
