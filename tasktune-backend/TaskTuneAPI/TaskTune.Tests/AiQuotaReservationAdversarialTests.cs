using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class AiQuotaReservationAdversarialTests
{
    [Fact]
    public async System.Threading.Tasks.Task SettleAsync_MissingProviderUsageRemainsNotReportedAndReservesConservativeQuota()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;
        int companyId;
        int userId;

        await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
        {
            var plan = new SubscriptionPlan
            {
                Code = "small-ai", Name = "Small AI", MaxUsers = 10, MaxStorageBytes = 1024,
                MonthlyAiTokenLimit = 1000, MonthlyPriceCents = 0, AnnualPriceCents = 0,
                Currency = "USD", IsActive = true, CreatedAt = DateTime.UtcNow
            };
            seed.SubscriptionPlans.Add(plan);
            await seed.SaveChangesAsync();
            var company = new Company { CompanyName = "Quota Co", Status = "Active", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            seed.Companies.Add(company);
            await seed.SaveChangesAsync();
            companyId = company.CompanyId;
            var user = new User
            {
                CompanyId = companyId, Email = "quota@test.invalid", PasswordHash = "hash",
                FirstName = "Quota", LastName = "User", FullName = "Quota User", Role = 1,
                IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
            };
            seed.Users.Add(user);
            seed.TenantSubscriptions.Add(new TenantSubscription
            {
                CompanyId = companyId, PlanId = plan.PlanId, Status = "Active",
                StartsAt = DateTime.UtcNow.AddDays(-1), EndsAt = DateTime.UtcNow.AddDays(30),
                CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
            });
            await seed.SaveChangesAsync();
            userId = user.UserId;
        }

        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(companyId));
        var service = CreateService(db);
        var reservation = await service.TryReserveAsync(companyId, userId, "knowledge_embeddings", null, 800);
        Assert.Equal(AiQuotaReservationStatus.Reserved, reservation.Status);

        await service.SettleAsync(reservation.ReservationId!.Value, companyId, userId,
            "knowledge_embeddings", "test-provider", "embedding-model", null, null, null, 15);

        var ledger = await db.AiProviderCostLedgers.SingleAsync();
        Assert.Null(ledger.InputTokens);
        Assert.Null(ledger.OutputTokens);
        Assert.Null(ledger.TotalTokens);
        Assert.Null((await db.TenantAiUsageReservations.SingleAsync()).SettledTokens);

        var next = await service.TryReserveAsync(companyId, userId, "knowledge_embeddings", null, 300);
        Assert.Equal(AiQuotaReservationStatus.QuotaExceeded, next.Status);
    }

    [Fact]
    public async System.Threading.Tasks.Task TryReserveAsync_EnforcesTenantContextSuspendedAiAndMonthlyCap()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N")).Options;

        int activeCompanyId, suspendedCompanyId, aiSuspendedCompanyId;
        int activeUserId, suspendedUserId, aiSuspendedUserId;

        await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
        {
            var plan = new SubscriptionPlan
            {
                Code = "starter-capped", Name = "Starter Capped",
                MaxUsers = 10, MaxStorageBytes = 1024 * 1024 * 100,
                MonthlyAiTokenLimit = 5000, MonthlyPriceCents = 0, AnnualPriceCents = 0,
                Currency = "USD", IsActive = true, CreatedAt = DateTime.UtcNow
            };
            seed.SubscriptionPlans.Add(plan);
            await seed.SaveChangesAsync();

            var activeCo = new Company { CompanyName = "Active Co", Status = "Active", AiSuspended = false, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            var suspCo = new Company { CompanyName = "Suspended Co", Status = "Suspended", AiSuspended = false, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            var aiSuspCo = new Company { CompanyName = "AI Suspended Co", Status = "Active", AiSuspended = true, AiSuspensionReason = "Abuse hold", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            seed.Companies.AddRange(activeCo, suspCo, aiSuspCo);
            await seed.SaveChangesAsync();

            activeCompanyId = activeCo.CompanyId;
            suspendedCompanyId = suspCo.CompanyId;
            aiSuspendedCompanyId = aiSuspCo.CompanyId;

            seed.TenantSubscriptions.AddRange(
                new TenantSubscription { CompanyId = activeCompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = DateTime.UtcNow.AddDays(-1), EndsAt = DateTime.UtcNow.AddDays(30), CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow },
                new TenantSubscription { CompanyId = suspendedCompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = DateTime.UtcNow.AddDays(-1), EndsAt = DateTime.UtcNow.AddDays(30), CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow },
                new TenantSubscription { CompanyId = aiSuspendedCompanyId, PlanId = plan.PlanId, Status = "Active", StartsAt = DateTime.UtcNow.AddDays(-1), EndsAt = DateTime.UtcNow.AddDays(30), CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow }
            );

            var u1 = new User { CompanyId = activeCompanyId, Email = "a@q.test", PasswordHash = "h", FirstName = "A", LastName = "U", FullName = "A U", Role = 1, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            var u2 = new User { CompanyId = suspendedCompanyId, Email = "b@q.test", PasswordHash = "h", FirstName = "B", LastName = "U", FullName = "B U", Role = 1, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            var u3 = new User { CompanyId = aiSuspendedCompanyId, Email = "c@q.test", PasswordHash = "h", FirstName = "C", LastName = "U", FullName = "C U", Role = 1, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            seed.Users.AddRange(u1, u2, u3);
            await seed.SaveChangesAsync();
            activeUserId = u1.UserId; suspendedUserId = u2.UserId; aiSuspendedUserId = u3.UserId;
        }

        // 1. Tenant context mismatch fails closed
        await using (var dbActive = new TaskTuneDbContext(options, new FixedTenantContext(activeCompanyId)))
        {
            var svc = CreateService(dbActive);
            var mismatch = await svc.TryReserveAsync(suspendedCompanyId, activeUserId, "chatbot", null, 1000);
            Assert.Equal(AiQuotaReservationStatus.TenantContextMismatch, mismatch.Status);

            // 2. Within 5000 cap succeeds (4000)
            var ok = await svc.TryReserveAsync(activeCompanyId, activeUserId, "chatbot", null, 4000);
            Assert.Equal(AiQuotaReservationStatus.Reserved, ok.Status);

            // 3. Exceeding remaining 1000 cap fails with QuotaExceeded (2000 > 1000 remaining)
            var over = await svc.TryReserveAsync(activeCompanyId, activeUserId, "chatbot", null, 2000);
            Assert.Equal(AiQuotaReservationStatus.QuotaExceeded, over.Status);
        }

        // 4. Suspended tenant denied
        await using (var dbSusp = new TaskTuneDbContext(options, new FixedTenantContext(suspendedCompanyId)))
        {
            var res = await CreateService(dbSusp).TryReserveAsync(suspendedCompanyId, suspendedUserId, "chatbot", null, 100);
            Assert.Equal(AiQuotaReservationStatus.TenantSuspended, res.Status);
        }

        // 5. AI-suspended tenant denied
        await using (var dbAiSusp = new TaskTuneDbContext(options, new FixedTenantContext(aiSuspendedCompanyId)))
        {
            var res = await CreateService(dbAiSusp).TryReserveAsync(aiSuspendedCompanyId, aiSuspendedUserId, "chatbot", null, 100);
            Assert.Equal(AiQuotaReservationStatus.AiSuspended, res.Status);
        }
    }

    private static TenantAiQuotaReservationService CreateService(TaskTuneDbContext db)
    {
        var entitlements = new TenantEntitlementService(db);
        var usageMeter = new TenantUsageMeterService(db);
        return new TenantAiQuotaReservationService(db, entitlements, usageMeter);
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
