using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Controllers;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class PayrollControllerWorkflowTests
{
    [Fact]
    public async System.Threading.Tasks.Task PayrollPeriod_CanBeCreatedApprovedAndReadBackFromHistory()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        await using var db = new TaskTuneDbContext(options, new FixedTenantContext(1));
        var now = DateTime.UtcNow;
        var company = new Company
        {
            CompanyId = 1, CompanyName = "Payroll workflow tenant", SettingsJson = "{}",
            Status = "Active", CreatedAt = now, UpdatedAt = now
        };
        db.Companies.Add(company);
        db.Users.Add(new User
        {
            UserId = 7, CompanyId = 1, Company = company, Email = "payroll-admin@tenant.test",
            PasswordHash = "test-only", FirstName = "Payroll", LastName = "Admin",
            FullName = "Payroll Admin", Role = 3, IsActive = true,
            CreatedAt = now, UpdatedAt = now
        });
        db.Users.Add(new User
        {
            UserId = 8, CompanyId = 1, Company = company, Email = "payroll-reviewer@tenant.test",
            PasswordHash = "test-only", FirstName = "Payroll", LastName = "Reviewer",
            FullName = "Payroll Reviewer", Role = 3, IsActive = true,
            CreatedAt = now, UpdatedAt = now
        });
        await db.SaveChangesAsync();

        var controller = new PayrollController(db);
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                [
                    new Claim("sub", "7"),
                    new Claim("companyId", "1"),
                    new Claim("role", "HR")
                ], "test"))
            }
        };

        var periodStart = new DateOnly(2026, 11, 1);
        var periodEnd = new DateOnly(2026, 11, 30);
        var created = Assert.IsType<CreatedAtActionResult>(await controller.CreatePeriod(
            new CreatePayrollPeriodRequest(periodStart, periodEnd, "usd")));
        var period = await db.PayrollPeriods.SingleAsync();
        Assert.Equal("draft", period.Status);
        Assert.Equal("USD", period.CurrencyCode);
        Assert.Equal(7, period.CreatedBy);

        var payslipResult = Assert.IsType<ObjectResult>(await controller.AddPayslip(
            period.PayrollPeriodId,
            new CreatePayslipRequest(7, 10000m, 500m, 0m, 1000m, 0m, 0m, "USD", "November payroll")));
        Assert.Equal(201, payslipResult.StatusCode);

        Assert.IsType<ConflictObjectResult>(await controller.ApprovePeriod(period.PayrollPeriodId));
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("sub", "8"),
            new Claim("companyId", "1"),
            new Claim("role", "HR")
        ], "test"));
        var approved = Assert.IsType<OkObjectResult>(await controller.ApprovePeriod(period.PayrollPeriodId));
        Assert.NotNull(approved.Value);
        Assert.Equal("approved", period.Status);
        Assert.Equal(8, period.ApprovedBy);
        Assert.NotNull(period.ApprovedAt);
        var payslip = await db.Payslips.SingleAsync();
        Assert.Equal("approved", payslip.Status);

        Assert.IsType<OkObjectResult>(await controller.GetPeriods());
        var history = Assert.IsType<OkObjectResult>(await controller.GetPeriodPayslips(period.PayrollPeriodId));
        var json = JsonSerializer.SerializeToElement(history.Value);
        var items = json.GetProperty("items");
        var item = Assert.Single(items.EnumerateArray());
        Assert.Equal("approved", item.GetProperty("Status").GetString());
        Assert.Equal(10500m, item.GetProperty("GrossPay").GetDecimal());
        Assert.Equal(9500m, item.GetProperty("NetPay").GetDecimal());
        Assert.Equal("November payroll", item.GetProperty("Notes").GetString());
        var audit = await db.AuditLogs.OrderBy(x => x.LogId).ToListAsync();
        Assert.Equal(new[] { "CREATE", "CREATE", "APPROVE" }, audit.Select(x => x.Action));
        Assert.Equal(new[] { "PayrollPeriod", "Payslip", "PayrollPeriod" }, audit.Select(x => x.ResourceType));
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
