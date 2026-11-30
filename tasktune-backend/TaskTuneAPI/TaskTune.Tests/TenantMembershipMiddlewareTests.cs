using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Middleware;
using TaskTune.Infrastructure.Models;
using TaskTune.Infrastructure.Services;
using Xunit;

namespace TaskTune.Tests;

public sealed class TenantMembershipMiddlewareTests
{
    [Fact]
    public async System.Threading.Tasks.Task RevokedSessionOnAnotherApiReplicaIsRejectedImmediately()
    {
        var databaseName = Guid.NewGuid().ToString("N");
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(databaseName)
            .Options;
        int companyId;
        int userId;
        var sessionId = Guid.NewGuid();

        await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
        {
            var company = new Company
            {
                CompanyName = "Membership cache test",
                SettingsJson = "{}",
                Status = "Active",
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };
            seed.Companies.Add(company);
            await seed.SaveChangesAsync();
            companyId = company.CompanyId;

            var user = new User
            {
                CompanyId = companyId,
                Email = "member@cache.test",
                PasswordHash = "not-a-real-hash",
                FirstName = "Test",
                LastName = "Member",
                FullName = "Test Member",
                Role = 4,
                IsActive = true,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };
            seed.Users.Add(user);
            await seed.SaveChangesAsync();
            userId = user.UserId;

            seed.UserSessions.Add(new UserSession
            {
                SessionId = sessionId,
                UserId = userId,
                FamilyId = Guid.NewGuid(),
                TokenHash = "test-token-hash",
                CreatedAt = DateTime.UtcNow,
                ExpiresAt = DateTime.UtcNow.AddHours(1)
            });
            await seed.SaveChangesAsync();
        }

        // Model an API process that already cached this active session.
        var firstRequestReachedNext = false;
        await using (var replicaDb = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
        {
            var middleware = new TenantMembershipMiddleware(_ =>
            {
                firstRequestReachedNext = true;
                return System.Threading.Tasks.Task.CompletedTask;
            });
            await middleware.InvokeAsync(CreateAuthenticatedContext(userId, companyId, sessionId), replicaDb);
        }
        Assert.True(firstRequestReachedNext);

        // A different API process handles logout/revocation. Its process-local
        // cache state cannot be used as authoritative authorization by this process.
        await using (var revoker = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
        {
            var revokedSession = await revoker.UserSessions.SingleAsync(session => session.SessionId == sessionId);
            revokedSession.RevokedAt = DateTime.UtcNow;
            await revoker.SaveChangesAsync();
        }

        var secondRequestReachedNext = false;
        await using (var replicaDb = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
        {
            var middleware = new TenantMembershipMiddleware(_ =>
            {
                secondRequestReachedNext = true;
                return System.Threading.Tasks.Task.CompletedTask;
            });
            var context = CreateAuthenticatedContext(userId, companyId, sessionId);
            await middleware.InvokeAsync(context, replicaDb);
            Assert.Equal(StatusCodes.Status401Unauthorized, context.Response.StatusCode);
        }

        Assert.False(secondRequestReachedNext);
    }

    private static DefaultHttpContext CreateAuthenticatedContext(int userId, int companyId, Guid sessionId)
    {
        var context = new DefaultHttpContext();
        context.User = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("sub", userId.ToString()),
            new Claim("companyId", companyId.ToString()),
            new Claim("sid", sessionId.ToString("D"))
        ], "test"));
        return context;
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
