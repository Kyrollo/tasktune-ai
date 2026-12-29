using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls(Environment.GetEnvironmentVariable("GATEWAY_LISTEN_URL") ?? "http://127.0.0.1:5000");

var app = builder.Build();

const int ReplayWindowSeconds = 300;
const int MaxBodyBytes = 256 * 1024;
var cpythonBaseUrl = (Environment.GetEnvironmentVariable("CPYTHON_INTERNAL_URL") ?? "http://127.0.0.1:8090").TrimEnd('/');
var activeKeyId = Environment.GetEnvironmentVariable("TASKTUNE_AGENT_HMAC_ACTIVE_KEY_ID") ?? "k2";
var rawKeyring = Environment.GetEnvironmentVariable("TASKTUNE_AGENT_HMAC_KEYRING_JSON") ?? "";
var keyring = string.IsNullOrWhiteSpace(rawKeyring)
    ? new Dictionary<string, string>()
    : JsonSerializer.Deserialize<Dictionary<string, string>>(rawKeyring) ?? new Dictionary<string, string>();

var allowedAgents = new HashSet<string>(StringComparer.Ordinal)
{
    "agent1_chatbot",
    "agent2_task_guidance",
    "agent3_progress_tracking",
    "agent4_Report_Agent",
    "agent5_email",
};

var seenNonces = new ConcurrentDictionary<string, long>();
using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

static string ComputeHmacHex(string secret, string tenantId, string timestamp, byte[] rawBody)
{
    var prefix = Encoding.UTF8.GetBytes($"{tenantId}:{timestamp}:");
    var payload = new byte[prefix.Length + rawBody.Length];
    Buffer.BlockCopy(prefix, 0, payload, 0, prefix.Length);
    Buffer.BlockCopy(rawBody, 0, payload, prefix.Length, rawBody.Length);
    var hash = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), payload);
    return Convert.ToHexString(hash).ToLowerInvariant();
}

static bool FixedTimeHexEqual(string a, string b)
{
    var ba = Encoding.UTF8.GetBytes(a.ToLowerInvariant());
    var bb = Encoding.UTF8.GetBytes(b.ToLowerInvariant());
    return ba.Length == bb.Length && CryptographicOperations.FixedTimeEquals(ba, bb);
}

app.MapGet("/health", async () =>
{
    bool pyUp = false;
    try
    {
        using var r = await http.GetAsync($"{cpythonBaseUrl}/internal/health");
        pyUp = r.IsSuccessStatusCode;
    }
    catch
    {
        pyUp = false;
    }
    return Results.Ok(new
    {
        status = pyUp ? "ok" : "degraded",
        service = "tasktune-dotnet10-agent-gateway",
        cpython_upstream_reachable = pyUp,
        public_cpython_exposure = "forbidden-loopback-only",
    });
});

app.MapPost("/internal/agents/{agentKey}/run", async (string agentKey, HttpContext ctx) =>
{
    if (!allowedAgents.Contains(agentKey))
        return Results.NotFound(new { error = "UNKNOWN_AGENT", agentKey });

    if (keyring.Count == 0)
        return Results.Json(new { error = "HMAC_KEYRING_NOT_CONFIGURED" }, statusCode: 503);

    var tenantId = ctx.Request.Headers["x-tasktune-tenant-id"].ToString();
    var timestamp = ctx.Request.Headers["x-tasktune-timestamp"].ToString();
    var keyId = ctx.Request.Headers["x-tasktune-key-id"].ToString();
    var signature = ctx.Request.Headers["x-tasktune-signature"].ToString();
    var corrId = ctx.Request.Headers["x-correlation-id"].ToString();

    if (string.IsNullOrEmpty(tenantId) || string.IsNullOrEmpty(timestamp) || string.IsNullOrEmpty(signature))
        return Results.Json(new { error = "MISSING_HMAC_HEADERS" }, statusCode: 401);

    if (!int.TryParse(tenantId, out var parsedTenant) || parsedTenant <= 0)
        return Results.Json(new { error = "INVALID_TENANT_ID" }, statusCode: 403);

    if (!long.TryParse(timestamp, out var tsSec))
        return Results.Json(new { error = "INVALID_TIMESTAMP" }, statusCode: 403);

    var nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    if (Math.Abs(nowSec - tsSec) > ReplayWindowSeconds)
        return Results.Json(new { error = "TIMESTAMP_EXPIRED" }, statusCode: 403);

    var lookupKid = string.IsNullOrEmpty(keyId) ? activeKeyId : keyId;
    if (!keyring.TryGetValue(lookupKid, out var secret))
        return Results.Json(new { error = "UNKNOWN_KEY_ID" }, statusCode: 403);

    using var ms = new MemoryStream();
    var buffer = new byte[16384];
    int read;
    while ((read = await ctx.Request.Body.ReadAsync(buffer, ctx.RequestAborted)) > 0)
    {
        if (ms.Length + read > MaxBodyBytes)
            return Results.Json(new { error = "PAYLOAD_TOO_LARGE" }, statusCode: 413);
        await ms.WriteAsync(buffer.AsMemory(0, read), ctx.RequestAborted);
    }
    var rawBody = ms.ToArray();

    var expected = ComputeHmacHex(secret, tenantId, timestamp, rawBody);
    if (!FixedTimeHexEqual(expected, signature))
        return Results.Json(new { error = "INVALID_HMAC_SIGNATURE" }, statusCode: 403);

    // Replay protection
    var replayKey = $"{tenantId}:{timestamp}:{signature}";
    if (!seenNonces.TryAdd(replayKey, nowSec + ReplayWindowSeconds))
        return Results.Json(new { error = "REPLAY_DETECTED" }, statusCode: 403);

    // Enforce body company_id match if present
    try
    {
        using var doc = JsonDocument.Parse(rawBody);
        if (doc.RootElement.TryGetProperty("company_id", out var cidProp) && cidProp.TryGetInt32(out var cid) && cid != parsedTenant)
            return Results.Json(new { error = "TENANT_MISMATCH" }, statusCode: 403);
    }
    catch
    {
        return Results.Json(new { error = "INVALID_JSON" }, statusCode: 400);
    }

    // Forward signed envelope to loopback CPython Internal Service (127.0.0.1:8090)
    using var fwd = new HttpRequestMessage(HttpMethod.Post, $"{cpythonBaseUrl}/internal/agents/{agentKey}/run")
    {
        Content = new ByteArrayContent(rawBody),
    };
    fwd.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
    fwd.Headers.TryAddWithoutValidation("x-tasktune-tenant-id", tenantId);
    fwd.Headers.TryAddWithoutValidation("x-tasktune-timestamp", timestamp);
    fwd.Headers.TryAddWithoutValidation("x-tasktune-key-id", lookupKid);
    fwd.Headers.TryAddWithoutValidation("x-tasktune-signature", signature);
    if (!string.IsNullOrEmpty(corrId))
        fwd.Headers.TryAddWithoutValidation("x-correlation-id", corrId);

    try
    {
        using var upstream = await http.SendAsync(fwd, ctx.RequestAborted);
        var respBody = await upstream.Content.ReadAsStringAsync(ctx.RequestAborted);
        return Results.Content(respBody, "application/json", Encoding.UTF8, (int)upstream.StatusCode);
    }
    catch (TaskCanceledException)
    {
        return Results.Json(new { error = "CPYTHON_TIMEOUT" }, statusCode: 504);
    }
    catch (HttpRequestException)
    {
        return Results.Json(new { error = "CPYTHON_UNAVAILABLE" }, statusCode: 503);
    }
});

app.Run();
