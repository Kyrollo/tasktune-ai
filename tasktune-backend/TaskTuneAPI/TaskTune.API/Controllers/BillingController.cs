using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.API.Support.Billing;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/billing")]
[Authorize]
public sealed class BillingController : BaseApiController
{
    private readonly TaskTuneDbContext _db;
    private readonly TenantUsageMeterService _usage;
    private readonly IConfiguration _configuration;
    private readonly IWebHostEnvironment _environment;
    private readonly BillingCheckoutAdapterRegistry _checkoutAdapters;

    public BillingController(
        TaskTuneDbContext db,
        TenantUsageMeterService usage,
        IConfiguration configuration,
        IWebHostEnvironment env,
        BillingCheckoutAdapterRegistry? checkoutAdapters = null)
    {
        _db = db;
        _usage = usage;
        _configuration = configuration;
        _environment = env;
        _checkoutAdapters = checkoutAdapters ?? new BillingCheckoutAdapterRegistry([new SandboxBillingCheckoutAdapter()]);
    }

    [HttpGet("plans")]
    public async Task<IActionResult> GetPlans(CancellationToken cancellationToken)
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
                p.MonthlyAiTokenLimit,
                p.MonthlyPriceCents,
                p.AnnualPriceCents,
                p.Currency,
                features = features.Where(f => f.PlanId == p.PlanId)
                    .OrderBy(f => f.FeatureCode)
                    .Select(f => new { f.FeatureCode, f.IsEnabled, f.LimitValue })
            })
        });
    }

    [HttpGet("summary")]
    public async Task<IActionResult> GetSummary(CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        if (companyId == null) return Unauthorized();

        var company = await _db.Companies.AsNoTracking()
            .Where(c => c.CompanyId == companyId.Value)
            .Select(c => new { c.CompanyId, c.CompanyName, c.Status, c.AiSuspended, c.AiSuspensionReason })
            .FirstOrDefaultAsync(cancellationToken);
        if (company == null) return NotFound();

        var subscription = await _db.TenantSubscriptions.AsNoTracking()
            .Include(s => s.Plan)
            .Where(s => s.CompanyId == companyId.Value)
            .Select(s => new
            {
                s.SubscriptionId,
                s.PlanId,
                planCode = s.Plan.Code,
                planName = s.Plan.Name,
                s.Status,
                s.BillingInterval,
                s.PriceCents,
                s.Currency,
                s.CancelAtPeriodEnd,
                s.StartsAt,
                s.EndsAt,
                s.ExternalSubscriptionId,
                s.Plan.MaxUsers,
                s.Plan.MaxStorageBytes,
                s.Plan.MonthlyAiTokenLimit
            })
            .SingleOrDefaultAsync(cancellationToken);

        var now = DateTime.UtcNow;
        var usage = await _usage.GetCurrentTenantSummaryAsync(now.Year, now.Month, cancellationToken);
        var yearMonth = now.Year * 100 + now.Month;
        var activeReservedTokens = await _db.TenantAiUsageReservations.AsNoTracking()
            .Where(r => r.CompanyId == companyId.Value && r.PeriodYearMonth == yearMonth && r.Status == "Reserved" && r.ExpiresAt > now)
            .Select(r => (long?)r.ReservedTokens)
            .SumAsync(cancellationToken) ?? 0L;

        var customer = await _db.BillingCustomers.AsNoTracking()
            .Where(c => c.CompanyId == companyId.Value)
            .Select(c => new { c.BillingEmail, c.CompanyLegalName, c.TaxId, c.Provider, c.ExternalCustomerId })
            .SingleOrDefaultAsync(cancellationToken);

        var invoices = await _db.BillingInvoices.AsNoTracking()
            .Where(i => i.CompanyId == companyId.Value)
            .OrderByDescending(i => i.IssuedAt)
            .Take(24)
            .Select(i => new
            {
                i.InvoiceId,
                i.InvoiceNumber,
                i.Status,
                i.AmountCents,
                i.Currency,
                i.BillingInterval,
                i.PlanCode,
                i.PeriodStart,
                i.PeriodEnd,
                i.IssuedAt,
                i.PaidAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new
        {
            company,
            subscription,
            usage,
            activeReservedTokens,
            customer,
            invoices,
            providerMode = ResolveBillingProvider()
        });
    }

    [HttpPut("customer")]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> UpsertCustomer([FromBody] UpdateBillingCustomerRequest request, CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();
        if (request == null || string.IsNullOrWhiteSpace(request.BillingEmail) || request.BillingEmail.Trim().Length > 255)
            return BadRequest(new { message = "A valid billing email address is required." });

        var email = request.BillingEmail.Trim().ToLowerInvariant();
        if (!System.Net.Mail.MailAddress.TryCreate(email, out _))
            return BadRequest(new { message = "Billing email format is invalid." });

        var now = DateTime.UtcNow;
        var customer = await _db.BillingCustomers.SingleOrDefaultAsync(c => c.CompanyId == companyId.Value, cancellationToken);
        if (customer == null)
        {
            customer = new BillingCustomer
            {
                CompanyId = companyId.Value,
                Provider = ResolveBillingProvider(),
                ExternalCustomerId = $"cus_tt_{companyId.Value}_{Guid.NewGuid():N}"[..28],
                BillingEmail = email,
                CompanyLegalName = request.CompanyLegalName?.Trim(),
                TaxId = request.TaxId?.Trim(),
                CreatedAt = now,
                UpdatedAt = now
            };
            _db.BillingCustomers.Add(customer);
        }
        else
        {
            customer.BillingEmail = email;
            customer.CompanyLegalName = request.CompanyLegalName?.Trim();
            customer.TaxId = request.TaxId?.Trim();
            customer.UpdatedAt = now;
        }

        await _db.SaveChangesAsync(cancellationToken);
        await AuditLogWriter.WriteAsync(_db, HttpContext, userId, action: "UPDATE",
            resourceType: "BillingCustomer", resourceId: customer.BillingCustomerId,
            after: new { customer.BillingEmail, customer.CompanyLegalName, customer.TaxId });

        return Ok(new { customer.BillingCustomerId, customer.BillingEmail, customer.CompanyLegalName, customer.TaxId });
    }

    [HttpPost("checkout-session")]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> CreateCheckoutSession(
        [FromBody] CreateCheckoutSessionRequest request,
        CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();
        if (request == null || string.IsNullOrWhiteSpace(request.PlanCode))
            return BadRequest(new { message = "PlanCode is required." });

        var interval = string.Equals(request.BillingInterval, "annual", StringComparison.OrdinalIgnoreCase)
            ? "annual"
            : "monthly";
        var planCode = request.PlanCode.Trim().ToLowerInvariant();
        var plan = await _db.SubscriptionPlans
            .SingleOrDefaultAsync(p => p.Code == planCode && p.IsActive, cancellationToken);
        if (plan == null)
            return NotFound(new { message = "The selected subscription plan was not found." });

        var now = DateTime.UtcNow;
        var amountCents = interval == "annual" ? plan.AnnualPriceCents : plan.MonthlyPriceCents;
        var token = $"chk_{Guid.NewGuid():N}";
        var provider = ResolveBillingProvider();
        IBillingCheckoutAdapter adapter;
        try
        {
            adapter = _checkoutAdapters.Resolve(provider);
        }
        catch (NotSupportedException)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "The configured billing checkout provider is not integrated." });
        }
        if (string.Equals(adapter.ProviderCode, "sandbox", StringComparison.OrdinalIgnoreCase) && !IsSandboxBillingEnabled())
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Sandbox checkout is disabled in this environment." });

        var checkout = adapter.CreateCheckout(token);

        var session = new BillingCheckoutSession
        {
            CompanyId = companyId.Value,
            RequestedByUserId = userId.Value,
            PlanId = plan.PlanId,
            BillingInterval = interval,
            Provider = provider,
            SessionToken = token,
            ExternalSessionId = checkout.ExternalSessionId,
            Status = "Pending",
            AmountCents = amountCents,
            Currency = plan.Currency,
            CheckoutUrl = checkout.CheckoutUrl,
            CreatedAt = now,
            ExpiresAt = now.AddHours(2)
        };
        _db.BillingCheckoutSessions.Add(session);
        await _db.SaveChangesAsync(cancellationToken);

        return CreatedAtAction(nameof(GetSummary), new { }, new
        {
            session.CheckoutSessionId,
            session.SessionToken,
            session.ExternalSessionId,
            session.Provider,
            planCode = plan.Code,
            planName = plan.Name,
            session.BillingInterval,
            session.AmountCents,
            session.Currency,
            session.Status,
            session.CheckoutUrl,
            sandboxCanCompleteDirectly = CanUseSandboxCompletion(provider)
        });
    }

    [HttpPost("checkout-session/{sessionToken}/complete")]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> CompleteSandboxCheckout(string sessionToken, CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var provider = ResolveBillingProvider();
        if (!CanUseSandboxCompletion(provider))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Direct sandbox checkout completion is disabled in live billing mode; wait for webhook confirmation." });

        var session = await _db.BillingCheckoutSessions
            .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value && s.SessionToken == sessionToken, cancellationToken);
        if (session == null) return NotFound();
        if (session.Status == "Completed")
            return Ok(new { message = "Checkout session already completed.", session.Status });
        if (session.ExpiresAt <= DateTime.UtcNow)
            return BadRequest(new { message = "Checkout session has expired." });

        var plan = await _db.SubscriptionPlans.SingleOrDefaultAsync(p => p.PlanId == session.PlanId, cancellationToken);
        if (plan == null || !plan.IsActive)
            return Conflict(new { message = "Plan is no longer active." });

        var now = DateTime.UtcNow;
        var periodEnd = session.BillingInterval == "annual" ? now.AddYears(1) : now.AddMonths(1);

        var subscription = await _db.TenantSubscriptions
            .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, cancellationToken);

        var prevPlanId = subscription?.PlanId;
        var prevStatus = subscription?.Status ?? "None";

        if (subscription == null)
        {
            subscription = new TenantSubscription
            {
                CompanyId = companyId.Value,
                PlanId = plan.PlanId,
                Status = "Active",
                StartsAt = now,
                EndsAt = periodEnd,
                CancelAtPeriodEnd = false,
                BillingInterval = session.BillingInterval,
                ExternalSubscriptionId = $"sub_tt_{companyId.Value}_{Guid.NewGuid():N}"[..28],
                PriceCents = session.AmountCents,
                Currency = session.Currency,
                CreatedAt = now,
                UpdatedAt = now
            };
            _db.TenantSubscriptions.Add(subscription);
        }
        else
        {
            subscription.PlanId = plan.PlanId;
            subscription.Status = "Active";
            subscription.StartsAt = now;
            subscription.EndsAt = periodEnd;
            subscription.CancelAtPeriodEnd = false;
            subscription.BillingInterval = session.BillingInterval;
            subscription.PriceCents = session.AmountCents;
            subscription.Currency = session.Currency;
            subscription.UpdatedAt = now;
        }

        await _db.SaveChangesAsync(cancellationToken);

        session.Status = "Completed";
        session.CompletedAt = now;

        _db.TenantSubscriptionEvents.Add(new TenantSubscriptionEvent
        {
            CompanyId = companyId.Value,
            ActorUserId = userId.Value,
            Action = prevPlanId.HasValue ? "PlanChanged" : "Assigned",
            PreviousPlanId = prevPlanId,
            NewPlanId = plan.PlanId,
            PreviousStatus = prevStatus,
            NewStatus = "Active",
            Reason = $"Self-service checkout upgrade to {plan.Code} ({session.BillingInterval})",
            CreatedAt = now
        });

        var invoice = new BillingInvoice
        {
            CompanyId = companyId.Value,
            SubscriptionId = subscription.SubscriptionId,
            InvoiceNumber = $"INV-{now:yyyyMMdd}-{companyId.Value}-{Random.Shared.Next(1000, 9999)}",
            ExternalInvoiceId = $"in_sbx_{Guid.NewGuid():N}"[..24],
            Status = "Paid",
            AmountCents = session.AmountCents,
            Currency = session.Currency,
            BillingInterval = session.BillingInterval,
            PlanCode = plan.Code,
            PeriodStart = now,
            PeriodEnd = periodEnd,
            IssuedAt = now,
            PaidAt = now
        };
        _db.BillingInvoices.Add(invoice);
        await _db.SaveChangesAsync(cancellationToken);

        await AuditLogWriter.WriteAsync(_db, HttpContext, userId, action: "UPGRADE",
            resourceType: "TenantSubscription", resourceId: subscription.SubscriptionId,
            after: new { planCode = plan.Code, session.BillingInterval, invoice.InvoiceNumber, invoice.AmountCents });

        return Ok(new
        {
            message = $"Subscription upgraded to {plan.Name}.",
            planCode = plan.Code,
            status = subscription.Status,
            invoiceNumber = invoice.InvoiceNumber
        });
    }

    [HttpPost("cancel")]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> CancelAtPeriodEnd(CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var subscription = await _db.TenantSubscriptions
            .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, cancellationToken);
        if (subscription == null) return NotFound(new { message = "No subscription found." });

        subscription.CancelAtPeriodEnd = true;
        subscription.UpdatedAt = DateTime.UtcNow;

        _db.TenantSubscriptionEvents.Add(new TenantSubscriptionEvent
        {
            CompanyId = companyId.Value,
            ActorUserId = userId.Value,
            Action = "StatusChanged",
            PreviousPlanId = subscription.PlanId,
            NewPlanId = subscription.PlanId,
            PreviousStatus = subscription.Status,
            NewStatus = subscription.Status,
            Reason = "Customer scheduled cancellation at period end",
            CreatedAt = DateTime.UtcNow
        });

        await _db.SaveChangesAsync(cancellationToken);
        return Ok(new { message = "Subscription scheduled to cancel at period end.", cancelAtPeriodEnd = true });
    }

    [HttpPost("reactivate")]
    [Authorize(Roles = "CEO,Admin")]
    public async Task<IActionResult> ReactivateSubscription(CancellationToken cancellationToken)
    {
        var companyId = GetCurrentCompanyId();
        var userId = GetCurrentUserId();
        if (companyId == null || userId == null) return Unauthorized();

        var subscription = await _db.TenantSubscriptions
            .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, cancellationToken);
        if (subscription == null) return NotFound(new { message = "No subscription found." });

        var prevStatus = subscription.Status;
        subscription.CancelAtPeriodEnd = false;
        if (subscription.Status == "Cancelled")
            subscription.Status = "Active";
        subscription.UpdatedAt = DateTime.UtcNow;

        _db.TenantSubscriptionEvents.Add(new TenantSubscriptionEvent
        {
            CompanyId = companyId.Value,
            ActorUserId = userId.Value,
            Action = "StatusChanged",
            PreviousPlanId = subscription.PlanId,
            NewPlanId = subscription.PlanId,
            PreviousStatus = prevStatus,
            NewStatus = subscription.Status,
            Reason = "Customer reactivated subscription auto-renewal",
            CreatedAt = DateTime.UtcNow
        });

        await _db.SaveChangesAsync(cancellationToken);
        return Ok(new { message = "Subscription auto-renewal reactivated.", status = subscription.Status, cancelAtPeriodEnd = false });
    }

    private string ResolveBillingProvider() =>
        string.IsNullOrWhiteSpace(_configuration["Billing:Provider"])
            ? _environment.IsDevelopment() ? "sandbox" : "unconfigured"
            : _configuration["Billing:Provider"]!.Trim().ToLowerInvariant();

    private bool CanUseSandboxCompletion(string provider)
    {
        try
        {
            return _checkoutAdapters.Resolve(provider).SupportsDirectCompletion && IsSandboxBillingEnabled();
        }
        catch (NotSupportedException)
        {
            return false;
        }
    }

    private bool IsSandboxBillingEnabled() =>
        _environment.IsDevelopment() ||
        (_environment.IsStaging() && _configuration.GetValue<bool>("Billing:EnableSandboxInStaging"));
}

public sealed record UpdateBillingCustomerRequest(string BillingEmail, string? CompanyLegalName, string? TaxId);
public sealed record CreateCheckoutSessionRequest(string PlanCode, string? BillingInterval = "monthly");
