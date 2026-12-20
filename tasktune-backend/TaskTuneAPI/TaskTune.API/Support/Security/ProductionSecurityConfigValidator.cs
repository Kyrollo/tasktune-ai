using System.Net;
using System.Text;

namespace TaskTune.API.Support.Security;

/// <summary>
/// Enforces fail-closed infrastructure security settings outside Development.
/// </summary>
public static class ProductionSecurityConfigValidator
{
    public static void Validate(IConfiguration configuration, IHostEnvironment environment)
    {
        if (environment.IsDevelopment())
            return;

        var redisConn = configuration["Redis:ConnectionString"];
        if (string.IsNullOrWhiteSpace(redisConn))
            throw new InvalidOperationException("Redis:ConnectionString is required outside Development.");

        var hasRedisPassword = redisConn
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Any(part =>
                part.StartsWith("password=", StringComparison.OrdinalIgnoreCase) &&
                part.Length > "password=".Length);

        if (!hasRedisPassword)
            throw new InvalidOperationException("Redis:ConnectionString must include a non-empty password=... outside Development.");

        var vectorProvider = configuration["VectorStore:Provider"]?.Trim();
        if (string.Equals(vectorProvider, "Qdrant", StringComparison.OrdinalIgnoreCase))
        {
            var qdrantKey = configuration["VectorStore:QdrantApiKey"]?.Trim();
            if (string.IsNullOrWhiteSpace(qdrantKey) || Encoding.UTF8.GetByteCount(qdrantKey) < 32)
            {
                throw new InvalidOperationException(
                    "VectorStore:QdrantApiKey must be configured with at least 32 UTF-8 bytes outside Development when VectorStore:Provider is Qdrant.");
            }
        }

        if (!configuration.GetValue<bool>("Security:AllowDirectTlsWithoutProxy"))
        {
            var proxies = configuration.GetSection("Security:TrustedProxies").Get<string[]>() ?? [];
            var hasValidProxy = proxies.Any(p => IPAddress.TryParse(p?.Trim(), out _));
            if (!hasValidProxy)
            {
                throw new InvalidOperationException(
                    "Security:TrustedProxies must configure at least one valid reverse-proxy IP outside Development.");
            }
        }

        if (environment.IsProduction() &&
            configuration.GetValue<bool>("Email:Smtp:AllowLoopbackPlaintextForTesting"))
        {
            throw new InvalidOperationException(
                "Email:Smtp:AllowLoopbackPlaintextForTesting cannot be enabled in Production.");
        }
    }
}
