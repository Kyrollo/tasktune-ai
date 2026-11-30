using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using TaskTune.API.Support;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/billing/webhooks")]
public sealed class BillingWebhooksController : ControllerBase
{
    private readonly TaskTuneDbContext _db;
    private readonly IConfiguration _configuration;

    public BillingWebhooksController(TaskTuneDbContext db, IConfiguration configuration)
    {
        _db = db;
        _configuration = configuration;
    }

    [HttpPost]
    [AllowAnonymous]
    public async Task<IActionResult> ReceiveWebhook(CancellationToken cancellationToken)
    {
        var secret = _configuration["Billing:WebhookSecret"];
        if (string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 16)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Billing webhook verification is not configured." });

        using var reader = new StreamReader(Request.Body, Encoding.UTF8);
        var rawBody = await reader.ReadToEndAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(rawBody))
            return BadRequest(new { message = "Empty webhook body." });

        var sandboxSig = Request.Headers["X-TaskTune-Webhook-Signature"].ToString().Trim();
        var stripeSig = Request.Headers["Stripe-Signature"].ToString().Trim();
        var signatureValid = !string.IsNullOrWhiteSpace(stripeSig)
            ? BillingWebhookVerifier.VerifyStripeSignature(rawBody, secret, stripeSig)
            : BillingWebhookVerifier.VerifySandboxSignature(rawBody, secret, sandboxSig);
        if (!signatureValid)
            return Unauthorized(new { message = "Invalid webhook signature." });

        BillingWebhookPayload? payload;
        try
        {
            payload = JsonSerializer.Deserialize<BillingWebhookPayload>(rawBody,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        }
        catch (JsonException)
        {
            return BadRequest(new { message = "Malformed webhook JSON." });
        }

        if (payload == null || string.IsNullOrWhiteSpace(payload.EventId) || string.IsNullOrWhiteSpace(payload.EventType))
            return BadRequest(new { message = "EventId and EventType are required." });

        var provider = string.IsNullOrWhiteSpace(payload.Provider) ? "sandbox" : payload.Provider.Trim().ToLowerInvariant();
        var duplicate = await _db.BillingWebhookEvents
            .AnyAsync(e => e.Provider == provider && e.ExternalEventId == payload.EventId.Trim(), cancellationToken);
        if (duplicate)
            return Ok(new { received = true, deduplicated = true });

        var payloadHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(rawBody)));
        var webhookEvent = new BillingWebhookEvent
        {
            Provider = provider,
            ExternalEventId = payload.EventId.Trim(),
            EventType = payload.EventType.Trim(),
            CompanyId = payload.CompanyId,
            PayloadHash = payloadHash,
            Status = "Processed",
            ReceivedAt = DateTime.UtcNow,
            ProcessedAt = DateTime.UtcNow
        };

        try
        {
            await ApplyEventAsync(payload, cancellationToken);
        }
        catch (Exception ex)
        {
            webhookEvent.Status = "Failed";
            webhookEvent.ErrorMessage = ex.Message.Length > 900 ? ex.Message[..900] : ex.Message;
        }

        _db.BillingWebhookEvents.Add(webhookEvent);
        await _db.SaveChangesAsync(cancellationToken);

        return webhookEvent.Status == "Processed"
            ? Ok(new { received = true, eventId = webhookEvent.ExternalEventId })
            : UnprocessableEntity(new { message = webhookEvent.ErrorMessage });
    }

    private async System.Threading.Tasks.Task ApplyEventAsync(BillingWebhookPayload payload, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;

        if (string.Equals(payload.EventType, "checkout.session.completed", StringComparison.OrdinalIgnoreCase) &&
            !string.IsNullOrWhiteSpace(payload.SessionToken))
        {
            var session = await _db.BillingCheckoutSessions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.SessionToken == payload.SessionToken.Trim(), cancellationToken);
            if (session == null) throw new InvalidOperationException("Checkout session was not found.");

            var plan = await _db.SubscriptionPlans.SingleOrDefaultAsync(p => p.PlanId == session.PlanId, cancellationToken)
                ?? throw new InvalidOperationException("Referenced subscription plan was not found.");

            var periodEnd = session.BillingInterval == "annual" ? now.AddYears(1) : now.AddMonths(1);
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == session.CompanyId, cancellationToken);
            if (sub == null)
            {
                sub = new TenantSubscription
                {
                    CompanyId = session.CompanyId,
                    PlanId = plan.PlanId,
                    Status = "Active",
                    StartsAt = now,
                    EndsAt = periodEnd,
                    BillingInterval = session.BillingInterval,
                    PriceCents = session.AmountCents,
                    Currency = session.Currency,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                _db.TenantSubscriptions.Add(sub);
                await _db.SaveChangesAsync(cancellationToken);
            }
            else
            {
                sub.PlanId = plan.PlanId;
                sub.Status = "Active";
                sub.StartsAt = now;
                sub.EndsAt = periodEnd;
                sub.CancelAtPeriodEnd = false;
                sub.BillingInterval = session.BillingInterval;
                sub.PriceCents = session.AmountCents;
                sub.Currency = session.Currency;
                sub.UpdatedAt = now;
            }

            session.Status = "Completed";
            session.CompletedAt = now;
            _db.BillingInvoices.Add(new BillingInvoice
            {
                CompanyId = session.CompanyId,
                SubscriptionId = sub.SubscriptionId,
                InvoiceNumber = $"INV-WH-{now:yyyyMMdd}-{session.CompanyId}-{Random.Shared.Next(1000, 9999)}",
                ExternalInvoiceId = payload.EventId,
                Status = "Paid",
                AmountCents = session.AmountCents,
                Currency = session.Currency,
                BillingInterval = session.BillingInterval,
                PlanCode = plan.Code,
                PeriodStart = now,
                PeriodEnd = periodEnd,
                IssuedAt = now,
                PaidAt = now
            });
        }
        else if (string.Equals(payload.EventType, "invoice.payment_failed", StringComparison.OrdinalIgnoreCase) &&
                 payload.CompanyId is int failedCompanyId)
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == failedCompanyId, cancellationToken);
            if (sub != null)
            {
                sub.Status = "PastDue";
                sub.UpdatedAt = now;
            }
        }
        else if (string.Equals(payload.EventType, "customer.subscription.deleted", StringComparison.OrdinalIgnoreCase) &&
                 payload.CompanyId is int cid)
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == cid, cancellationToken);
            if (sub != null)
            {
                sub.Status = "Cancelled";
                sub.UpdatedAt = now;
            }
        }
    }
}

public sealed record BillingWebhookPayload(
    string EventId,
    string EventType,
    string? Provider = "sandbox",
    int? CompanyId = null,
    string? SessionToken = null);
