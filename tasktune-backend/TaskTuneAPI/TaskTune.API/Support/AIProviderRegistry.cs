using System.Net;
using System.Net.Sockets;

namespace TaskTune.API.Support;

public sealed record AIProviderDescriptor(
    string Provider,
    string Label,
    string? DefaultBaseUrl,
    bool RequiresBaseUrl,
    bool AllowsOptionalBaseUrl,
    bool SupportsEmbeddings,
    string AuthStyle,
    string ApiKeyPlaceholder);

public static class AIProviderRegistry
{
    private static readonly IReadOnlyList<AIProviderDescriptor> BuiltInProviders =
    [
        new("groq", "Groq Cloud", "https://api.groq.com/openai/v1", false, false, false, "Bearer", "gsk_..."),
        new("openai", "OpenAI", "https://api.openai.com/v1", false, false, true, "Bearer", "sk-..."),
        new("anthropic", "Anthropic (Claude)", "https://api.anthropic.com/v1", false, false, false, "AnthropicHeader", "sk-ant-..."),
        new("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", false, false, true, "Gemini", "AIza..."),
        new("mistral", "Mistral AI", "https://api.mistral.ai/v1", false, false, true, "Bearer", "mistral-..."),
        new("openrouter", "OpenRouter (Any Model)", "https://openrouter.ai/api/v1", false, false, true, "Bearer", "sk-or-..."),
        new("together", "Together AI", "https://api.together.xyz/v1", false, false, true, "Bearer", "tok_..."),
        new("deepseek", "DeepSeek", "https://api.deepseek.com/v1", false, false, false, "Bearer", "sk-..."),
        new("azure_openai", "Azure OpenAI", null, true, false, true, "AzureApiKey", "Azure OpenAI Key"),
        new("ollama", "Ollama (OpenAI-Compatible)", "http://localhost:11434/v1", false, true, true, "Bearer", "ollama (or API key)"),
        new("custom", "Custom OpenAI-Compatible Provider", null, true, false, true, "Bearer", "Provider API key"),
    ];

    private static readonly Dictionary<string, AIProviderDescriptor> ByKey =
        BuiltInProviders.ToDictionary(p => p.Provider, StringComparer.OrdinalIgnoreCase);

    public static IReadOnlyList<AIProviderDescriptor> All => BuiltInProviders;

    public static bool IsAllowedProvider(string? provider) =>
        !string.IsNullOrWhiteSpace(provider) && ByKey.ContainsKey(provider.Trim());

    public static AIProviderDescriptor Get(string? provider) =>
        !string.IsNullOrWhiteSpace(provider) && ByKey.TryGetValue(provider.Trim(), out var desc)
            ? desc
            : ByKey["groq"];

