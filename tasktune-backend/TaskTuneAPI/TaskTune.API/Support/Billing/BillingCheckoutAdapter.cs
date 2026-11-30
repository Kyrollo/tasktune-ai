namespace TaskTune.API.Support.Billing;

/// <summary>Provider-independent checkout behavior consumed by billing workflows.</summary>
public interface IBillingCheckoutAdapter
{
    string ProviderCode { get; }
    bool SupportsDirectCompletion { get; }
    BillingCheckoutIntent CreateCheckout(string sessionToken);
}

public sealed record BillingCheckoutIntent(string ExternalSessionId, string CheckoutUrl);

/// <summary>Only an explicit sandbox adapter is enabled until a processor is selected and integrated.</summary>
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
