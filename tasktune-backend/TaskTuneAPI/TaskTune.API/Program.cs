using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using Serilog;
using System.IdentityModel.Tokens.Jwt;
using System.IO.Compression;
using System.Text;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using TaskTune.API.Middleware;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using TaskTune.API.Tenancy;
using TaskTune.API.Support;
using TaskTune.API.Support.Billing;
using TaskTune.API.Support.Knowledge;
using TaskTune.API.Support.Security;

var builder = WebApplication.CreateBuilder(args);
builder.Configuration.AddKeyPerFile("/run/secrets", optional: true);
ProductionSecurityConfigValidator.Validate(builder.Configuration, builder.Environment);

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "ConnectionStrings:DefaultConnection is required. Configure it with .NET User Secrets or an environment variable.");
}

var jwtSettings = builder.Configuration.GetRequiredSection("JwtSettings");
var secretKey = jwtSettings["SecretKey"];
if (string.IsNullOrWhiteSpace(secretKey) || Encoding.UTF8.GetByteCount(secretKey) < 32)
{
    throw new InvalidOperationException(
        "JwtSettings:SecretKey must contain at least 32 UTF-8 bytes. Configure a private key with .NET User Secrets or an environment variable.");
}

var issuer = jwtSettings["Issuer"];
var audience = jwtSettings["Audience"];
if (string.IsNullOrWhiteSpace(issuer) || string.IsNullOrWhiteSpace(audience))
{
    throw new InvalidOperationException("JwtSettings:Issuer and JwtSettings:Audience are required.");
}

var accessTokenExpirationMinutes = builder.Configuration.GetValue<int?>("JwtSettings:AccessTokenExpirationMinutes") ?? 60;
var refreshTokenExpirationDays = builder.Configuration.GetValue<int?>("JwtSettings:RefreshTokenExpirationDays") ?? 7;
if (accessTokenExpirationMinutes <= 0 || refreshTokenExpirationDays <= 0)
{
    throw new InvalidOperationException("JWT access-token minutes and refresh-token days must be positive values.");
}

var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secretKey));

var aiEncryptionKey = builder.Configuration["AISecrets:EncryptionKey"];
if (!builder.Environment.IsDevelopment())
{
    byte[] decodedAiEncryptionKey;
    try
    {
        decodedAiEncryptionKey = Convert.FromBase64String(aiEncryptionKey ?? string.Empty);
    }
    catch (FormatException ex)
    {
        throw new InvalidOperationException("AISecrets:EncryptionKey must be a base64-encoded 32-byte key outside Development.", ex);
    }

    if (decodedAiEncryptionKey.Length != 32)
        throw new InvalidOperationException("AISecrets:EncryptionKey must decode to exactly 32 bytes outside Development.");
}

Log.Logger = new LoggerConfiguration()
    .WriteTo.Console()
    .WriteTo.File("logs/tasktune-.txt", rollingInterval: RollingInterval.Day)
    .CreateLogger();
builder.Host.UseSerilog();

builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ITenantContext, HttpTenantContext>();

var tunedConnectionString = connectionString;
try
{
    var csb = new SqlConnectionStringBuilder(connectionString);
    if (csb.ConnectRetryCount < 4) csb.ConnectRetryCount = 4;
    if (csb.ConnectRetryInterval < 5) csb.ConnectRetryInterval = 5;
    if (csb.MaxPoolSize < 200) csb.MaxPoolSize = 200;
    tunedConnectionString = csb.ConnectionString;
}
catch
{
    tunedConnectionString = connectionString;
}

var enableEfRetryingStrategy = builder.Configuration.GetValue<bool>("Database:EnableEfRetryingStrategy");
builder.Services.AddDbContext<TaskTuneDbContext>(options =>
    options.UseSqlServer(tunedConnectionString, sql =>
    {
        sql.CommandTimeout(30);
        sql.MaxBatchSize(64);
        if (enableEfRetryingStrategy)
        {
            sql.EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: TimeSpan.FromSeconds(5), errorNumbersToAdd: null);
        }
    }));

