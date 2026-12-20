using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Support.Billing;

public sealed record BillingCheckoutCreateRequest(
    string SessionToken,
    int CompanyId,
    string PlanCode,
    string PlanName,
    string BillingInterval,
    int AmountCents,
    string Currency,
    string? CustomerEmail,
    string? ExistingExternalCustomerId = null,
    string? SuccessUrl = null,
    string? CancelUrl = null);

public sealed record BillingCheckoutIntent(string ExternalSessionId, string CheckoutUrl);

public sealed record BillingRefundGatewayRequest(
    string ExternalPaymentId,
    int? AmountCents,
    string Currency,
    string? Reason,
    string IdempotencyKey);

public sealed record BillingRefundGatewayResult(
    string ExternalRefundId,
    int AmountCents,
    string Status);

/// <summary>Provider-independent checkout, subscription cancellation, and refund behavior.</summary>
public interface IBillingCheckoutAdapter
{
    string ProviderCode { get; }
    bool SupportsDirectCompletion { get; }
    BillingCheckoutIntent CreateCheckout(string sessionToken);

    Task<BillingCheckoutIntent> CreateCheckoutAsync(
        BillingCheckoutCreateRequest request,
        CancellationToken cancellationToken = default) =>
        System.Threading.Tasks.Task.FromResult(CreateCheckout(request.SessionToken));

    System.Threading.Tasks.Task CancelSubscriptionAsync(
        string externalSubscriptionId,
        bool immediate,
        CancellationToken cancellationToken = default) =>
        System.Threading.Tasks.Task.CompletedTask;

    Task<BillingRefundGatewayResult> RefundPaymentAsync(
        BillingRefundGatewayRequest request,
        CancellationToken cancellationToken = default) =>
        System.Threading.Tasks.Task.FromResult(new BillingRefundGatewayResult(
            $"re_sandbox_{Guid.NewGuid():N}"[..26],
            request.AmountCents ?? 0,
            "Succeeded"));
}

/// <summary>Local sandbox adapter gated strictly to Development (or explicit Staging opt-in).</summary>
public sealed class SandboxBillingCheckoutAdapter : IBillingCheckoutAdapter
{
    public string ProviderCode => "sandbox";
    public bool SupportsDirectCompletion => true;

    public BillingCheckoutIntent CreateCheckout(string sessionToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sessionToken);
        return new BillingCheckoutIntent(
            $"sandbox_sess_{Guid.NewGuid():N}"[..32],
            $"/admin/billing?checkoutSession={Uri.EscapeDataString(sessionToken)}");
    }
}

