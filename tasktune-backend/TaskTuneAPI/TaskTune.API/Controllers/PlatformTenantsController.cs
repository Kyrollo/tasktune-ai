using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

/// <summary>
/// Cross-tenant tenant inventory, provisioning, AI kill switch, and lifecycle operations.
/// Access is granted exclusively to the server-configured PlatformAdmin JWT claim.
/// </summary>
[ApiController]
[Route("api/platform/tenants")]
[Authorize(Policy = "PlatformAdmin")]
public sealed class PlatformTenantsController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly TenantLifecycleService _lifecycle;
    private readonly TenantUsageMeterService _usage;

    public PlatformTenantsController(
        TaskTuneDbContext db,
        TenantLifecycleService lifecycle,
        TenantUsageMeterService usage)
    {
        _db = db;
        _lifecycle = lifecycle;
        _usage = usage;
    }

    [HttpGet]
    public async Task<IActionResult> GetTenants(
        [FromQuery] string? status = null,
        [FromQuery] string? search = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken cancellationToken = default)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);
        var query = _db.Companies.IgnoreQueryFilters().AsNoTracking()
            .Where(company => !company.IsPlatformHost);

        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalized = status.Trim();
            if (normalized is not ("Active" or "Suspended"))
                return BadRequest(new { message = "Status must be Active or Suspended." });
            query = query.Where(company => company.Status == normalized);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(company => company.CompanyName.Contains(term));
        }

        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .OrderBy(company => company.CompanyId)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(company => new
            {
                company.CompanyId,
                company.CompanyName,
                company.Status,
                company.AiSuspended,
                company.AiSuspensionReason,
                company.CreatedAt,
                company.SuspendedAt,
                ActiveUserCount = _db.Users.IgnoreQueryFilters()
                    .Count(user => user.CompanyId == company.CompanyId && user.IsActive),
                PlanCode = _db.TenantSubscriptions.IgnoreQueryFilters()
                    .Where(s => s.CompanyId == company.CompanyId)
                    .Select(s => s.Plan.Code)
                    .FirstOrDefault()
            })
            .ToListAsync(cancellationToken);

        return Ok(new { items, totalCount = total, page, pageSize });
    }

    [HttpGet("{companyId:int}")]
    public async Task<IActionResult> GetTenant(int companyId, CancellationToken cancellationToken)
    {
        var company = await _db.Companies.IgnoreQueryFilters().AsNoTracking()
            .Where(item => item.CompanyId == companyId)
            .Select(item => new
            {
                item.CompanyId,
                item.CompanyName,
                item.Status,
                item.AiSuspended,
                item.AiSuspensionReason,
                item.CreatedAt,
                item.UpdatedAt,
                item.SuspendedAt,
                ActiveUserCount = _db.Users.IgnoreQueryFilters()
                    .Count(user => user.CompanyId == item.CompanyId && user.IsActive),
                TotalUserCount = _db.Users.IgnoreQueryFilters()
                    .Count(user => user.CompanyId == item.CompanyId)
            })
            .SingleOrDefaultAsync(cancellationToken);
        if (company == null) return NotFound();

        var lifecycle = await _db.TenantLifecycleEvents.IgnoreQueryFilters().AsNoTracking()
            .Where(item => item.CompanyId == companyId)
            .OrderByDescending(item => item.CreatedAt)
            .Take(100)
            .Select(item => new
            {
                item.EventId, item.ActorUserId, item.Action,
                item.PreviousStatus, item.NewStatus, item.Reason, item.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new { company, lifecycle });
    }

    [HttpPost]
    public async Task<IActionResult> CreateTenant(
        [FromBody] CreatePlatformTenantRequest request,
        CancellationToken cancellationToken)
    {
        var actorId = GetCurrentUserId();
        if (actorId == null) return Unauthorized();
        if (request == null || string.IsNullOrWhiteSpace(request.CompanyName) || request.CompanyName.Trim().Length > 150)
            return BadRequest(new { message = "A company name up to 150 characters is required." });

        var ownerEmail = request.OwnerEmail?.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(ownerEmail) ||
            string.IsNullOrWhiteSpace(request.OwnerFirstName) ||
            string.IsNullOrWhiteSpace(request.OwnerLastName) ||
            string.IsNullOrWhiteSpace(request.OwnerPassword) ||
            request.OwnerPassword.Length < 12)
        {
            return BadRequest(new { message = "Valid owner email, names, and password (12+ chars) are required." });
        }

        if (await _db.Users.IgnoreQueryFilters().AnyAsync(u => u.Email.ToLower() == ownerEmail, cancellationToken))
            return Conflict(new { message = "Owner email already exists." });

        var planCode = string.IsNullOrWhiteSpace(request.PlanCode) ? "starter" : request.PlanCode.Trim().ToLowerInvariant();
        var plan = await _db.SubscriptionPlans.FirstOrDefaultAsync(p => p.Code == planCode && p.IsActive, cancellationToken)
            ?? await _db.SubscriptionPlans.FirstOrDefaultAsync(p => p.IsActive, cancellationToken);
        if (plan == null)
            return Conflict(new { message = "No active subscription plan exists to assign to the new workspace." });

        var now = DateTime.UtcNow;
        var company = new Company
        {
            CompanyName = request.CompanyName.Trim(),
            SettingsJson = "{}",
            Status = "Active",
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Companies.Add(company);
        await _db.SaveChangesAsync(cancellationToken);

        var dept = new Department
        {
            CompanyId = company.CompanyId,
            DepartmentName = "Executive & Operations",
            Description = "Core leadership and company operations",
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Departments.Add(dept);
        await _db.SaveChangesAsync(cancellationToken);

        var pos = new Position
        {
            CompanyId = company.CompanyId,
            DepartmentId = dept.DepartmentId,
            PositionTitle = "Chief Executive Officer",
            HierarchyLevel = 1,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Positions.Add(pos);
        await _db.SaveChangesAsync(cancellationToken);

        var owner = new User
        {
            CompanyId = company.CompanyId,
            Email = ownerEmail,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.OwnerPassword),
            FirstName = request.OwnerFirstName.Trim(),
            LastName = request.OwnerLastName.Trim(),
            FullName = _db.Database.IsRelational() ? null : $"{request.OwnerFirstName.Trim()} {request.OwnerLastName.Trim()}",
            Role = 4, // CEO
            DepartmentId = dept.DepartmentId,
            PositionId = pos.PositionId,
            IsActive = true,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Users.Add(owner);

        _db.TenantSubscriptions.Add(new TenantSubscription
        {
            CompanyId = company.CompanyId,
            PlanId = plan.PlanId,
            Status = string.Equals(request.SubscriptionStatus, "Trial", StringComparison.OrdinalIgnoreCase) ? "Trial" : "Active",
            StartsAt = now,
            EndsAt = string.Equals(request.SubscriptionStatus, "Trial", StringComparison.OrdinalIgnoreCase) ? now.AddDays(14) : null,
            BillingInterval = "monthly",
            PriceCents = plan.MonthlyPriceCents,
            Currency = plan.Currency,
            CreatedAt = now,
            UpdatedAt = now
        });

        _db.TenantSubscriptionEvents.Add(new TenantSubscriptionEvent
        {
            CompanyId = company.CompanyId,
            ActorUserId = actorId.Value,
            Action = "Assigned",
            NewPlanId = plan.PlanId,
            PreviousStatus = "None",
            NewStatus = string.Equals(request.SubscriptionStatus, "Trial", StringComparison.OrdinalIgnoreCase) ? "Trial" : "Active",
            Reason = "Initial platform provisioning",
            CreatedAt = now
        });

        _db.TenantOnboardingStates.Add(new TenantOnboardingState
        {
            CompanyId = company.CompanyId,
            CurrentStep = "team",
            CompanyProfileCompleted = true,
            DepartmentsSeeded = true,
            UpdatedAt = now
        });

        _db.PlatformAuditLogs.Add(new PlatformAuditLog
        {
            ActorUserId = actorId.Value,
            TargetCompanyId = company.CompanyId,
            Action = "TENANT_CREATED",
            TargetType = "Company",
            TargetId = company.CompanyId.ToString(),
            Reason = "Platform administrator workspace creation",
            MetadataJson = JsonSerializer.Serialize(new { company.CompanyName, ownerEmail, planCode = plan.Code }),
            IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
            CreatedAt = now
        });

        await _db.SaveChangesAsync(cancellationToken);

        return CreatedAtAction(nameof(GetTenant), new { companyId = company.CompanyId }, new
        {
            company.CompanyId,
            company.CompanyName,
            company.Status,
            planCode = plan.Code,
            ownerUserId = owner.UserId,
            ownerEmail = owner.Email
        });
    }

    [HttpPost("{companyId:int}/ai-access")]
    public async Task<IActionResult> SetAiAccess(
        int companyId,
        [FromBody] PlatformAiAccessRequest request,
        CancellationToken cancellationToken)
    {
        var actorId = GetCurrentUserId();
        if (actorId == null) return Unauthorized();
        var reason = request?.Reason?.Trim() ?? string.Empty;
        if (reason.Length is < 10 or > 500)
            return BadRequest(new { message = "A reason between 10 and 500 characters is required." });

        var company = await _db.Companies.IgnoreQueryFilters()
            .SingleOrDefaultAsync(c => c.CompanyId == companyId, cancellationToken);
        if (company == null) return NotFound();
        if (company.IsPlatformHost)
            return Conflict(new { message = "The internal platform host record cannot be modified as a customer tenant." });

        var previous = company.AiSuspended;
        company.AiSuspended = request!.SuspendAi;
        company.AiSuspensionReason = request.SuspendAi ? reason : null;
        company.UpdatedAt = DateTime.UtcNow;

        _db.PlatformAuditLogs.Add(new PlatformAuditLog
        {
            ActorUserId = actorId.Value,
            TargetCompanyId = companyId,
            Action = request.SuspendAi ? "AI_SUSPENDED" : "AI_RESTORED",
            TargetType = "Company",
            TargetId = companyId.ToString(),
            Reason = reason,
            MetadataJson = JsonSerializer.Serialize(new { previousAiSuspended = previous, aiSuspended = company.AiSuspended }),
            IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
            CreatedAt = DateTime.UtcNow
        });

        await _db.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            companyId,
            company.AiSuspended,
            company.AiSuspensionReason,
            message = company.AiSuspended ? "AI access suspended for tenant." : "AI access restored for tenant."
        });
    }

    [HttpGet("{companyId:int}/usage")]
    public async Task<IActionResult> GetTenantUsage(
        int companyId,
        [FromQuery] int? year = null,
        [FromQuery] int? month = null,
        CancellationToken cancellationToken = default)
    {
        if ((year.HasValue && !month.HasValue) || (!year.HasValue && month.HasValue))
            return BadRequest(new { message = "Year and month must be supplied together." });

        var now = DateTime.UtcNow;
        var selectedYear = year ?? now.Year;
        var selectedMonth = month ?? now.Month;
        if (selectedYear is < 2000 or > 2100 || selectedMonth is < 1 or > 12)
            return BadRequest(new { message = "The requested UTC year/month is invalid." });

        try
        {
            var summary = await _usage.GetPlatformTenantSummaryAsync(
                companyId, selectedYear, selectedMonth, cancellationToken);
            return Ok(summary);
        }
        catch (KeyNotFoundException)
        {
            return NotFound();
        }
    }

    [HttpPost("{companyId:int}/suspend")]
    public Task<IActionResult> SuspendTenant(
        int companyId, [FromBody] TenantLifecycleReasonRequest request,
        CancellationToken cancellationToken) =>
        ChangeTenantStatus(companyId, request, suspend: true, cancellationToken);

    [HttpPost("{companyId:int}/reactivate")]
    public Task<IActionResult> ReactivateTenant(
        int companyId, [FromBody] TenantLifecycleReasonRequest request,
        CancellationToken cancellationToken) =>
        ChangeTenantStatus(companyId, request, suspend: false, cancellationToken);

    private async Task<IActionResult> ChangeTenantStatus(
        int companyId, TenantLifecycleReasonRequest request, bool suspend,
        CancellationToken cancellationToken)
    {
        var actorId = GetCurrentUserId();
        if (actorId == null) return Unauthorized();

        var reason = request?.Reason ?? string.Empty;
        if (string.IsNullOrWhiteSpace(reason) || reason.Trim().Length is < 10 or > 1000)
            return BadRequest(new { message = "A platform-operation reason between 10 and 1,000 characters is required." });

        var targetCompany = await _db.Companies.IgnoreQueryFilters().AsNoTracking()
            .Where(c => c.CompanyId == companyId)
            .Select(c => new { c.CompanyId, c.IsPlatformHost })
            .SingleOrDefaultAsync(cancellationToken);
        if (targetCompany == null) return NotFound();
        if (targetCompany.IsPlatformHost)
            return Conflict(new { message = "The internal platform host record cannot be suspended as a customer tenant." });

        var result = suspend
            ? await _lifecycle.SuspendAsync(companyId, actorId.Value, reason, cancellationToken)
            : await _lifecycle.ReactivateAsync(companyId, actorId.Value, reason, cancellationToken);

        if (result == TenantLifecycleChangeResult.Success)
        {
            _db.PlatformAuditLogs.Add(new PlatformAuditLog
            {
                ActorUserId = actorId.Value,
                TargetCompanyId = companyId,
                Action = suspend ? "TENANT_SUSPENDED" : "TENANT_REACTIVATED",
                TargetType = "Company",
                TargetId = companyId.ToString(),
                Reason = reason.Trim(),
                IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                CreatedAt = DateTime.UtcNow
            });
            await _db.SaveChangesAsync(cancellationToken);
        }

        return result switch
        {
            TenantLifecycleChangeResult.Success => Ok(new
            {
                companyId,
                status = suspend ? "Suspended" : "Active",
                message = suspend ? "Tenant suspended." : "Tenant reactivated."
            }),
            TenantLifecycleChangeResult.NotFound => NotFound(),
            TenantLifecycleChangeResult.ActorNotFound => Unauthorized(),
            TenantLifecycleChangeResult.InvalidReason => BadRequest(new { message = "A reason between 10 and 1,000 characters is required." }),
            TenantLifecycleChangeResult.AlreadyInState => Conflict(new { message = suspend ? "Tenant is already suspended." : "Tenant is already active." }),
            _ => Conflict(new { message = "Tenant has an unsupported lifecycle state." })
        };
    }
}

public sealed class TenantLifecycleReasonRequest
{
    public string? Reason { get; set; }
}

public sealed record CreatePlatformTenantRequest(
    string CompanyName,
    string OwnerEmail,
    string OwnerFirstName,
    string OwnerLastName,
    string OwnerPassword,
    string? PlanCode = "starter",
    string? SubscriptionStatus = "Active");

public sealed record PlatformAiAccessRequest(bool SuspendAi, string Reason);