builder.Services.AddSingleton<TotpMfaService>();
var redisConnection = builder.Configuration["Redis:ConnectionString"];
if (!string.IsNullOrWhiteSpace(redisConnection))
{
    builder.Services.AddSingleton<StackExchange.Redis.IConnectionMultiplexer>(
        _ => StackExchange.Redis.ConnectionMultiplexer.Connect(redisConnection));
    builder.Services.AddSingleton<IThreatGuardCounterStore, RedisThreatGuardCounterStore>();
    builder.Services.AddSingleton<IDistributedRateLimitStore, RedisDistributedRateLimitStore>();
}
else
{
    if (!builder.Environment.IsDevelopment())
    {
        throw new InvalidOperationException("Redis:ConnectionString is required outside Development for distributed request rate limits.");
    }

    builder.Services.AddSingleton<IThreatGuardCounterStore, InMemoryThreatGuardCounterStore>();
    builder.Services.AddSingleton<IDistributedRateLimitStore, InMemoryDistributedRateLimitStore>();
}
builder.Services.AddSingleton<ThreatGuardService>();
builder.Services.AddSingleton<TenantAiConcurrencyGate>();
builder.Services.AddHttpClient(StripeBillingCheckoutAdapter.HttpClientName, c => c.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddHttpClient(PaymobBillingCheckoutAdapter.HttpClientName, c => c.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<IBillingCheckoutAdapter, SandboxBillingCheckoutAdapter>();
builder.Services.AddSingleton<IBillingCheckoutAdapter, StripeBillingCheckoutAdapter>();
builder.Services.AddSingleton<IBillingCheckoutAdapter, PaymobBillingCheckoutAdapter>();
builder.Services.AddSingleton<BillingCheckoutAdapterRegistry>();

builder.Services.AddScoped<KnowledgeBlobStorageService>();
builder.Services.AddScoped<IMalwareScanner, ClamAvMalwareScanner>();
builder.Services.AddScoped<DocumentTextExtractor>();
builder.Services.AddScoped<KnowledgeEmbeddingService>();
builder.Services.AddScoped<KnowledgeVectorStore>();
builder.Services.AddScoped<KnowledgeAccessService>();

builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
});
builder.Services.Configure<BrotliCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);
builder.Services.Configure<GzipCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);

builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddSingleton<InMemoryEmailSink>();
builder.Services.AddScoped<ITransactionalEmailSender, SmtpTransactionalEmailSender>();
builder.Services.AddScoped<TenantSeatCapacityService>();
builder.Services.AddScoped<AccountSecurityWorkflowService>();
builder.Services.AddScoped<CommunicationApprovalService>();
builder.Services.AddScoped<CommunicationOutboxOperationsService>();
builder.Services.AddScoped<CommunicationOutboxMetricsService>();
builder.Services.AddScoped<TenantLifecycleService>();
builder.Services.AddScoped<TenantEntitlementService>();
builder.Services.AddScoped<TenantSubscriptionAdministrationService>();
builder.Services.AddScoped<TenantUsageMeterService>();
builder.Services.AddScoped<TenantStorageCapacityService>();
builder.Services.AddScoped<TenantAiQuotaReservationService>();
builder.Services.AddHttpClient("AgentClient");
builder.Services.AddHttpClient(AIProviderHttpHandlerFactory.HttpClientName)
    .ConfigurePrimaryHttpMessageHandler(serviceProvider => AIProviderHttpHandlerFactory.Create(
        serviceProvider.GetRequiredService<IConfiguration>()));
builder.Services.AddHostedService<CommunicationOutboxWorker>();