/// <summary>
/// Production Stripe Hosted Checkout, Subscription &amp; Refund REST adapter (SAQ-A: zero raw card/CVV touches TaskTune).
/// Rejects sk_live_ / rk_live_ keys outside Production (BIL-11).
/// </summary>
public sealed class StripeBillingCheckoutAdapter(
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    IHostEnvironment environment) : IBillingCheckoutAdapter
{
    public const string HttpClientName = "StripeBillingClient";
    public string ProviderCode => "stripe";
    public bool SupportsDirectCompletion => false;

    public BillingCheckoutIntent CreateCheckout(string sessionToken) =>
        throw new InvalidOperationException("Use CreateCheckoutAsync for Stripe hosted checkout sessions.");

    public async Task<BillingCheckoutIntent> CreateCheckoutAsync(
        BillingCheckoutCreateRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(request.SessionToken);
        var (baseUrl, secretKey) = ResolveAndValidateCredentials();

        var webOrigin = (configuration["Web:BaseUrl"] ?? "https://app.tasktune.ai").Trim().TrimEnd('/');
        var successUrl = request.SuccessUrl ?? $"{webOrigin}/admin/billing?checkout=success&sessionToken={Uri.EscapeDataString(request.SessionToken)}";
        var cancelUrl = request.CancelUrl ?? $"{webOrigin}/admin/billing?checkout=cancelled&sessionToken={Uri.EscapeDataString(request.SessionToken)}";
        var recurringInterval = string.Equals(request.BillingInterval, "annual", StringComparison.OrdinalIgnoreCase)
            ? "year"
            : "month";

        var form = new List<KeyValuePair<string, string>>
        {
            new("mode", "subscription"),
            new("client_reference_id", request.SessionToken),
            new("success_url", successUrl),
            new("cancel_url", cancelUrl),
            new("metadata[session_token]", request.SessionToken),
            new("metadata[plan_code]", request.PlanCode),
            new("subscription_data[metadata][session_token]", request.SessionToken),
            new("line_items[0][quantity]", "1"),
            new("line_items[0][price_data][currency]", request.Currency.Trim().ToLowerInvariant()),
            new("line_items[0][price_data][unit_amount]", request.AmountCents.ToString(CultureInfo.InvariantCulture)),
            new("line_items[0][price_data][recurring][interval]", recurringInterval),
            new("line_items[0][price_data][product_data][name]", $"TaskTune AI — {request.PlanName}"),
        };

        if (!string.IsNullOrWhiteSpace(request.ExistingExternalCustomerId) &&
            request.ExistingExternalCustomerId.StartsWith("cus_", StringComparison.Ordinal) &&
            !request.ExistingExternalCustomerId.StartsWith("cus_tt_", StringComparison.Ordinal))
        {
            form.Add(new("customer", request.ExistingExternalCustomerId));
        }
        else if (!string.IsNullOrWhiteSpace(request.CustomerEmail))
        {
            form.Add(new("customer_email", request.CustomerEmail.Trim()));
        }

        using var httpReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/v1/checkout/sessions")
        {
            Content = new FormUrlEncodedContent(form)
        };
        httpReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secretKey);
        httpReq.Headers.TryAddWithoutValidation("Idempotency-Key", $"tt-chk-{request.SessionToken}");

        var client = httpClientFactory.CreateClient(HttpClientName);
        using var resp = await client.SendAsync(httpReq, cancellationToken);
        var raw = await resp.Content.ReadAsStringAsync(cancellationToken);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Stripe checkout session creation failed with HTTP {(int)resp.StatusCode}.");
        }

        using var doc = JsonDocument.Parse(raw);
        var id = doc.RootElement.TryGetProperty("id", out var idEl) ? idEl.GetString() : null;
        var url = doc.RootElement.TryGetProperty("url", out var urlEl) ? urlEl.GetString() : null;
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(url))
            throw new InvalidOperationException("Stripe response did not include checkout session 'id' and 'url'.");

        return new BillingCheckoutIntent(id, url);
    }

    public async System.Threading.Tasks.Task CancelSubscriptionAsync(
        string externalSubscriptionId,
        bool immediate,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(externalSubscriptionId))
            return;

        var (baseUrl, secretKey) = ResolveAndValidateCredentials();
        var endpoint = $"{baseUrl}/v1/subscriptions/{Uri.EscapeDataString(externalSubscriptionId)}";
        using var httpReq = immediate
            ? new HttpRequestMessage(HttpMethod.Delete, endpoint)
            : new HttpRequestMessage(HttpMethod.Post, endpoint)
            {
                Content = new FormUrlEncodedContent([new KeyValuePair<string, string>("cancel_at_period_end", "true")])
            };

        httpReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secretKey);
        var client = httpClientFactory.CreateClient(HttpClientName);
        using var resp = await client.SendAsync(httpReq, cancellationToken);
        resp.EnsureSuccessStatusCode();
    }

    public async Task<BillingRefundGatewayResult> RefundPaymentAsync(
        BillingRefundGatewayRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(request.ExternalPaymentId);
        var (baseUrl, secretKey) = ResolveAndValidateCredentials();

        var targetField = request.ExternalPaymentId.StartsWith("ch_", StringComparison.Ordinal)
            ? "charge"
            : "payment_intent";

        var form = new List<KeyValuePair<string, string>>
        {
            new(targetField, request.ExternalPaymentId)
        };
        if (request.AmountCents.HasValue && request.AmountCents.Value > 0)
            form.Add(new("amount", request.AmountCents.Value.ToString(CultureInfo.InvariantCulture)));
        if (!string.IsNullOrWhiteSpace(request.Reason))
            form.Add(new("metadata[reason]", request.Reason.Trim()));

        using var httpReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/v1/refunds")
        {
            Content = new FormUrlEncodedContent(form)
        };
        httpReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secretKey);
        httpReq.Headers.TryAddWithoutValidation("Idempotency-Key", request.IdempotencyKey);

        var client = httpClientFactory.CreateClient(HttpClientName);
        using var resp = await client.SendAsync(httpReq, cancellationToken);
        var raw = await resp.Content.ReadAsStringAsync(cancellationToken);
        if (!resp.IsSuccessStatusCode)
            throw new InvalidOperationException($"Stripe refund failed with HTTP {(int)resp.StatusCode}.");

        using var doc = JsonDocument.Parse(raw);
        var id = doc.RootElement.TryGetProperty("id", out var idEl) ? idEl.GetString() : null;
        var amount = doc.RootElement.TryGetProperty("amount", out var amtEl) && amtEl.TryGetInt32(out var parsedAmt)
            ? parsedAmt
            : (request.AmountCents ?? 0);
        var status = doc.RootElement.TryGetProperty("status", out var stEl) ? stEl.GetString() : "succeeded";
        if (string.IsNullOrWhiteSpace(id))
            throw new InvalidOperationException("Stripe refund response did not include an id.");

        return new BillingRefundGatewayResult(
            id,
            amount,
            string.Equals(status, "succeeded", StringComparison.OrdinalIgnoreCase) ? "Succeeded" : (status ?? "Pending"));
    }

    public (string BaseUrl, string SecretKey) ResolveAndValidateCredentials()
    {
        var secretKey = (configuration["Billing:Providers:Stripe:SecretKey"] ?? configuration["Billing:Stripe:SecretKey"] ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(secretKey))
            throw new InvalidOperationException("Billing:Providers:Stripe:SecretKey is not configured.");

        if (!environment.IsProduction() &&
            (secretKey.StartsWith("sk_live_", StringComparison.OrdinalIgnoreCase) ||
             secretKey.StartsWith("rk_live_", StringComparison.OrdinalIgnoreCase)))
        {
            throw new InvalidOperationException("Live Stripe API keys (sk_live_ / rk_live_) are strictly forbidden outside Production.");
        }

        var baseUrl = (configuration["Billing:Providers:Stripe:BaseUrl"] ?? "https://api.stripe.com").Trim().TrimEnd('/');
        return (baseUrl, secretKey);
    }
}

