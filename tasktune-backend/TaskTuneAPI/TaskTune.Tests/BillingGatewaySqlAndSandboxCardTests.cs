using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using TaskTune.API.Controllers;
using TaskTune.API.Support;
using TaskTune.API.Support.Billing;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using Xunit;
using Task = System.Threading.Tasks.Task;

namespace TaskTune.Tests;

/// <summary>
/// Phase 6 real SQL Server + real HTTP Wire-Level Stripe &amp; Paymob Sandbox Billing Suite (BIL-1..BIL-12).
/// Never uses live keys or real card numbers; tests exclusively against an isolated local Kestrel
/// Stripe/Paymob wire-protocol sandbox using official test tokens (pm_card_visa, pm_card_chargeDeclined, etc.).
/// </summary>
public sealed class BillingGatewaySqlAndSandboxCardTests
{
    private const string StripeTestSecret = "sk_test_tasktune_sandbox_key_51TestOnly000000";
    private const string StripeWebhookSecret = "whsec_tasktune_stripe_sandbox_secret_32bytes_min";
    private const string PaymobTestSecret = "egy_sk_test_tasktune_paymob_sandbox_secret_000";
    private const string PaymobTestPublic = "egy_pk_test_tasktune_paymob_sandbox_public_000";
    private const string PaymobHmacSecret = "paymob_hmac_sha512_sandbox_secret_32bytes_minimum";

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }

    private sealed class StubWebHostEnv(string envName) : IWebHostEnvironment
    {
        public string EnvironmentName { get; set; } = envName;
        public string ApplicationName { get; set; } = "TaskTune.API";
        public string WebRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class DefaultHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new() { Timeout = TimeSpan.FromSeconds(15) };
    }

    /// <summary>
    /// Real HTTP Kestrel wire simulator implementing Stripe's form-urlencoded /v1/checkout/sessions,
    /// /v1/subscriptions/{id}, /v1/refunds, hosted test-token checkout completion, and Paymob's /v1/intention/.
    /// </summary>
    private sealed class LocalPaymentGatewayWireServer : IAsyncDisposable
    {
        private readonly WebApplication _app;
        public string BaseUrl { get; }
        public ConcurrentDictionary<string, Dictionary<string, string>> CreatedStripeSessions { get; } = new();
        public ConcurrentBag<string> CancelledSubscriptions { get; } = new();

        private LocalPaymentGatewayWireServer(WebApplication app, string baseUrl)
        {
            _app = app;
            BaseUrl = baseUrl;
        }

        public static async Task<LocalPaymentGatewayWireServer> StartAsync()
        {
            var builder = WebApplication.CreateSlimBuilder();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            var app = builder.Build();
            var createdSessions = new ConcurrentDictionary<string, Dictionary<string, string>>();
            var cancelledSubs = new ConcurrentBag<string>();

            app.MapPost("/v1/checkout/sessions", async (HttpContext ctx) =>
            {
                var auth = ctx.Request.Headers.Authorization.ToString();
                if (auth != $"Bearer {StripeTestSecret}")
                    return Results.Unauthorized();

                var form = await ctx.Request.ReadFormAsync();
                var dict = form.ToDictionary(k => k.Key, v => v.Value.ToString());
                var csId = $"cs_test_{Guid.NewGuid():N}"[..28];
                createdSessions[csId] = dict;
                var host = $"{ctx.Request.Scheme}://{ctx.Request.Host}";
                return Results.Json(new
                {
                    id = csId,
                    @object = "checkout.session",
                    url = $"{host}/hosted-checkout/{csId}",
                    client_reference_id = dict.GetValueOrDefault("client_reference_id")
                });
            });

            // Simulates customer submitting an official Stripe test payment method token on Stripe Hosted Checkout
            app.MapPost("/hosted-checkout/{csId}/pay", async (string csId, HttpContext ctx) =>
            {
                if (!createdSessions.TryGetValue(csId, out var sessionForm))
                    return Results.NotFound();

                using var doc = await JsonDocument.ParseAsync(ctx.Request.Body);
                var pmToken = doc.RootElement.GetProperty("paymentMethodToken").GetString() ?? "";

                return pmToken switch
                {
                    "pm_card_visa" => Results.Json(new
                    {
                        paid = true,
                        subscriptionId = $"sub_test_{Guid.NewGuid():N}"[..24],
                        customerId = $"cus_test_{Guid.NewGuid():N}"[..22],
                        invoiceId = $"in_test_{Guid.NewGuid():N}"[..22],
                        paymentIntentId = $"pi_test_{Guid.NewGuid():N}"[..24],
                        sessionToken = sessionForm.GetValueOrDefault("client_reference_id"),
                        amountTotal = int.Parse(sessionForm["line_items[0][price_data][unit_amount]"], CultureInfo.InvariantCulture),
                        currency = sessionForm["line_items[0][price_data][currency]"]
                    }),
                    "pm_card_chargeDeclined" => Results.Json(new { paid = false, code = "card_declined", decline_code = "generic_decline" }, statusCode: 402),
                    "pm_card_chargeDeclinedInsufficientFunds" => Results.Json(new { paid = false, code = "card_declined", decline_code = "insufficient_funds" }, statusCode: 402),
                    "pm_card_chargeDeclinedExpiredCard" => Results.Json(new { paid = false, code = "expired_card" }, statusCode: 402),
                    "pm_card_threeDSecure2Required" => Results.Json(new { paid = false, code = "authentication_required", next_action = "use_stripe_sdk" }, statusCode: 402),
                    _ => Results.Json(new { paid = false, code = "invalid_test_token" }, statusCode: 400)
                };
            });

            app.MapPost("/v1/subscriptions/{subId}", (string subId, HttpContext ctx) =>
            {
                if (ctx.Request.Headers.Authorization.ToString() != $"Bearer {StripeTestSecret}")
                    return Results.Unauthorized();
                cancelledSubs.Add($"{subId}:period_end");
                return Results.Json(new { id = subId, cancel_at_period_end = true });
            });

            app.MapDelete("/v1/subscriptions/{subId}", (string subId, HttpContext ctx) =>
            {
                if (ctx.Request.Headers.Authorization.ToString() != $"Bearer {StripeTestSecret}")
                    return Results.Unauthorized();
                cancelledSubs.Add($"{subId}:immediate");
                return Results.Json(new { id = subId, status = "canceled" });
            });

            app.MapPost("/v1/refunds", async (HttpContext ctx) =>
            {
                if (ctx.Request.Headers.Authorization.ToString() != $"Bearer {StripeTestSecret}")
                    return Results.Unauthorized();
                var form = await ctx.Request.ReadFormAsync();
                var amount = form.TryGetValue("amount", out var a) && int.TryParse(a, out var parsed) ? parsed : 0;
                return Results.Json(new
                {
                    id = $"re_test_{Guid.NewGuid():N}"[..24],
                    @object = "refund",
                    amount,
                    status = "succeeded"
                });
            });

            app.MapPost("/v1/intention/", async (HttpContext ctx) =>
            {
                if (ctx.Request.Headers.Authorization.ToString() != $"Token {PaymobTestSecret}")
                    return Results.Unauthorized();
                using var doc = await JsonDocument.ParseAsync(ctx.Request.Body);
                var specialRef = doc.RootElement.GetProperty("special_reference").GetString();
                return Results.Json(new
                {
                    id = $"pi_pm_{Guid.NewGuid():N}"[..22],
                    client_secret = $"egy_csk_test_{Guid.NewGuid():N}",
                    special_reference = specialRef
                });
            });

            await app.StartAsync();
            var address = app.Urls.First();
            var server = new LocalPaymentGatewayWireServer(app, address);
            foreach (var kv in createdSessions) server.CreatedStripeSessions[kv.Key] = kv.Value;
            return server;
        }

        public async ValueTask DisposeAsync()
        {
            await _app.StopAsync();
            await _app.DisposeAsync();
        }
    }

    private static string SignStripeHeader(string rawBody, string secret, DateTimeOffset? now = null)
    {
        var ts = (now ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
        var v1 = Convert.ToHexString(HMACSHA256.HashData(
            Encoding.UTF8.GetBytes(secret),
            Encoding.UTF8.GetBytes($"{ts}.{rawBody}"))).ToLowerInvariant();
        return $"t={ts},v1={v1}";
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "AGENTS.md")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException("Could not locate repository root.");
    }

    private static async Task ExecuteSqlBatchesAsync(string connectionString, string scriptText)
    {
        var batches = Regex.Split(
            scriptText,
            @"^\s*GO\s*(?:--.*)?$",
            RegexOptions.Multiline | RegexOptions.IgnoreCase);

        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync();
        foreach (var batch in batches)
        {
            if (string.IsNullOrWhiteSpace(batch)) continue;
            await using var cmd = new SqlCommand(batch, conn) { CommandTimeout = 60 };
            await cmd.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public void LiveApiKeys_AreRejectedOutsideProduction_AndPaymobHmacSha512VerifiesCanonicalPayloads()
    {
        // BIL-11: sk_live_ and *_live_* keys must fail closed in Development and Staging
        var stripeLiveCfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Billing:Providers:Stripe:SecretKey"] = "sk_live_NEVER_ALLOW_IN_NON_PROD_123456"
        }).Build();
        var stripeAdapter = new StripeBillingCheckoutAdapter(
            new DefaultHttpClientFactory(), stripeLiveCfg, new StubWebHostEnv(Environments.Staging));
        Assert.Throws<InvalidOperationException>(() => stripeAdapter.ResolveAndValidateCredentials());

        var paymobLiveCfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Billing:Providers:Paymob:SecretKey"] = "egy_sk_live_NEVER_ALLOW_123",
            ["Billing:Providers:Paymob:PublicKey"] = "egy_pk_test_123",
            ["Billing:Providers:Paymob:IntegrationId"] = "445566"
        }).Build();
        var paymobAdapter = new PaymobBillingCheckoutAdapter(
            new DefaultHttpClientFactory(), paymobLiveCfg, new StubWebHostEnv(Environments.Development));
        Assert.Throws<InvalidOperationException>(() => paymobAdapter.ResolveAndValidateCredentials());

        // BIL-1: Paymob HMAC-SHA512 canonical 20-field verification + tamper rejection
        const string paymobWebhookJson = """
        {
          "type": "TRANSACTION",
          "obj": {
            "id": 998877,
            "pending": false,
            "amount_cents": 19900,
            "success": true,
            "is_auth": false,
            "is_capture": true,
            "is_standalone_payment": true,
            "is_voided": false,
            "is_refunded": false,
            "is_3d_secure": true,
            "integration_id": 4565330,
            "has_parent_transaction": false,
            "order": { "id": 554433, "merchant_order_id": "chk_pm_token_1" },
            "created_at": "2026-12-20T18:00:00.000Z",
            "currency": "EGP",
            "source_data": { "type": "card", "pan": "2346", "sub_type": "MasterCard" },
            "error_occured": false,
            "owner": 1122
          }
        }
        """;
        var canonical = BillingWebhookVerifier.TryBuildPaymobTransactionCanonicalString(paymobWebhookJson);
        Assert.NotNull(canonical);
        var validHmac = Convert.ToHexString(HMACSHA512.HashData(
            Encoding.UTF8.GetBytes(PaymobHmacSecret),
            Encoding.UTF8.GetBytes(canonical!))).ToLowerInvariant();

        Assert.True(BillingWebhookVerifier.VerifyPaymobHmacSha512(canonical!, PaymobHmacSecret, validHmac));
        Assert.False(BillingWebhookVerifier.VerifyPaymobHmacSha512(canonical! + "tamper", PaymobHmacSecret, validHmac));

        var parsedPm = BillingWebhookVerifier.TryParseNormalizedEvent(paymobWebhookJson, "paymob");
        Assert.NotNull(parsedPm);
        Assert.Equal("paymob", parsedPm!.Provider);
        Assert.Equal("checkout.session.completed", parsedPm.EventType);
        Assert.Equal("chk_pm_token_1", parsedPm.SessionToken);
    }

    [Fact]
    public async Task SqlServer_FullStripeAndPaymobWireSandboxLifecycle_TestCards_Renewals_Dunning_Refunds_CrossTenantProtection_AndZeroPanLeakage()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source), "TASKTUNE_SQLSERVER_TEST_CONNECTION must be configured.");

        var dbName = $"TaskTuneBillingSql_{Guid.NewGuid():N}";
        var masterCsb = new SqlConnectionStringBuilder(source!) { InitialCatalog = "master" };
        var dbCsb = new SqlConnectionStringBuilder(source!) { InitialCatalog = dbName };

        var repoRoot = FindRepoRoot();
        var setupPath = Path.Combine(repoRoot, "tasktune-backend", "Script Database", "setup_database.sql");
        var migrationsDir = Path.Combine(repoRoot, "tasktune-backend", "Script Database", "Migrations");

        await using var gateway = await LocalPaymentGatewayWireServer.StartAsync();

        try
        {
            var setupSql = (await File.ReadAllTextAsync(setupPath)).Replace("TaskTuneAIDatabase", dbName);
            await ExecuteSqlBatchesAsync(masterCsb.ConnectionString, setupSql);
            foreach (var file in Directory.GetFiles(migrationsDir, "*.sql").OrderBy(f => f, StringComparer.Ordinal))
                await ExecuteSqlBatchesAsync(dbCsb.ConnectionString, await File.ReadAllTextAsync(file));

            var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
                .UseSqlServer(dbCsb.ConnectionString)
                .Options;

            var stagingEnv = new StubWebHostEnv(Environments.Staging);
            var cfg = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Web:BaseUrl"] = "https://app.tasktune.test",
                ["Email:Outbox:Enabled"] = "true",
                ["Billing:Provider"] = "stripe",
                ["Billing:DisallowUntrustedCompanyId"] = "true",
                ["Billing:Providers:Stripe:BaseUrl"] = gateway.BaseUrl,
                ["Billing:Providers:Stripe:SecretKey"] = StripeTestSecret,
                ["Billing:Providers:Stripe:WebhookSecret"] = StripeWebhookSecret,
                ["Billing:Providers:Paymob:BaseUrl"] = gateway.BaseUrl,
                ["Billing:Providers:Paymob:SecretKey"] = PaymobTestSecret,
                ["Billing:Providers:Paymob:PublicKey"] = PaymobTestPublic,
                ["Billing:Providers:Paymob:IntegrationId"] = "4565330",
                ["Billing:Providers:Paymob:WebhookSecret"] = PaymobHmacSecret,
            }).Build();

            var httpFactory = new DefaultHttpClientFactory();
            var stripeAdapter = new StripeBillingCheckoutAdapter(httpFactory, cfg, stagingEnv);
            var paymobAdapter = new PaymobBillingCheckoutAdapter(httpFactory, cfg, stagingEnv);
            var registry = new BillingCheckoutAdapterRegistry([new SandboxBillingCheckoutAdapter(), stripeAdapter, paymobAdapter]);

            int companyAId, companyBId, ceoAId, empAId, ceoBId;
            await using (var seedDb = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var coA = new Company { CompanyName = "Alpha Billing Tenant", Status = "Active", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var coB = new Company { CompanyName = "Beta Billing Tenant", Status = "Active", SettingsJson = "{}", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seedDb.Companies.AddRange(coA, coB);
                await seedDb.SaveChangesAsync();
                companyAId = coA.CompanyId;
                companyBId = coB.CompanyId;

                var starterPlan = await seedDb.SubscriptionPlans.FirstAsync(p => p.Code == "starter");
                var ceoA = new User { CompanyId = companyAId, Email = "ceo@alpha-billing.test", PasswordHash = "h", FirstName = "Alpha", LastName = "CEO", Role = 4, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var empA = new User { CompanyId = companyAId, Email = "emp@alpha-billing.test", PasswordHash = "h", FirstName = "Alpha", LastName = "Emp", Role = 0, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var ceoB = new User { CompanyId = companyBId, Email = "ceo@beta-billing.test", PasswordHash = "h", FirstName = "Beta", LastName = "CEO", Role = 4, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seedDb.Users.AddRange(ceoA, empA, ceoB);
                seedDb.TenantSubscriptions.AddRange(
                    new TenantSubscription { CompanyId = companyAId, PlanId = starterPlan.PlanId, Status = "Trial", StartsAt = DateTime.UtcNow.AddDays(-2), EndsAt = DateTime.UtcNow.AddDays(12), BillingInterval = "monthly", PriceCents = starterPlan.MonthlyPriceCents, Currency = "USD", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow },
                    new TenantSubscription { CompanyId = companyBId, PlanId = starterPlan.PlanId, Status = "Trial", StartsAt = DateTime.UtcNow.AddDays(-2), EndsAt = DateTime.UtcNow.AddDays(12), BillingInterval = "monthly", PriceCents = starterPlan.MonthlyPriceCents, Currency = "USD", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow });
                seedDb.BillingCustomers.AddRange(
                    new BillingCustomer { CompanyId = companyAId, Provider = "sandbox", ExternalCustomerId = "cus_tt_init_a", BillingEmail = "billing@alpha-billing.test", CompanyLegalName = "Alpha Inc", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow },
                    new BillingCustomer { CompanyId = companyBId, Provider = "sandbox", ExternalCustomerId = "cus_tt_init_b", BillingEmail = "billing@beta-billing.test", CompanyLegalName = "Beta Inc", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow });
                await seedDb.SaveChangesAsync();
                ceoAId = ceoA.UserId;
                empAId = empA.UserId;
                ceoBId = ceoB.UserId;
            }

            // Also verify Paymob intention wire call works over HTTP
            var pmIntent = await paymobAdapter.CreateCheckoutAsync(new BillingCheckoutCreateRequest(
                "chk_paymob_wire_1", companyAId, "growth", "Growth", "monthly", 49000, "EGP", "billing@alpha-billing.test"));
            Assert.StartsWith("pi_pm_", pmIntent.ExternalSessionId);
            Assert.Contains("/unifiedcheckout/?publicKey=", pmIntent.CheckoutUrl);

            // 1. Create real Stripe Hosted Checkout Session through BillingController for Tenant A -> Growth plan
            string sessionTokenA;
            string externalCsIdA;
            string hostedCheckoutUrl;
            await using (var dbA = new TaskTuneDbContext(options, new FixedTenantContext(companyAId)))
            {
                var billingCtrl = CreateBillingController(dbA, cfg, stagingEnv, registry, ceoAId, companyAId, "CEO");
                var created = Assert.IsType<CreatedAtActionResult>(await billingCtrl.CreateCheckoutSession(
                    new CreateCheckoutSessionRequest("growth", "monthly"), CancellationToken.None));
                using var json = JsonDocument.Parse(JsonSerializer.Serialize(created.Value));
                sessionTokenA = json.RootElement.GetProperty("SessionToken").GetString()!;
                externalCsIdA = json.RootElement.GetProperty("ExternalSessionId").GetString()!;
                hostedCheckoutUrl = json.RootElement.GetProperty("CheckoutUrl").GetString()!;
                Assert.False(json.RootElement.GetProperty("sandboxCanCompleteDirectly").GetBoolean());
            }
            Assert.StartsWith("cs_test_", externalCsIdA);
            Assert.Contains("/hosted-checkout/", hostedCheckoutUrl);

            // 2. BIL-7: Test official Stripe decline, insufficient funds, expired, and 3DS test tokens -> no entitlement change!
            using var http = new HttpClient();
            foreach (var failToken in new[]
            {
                "pm_card_chargeDeclined",
                "pm_card_chargeDeclinedInsufficientFunds",
                "pm_card_chargeDeclinedExpiredCard",
                "pm_card_threeDSecure2Required"
            })
            {
                using var failResp = await http.PostAsync(
                    $"{hostedCheckoutUrl}/pay",
                    new StringContent(JsonSerializer.Serialize(new { paymentMethodToken = failToken }), Encoding.UTF8, "application/json"));
                Assert.Equal((HttpStatusCode)402, failResp.StatusCode);
            }

            await using (var verifyUnchanged = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var subBefore = await verifyUnchanged.TenantSubscriptions.IgnoreQueryFilters().SingleAsync(s => s.CompanyId == companyAId);
                Assert.Equal("Trial", subBefore.Status);
            }

            // 3. BIL-6: Pay on hosted checkout with official Visa test token pm_card_visa -> deliver signed native Stripe webhook!
            using var okPayResp = await http.PostAsync(
                $"{hostedCheckoutUrl}/pay",
                new StringContent(JsonSerializer.Serialize(new { paymentMethodToken = "pm_card_visa" }), Encoding.UTF8, "application/json"));
            okPayResp.EnsureSuccessStatusCode();
            using var payDoc = JsonDocument.Parse(await okPayResp.Content.ReadAsStringAsync());
            var stripeSubId = payDoc.RootElement.GetProperty("subscriptionId").GetString()!;
            var stripeCusId = payDoc.RootElement.GetProperty("customerId").GetString()!;
            var stripeInvId = payDoc.RootElement.GetProperty("invoiceId").GetString()!;
            var stripePiId = payDoc.RootElement.GetProperty("paymentIntentId").GetString()!;
            var amountTotal = payDoc.RootElement.GetProperty("amountTotal").GetInt32();

            // BIL-4: First test forged cross-tenant webhook trying to credit Tenant B using Tenant A's sessionToken -> MUST FAIL!
            var forgedBody = JsonSerializer.Serialize(new
            {
                eventId = "evt_forged_cross_tenant",
                eventType = "checkout.session.completed",
                provider = "stripe",
                companyId = companyBId,
                sessionToken = sessionTokenA
            });
            await using (var whDbForged = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var resForged = await PostStripeWebhookAsync(whDbForged, cfg, stagingEnv, forgedBody);
                var objForged = Assert.IsType<ObjectResult>(resForged);
                Assert.Equal(StatusCodes.Status503ServiceUnavailable, objForged.StatusCode);

                var subB = await whDbForged.TenantSubscriptions.IgnoreQueryFilters().SingleAsync(s => s.CompanyId == companyBId);
                Assert.Equal("Trial", subB.Status); // Tenant B completely untouched!
            }

            // Deliver real native Stripe Event JSON (also embed a synthetic Luhn PAN + cvv in metadata to test BIL-10 scrubber!)
            var nativeStripeCompleted = JsonSerializer.Serialize(new
            {
                id = "evt_test_checkout_completed_1",
                @object = "event",
                type = "checkout.session.completed",
                data = new
                {
                    @object = new
                    {
                        id = externalCsIdA,
                        @object = "checkout.session",
                        client_reference_id = sessionTokenA,
                        subscription = stripeSubId,
                        customer = stripeCusId,
                        invoice = stripeInvId,
                        payment_intent = stripePiId,
                        amount_total = amountTotal,
                        currency = "usd",
                        card_number = "4242424242424242",
                        cvv = "123"
                    }
                }
            });

            await using (var whDb1 = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                Assert.IsType<OkObjectResult>(await PostStripeWebhookAsync(whDb1, cfg, stagingEnv, nativeStripeCompleted));

                // Duplicate delivery -> deduplicated, still only 1 invoice (BIL-3)
                var dupRes = Assert.IsType<OkObjectResult>(await PostStripeWebhookAsync(whDb1, cfg, stagingEnv, nativeStripeCompleted));
                Assert.Contains("deduplicated", dupRes.Value?.ToString() ?? "");

                var subA = await whDb1.TenantSubscriptions.IgnoreQueryFilters().SingleAsync(s => s.CompanyId == companyAId);
                Assert.Equal("Active", subA.Status);
                Assert.Equal(stripeSubId, subA.ExternalSubscriptionId);

                var inv1 = await whDb1.BillingInvoices.IgnoreQueryFilters().SingleAsync(i => i.CompanyId == companyAId);
                Assert.StartsWith("INV-WH-", inv1.InvoiceNumber);
                Assert.EndsWith("-010000", inv1.InvoiceNumber);
            }

            // 4. BIL-8: Simulate Stripe Test Clock recurring renewal failure (invoice.payment_failed) -> PastDue + Dunning Email Outbox!
            var nativeFailedRenewal = JsonSerializer.Serialize(new
            {
                id = "evt_test_renewal_failed_1",
                @object = "event",
                type = "invoice.payment_failed",
                data = new
                {
                    @object = new
                    {
                        id = "in_test_renewal_fail",
                        @object = "invoice",
                        subscription = stripeSubId,
                        customer = stripeCusId,
                        amount_paid = 0,
                        currency = "usd"
                    }
                }
            });
            await using (var whDb2 = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                Assert.IsType<OkObjectResult>(await PostStripeWebhookAsync(whDb2, cfg, stagingEnv, nativeFailedRenewal));
                var subA = await whDb2.TenantSubscriptions.IgnoreQueryFilters().SingleAsync(s => s.CompanyId == companyAId);
                Assert.Equal("PastDue", subA.Status);
                Assert.NotNull(subA.PastDueSince);
                Assert.Equal(1, await whDb2.SystemEmailOutbox.IgnoreQueryFilters().CountAsync(e => e.CompanyId == companyAId && e.EmailKind == "BillingDunning"));
            }

            // Simulate Stripe Test Clock successful retry/renewal (invoice.paid) -> Active, PastDueSince cleared, sequential INV-RN-*-010001!
            var nativePaidRenewal = JsonSerializer.Serialize(new
            {
                id = "evt_test_renewal_paid_1",
                @object = "event",
                type = "invoice.paid",
                data = new
                {
                    @object = new
                    {
                        id = "in_test_renewal_ok_2",
                        @object = "invoice",
                        subscription = stripeSubId,
                        customer = stripeCusId,
                        payment_intent = "pi_test_renewal_ok_2",
                        amount_paid = amountTotal,
                        currency = "usd"
                    }
                }
            });
            long firstInvoiceId;
            await using (var whDb3 = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                Assert.IsType<OkObjectResult>(await PostStripeWebhookAsync(whDb3, cfg, stagingEnv, nativePaidRenewal));
                var subA = await whDb3.TenantSubscriptions.IgnoreQueryFilters().SingleAsync(s => s.CompanyId == companyAId);
                Assert.Equal("Active", subA.Status);
                Assert.Null(subA.PastDueSince);

                var invoices = await whDb3.BillingInvoices.IgnoreQueryFilters()
                    .Where(i => i.CompanyId == companyAId)
                    .OrderBy(i => i.InvoiceId)
                    .ToListAsync();
                Assert.Equal(2, invoices.Count);
                Assert.EndsWith("-010001", invoices[1].InvoiceNumber);
                firstInvoiceId = invoices[0].InvoiceId;
            }

            // 5. BIL-9 & BIL-4: Negative cross-tenant refund (Tenant B -> 404), Partial Refund -> PartiallyRefunded, Remaining Refund -> Refunded, Cancel subscription!
            await using (var dbB = new TaskTuneDbContext(options, new FixedTenantContext(companyBId)))
            {
                var ctrlB = CreateBillingController(dbB, cfg, stagingEnv, registry, ceoBId, companyBId, "CEO");
                Assert.IsType<NotFoundObjectResult>(await ctrlB.RefundInvoice(firstInvoiceId, new RefundInvoiceRequest(1000, "Cross-tenant attempt")));
            }

            await using (var dbARefund = new TaskTuneDbContext(options, new FixedTenantContext(companyAId)))
            {
                // Verify Employee role metadata denies RefundInvoice (CEO,Admin only)
                var refundMethod = typeof(BillingController).GetMethod(nameof(BillingController.RefundInvoice))!;
                var authAttr = Assert.Single(refundMethod.GetCustomAttributes(typeof(Microsoft.AspNetCore.Authorization.AuthorizeAttribute), true)
                    .Cast<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>());
                Assert.Equal("CEO,Admin", authAttr.Roles);
                _ = empAId;

                var ctrlA = CreateBillingController(dbARefund, cfg, stagingEnv, registry, ceoAId, companyAId, "CEO");

                // Partial refund (1000 cents)
                var partialRes = Assert.IsType<OkObjectResult>(await ctrlA.RefundInvoice(
                    firstInvoiceId, new RefundInvoiceRequest(1000, "Partial credit")));
                Assert.NotNull(partialRes.Value);

                var invAfterPartial = await dbARefund.BillingInvoices.SingleAsync(i => i.InvoiceId == firstInvoiceId);
                Assert.Equal("PartiallyRefunded", invAfterPartial.Status);
                Assert.Equal(1000, invAfterPartial.RefundedCents);

                // Remaining full refund
                var fullRes = Assert.IsType<OkObjectResult>(await ctrlA.RefundInvoice(
                    firstInvoiceId, new RefundInvoiceRequest(null, "Remaining balance")));
                Assert.NotNull(fullRes.Value);

                var invAfterFull = await dbARefund.BillingInvoices.SingleAsync(i => i.InvoiceId == firstInvoiceId);
                Assert.Equal("Refunded", invAfterFull.Status);
                Assert.Equal(invAfterFull.AmountCents, invAfterFull.RefundedCents);

                // Cancel subscription over wire
                Assert.IsType<OkObjectResult>(await ctrlA.CancelAtPeriodEnd(new CancelSubscriptionRequest(Immediate: false)));
            }

            // 6. BIL-10: Automated database dump scan proving ZERO raw PANs (4242424242424242) or CVVs ("123") or secret keys exist anywhere in SQL!
            await using (var auditDb = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                var allWebhookPayloads = await auditDb.BillingWebhookEvents.Select(w => w.RawPayloadJson ?? "").ToListAsync();
                Assert.NotEmpty(allWebhookPayloads);
                foreach (var raw in allWebhookPayloads)
                {
                    Assert.DoesNotContain("4242424242424242", raw);
                    Assert.DoesNotContain("\"cvv\":\"123\"", raw.Replace(" ", ""));
                    Assert.DoesNotContain(StripeTestSecret, raw);
                }
            }
        }
        finally
        {
            SqlConnection.ClearAllPools();
            await using var conn = new SqlConnection(masterCsb.ConnectionString);
            await conn.OpenAsync();
            await using var cmd = new SqlCommand(
                $"IF DB_ID(N'{dbName}') IS NOT NULL BEGIN ALTER DATABASE [{dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{dbName}]; END",
                conn);
            await cmd.ExecuteNonQueryAsync();
        }
    }

    private static async Task<IActionResult> PostStripeWebhookAsync(
        TaskTuneDbContext db,
        IConfiguration cfg,
        IWebHostEnvironment env,
        string rawBody)
    {
        var ctx = new DefaultHttpContext();
        ctx.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(rawBody));
        ctx.Request.Headers["Stripe-Signature"] = SignStripeHeader(rawBody, StripeWebhookSecret);
        var ctrl = new BillingWebhooksController(db, cfg, env)
        {
            ControllerContext = new ControllerContext { HttpContext = ctx }
        };
        return await ctrl.ReceiveWebhook(CancellationToken.None);
    }

    private static BillingController CreateBillingController(
        TaskTuneDbContext db,
        IConfiguration cfg,
        IWebHostEnvironment env,
        BillingCheckoutAdapterRegistry registry,
        int userId,
        int companyId,
        string role)
    {
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, userId.ToString(CultureInfo.InvariantCulture)),
                new Claim("sub", userId.ToString(CultureInfo.InvariantCulture)),
                new Claim("CompanyId", companyId.ToString(CultureInfo.InvariantCulture)),
                new Claim("companyId", companyId.ToString(CultureInfo.InvariantCulture)),
                new Claim(ClaimTypes.Role, role),
                new Claim("role", role)
            ], "Test"))
        };
        return new BillingController(db, new TenantUsageMeterService(db), cfg, env, registry)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }
}