var authRatePermitLimit = Math.Max(1, builder.Configuration.GetValue<int?>("RateLimits:AuthPermitLimit") ?? 8);
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, token) =>
    {
        context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        await context.HttpContext.Response.WriteAsJsonAsync(new
        {
            code = "rate_limited",
            message = "Too many requests. Please wait before retrying."
        }, token);
    };
    options.AddPolicy("auth", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = authRatePermitLimit,
                Window = TimeSpan.FromMinutes(5),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("ai", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.User.FindFirst("sub")?.Value ?? httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 30,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("upload", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.User.FindFirst("sub")?.Value ?? httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 12,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
});
builder.Services.AddScoped<ITaskService, TaskService>();

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.MapInboundClaims = false;
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        ValidIssuer = issuer,
        ValidAudience = audience,
        IssuerSigningKey = signingKey,
        NameClaimType = JwtRegisteredClaimNames.Sub,
        RoleClaimType = "role",
        ClockSkew = TimeSpan.FromMinutes(2)
    };
});

builder.Services.AddAuthorization(options =>
{
    options.AddPolicy("PlatformAdmin", policy =>
        policy.RequireAuthenticatedUser().RequireClaim("platform_admin", "true"));
});

var agentServiceApiKey = builder.Configuration["AgentServices:ServiceApiKey"];
if (!builder.Environment.IsDevelopment() &&
    (string.IsNullOrWhiteSpace(agentServiceApiKey) || Encoding.UTF8.GetByteCount(agentServiceApiKey) < 32))
{
    throw new InvalidOperationException("AgentServices:ServiceApiKey must be configured with at least 32 UTF-8 bytes outside Development.");
}

var corsOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").GetChildren()
    .Select(item => item.Value?.Trim())
    .Where(origin => !string.IsNullOrWhiteSpace(origin))
    .Distinct(StringComparer.OrdinalIgnoreCase)
    .Cast<string>()
    .ToArray();

if (builder.Environment.IsDevelopment())
{
    corsOrigins = corsOrigins
        .Concat(
        [
            "http://localhost:5173",
            "http://localhost:5174",
            "http://localhost:3000",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
            "http://127.0.0.1:5173"
        ])
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();
}
else if (corsOrigins.Length == 0)
{
    throw new InvalidOperationException("Cors:AllowedOrigins must contain explicit frontend origins outside Development.");
}

builder.Services.AddCors(options =>
    options.AddPolicy("ReactFrontend", policy =>
        policy.WithOrigins(corsOrigins)
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials()));

builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
        options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
        options.JsonSerializerOptions.MaxDepth = 32;
    });

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo { Title = "TaskTune API", Version = "v1" });
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Enter your JWT token"
    });
    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
            },
            Array.Empty<string>()
        }
    });
});

var app = builder.Build();
var forwardedHeadersOptions = new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
};
var trustedProxies = builder.Configuration.GetSection("Security:TrustedProxies").Get<string[]>();
if (trustedProxies is { Length: > 0 })
{
    foreach (var proxyIp in trustedProxies)
    {
        if (System.Net.IPAddress.TryParse(proxyIp?.Trim(), out var parsedIp))
            forwardedHeadersOptions.KnownProxies.Add(parsedIp);
    }
}
app.UseForwardedHeaders(forwardedHeadersOptions);
app.UseMiddleware<GlobalExceptionHandler>();
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
}
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    context.Response.Headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()";
    context.Response.Headers["Cross-Origin-Opener-Policy"] = "same-origin";
    context.Response.Headers["Cross-Origin-Resource-Policy"] = "same-site";
    if (context.Request.Path.StartsWithSegments("/api"))
    {
        context.Response.Headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
        context.Response.Headers["Cache-Control"] = "no-store";
    }
    await next();
});
app.UseResponseCompression();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseRouting();
app.UseCors("ReactFrontend");
app.UseMiddleware<ThreatGuardMiddleware>();
app.UseRateLimiter();
app.UseAuthentication();
app.UseMiddleware<DistributedRateLimitMiddleware>();
app.UseMiddleware<MfaStepUpMiddleware>();
app.UseMiddleware<TenantMembershipMiddleware>();
app.UseAuthorization();
app.MapControllers();

app.Run();

public partial class Program { }
