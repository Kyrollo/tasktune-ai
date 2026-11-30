using System.Security.Cryptography;
using System.Reflection;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class BillingWebhookVerificationTests
{
    private const string TestSecret = "whsec_test_secret_with_sufficient_entropy_123456";

    [Fact]
    public void ReceiveWebhook_EnforcesBoundedRequestBody()
    {
        var method = typeof(BillingWebhooksController).GetMethod(nameof(BillingWebhooksController.ReceiveWebhook));
        var attribute = method?.GetCustomAttribute<RequestSizeLimitAttribute>();
        var limit = attribute as IRequestSizeLimitMetadata;

        Assert.NotNull(limit);
        Assert.InRange(limit!.MaxRequestBodySize!.Value, 1, 256 * 1024);
    }

    [Fact]
    public void SandboxSignature_ValidatesMatchingAndRejectsTamperedBody()
    {
        const string body = "{\"eventId\":\"evt_1\",\"eventType\":\"checkout.session.completed\"}";
        var sig = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(TestSecret), Encoding.UTF8.GetBytes(body)));

        Assert.True(BillingWebhookVerifier.VerifySandboxSignature(body, TestSecret, sig));
        Assert.True(BillingWebhookVerifier.VerifySandboxSignature(body, TestSecret, $"sha256={sig}"));
        Assert.False(BillingWebhookVerifier.VerifySandboxSignature(body + " ", TestSecret, sig));
        Assert.False(BillingWebhookVerifier.VerifySandboxSignature(body, TestSecret, "not-hex"));
    }

    [Fact]
    public void StripeSignature_ValidatesTimestampedHmacAndRejectsExpiredReplay()
    {
        const string body = "{\"eventId\":\"evt_stripe_1\",\"eventType\":\"invoice.payment_failed\"}";
        var now = new DateTimeOffset(2026, 11, 30, 12, 0, 0, TimeSpan.Zero);
        var ts = now.ToUnixTimeSeconds();
        var v1 = Convert.ToHexString(HMACSHA256.HashData(
            Encoding.UTF8.GetBytes(TestSecret),
            Encoding.UTF8.GetBytes($"{ts}.{body}"))).ToLowerInvariant();

        var validHeader = $"t={ts},v1={v1}";
        Assert.True(BillingWebhookVerifier.VerifyStripeSignature(body, TestSecret, validHeader, now.AddSeconds(60)));
        Assert.False(BillingWebhookVerifier.VerifyStripeSignature(body, TestSecret, validHeader, now.AddSeconds(600)));
        Assert.False(BillingWebhookVerifier.VerifyStripeSignature(body + "x", TestSecret, validHeader, now));
    }

    [Fact]
    public async System.Threading.Tasks.Task ReceiveWebhook_DeduplicatesReplayAndTransitionsPaymentFailedToPastDue()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;

        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var company = new Company { CompanyName = "Billing Test Co", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        db.Companies.Add(company);
        await db.SaveChangesAsync();

        var plan = new SubscriptionPlan
        {
            Code = "growth", Name = "Growth", MaxUsers = 50,
            MaxStorageBytes = 1024 * 1024 * 1024, MonthlyPriceCents = 4900, AnnualPriceCents = 49000,
            Currency = "USD", IsActive = true, CreatedAt = DateTime.UtcNow
        };
        db.SubscriptionPlans.Add(plan);
        await db.SaveChangesAsync();

        db.TenantSubscriptions.Add(new TenantSubscription
        {
            CompanyId = company.CompanyId, PlanId = plan.PlanId, Status = "Active",
            StartsAt = DateTime.UtcNow.AddDays(-10), EndsAt = DateTime.UtcNow.AddDays(20),
            BillingInterval = "monthly", PriceCents = 4900, Currency = "USD",
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Billing:WebhookSecret"] = TestSecret })
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Billing:Provider"] = "stripe" })
            .Build();

        var payload = $"{{\"eventId\":\"evt_fail_1\",\"eventType\":\"invoice.payment_failed\",\"provider\":\"stripe\",\"companyId\":{company.CompanyId}}}";
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var v1 = Convert.ToHexString(HMACSHA256.HashData(
            Encoding.UTF8.GetBytes(TestSecret),
            Encoding.UTF8.GetBytes($"{ts}.{payload}"))).ToLowerInvariant();

        var controller = new BillingWebhooksController(db, config, new FakeHostEnvironment())
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext()
            }
        };
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(payload));
        controller.HttpContext.Request.Headers["Stripe-Signature"] = $"t={ts},v1={v1}";

        var first = await controller.ReceiveWebhook(CancellationToken.None);
        Assert.IsType<OkObjectResult>(first);

        var sub = await db.TenantSubscriptions.IgnoreQueryFilters().SingleAsync(s => s.CompanyId == company.CompanyId);
        Assert.Equal("PastDue", sub.Status);

        // Replay same eventId -> deduplicated
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(payload));
        var second = await controller.ReceiveWebhook(CancellationToken.None);
        var okSecond = Assert.IsType<OkObjectResult>(second);
        Assert.Contains("deduplicated", okSecond.Value?.ToString() ?? string.Empty);
    }

    [Fact]
    public async System.Threading.Tasks.Task ReceiveWebhook_RetriesPreviouslyFailedEventAfterItsPrerequisiteIsFixed()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var company = new Company { CompanyName = "Retry Billing Co", Status = "Active", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        db.Companies.Add(company);
        var plan = new SubscriptionPlan
        {
            Code = "growth", Name = "Growth", MaxUsers = 50,
            MaxStorageBytes = 1024 * 1024 * 1024, MonthlyPriceCents = 4900, AnnualPriceCents = 49000,
            Currency = "USD", IsActive = true, CreatedAt = DateTime.UtcNow
        };
        db.SubscriptionPlans.Add(plan);
        await db.SaveChangesAsync();

        const string eventId = "evt_retry_1";
        var failedBody = System.Text.Json.JsonSerializer.Serialize(
            new BillingWebhookPayload(eventId, "checkout.session.completed", "sandbox", company.CompanyId, "not-created-yet"));
        var failedResponse = await SendSandboxWebhook(db, failedBody);
        Assert.IsType<ObjectResult>(failedResponse);
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, Assert.IsType<ObjectResult>(failedResponse).StatusCode);
        Assert.Equal("Failed", (await db.BillingWebhookEvents.SingleAsync()).Status);

        db.BillingCheckoutSessions.Add(new BillingCheckoutSession
        {
            CompanyId = company.CompanyId,
            RequestedByUserId = 1,
            PlanId = plan.PlanId,
            BillingInterval = "monthly",
            Provider = "sandbox",
            SessionToken = "created-after-failure",
            ExternalSessionId = "sandbox_sess_retry",
            Status = "Pending",
            AmountCents = 4900,
            Currency = "USD",
            CheckoutUrl = "/admin/billing?checkoutSession=created-after-failure",
            CreatedAt = DateTime.UtcNow,
            ExpiresAt = DateTime.UtcNow.AddHours(2)
        });
        await db.SaveChangesAsync();

        var correctedBody = System.Text.Json.JsonSerializer.Serialize(
            new BillingWebhookPayload(eventId, "checkout.session.completed", "sandbox", company.CompanyId, "created-after-failure"));
        var retriedResponse = await SendSandboxWebhook(db, correctedBody);

        Assert.IsType<OkObjectResult>(retriedResponse);
        Assert.Equal("Processed", (await db.BillingWebhookEvents.SingleAsync()).Status);
        Assert.Single(await db.BillingInvoices.IgnoreQueryFilters().ToListAsync());
    }

    [Fact]
    public async System.Threading.Tasks.Task ReceiveWebhook_RejectsEventFromProviderDifferentThanConfiguredProvider()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Billing:Provider"] = "stripe",
                ["Billing:WebhookSecret"] = TestSecret
            })
            .Build();
        var body = System.Text.Json.JsonSerializer.Serialize(
            new BillingWebhookPayload("evt_wrong_provider", "invoice.payment_failed", "sandbox", 123));
        var signature = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(TestSecret), Encoding.UTF8.GetBytes(body)));
        var controller = new BillingWebhooksController(db, config, new FakeHostEnvironment())
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        controller.HttpContext.Request.Headers["X-TaskTune-Webhook-Signature"] = signature;

        var result = Assert.IsType<ObjectResult>(await controller.ReceiveWebhook(CancellationToken.None));

        Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        Assert.Empty(await db.BillingWebhookEvents.ToListAsync());
    }

    [Fact]
    public async System.Threading.Tasks.Task ReceiveWebhook_RejectsSandboxEventsInProductionEvenWhenConfigured()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Billing:Provider"] = "sandbox",
                ["Billing:WebhookSecret"] = TestSecret
            })
            .Build();
        var body = System.Text.Json.JsonSerializer.Serialize(
            new BillingWebhookPayload("evt_sandbox_production", "invoice.payment_failed", "sandbox", 123));
        var signature = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(TestSecret), Encoding.UTF8.GetBytes(body)));
        var controller = new BillingWebhooksController(db, config, new FakeHostEnvironment { EnvironmentName = "Production" })
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        controller.HttpContext.Request.Headers["X-TaskTune-Webhook-Signature"] = signature;

        var result = Assert.IsType<ObjectResult>(await controller.ReceiveWebhook(CancellationToken.None));

        Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        Assert.Empty(await db.BillingWebhookEvents.ToListAsync());
    }

    private static async Task<IActionResult> SendSandboxWebhook(TaskTuneDbContext db, string body)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Billing:WebhookSecret"] = TestSecret })
            .Build();
        var signature = Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(TestSecret), Encoding.UTF8.GetBytes(body)));
        var controller = new BillingWebhooksController(db, config, new FakeHostEnvironment())
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext()
            }
        };
        controller.HttpContext.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        controller.HttpContext.Request.Headers["X-TaskTune-Webhook-Signature"] = signature;
        return await controller.ReceiveWebhook(CancellationToken.None);
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class FakeHostEnvironment : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "TaskTune.API";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = string.Empty;
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