/// <summary>
/// Production Paymob Unified Checkout (Intention API /v1/intention/) &amp; Refund adapter for Egypt/MENA merchants.
/// Rejects _live_ keys outside Production (BIL-11).
/// </summary>
public sealed class PaymobBillingCheckoutAdapter(
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    IHostEnvironment environment) : IBillingCheckoutAdapter
{
    public const string HttpClientName = "PaymobBillingClient";
    public string ProviderCode => "paymob";
    public bool SupportsDirectCompletion => false;

    public BillingCheckoutIntent CreateCheckout(string sessionToken) =>
        throw new InvalidOperationException("Use CreateCheckoutAsync for Paymob Unified Checkout intentions.");

    public async Task<BillingCheckoutIntent> CreateCheckoutAsync(
        BillingCheckoutCreateRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(request.SessionToken);
        var (baseUrl, secretKey, publicKey, integrationId) = ResolveAndValidateCredentials();
        var webOrigin = (configuration["Web:BaseUrl"] ?? "https://app.tasktune.ai").Trim().TrimEnd('/');
        var redirectionUrl = request.SuccessUrl ?? $"{webOrigin}/admin/billing?checkout=success&sessionToken={Uri.EscapeDataString(request.SessionToken)}";

        var payload = new
        {
            amount = request.AmountCents,
            currency = request.Currency.Trim().ToUpperInvariant(),
            payment_methods = new[] { integrationId },
            special_reference = request.SessionToken,
            redirection_url = redirectionUrl,
            items = new[]
            {
                new
                {
                    name = $"TaskTune AI — {request.PlanName} ({request.BillingInterval})",
                    amount = request.AmountCents,
                    description = request.PlanCode,
                    quantity = 1
                }
            },
            billing_data = new
            {
                email = string.IsNullOrWhiteSpace(request.CustomerEmail) ? "billing@tasktune.invalid" : request.CustomerEmail.Trim(),
                first_name = "TaskTune",
                last_name = "Subscriber",
                phone_number = "+201000000000"
            },
            extras = new
            {
                session_token = request.SessionToken,
                plan_code = request.PlanCode,
                billing_interval = request.BillingInterval
            }
        };

        using var httpReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/v1/intention/")
        {
            Content = JsonContent.Create(payload)
        };
        httpReq.Headers.TryAddWithoutValidation("Authorization", $"Token {secretKey}");

        var client = httpClientFactory.CreateClient(HttpClientName);
        using var resp = await client.SendAsync(httpReq, cancellationToken);
        var raw = await resp.Content.ReadAsStringAsync(cancellationToken);
        if (!resp.IsSuccessStatusCode)
            throw new InvalidOperationException($"Paymob intention creation failed with HTTP {(int)resp.StatusCode}.");

        using var doc = JsonDocument.Parse(raw);
        var id = doc.RootElement.TryGetProperty("id", out var idEl) ? idEl.GetString() : null;
        var clientSecret = doc.RootElement.TryGetProperty("client_secret", out var csEl) ? csEl.GetString() : null;
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(clientSecret))
            throw new InvalidOperationException("Paymob intention response did not include 'id' and 'client_secret'.");

        var checkoutUrl = $"{baseUrl}/unifiedcheckout/?publicKey={Uri.EscapeDataString(publicKey)}&clientSecret={Uri.EscapeDataString(clientSecret)}";
        return new BillingCheckoutIntent(id, checkoutUrl);
    }

    public async Task<BillingRefundGatewayResult> RefundPaymentAsync(
        BillingRefundGatewayRequest request,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(request.ExternalPaymentId);
        var (baseUrl, secretKey, _, _) = ResolveAndValidateCredentials();

        using var httpReq = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/api/acceptance/void_refund/refund")
        {
            Content = JsonContent.Create(new
            {
                transaction_id = request.ExternalPaymentId,
                amount_cents = request.AmountCents ?? 0
            })
        };
        httpReq.Headers.TryAddWithoutValidation("Authorization", $"Token {secretKey}");

        var client = httpClientFactory.CreateClient(HttpClientName);
        using var resp = await client.SendAsync(httpReq, cancellationToken);
        var raw = await resp.Content.ReadAsStringAsync(cancellationToken);
        if (!resp.IsSuccessStatusCode)
            throw new InvalidOperationException($"Paymob refund failed with HTTP {(int)resp.StatusCode}.");

        using var doc = JsonDocument.Parse(raw);
        var id = doc.RootElement.TryGetProperty("id", out var idEl)
            ? (idEl.ValueKind == JsonValueKind.Number ? idEl.GetInt64().ToString(CultureInfo.InvariantCulture) : idEl.GetString())
            : null;
        if (string.IsNullOrWhiteSpace(id))
            throw new InvalidOperationException("Paymob refund response did not include an id.");

        return new BillingRefundGatewayResult(id, request.AmountCents ?? 0, "Succeeded");
    }

    public (string BaseUrl, string SecretKey, string PublicKey, int IntegrationId) ResolveAndValidateCredentials()
    {
        var secretKey = (configuration["Billing:Providers:Paymob:SecretKey"] ?? string.Empty).Trim();
        var publicKey = (configuration["Billing:Providers:Paymob:PublicKey"] ?? string.Empty).Trim();
        var integrationId = configuration.GetValue<int?>("Billing:Providers:Paymob:IntegrationId") ?? 0;

        if (string.IsNullOrWhiteSpace(secretKey) || string.IsNullOrWhiteSpace(publicKey) || integrationId <= 0)
            throw new InvalidOperationException("Paymob SecretKey, PublicKey, and IntegrationId must be configured.");

        if (!environment.IsProduction() &&
            (secretKey.Contains("_live_", StringComparison.OrdinalIgnoreCase) ||
             publicKey.Contains("_live_", StringComparison.OrdinalIgnoreCase)))
        {
            throw new InvalidOperationException("Live Paymob API keys (*_live_*) are strictly forbidden outside Production.");
        }

        var baseUrl = (configuration["Billing:Providers:Paymob:BaseUrl"] ?? "https://accept.paymob.com").Trim().TrimEnd('/');
        return (baseUrl, secretKey, publicKey, integrationId);
    }
}

