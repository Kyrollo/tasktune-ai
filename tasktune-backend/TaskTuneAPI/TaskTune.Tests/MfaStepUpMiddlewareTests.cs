using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using TaskTune.API.Middleware;
using Xunit;

namespace TaskTune.Tests;

public sealed class MfaStepUpMiddlewareTests
{
    [Theory]
    [InlineData("Admin")]
    [InlineData("CEO")]
    [InlineData("HR")]
    public async Task PrivilegedUserWithoutMfa_IsBlockedFromApplicationRoutes(string role)
    {
        var context = CreateContext("/api/users", "GET", role, "false");
        var nextCalled = false;
        var middleware = new MfaStepUpMiddleware(_ => { nextCalled = true; return Task.CompletedTask; });

        await middleware.InvokeAsync(context);

        Assert.False(nextCalled);
        Assert.Equal(StatusCodes.Status403Forbidden, context.Response.StatusCode);
        Assert.Contains("mfaSetupRequired", await ReadBody(context));
    }

    [Theory]
    [InlineData("GET", "/api/auth/mfa/status")]
    [InlineData("POST", "/api/auth/mfa/setup")]
    [InlineData("POST", "/api/auth/mfa/enable")]
    [InlineData("POST", "/api/auth/refresh-token")]
    [InlineData("POST", "/api/auth/logout")]
    public async Task PrivilegedUserWithoutMfa_CanReachEnrollmentAndSessionRecovery(string method, string path)
    {
        var context = CreateContext(path, method, "Admin", "false");
        var nextCalled = false;
        var middleware = new MfaStepUpMiddleware(_ => { nextCalled = true; return Task.CompletedTask; });

        await middleware.InvokeAsync(context);

        Assert.True(nextCalled);
    }

    [Fact]
    public async Task MfaAuthenticatedPrivilegedUser_CanReachProtectedRoute()
    {
        var context = CreateContext("/api/users", "GET", "Admin", "true");
        var nextCalled = false;
        var middleware = new MfaStepUpMiddleware(_ => { nextCalled = true; return Task.CompletedTask; });

        await middleware.InvokeAsync(context);

        Assert.True(nextCalled);
    }

    [Fact]
    public async Task PlatformAdminWithoutMfa_IsBlockedEvenWithEmployeeRole()
    {
        var context = CreateContext("/api/platform/tenants", "GET", "Employee", "false", platformAdmin: true);
        var middleware = new MfaStepUpMiddleware(_ => Task.CompletedTask);

        await middleware.InvokeAsync(context);

        Assert.Equal(StatusCodes.Status403Forbidden, context.Response.StatusCode);
    }

    [Fact]
    public async Task NonPrivilegedUser_DoesNotRequireMfa()
    {
        var context = CreateContext("/api/tasks", "GET", "Employee", "false");
        var nextCalled = false;
        var middleware = new MfaStepUpMiddleware(_ => { nextCalled = true; return Task.CompletedTask; });

        await middleware.InvokeAsync(context);

        Assert.True(nextCalled);
    }

    private static DefaultHttpContext CreateContext(string path, string method, string role, string mfa, bool platformAdmin = false)
    {
        var context = new DefaultHttpContext();
        context.Request.Path = path;
        context.Request.Method = method;
        var claims = new List<Claim> { new("role", role), new("mfa", mfa) };
        if (platformAdmin) claims.Add(new Claim("platform_admin", "true"));
        context.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "test"));
        context.Response.Body = new MemoryStream();
        return context;
    }

    private static async Task<string> ReadBody(HttpContext context)
    {
        context.Response.Body.Position = 0;
        using var reader = new StreamReader(context.Response.Body);
        return await reader.ReadToEndAsync();
    }
}