    public static async Task<(bool Valid, string? NormalizedBaseUrl, string? Error)> ValidateAndNormalizeBaseUrlAsync(
        string? provider,
        string? rawBaseUrl,
        bool isDevelopment,
        IConfiguration? configuration = null,
        CancellationToken cancellationToken = default)
    {
        var desc = Get(provider);
        var trimmed = rawBaseUrl?.Trim();

        if (string.IsNullOrWhiteSpace(trimmed))
        {
            if (desc.RequiresBaseUrl)
                return (false, null, $"{desc.Label} requires a Provider Base URL (e.g., https://your-endpoint/v1).");
            return (true, desc.DefaultBaseUrl, null);
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
            return (false, null, $"Invalid Provider Base URL '{trimmed}'.");

        if (!string.IsNullOrWhiteSpace(uri.UserInfo))
            return (false, null, "Provider Base URL cannot contain embedded credentials.");

        var normalizedScheme = uri.Scheme.ToLowerInvariant();
        if (desc.Provider == "ollama")
        {
            var allowLocalOllama = isDevelopment || (configuration?.GetValue<bool>("AI:AllowLocalOllama") ?? false);
            if (normalizedScheme is not ("https" or "http"))
                return (false, null, "Ollama base URL must use http or https.");
            if (normalizedScheme == "http" && !allowLocalOllama)
                return (false, null, "Plain HTTP Ollama URLs are disabled in production; use HTTPS or set AI:AllowLocalOllama=true.");
            if (!allowLocalOllama && IsLocalOrPrivateHostName(uri.Host))
                return (false, null, "Localhost Ollama host is disabled unless AI:AllowLocalOllama=true.");
            return (true, NormalizeBasePath(uri), null);
        }

        if (normalizedScheme != "https")
            return (false, null, "Custom Provider Base URL must use HTTPS.");

        if (IsLocalOrPrivateHostName(uri.Host))
            return (false, null, "Provider Base URL cannot target localhost or link-local metadata endpoints.");

        if (IPAddress.TryParse(uri.Host, out var literalIp))
        {
            if (IsDisallowedIp(literalIp))
                return (false, null, "Provider Base URL cannot target private or reserved IP ranges.");
            return (true, NormalizeBasePath(uri), null);
        }

        try
        {
            var addresses = await Dns.GetHostAddressesAsync(uri.Host, cancellationToken);
            if (addresses.Any(IsDisallowedIp))
                return (false, null, "Provider Base URL resolves to a blocked private or internal network address.");
        }
        catch (SocketException)
        {
            // Host may not resolve in isolated offline test environments; literal IP and hostname rules still ran.
        }

        return (true, NormalizeBasePath(uri), null);
    }

    private static string NormalizeBasePath(Uri uri)
    {
        var builder = new UriBuilder(uri)
        {
            Query = string.Empty,
            Fragment = string.Empty
        };
        return builder.Uri.ToString().TrimEnd('/');
    }

    private static bool IsLocalOrPrivateHostName(string host)
    {
        var h = host.Trim().ToLowerInvariant();
        return h is "localhost" or "127.0.0.1" or "::1" or "0.0.0.0" or "host.docker.internal" or "metadata.google.internal"
               || h.EndsWith(".local", StringComparison.Ordinal)
               || h.EndsWith(".internal", StringComparison.Ordinal);
    }

    public static bool IsDisallowedIp(IPAddress ip)
    {
        if (IPAddress.IsLoopback(ip))
            return true;

        if (ip.IsIPv4MappedToIPv6)
            ip = ip.MapToIPv4();

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            if (b[0] == 0) return true; // 0.0.0.0/8
            if (b[0] == 10) return true; // 10.0.0.0/8
            if (b[0] == 127) return true; // 127.0.0.0/8
            if (b[0] == 169 && b[1] == 254) return true; // 169.254.0.0/16 link-local / cloud metadata
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true; // 172.16.0.0/12
            if (b[0] == 192 && b[1] == 168) return true; // 192.168.0.0/16
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true; // RFC6598 CGNAT
            if (b[0] == 192 && b[1] == 0) return true; // protocol assignments and documentation ranges
            if (b[0] == 192 && b[1] == 88 && b[2] == 99) return true; // deprecated 6to4 relay anycast
            if (b[0] == 198 && (b[1] == 18 || b[1] == 19)) return true; // benchmarking
            if (b[0] == 198 && b[1] == 51 && b[2] == 100) return true; // documentation
            if (b[0] == 203 && b[1] == 0 && b[2] == 113) return true; // documentation
            if (b[0] >= 224) return true; // multicast, reserved and limited broadcast
        }
        else if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast || IPAddress.IPv6Loopback.Equals(ip))
                return true;
            var firstByte = ip.GetAddressBytes()[0];
            if ((firstByte & 0xFE) == 0xFC) // fc00::/7 Unique local address
                return true;
            if (firstByte < 0x20 || firstByte > 0x3F) return true; // only global unicast 2000::/3 is routable here
            var b = ip.GetAddressBytes();
            if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0D && b[3] == 0xB8) return true; // documentation
            if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] == 0x00) return true; // Teredo transition tunnel
            if (b[0] == 0x20 && b[1] == 0x02) return true; // 6to4 can tunnel to embedded IPv4 destinations
        }

        return false;
    }
}
