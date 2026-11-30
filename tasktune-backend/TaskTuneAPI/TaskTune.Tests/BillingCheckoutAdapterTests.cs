using TaskTune.API.Support.Billing;
using Xunit;

namespace TaskTune.Tests;

public sealed class BillingCheckoutAdapterTests
{
    [Fact]
    public void SandboxAdapter_ReturnsLocalCheckoutIntentAndProviderNeutralContract()
    {
        var registry = new BillingCheckoutAdapterRegistry([new SandboxBillingCheckoutAdapter()]);
        var adapter = registry.Resolve("sandbox");
        var checkout = adapter.CreateCheckout("checkout-token");

        Assert.Equal("sandbox", adapter.ProviderCode);
        Assert.True(adapter.SupportsDirectCompletion);
        Assert.StartsWith("sandbox_sess_", checkout.ExternalSessionId);
        Assert.Equal("/admin/billing?checkoutSession=checkout-token", checkout.CheckoutUrl);
    }

    [Fact]
    public void Registry_RejectsUnconfiguredProcessorInsteadOfCreatingFakeCheckout()
    {
        var registry = new BillingCheckoutAdapterRegistry([new SandboxBillingCheckoutAdapter()]);

        Assert.Throws<NotSupportedException>(() => registry.Resolve("stripe"));
    }
}
