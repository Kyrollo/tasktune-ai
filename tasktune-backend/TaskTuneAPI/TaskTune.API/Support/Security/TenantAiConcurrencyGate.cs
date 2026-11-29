using System.Collections.Concurrent;

namespace TaskTune.API.Support.Security;

/// <summary>
/// Per-tenant async bulkhead limiting concurrent outbound AI calls so a single tenant's
/// traffic spike cannot starve other tenants' API/agent threads under 5,000+ user load.
/// </summary>
public sealed class TenantAiConcurrencyGate
{
    private const int DefaultMaxConcurrentPerTenant = 12;
    private readonly ConcurrentDictionary<int, SemaphoreSlim> _semaphores = new();

    public async Task<IDisposable?> TryAcquireAsync(
        int companyId,
        TimeSpan waitTimeout,
        CancellationToken cancellationToken = default)
    {
        var sem = _semaphores.GetOrAdd(companyId, _ => new SemaphoreSlim(DefaultMaxConcurrentPerTenant, DefaultMaxConcurrentPerTenant));
        var acquired = await sem.WaitAsync(waitTimeout, cancellationToken);
        return acquired ? new ReleaseHandle(sem) : null;
    }

    private sealed class ReleaseHandle(SemaphoreSlim semaphore) : IDisposable
    {
        private int _released;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
                semaphore.Release();
        }
    }
}
