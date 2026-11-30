using System.Net;
using System.Net.Sockets;

namespace TaskTune.API.Support;

/// <summary>
/// Creates a direct HTTP handler for provider model discovery. Every connection
/// validates DNS results and dials the selected address directly, preventing a
/// second DNS lookup from turning a public hostname into an internal target.
/// </summary>
public static class AIProviderHttpHandlerFactory
{
    public const string HttpClientName = "AIProviderEgress";

    public static SocketsHttpHandler Create(
        IConfiguration configuration,
        Func<string, CancellationToken, Task<IPAddress[]>>? resolver = null)
    {
        resolver ??= Dns.GetHostAddressesAsync;
        var handler = new SocketsHttpHandler
        {
            UseProxy = false,
            UseCookies = false,
            AllowAutoRedirect = false,
            ConnectTimeout = TimeSpan.FromSeconds(5),
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            ConnectCallback = (context, cancellationToken) => ConnectToProviderAsync(
                context.DnsEndPoint.Host,
                context.DnsEndPoint.Port,
                configuration,
                resolver,
                cancellationToken: cancellationToken)
        };
        return handler;
    }

    public static async ValueTask<Stream> ConnectToProviderAsync(
        string host,
        int port,
        IConfiguration configuration,
        Func<string, CancellationToken, Task<IPAddress[]>> resolver,
        Func<IPAddress, int, CancellationToken, ValueTask<Stream>>? connector = null,
        CancellationToken cancellationToken = default)
    {
        var normalizedHost = host.TrimEnd('.').ToLowerInvariant();
        IPAddress[] addresses;
        if (IPAddress.TryParse(normalizedHost, out var literal))
            addresses = [literal];
        else
            addresses = await resolver(normalizedHost, cancellationToken);

        ValidateResolvedAddresses(normalizedHost, addresses, configuration);
        connector ??= ConnectSocketAsync;

        Exception? lastError = null;
        foreach (var address in addresses)
        {
            try
            {
                return await connector(address, port, cancellationToken);
            }
            catch (Exception ex) when (ex is SocketException or OperationCanceledException)
            {
                if (ex is OperationCanceledException)
                    throw;
                lastError = ex;
            }
        }

        throw new HttpRequestException("Could not connect to the validated provider address set.", lastError);
    }

    private static async ValueTask<Stream> ConnectSocketAsync(IPAddress address, int port, CancellationToken cancellationToken)
    {
        var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
        try
        {
            await socket.ConnectAsync(new IPEndPoint(address, port), cancellationToken);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    public static void ValidateResolvedAddresses(string host, IReadOnlyCollection<IPAddress> addresses, IConfiguration configuration)
    {
        if (addresses.Count == 0)
            throw new HttpRequestException("Provider hostname returned no addresses.");

        var normalizedHost = host.Trim().TrimEnd('.').ToLowerInvariant();
        var allowedPrivate = ParsePrivateDestinations(configuration["AI:AllowedPrivateProviderDestinations"]);
        foreach (var address in addresses)
        {
            var normalizedAddress = address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address;
            var addressText = normalizedAddress.ToString();
            var explicitlyAllowed = allowedPrivate.TryGetValue(normalizedHost, out var permitted) && permitted.Contains(addressText);
            if (AIProviderRegistry.IsDisallowedIp(normalizedAddress) && !explicitlyAllowed)
                throw new HttpRequestException("Provider connection blocked because DNS resolved to a private or reserved destination.");
        }
    }

    private static Dictionary<string, HashSet<string>> ParsePrivateDestinations(string? raw)
    {
        var result = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in (raw ?? string.Empty).Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var separator = entry.IndexOf('=');
            if (separator <= 0 || separator == entry.Length - 1)
                continue;

            var host = entry[..separator].Trim().TrimEnd('.');
            var addresses = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var item in entry[(separator + 1)..].Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (IPAddress.TryParse(item, out var address))
                    addresses.Add((address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address).ToString());
            }

            if (host.Length > 0 && addresses.Count > 0)
                result[host] = addresses;
        }
        return result;
    }
}
