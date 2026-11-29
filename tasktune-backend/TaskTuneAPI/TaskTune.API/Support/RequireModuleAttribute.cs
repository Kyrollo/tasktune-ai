using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace TaskTune.API.Support;

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequireModuleAttribute : TypeFilterAttribute
{
    public RequireModuleAttribute(string moduleCode)
        : base(typeof(RequireModuleFilter))
    {
        Arguments = [moduleCode];
    }
}

public sealed class RequireModuleFilter : IAsyncActionFilter
{
    private readonly string _moduleCode;
    private readonly TenantEntitlementService _entitlements;

    public RequireModuleFilter(string moduleCode, TenantEntitlementService entitlements)
    {
        _moduleCode = moduleCode;
        _entitlements = entitlements;
    }

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var companyClaim = context.HttpContext.User.FindFirst("companyId")?.Value;
        if (!int.TryParse(companyClaim, out var companyId))
        {
            context.Result = new UnauthorizedResult();
            return;
        }

        var summary = await _entitlements.GetTenantSummaryAsync(companyId, context.HttpContext.RequestAborted);
        if (!summary.HasActiveSubscription)
        {
            context.Result = new ObjectResult(new
            {
                message = "An active subscription is required to access this workspace module.",
                module = _moduleCode,
                traceId = context.HttpContext.TraceIdentifier
            })
            {
                StatusCode = StatusCodes.Status403Forbidden
            };
            return;
        }

        var featureKey = $"hr.{_moduleCode}".ToLowerInvariant();
        var explicitFeature = summary.Features.FirstOrDefault(f =>
            string.Equals(f.FeatureCode, featureKey, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(f.FeatureCode, _moduleCode, StringComparison.OrdinalIgnoreCase));

        if (explicitFeature is { Enabled: false })
        {
            context.Result = new ObjectResult(new
            {
                message = explicitFeature.Reason,
                module = _moduleCode,
                planCode = summary.PlanCode,
                traceId = context.HttpContext.TraceIdentifier
            })
            {
                StatusCode = StatusCodes.Status403Forbidden
            };
            return;
        }

        await next();
    }
}