public sealed class BillingCheckoutAdapterRegistry
{
    private readonly IReadOnlyDictionary<string, IBillingCheckoutAdapter> _adapters;

    public BillingCheckoutAdapterRegistry(IEnumerable<IBillingCheckoutAdapter> adapters)
    {
        var registered = adapters.ToArray();
        if (registered.Length == 0)
            throw new ArgumentException("At least one billing checkout adapter must be registered.", nameof(adapters));

        _adapters = registered.ToDictionary(a => a.ProviderCode, StringComparer.OrdinalIgnoreCase);
    }

    public IBillingCheckoutAdapter Resolve(string providerCode)
    {
        if (string.IsNullOrWhiteSpace(providerCode) || !_adapters.TryGetValue(providerCode.Trim(), out var adapter))
            throw new NotSupportedException($"Billing checkout provider '{providerCode}' is not configured.");
        return adapter;
    }
}

public static class BillingInvoiceNumberGenerator
{
    private static long _inMemorySeq = 10000;

    public static async Task<string> NextAsync(
        TaskTuneDbContext db,
        string prefix,
        DateTime nowUtc,
        CancellationToken cancellationToken = default)
    {
        long seq;
        if (db.Database.IsRelational())
        {
            var values = await db.Database
                .SqlQueryRaw<long>("SELECT NEXT VALUE FOR dbo.BillingInvoiceNumberSeq AS [Value]")
                .ToListAsync(cancellationToken);
            seq = values.Single();
        }
        else
        {
            seq = Interlocked.Increment(ref _inMemorySeq);
        }

        return $"{prefix}-{nowUtc:yyyyMMdd}-{seq:D6}";
    }
}

