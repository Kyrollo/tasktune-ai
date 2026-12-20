using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Controllers;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class PayrollSqlWorkflowTests
{
    [Fact]
    public async System.Threading.Tasks.Task SqlServer_PayrollPersistsHistoryAndEnforcesMakerCheckerAndTenantScope()
    {
        var source = Environment.GetEnvironmentVariable("TASKTUNE_SQLSERVER_TEST_CONNECTION");
        Assert.False(string.IsNullOrWhiteSpace(source), "TASKTUNE_SQLSERVER_TEST_CONNECTION must target a disposable SQL Server instance.");
        var connection = new SqlConnectionStringBuilder(source!) { InitialCatalog = $"TaskTunePayroll_{Guid.NewGuid():N}" };
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>().UseSqlServer(connection.ConnectionString).Options;
        try
        {
            int companyId; int otherCompanyId; int reviewerId; int creatorId;
            await using (var seed = new TaskTuneDbContext(options, new FixedTenantContext(null)))
            {
                await seed.Database.EnsureCreatedAsync();
                var one = new Company { CompanyName = "Payroll synthetic tenant", SettingsJson = "{}", Status = "Active", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                var two = new Company { CompanyName = "Other synthetic tenant", SettingsJson = "{}", Status = "Active", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
                seed.Companies.AddRange(one, two); await seed.SaveChangesAsync();
                companyId = one.CompanyId; otherCompanyId = two.CompanyId;
                var creator = NewUser(one, "creator@payroll.test"); var reviewer = NewUser(one, "reviewer@payroll.test");
                seed.Users.AddRange(creator, reviewer); await seed.SaveChangesAsync();
                creatorId = creator.UserId; reviewerId = reviewer.UserId;
            }

            int periodId;
            await using (var db = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
            {
                var controller = Controller(db, creatorId, companyId);
                var created = Assert.IsType<CreatedAtActionResult>(await controller.CreatePeriod(new CreatePayrollPeriodRequest(new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 30), "USD")));
                var period = await db.PayrollPeriods.SingleAsync(); periodId = period.PayrollPeriodId;
                Assert.Equal(creatorId, period.CreatedBy);
                var slipResult = Assert.IsType<ObjectResult>(await controller.AddPayslip(periodId, new CreatePayslipRequest(creatorId, 10000m, 500m, 0m, 1000m, 0m, 0m, "USD", "synthetic payroll")));
                Assert.Equal(201, slipResult.StatusCode);
                Assert.IsType<ConflictObjectResult>(await controller.ApprovePeriod(periodId));
                controller.HttpContext.User = Claims(reviewerId, companyId);
                Assert.IsType<OkObjectResult>(await controller.ApprovePeriod(periodId));
            }

            await using (var read = new TaskTuneDbContext(options, new FixedTenantContext(companyId)))
            {
                var period = await read.PayrollPeriods.SingleAsync(x => x.PayrollPeriodId == periodId);
                var slip = await read.Payslips.SingleAsync(x => x.PayrollPeriodId == periodId);
                Assert.Equal("approved", period.Status); Assert.Equal(reviewerId, period.ApprovedBy);
                Assert.Equal("approved", slip.Status); Assert.Equal(10000m, slip.BaseSalary); Assert.Equal(500m, slip.Allowances); Assert.Equal(1000m, slip.IncomeTaxDeduction);
                var controller = Controller(read, reviewerId, companyId);
                Assert.IsType<OkObjectResult>(await controller.GetPeriodPayslips(periodId));
                Assert.IsType<ConflictObjectResult>(await controller.AddPayslip(periodId, new CreatePayslipRequest(creatorId, 1m, 0m, 0m, 0m, 0m, 0m, "USD", "mutation")));
                await read.Entry(slip).ReloadAsync(); Assert.Equal(10000m, slip.BaseSalary); Assert.Equal("approved", slip.Status);
            }
            await using (var other = new TaskTuneDbContext(options, new FixedTenantContext(otherCompanyId)))
                Assert.IsType<NotFoundResult>(await Controller(other, creatorId, otherCompanyId).GetPeriodPayslips(periodId));
        }
        finally
        {
            await using var cleanup = new TaskTuneDbContext(options, new FixedTenantContext(null));
            await cleanup.Database.EnsureDeletedAsync();
        }
    }

    private static PayrollController Controller(TaskTuneDbContext db, int userId, int companyId) => new(db)
    { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = Claims(userId, companyId) } } };
    private static ClaimsPrincipal Claims(int userId, int companyId) => new(new ClaimsIdentity([new Claim("sub", userId.ToString()), new Claim("companyId", companyId.ToString()), new Claim("role", "HR")], "test"));
    private static User NewUser(Company company, string email) => new() { Company = company, CompanyId = company.CompanyId, Email = email, PasswordHash = "synthetic", FirstName = "Payroll", LastName = "User", FullName = "Payroll User", Role = 3, IsActive = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
    private sealed class FixedTenantContext(int? companyId) : ITenantContext { public int? CompanyId { get; } = companyId; }
}
