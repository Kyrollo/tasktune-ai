using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/platform/plans")]
[Authorize(Policy = "PlatformAdmin")]
public sealed class PlatformPlansController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly TenantSubscriptionAdministrationService _administration;

    public PlatformPlansController(TaskTuneDbContext db, TenantSubscriptionAdministrationService administration)
    { _db = db; _administration = administration; }

    [HttpGet]
    public async Task<IActionResult> GetPlans(CancellationToken cancellationToken)
    {
        var plans = await _db.SubscriptionPlans.AsNoTracking().OrderBy(plan => plan.MonthlyPriceCents).ThenBy(plan => plan.Code)
            .Select(plan => new
            {
                plan.PlanId, plan.Code, plan.Name, plan.Description, plan.IsActive,
                plan.MaxUsers, plan.MaxStorageBytes,
                plan.MonthlyPriceCents, plan.AnnualPriceCents, plan.Currency,
                plan.CreatedAt, plan.UpdatedAt
            }).ToListAsync(cancellationToken);
        var features = await _db.SubscriptionPlanFeatures.AsNoTracking().ToListAsync(cancellationToken);
        return Ok(new
        {
            items = plans.Select(plan => new
            {
                plan.PlanId, plan.Code, plan.Name, plan.Description, plan.IsActive,
                plan.MaxUsers, plan.MaxStorageBytes,
                plan.MonthlyPriceCents, plan.AnnualPriceCents, plan.Currency,
                plan.CreatedAt, plan.UpdatedAt,
                features = features.Where(feature => feature.PlanId == plan.PlanId)
                    .Select(feature => new { feature.FeatureCode, feature.IsEnabled, feature.LimitValue })
            })
        });
    }

    [HttpPut("{planId:int}/features/{featureCode}")]
    public async Task<IActionResult> SetFeature(
        int planId, string featureCode, [FromBody] SetPlanFeatureRequest request,
        CancellationToken cancellationToken)
    {
        var actorId = GetCurrentUserId();
        if (actorId == null) return Unauthorized();
        var result = await _administration.SetFeatureAsync(planId, featureCode, request.IsEnabled, request.LimitValue, cancellationToken);
        if (result.Result != PlanAdministrationResult.Success)
            return MapError(result.Result);

        _db.PlatformAuditLogs.Add(new PlatformAuditLog
        {
            ActorUserId = actorId.Value,
            Action = "PLAN_FEATURE_UPDATED",
            TargetType = "SubscriptionPlanFeature",
            TargetId = $"{planId}:{result.Feature!.FeatureCode}",
            Reason = "Platform feature gate updated",
            MetadataJson = JsonSerializer.Serialize(result.Feature),
            IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
            CreatedAt = DateTime.UtcNow
        });
        await _db.SaveChangesAsync(cancellationToken);

        return Ok(new { planId, result.Feature!.FeatureCode, result.Feature.IsEnabled, result.Feature.LimitValue });
    }

    private IActionResult MapError(PlanAdministrationResult result) => result switch
    {
        PlanAdministrationResult.InvalidInput => BadRequest(new { message = "The plan or feature fields are invalid." }),
        PlanAdministrationResult.AlreadyExists => Conflict(new { message = "A plan with this code already exists." }),
        PlanAdministrationResult.NotFound => NotFound(),
        _ => Conflict(new { message = "The plan operation could not be completed." })
    };
}

public sealed record SetPlanFeatureRequest(bool IsEnabled, int? LimitValue);
