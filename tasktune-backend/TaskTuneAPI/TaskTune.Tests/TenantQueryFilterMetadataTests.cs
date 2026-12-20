using Microsoft.EntityFrameworkCore;
using TaskTune.Infrastructure.Models;
using Xunit;

namespace TaskTune.Tests;

public sealed class TenantQueryFilterMetadataTests
{
    private static readonly Type[] TenantOwnedEntities =
    [
        typeof(Company),
        typeof(User),
        typeof(Department),
        typeof(Position),
        typeof(Project),
        typeof(RolePermission),
        typeof(Report),
        typeof(CommunicationLog),
        typeof(CommunicationApproval),
        typeof(CommunicationOutbox),
        typeof(SystemEmailOutbox),
        typeof(TaskTune.Infrastructure.Models.Task),
        typeof(Subtask),
        typeof(TaskComment),
        typeof(TaskAccessControl),
        typeof(TaskDependency),
        typeof(TaskProgress),
        typeof(TaskAttachment),
        typeof(Evaluation),
        typeof(Bug),
        typeof(Notification),
        typeof(AuditLog),
        typeof(AIActionsLog),
        typeof(ChatThread),
        typeof(ChatMessage),
        typeof(UserSetting),
        typeof(UserSession),
        typeof(AccountSecurityToken),
        typeof(TenantLifecycleEvent),
        typeof(TenantSubscription),
        typeof(TenantSubscriptionEvent),
        typeof(TenantUsageEvent),
        typeof(TenantAiUsageReservation),
        typeof(AiProviderCostLedger),
        typeof(BillingCustomer),
        typeof(BillingCheckoutSession),
        typeof(BillingInvoice),
        typeof(BillingRefund),
        typeof(TenantOnboardingState),
        typeof(TenantDataExportRequest),
        typeof(KnowledgeCollection),
        typeof(KnowledgeDocument),
        typeof(KnowledgeChunk),
        typeof(KnowledgeCollectionAccess),
        typeof(UserMfaSetting),
        typeof(UserPermissionOverride),
        typeof(EmployeeReportingLine),
        typeof(LeaveType),
        typeof(LeaveBalance),
        typeof(LeaveRequest),
        typeof(CompanyHoliday),
        typeof(LeaveRequestBalanceAllocation),
        typeof(WorkShift),
        typeof(EmployeeShiftAssignment),
        typeof(AttendanceRecord),
        typeof(JobApplicant),
        typeof(OnboardingTask),
        typeof(PerformanceGoal),
        typeof(ExpenseClaim),
        typeof(CompanyAsset),
        typeof(BenefitPlan),
        typeof(BenefitEnrollment),
        typeof(PayrollPeriod),
        typeof(Payslip)
    ];

    [Fact]
    public void EveryTenantOwnedEntityHasAGlobalQueryFilter()
    {
        var options = new DbContextOptionsBuilder<TaskTuneDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;

        using var db = new TaskTuneDbContext(options, new FixedTenantContext(null));
        var missing = TenantOwnedEntities
            .Where(type => db.Model.FindEntityType(type)?.GetQueryFilter() is null)
            .Select(type => type.Name)
            .OrderBy(name => name)
            .ToArray();

        Assert.Empty(missing);
    }

    private sealed class FixedTenantContext(int? companyId) : ITenantContext
    {
        public int? CompanyId { get; } = companyId;
    }
}