public static class BillingPayloadSanitizer
{
    private static readonly Regex PanSequenceRegex = new(@"\b(?:\d[ -]*?){13,19}\b", RegexOptions.Compiled);
    private static readonly Regex SensitiveJsonFieldRegex = new(
        "(\"(?:card_number|pan|cvv|cvc|security_code)\"\\s*:\\s*\")([^\"]+)(\")",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);

    public static string ScrubSensitivePaymentFields(string rawJson)
    {
        if (string.IsNullOrEmpty(rawJson))
            return string.Empty;

        var scrubbed = SensitiveJsonFieldRegex.Replace(rawJson, "$1[REDACTED]$3");
        scrubbed = PanSequenceRegex.Replace(scrubbed, match =>
        {
            var digits = new string(match.Value.Where(char.IsDigit).ToArray());
            return digits.Length is >= 13 and <= 19 && PassesLuhn(digits)
                ? "[REDACTED-PAN]"
                : match.Value;
        });
        return scrubbed;
    }

    public static bool PassesLuhn(ReadOnlySpan<char> digits)
    {
        var sum = 0;
        var alt = false;
        for (var i = digits.Length - 1; i >= 0; i--)
        {
            var n = digits[i] - '0';
            if (n is < 0 or > 9) return false;
            if (alt)
            {
                n *= 2;
                if (n > 9) n -= 9;
            }
            sum += n;
            alt = !alt;
        }
        return sum > 0 && sum % 10 == 0;
    }
}
