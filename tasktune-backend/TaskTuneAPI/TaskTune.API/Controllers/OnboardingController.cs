using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support.Security;
using TaskTune.Application.Interfaces;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/onboarding")]
public sealed class OnboardingController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly IAuthService _authService;
    private readonly IConfiguration? _configuration;
    private readonly IWebHostEnvironment? _environment;

    public OnboardingController(
        TaskTuneDbContext db,
        IAuthService authService,
        IConfiguration? configuration = null,
        IWebHostEnvironment? environment = null)
    {
        _db = db;
        _authService = authService;
        _configuration = configuration;
        _environment = environment;
    }

    [HttpGet("plans")]
    [AllowAnonymous]
    public async Task<IActionResult> GetAvailablePlans(CancellationToken cancellationToken)
    {
        var plans = await _db.SubscriptionPlans
            .AsNoTracking()
            .Where(p => p.IsActive && p.Code != "legacy")
            .OrderBy(p => p.MonthlyPriceCents)
            .ThenBy(p => p.PlanId)
            .ToListAsync(cancellationToken);

        var planIds = plans.Select(p => p.PlanId).ToList();
        var features = await _db.SubscriptionPlanFeatures
            .AsNoTracking()
            .Where(f => planIds.Contains(f.PlanId))
            .ToListAsync(cancellationToken);

        return Ok(new
        {
            items = plans.Select(p => new
            {
                p.PlanId,
                p.Code,
                p.Name,
                p.Description,
                p.MaxUsers,
                p.MaxStorageBytes,
                p.MonthlyPriceCents,
                p.AnnualPriceCents,
                p.Currency,
                byokRequired = true,
                features = features.Where(f => f.PlanId == p.PlanId)
                    .OrderBy(f => f.FeatureCode)
                    .Select(f => new { f.FeatureCode, f.IsEnabled, f.LimitValue })
            })
        });
    }

    [HttpPost("workspaces")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> CreateWorkspace(
        [FromBody] CreateWorkspaceRequest request,
        CancellationToken cancellationToken)
    {
        if (request == null ||
            string.IsNullOrWhiteSpace(request.CompanyName) || request.CompanyName.Trim().Length > 150 ||
            string.IsNullOrWhiteSpace(request.FirstName) || request.FirstName.Trim().Length > 100 ||
            string.IsNullOrWhiteSpace(request.LastName) || request.LastName.Trim().Length > 100)
        {
            return BadRequest(new { message = "Company name, first name, and last name are required." });
        }

        var email = request.Email?.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(email) || email.Length > 255 ||
            !System.Net.Mail.MailAddress.TryCreate(email, out var parsed) ||
            !string.Equals(parsed.Address, email, StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(new { message = "A valid business email address is required." });
        }

        if (string.IsNullOrEmpty(request.Password) || request.Password.Length < 12)
            return BadRequest(new { message = "Password must be at least 12 characters." });

        if (!string.IsNullOrEmpty(request.ConfirmPassword) && request.Password != request.ConfirmPassword)
            return BadRequest(new { message = "Password and confirmation do not match." });

        if (await _db.Users.IgnoreQueryFilters().AnyAsync(u => u.Email.ToLower() == email, cancellationToken))
            return Conflict(new { message = "An account with this email already exists." });

        var requestedPlan = string.IsNullOrWhiteSpace(request.PlanCode)
            ? "starter"
            : request.PlanCode.Trim().ToLowerInvariant();

        var plan = await _db.SubscriptionPlans.FirstOrDefaultAsync(p => p.Code == requestedPlan && p.IsActive, cancellationToken)
            ?? await _db.SubscriptionPlans.FirstOrDefaultAsync(p => p.Code == "starter" && p.IsActive, cancellationToken)
            ?? await _db.SubscriptionPlans.FirstOrDefaultAsync(p => p.IsActive, cancellationToken);
        if (plan == null)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "No active subscription plans are provisioned." });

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

        var executiveDept = new Department
        {
            CompanyId = company.CompanyId,
            DepartmentName = "Executive & Strategy",
            Description = "Company leadership and strategic planning",
            CreatedAt = now,
            UpdatedAt = now
        };
        var engineeringDept = new Department
        {
            CompanyId = company.CompanyId,
            DepartmentName = string.IsNullOrWhiteSpace(request.InitialDepartment) ? "Product & Operations" : request.InitialDepartment.Trim(),
            Description = "Core execution and delivery team",
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Departments.AddRange(executiveDept, engineeringDept);
        await _db.SaveChangesAsync(cancellationToken);

        var ceoPosition = new Position
        {
            CompanyId = company.CompanyId,
            DepartmentId = executiveDept.DepartmentId,
            PositionTitle = "Chief Executive Officer",
            HierarchyLevel = 1,
            Responsibilities = "Overall workspace governance and company strategy",
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Positions.Add(ceoPosition);
        await _db.SaveChangesAsync(cancellationToken);

        var ceoUser = new User
        {
            CompanyId = company.CompanyId,
            Email = email,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
            FirstName = request.FirstName.Trim(),
            LastName = request.LastName.Trim(),
            FullName = _db.Database.IsRelational() ? null : $"{request.FirstName.Trim()} {request.LastName.Trim()}",
            Role = 4, // CEO
            DepartmentId = executiveDept.DepartmentId,
            PositionId = ceoPosition.PositionId,
            IsActive = true,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Users.Add(ceoUser);
        await _db.SaveChangesAsync(cancellationToken);

        var billingInterval = string.Equals(request.BillingInterval, "annual", StringComparison.OrdinalIgnoreCase)
            ? "annual"
            : "monthly";
        var planPriceCents = billingInterval == "annual" ? plan.AnnualPriceCents : plan.MonthlyPriceCents;

        _db.TenantSubscriptions.Add(new TenantSubscription
        {
            CompanyId = company.CompanyId,
            PlanId = plan.PlanId,
            Status = "Trial",
            StartsAt = now,
            EndsAt = now.AddDays(14),
            BillingInterval = billingInterval,
            PriceCents = planPriceCents,
            Currency = plan.Currency,
            CreatedAt = now,
            UpdatedAt = now
        });

        _db.TenantSubscriptionEvents.Add(new TenantSubscriptionEvent
        {
            CompanyId = company.CompanyId,
            ActorUserId = ceoUser.UserId,
            Action = "Assigned",
            NewPlanId = plan.PlanId,
            PreviousStatus = "None",
            NewStatus = "Trial",
            Reason = "Self-service 14-day workspace trial onboarding",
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

        _db.BillingCustomers.Add(new BillingCustomer
        {
            CompanyId = company.CompanyId,
            Provider = "sandbox",
            ExternalCustomerId = $"cus_tt_{company.CompanyId}_{Guid.NewGuid():N}"[..28],
            BillingEmail = email,
            CompanyLegalName = company.CompanyName,
            CreatedAt = now,
            UpdatedAt = now
        });

        await _db.SaveChangesAsync(cancellationToken);

        var session = await _authService.IssueSessionForUserAsync(
            ceoUser.UserId,
            Request.Headers.UserAgent.ToString(),
            HttpContext.Connection.RemoteIpAddress?.ToString());

        if (session != null && _configuration != null)
        {
            var isDev = _environment?.IsDevelopment() ?? true;
            RefreshTokenCookieHelper.AppendRefreshCookie(HttpContext, _configuration, session.RefreshToken, isDev, rememberMe: true);
            session = RefreshTokenCookieHelper.RedactIfBrowserClient(session, HttpContext, _configuration);
        }

        return StatusCode(StatusCodes.Status201Created, new
        {
            companyId = company.CompanyId,
            companyName = company.CompanyName,
            planCode = plan.Code,
            trialEndsAt = now.AddDays(14),
            session
        });
    }

    [HttpGet("state")]
    [Authorize]
    public async Task<IActionResult> GetState(CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var state = await _db.TenantOnboardingStates
            .AsNoTracking()
            .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, cancellationToken);

        var userCount = await _db.Users.CountAsync(u => u.IsActive, cancellationToken);
        var projectCount = await _db.Projects.CountAsync(cancellationToken);
        var deptCount = await _db.Departments.CountAsync(cancellationToken);

        return Ok(new
        {
            companyId = companyId.Value,
            currentStep = state?.CurrentStep ?? "profile",
            companyProfileCompleted = state?.CompanyProfileCompleted ?? true,
            departmentsSeeded = (state?.DepartmentsSeeded ?? false) || deptCount > 0,
            teamInvited = (state?.TeamInvited ?? false) || userCount > 1,
            firstProjectCreated = (state?.FirstProjectCreated ?? false) || projectCount > 0,
            aiConfigured = state?.AiConfigured ?? false,
            completedAt = state?.CompletedAt
        });
    }

    [HttpPut("state")]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> UpdateState([FromBody] UpdateOnboardingStateRequest request, CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var now = DateTime.UtcNow;
        var state = await _db.TenantOnboardingStates
            .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, cancellationToken);
        if (state == null)
        {
            state = new TenantOnboardingState { CompanyId = companyId.Value };
            _db.TenantOnboardingStates.Add(state);
        }

        if (!string.IsNullOrWhiteSpace(request.CurrentStep))
            state.CurrentStep = request.CurrentStep.Trim();
        if (request.CompanyProfileCompleted.HasValue) state.CompanyProfileCompleted = request.CompanyProfileCompleted.Value;
        if (request.DepartmentsSeeded.HasValue) state.DepartmentsSeeded = request.DepartmentsSeeded.Value;
        if (request.TeamInvited.HasValue) state.TeamInvited = request.TeamInvited.Value;
        if (request.FirstProjectCreated.HasValue) state.FirstProjectCreated = request.FirstProjectCreated.Value;
        if (request.AiConfigured.HasValue) state.AiConfigured = request.AiConfigured.Value;
        if (request.MarkComplete == true)
        {
            state.CurrentStep = "completed";
            state.CompletedAt = now;
        }
        state.UpdatedAt = now;

        await _db.SaveChangesAsync(cancellationToken);
        return Ok(state);
    }
}

public sealed record CreateWorkspaceRequest(
    string CompanyName,
    string FirstName,
    string LastName,
    string Email,
    string Password,
    string? ConfirmPassword = null,
    string? PlanCode = "starter",
    string? InitialDepartment = null,
    string? BillingInterval = "monthly");

public sealed record UpdateOnboardingStateRequest(
    string? CurrentStep,
    bool? CompanyProfileCompleted,
    bool? DepartmentsSeeded,
    bool? TeamInvited,
    bool? FirstProjectCreated,
    bool? AiConfigured,
    bool? MarkComplete);
