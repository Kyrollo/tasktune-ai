using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using TaskTune.API.Support;
using TaskTune.API.Support.Billing;
using TaskTune.Infrastructure.Models;

namespace TaskTune.API.Controllers;

[ApiController]
[Route("api/billing/webhooks")]
public sealed class BillingWebhooksController : ControllerBase
{
    private readonly TaskTuneDbContext _db;
    private readonly IConfiguration _configuration;
    private readonly IWebHostEnvironment _environment;

    public BillingWebhooksController(TaskTuneDbContext db, IConfiguration configuration, IWebHostEnvironment environment)
    {
        _db = db;
        _configuration = configuration;
        _environment = environment;
    }

    [HttpPost]
    [AllowAnonymous]
    [RequestSizeLimit(256 * 1024)]
    public async Task<IActionResult> ReceiveWebhook(CancellationToken cancellationToken)
    {
        var configuredProvider = _configuration["Billing:Provider"];
        if (string.IsNullOrWhiteSpace(configuredProvider))
        {
            if (!_environment.IsDevelopment())
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Billing provider is not configured." });
            configuredProvider = "sandbox";
        }
        configuredProvider = configuredProvider.Trim().ToLowerInvariant();

        var secret = ResolveWebhookSecret(configuredProvider);
        if (string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 16)
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Billing webhook verification is not configured." });

        using var reader = new StreamReader(Request.Body, Encoding.UTF8);
        var rawBody = await reader.ReadToEndAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(rawBody))
            return BadRequest(new { message = "Empty webhook body." });

        if (!VerifyIncomingSignature(rawBody, secret))
            return Unauthorized(new { message = "Invalid webhook signature." });

        NormalizedBillingEvent? evt;
        try
        {
            evt = BillingWebhookVerifier.TryParseNormalizedEvent(rawBody, configuredProvider);
        }
        catch (JsonException)
        {
            return BadRequest(new { message = "Malformed webhook JSON." });
        }

        if (evt == null || string.IsNullOrWhiteSpace(evt.ExternalEventId) || string.IsNullOrWhiteSpace(evt.EventType))
            return BadRequest(new { message = "EventId and EventType are required." });

        var provider = string.IsNullOrWhiteSpace(evt.Provider) ? "sandbox" : evt.Provider.Trim().ToLowerInvariant();
        if (!string.Equals(provider, configuredProvider, StringComparison.Ordinal))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Webhook provider does not match the configured billing provider." });

        var sandboxAllowed = _environment.IsDevelopment() ||
            (_environment.IsStaging() && _configuration.GetValue<bool>("Billing:EnableSandboxInStaging"));
        if (provider == "sandbox" && !sandboxAllowed)
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Sandbox webhooks are disabled in this environment." });

        IDbContextTransaction? transaction = null;
        if (_db.Database.IsRelational())
            transaction = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);

        var eventId = evt.ExternalEventId.Trim();
        var payloadHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(rawBody)));
        var sanitizedPayload = BillingPayloadSanitizer.ScrubSensitivePaymentFields(rawBody);

        var webhookEvent = await _db.BillingWebhookEvents
            .SingleOrDefaultAsync(e => e.Provider == provider && e.ExternalEventId == eventId, cancellationToken);
        if (webhookEvent?.Status == "Processed")
        {
            if (transaction != null) await transaction.CommitAsync(cancellationToken);
            if (transaction != null) await transaction.DisposeAsync();
            return Ok(new { received = true, deduplicated = true });
        }

        webhookEvent ??= new BillingWebhookEvent
        {
            Provider = provider,
            ExternalEventId = eventId,
            ReceivedAt = DateTime.UtcNow
        };
        webhookEvent.EventType = evt.EventType.Trim();
        webhookEvent.PayloadHash = payloadHash;
        webhookEvent.RawPayloadJson = sanitizedPayload;
        webhookEvent.Status = "Processing";
        webhookEvent.ErrorMessage = null;
        webhookEvent.ProcessedAt = null;
        if (_db.Entry(webhookEvent).State == EntityState.Detached)
            _db.BillingWebhookEvents.Add(webhookEvent);

        try
        {
            var resolvedCompanyId = await ApplyEventAsync(evt, cancellationToken);
            webhookEvent.CompanyId = resolvedCompanyId;
            webhookEvent.Status = "Processed";
            webhookEvent.ProcessedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(cancellationToken);
            if (transaction != null) await transaction.CommitAsync(cancellationToken);
            return Ok(new { received = true, eventId = webhookEvent.ExternalEventId });
        }
        catch (Exception ex)
        {
            if (transaction != null)
            {
                await transaction.RollbackAsync(cancellationToken);
                await transaction.DisposeAsync();
                transaction = null;
                _db.ChangeTracker.Clear();
            }

            var failedEvent = transaction == null && _db.Entry(webhookEvent).State != EntityState.Detached
                ? webhookEvent
                : await _db.BillingWebhookEvents
                    .SingleOrDefaultAsync(e => e.Provider == provider && e.ExternalEventId == eventId, cancellationToken);
            if (failedEvent == null)
            {
                failedEvent = new BillingWebhookEvent
                {
                    Provider = provider,
                    ExternalEventId = eventId,
                    ReceivedAt = DateTime.UtcNow
                };
                _db.BillingWebhookEvents.Add(failedEvent);
            }
            failedEvent.EventType = evt.EventType.Trim();
            failedEvent.PayloadHash = payloadHash;
            failedEvent.RawPayloadJson = sanitizedPayload;
            failedEvent.Status = "Failed";
            failedEvent.ErrorMessage = ex.Message.Length > 900 ? ex.Message[..900] : ex.Message;
            failedEvent.ProcessedAt = null;
            await _db.SaveChangesAsync(cancellationToken);
            Response.Headers.RetryAfter = "60";
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new
            {
                code = "webhook_processing_failed",
                message = "Webhook processing failed and can be retried."
            });
        }
        finally
        {
            if (transaction != null) await transaction.DisposeAsync();
        }
    }

    private string? ResolveWebhookSecret(string provider) =>
        _configuration[$"Billing:Providers:{provider}:WebhookSecret"]
        ?? _configuration[$"Billing:Providers:{char.ToUpperInvariant(provider[0])}{provider[1..]}:WebhookSecret"]
        ?? _configuration["Billing:WebhookSecret"];

    private bool VerifyIncomingSignature(string rawBody, string secret)
    {
        var stripeSig = Request.Headers["Stripe-Signature"].ToString().Trim();
        if (!string.IsNullOrWhiteSpace(stripeSig))
            return BillingWebhookVerifier.VerifyStripeSignature(rawBody, secret, stripeSig);

        var paymobSig = Request.Query["hmac"].ToString().Trim();
        if (string.IsNullOrWhiteSpace(paymobSig))
            paymobSig = Request.Headers["X-Paymob-Hmac"].ToString().Trim();
        if (!string.IsNullOrWhiteSpace(paymobSig))
        {
            var canonical = BillingWebhookVerifier.TryBuildPaymobTransactionCanonicalString(rawBody) ?? rawBody;
            return BillingWebhookVerifier.VerifyPaymobHmacSha512(canonical, secret, paymobSig) ||
                   BillingWebhookVerifier.VerifyPaymobHmacSha512(rawBody, secret, paymobSig);
        }

        var sandboxSig = Request.Headers["X-TaskTune-Webhook-Signature"].ToString().Trim();
        return BillingWebhookVerifier.VerifySandboxSignature(rawBody, secret, sandboxSig);
    }

    private async Task<int?> ResolveAuthoritativeCompanyIdAsync(NormalizedBillingEvent evt, CancellationToken ct)
    {
        int? resolved = null;

        if (!string.IsNullOrWhiteSpace(evt.SessionToken))
        {
            var session = await _db.BillingCheckoutSessions.IgnoreQueryFilters()
                .AsNoTracking()
                .SingleOrDefaultAsync(s => s.SessionToken == evt.SessionToken.Trim(), ct);
            if (session != null) resolved = session.CompanyId;
        }

        if (!resolved.HasValue && !string.IsNullOrWhiteSpace(evt.ExternalSessionId))
        {
            var session = await _db.BillingCheckoutSessions.IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.ExternalSessionId == evt.ExternalSessionId.Trim(), ct);
            if (session != null) resolved = session.CompanyId;
        }

        if (!resolved.HasValue && !string.IsNullOrWhiteSpace(evt.ExternalSubscriptionId))
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.ExternalSubscriptionId == evt.ExternalSubscriptionId.Trim(), ct);
            if (sub != null) resolved = sub.CompanyId;
        }

        if (!resolved.HasValue && !string.IsNullOrWhiteSpace(evt.ExternalCustomerId))
        {
            var cus = await _db.BillingCustomers.IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.ExternalCustomerId == evt.ExternalCustomerId.Trim(), ct);
            if (cus != null) resolved = cus.CompanyId;
        }

        if (!resolved.HasValue && !string.IsNullOrWhiteSpace(evt.ExternalPaymentIntentId))
        {
            var inv = await _db.BillingInvoices.IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(i => i.ExternalPaymentIntentId == evt.ExternalPaymentIntentId.Trim(), ct);
            if (inv != null) resolved = inv.CompanyId;
        }

        if (!resolved.HasValue && !string.IsNullOrWhiteSpace(evt.ExternalInvoiceId))
        {
            var inv = await _db.BillingInvoices.IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(i => i.ExternalInvoiceId == evt.ExternalInvoiceId.Trim(), ct);
            if (inv != null) resolved = inv.CompanyId;
        }

        // BIL-4: Reject cross-tenant forging whenever payload supplies a conflicting companyId!
        if (resolved.HasValue && evt.UntrustedSandboxCompanyId.HasValue && evt.UntrustedSandboxCompanyId.Value != resolved.Value)
            throw new InvalidOperationException("Cross-tenant webhook target mismatch rejected.");

        if (resolved.HasValue)
            return resolved;

        var allowUntrustedFallback = evt.Provider == "sandbox" ||
            (_environment.IsDevelopment() && !_configuration.GetValue<bool>("Billing:DisallowUntrustedCompanyId"));

        if (allowUntrustedFallback && evt.UntrustedSandboxCompanyId.HasValue)
            return evt.UntrustedSandboxCompanyId.Value;

        return null;
    }

    private async Task<int?> ApplyEventAsync(NormalizedBillingEvent evt, CancellationToken ct)
    {
        var now = DateTime.UtcNow;

        if (string.Equals(evt.EventType, "checkout.session.completed", StringComparison.OrdinalIgnoreCase))
        {
            BillingCheckoutSession? session = null;
            if (!string.IsNullOrWhiteSpace(evt.SessionToken))
            {
                session = await _db.BillingCheckoutSessions.IgnoreQueryFilters()
                    .SingleOrDefaultAsync(s => s.SessionToken == evt.SessionToken.Trim(), ct);
            }
            if (session == null && !string.IsNullOrWhiteSpace(evt.ExternalSessionId))
            {
                session = await _db.BillingCheckoutSessions.IgnoreQueryFilters()
                    .FirstOrDefaultAsync(s => s.ExternalSessionId == evt.ExternalSessionId.Trim(), ct);
            }
            if (session == null)
                throw new InvalidOperationException("Checkout session was not found.");

            if (evt.UntrustedSandboxCompanyId.HasValue && evt.UntrustedSandboxCompanyId.Value != session.CompanyId)
                throw new InvalidOperationException("Cross-tenant checkout session mismatch rejected.");

            var plan = await _db.SubscriptionPlans.SingleOrDefaultAsync(p => p.PlanId == session.PlanId, ct)
                ?? throw new InvalidOperationException("Referenced subscription plan was not found.");

            var periodEnd = session.BillingInterval == "annual" ? now.AddYears(1) : now.AddMonths(1);
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == session.CompanyId, ct);

            var prevPlanId = sub?.PlanId;
            var prevStatus = sub?.Status ?? "None";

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
                    ExternalSubscriptionId = evt.ExternalSubscriptionId,
                    PriceCents = session.AmountCents,
                    Currency = session.Currency,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                _db.TenantSubscriptions.Add(sub);
                await _db.SaveChangesAsync(ct);
            }
            else
            {
                sub.PlanId = plan.PlanId;
                sub.Status = "Active";
                sub.StartsAt = now;
                sub.EndsAt = periodEnd;
                sub.CancelAtPeriodEnd = false;
                sub.PastDueSince = null;
                sub.BillingInterval = session.BillingInterval;
                if (!string.IsNullOrWhiteSpace(evt.ExternalSubscriptionId))
                    sub.ExternalSubscriptionId = evt.ExternalSubscriptionId;
                sub.PriceCents = session.AmountCents;
                sub.Currency = session.Currency;
                sub.UpdatedAt = now;
            }

            if (!string.IsNullOrWhiteSpace(evt.ExternalCustomerId))
            {
                var customer = await _db.BillingCustomers.IgnoreQueryFilters()
                    .SingleOrDefaultAsync(c => c.CompanyId == session.CompanyId, ct);
                if (customer != null)
                {
                    customer.Provider = evt.Provider;
                    customer.ExternalCustomerId = evt.ExternalCustomerId;
                    customer.UpdatedAt = now;
                }
            }

            session.Status = "Completed";
            session.CompletedAt = now;

            var extInvId = evt.ExternalInvoiceId ?? evt.ExternalEventId;
            var alreadyInvoiced = await _db.BillingInvoices.IgnoreQueryFilters()
                .AnyAsync(i => i.CompanyId == session.CompanyId && i.ExternalInvoiceId == extInvId, ct);

            if (!alreadyInvoiced)
            {
                var invNumber = await BillingInvoiceNumberGenerator.NextAsync(_db, "INV-WH", now, ct);
                _db.BillingInvoices.Add(new BillingInvoice
                {
                    CompanyId = session.CompanyId,
                    SubscriptionId = sub.SubscriptionId,
                    InvoiceNumber = invNumber,
                    ExternalInvoiceId = extInvId,
                    ExternalPaymentIntentId = evt.ExternalPaymentIntentId,
                    Status = "Paid",
                    AmountCents = evt.AmountCents ?? session.AmountCents,
                    Currency = evt.Currency ?? session.Currency,
                    BillingInterval = session.BillingInterval,
                    PlanCode = plan.Code,
                    PeriodStart = now,
                    PeriodEnd = periodEnd,
                    IssuedAt = now,
                    PaidAt = now
                });
            }

            _db.TenantSubscriptionEvents.Add(new TenantSubscriptionEvent
            {
                CompanyId = session.CompanyId,
                ActorUserId = session.RequestedByUserId,
                Action = prevPlanId == plan.PlanId ? "Renewed" : "PlanChanged",
                PreviousPlanId = prevPlanId,
                NewPlanId = plan.PlanId,
                PreviousStatus = prevStatus,
                NewStatus = "Active",
                Reason = $"Webhook checkout completed ({evt.Provider}:{evt.ExternalEventId})",
                CreatedAt = now
            });

            return session.CompanyId;
        }

        var companyId = await ResolveAuthoritativeCompanyIdAsync(evt, ct);
        if (!companyId.HasValue)
            throw new InvalidOperationException("Unable to resolve tenant for billing webhook event.");

        if (string.Equals(evt.EventType, "invoice.paid", StringComparison.OrdinalIgnoreCase))
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .Include(s => s.Plan)
                .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, ct)
                ?? throw new InvalidOperationException("Tenant subscription not found for renewal.");

            var baseDate = sub.EndsAt.HasValue && sub.EndsAt.Value > now ? sub.EndsAt.Value : now;
            var nextEnd = sub.BillingInterval == "annual" ? baseDate.AddYears(1) : baseDate.AddMonths(1);
            sub.Status = "Active";
            sub.PastDueSince = null;
            sub.EndsAt = nextEnd;
            sub.UpdatedAt = now;

            var extInvId = evt.ExternalInvoiceId ?? evt.ExternalEventId;
            var existingInv = await _db.BillingInvoices.IgnoreQueryFilters()
                .AnyAsync(i => i.CompanyId == companyId.Value && i.ExternalInvoiceId == extInvId, ct);
            if (!existingInv)
            {
                var invNumber = await BillingInvoiceNumberGenerator.NextAsync(_db, "INV-RN", now, ct);
                _db.BillingInvoices.Add(new BillingInvoice
                {
                    CompanyId = companyId.Value,
                    SubscriptionId = sub.SubscriptionId,
                    InvoiceNumber = invNumber,
                    ExternalInvoiceId = extInvId,
                    ExternalPaymentIntentId = evt.ExternalPaymentIntentId,
                    Status = "Paid",
                    AmountCents = evt.AmountCents ?? sub.PriceCents,
                    Currency = evt.Currency ?? sub.Currency,
                    BillingInterval = sub.BillingInterval,
                    PlanCode = sub.Plan?.Code ?? "growth",
                    PeriodStart = baseDate,
                    PeriodEnd = nextEnd,
                    IssuedAt = now,
                    PaidAt = now
                });
            }
            return companyId.Value;
        }

        if (string.Equals(evt.EventType, "invoice.payment_failed", StringComparison.OrdinalIgnoreCase))
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, ct);
            if (sub != null)
            {
                sub.Status = "PastDue";
                sub.PastDueSince ??= now;
                sub.UpdatedAt = now;
            }

            if (_configuration.GetValue<bool>("Email:Outbox:Enabled"))
            {
                var customer = await _db.BillingCustomers.IgnoreQueryFilters()
                    .AsNoTracking()
                    .SingleOrDefaultAsync(c => c.CompanyId == companyId.Value, ct);
                if (!string.IsNullOrWhiteSpace(customer?.BillingEmail))
                {
                    _db.SystemEmailOutbox.Add(SystemEmailOutboxService.CreateEnqueuedRow(
                        companyId.Value,
                        "BillingDunning",
                        customer.BillingEmail,
                        "Action required: TaskTune AI subscription payment failed",
                        "We could not process your latest TaskTune AI subscription payment. Update your payment method in Billing & Usage to avoid service interruption.",
                        $"dunning:{evt.Provider}:{evt.ExternalEventId}",
                        now));
                }
            }
            return companyId.Value;
        }

        if (string.Equals(evt.EventType, "customer.subscription.deleted", StringComparison.OrdinalIgnoreCase))
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, ct);
            if (sub != null)
            {
                sub.Status = "Cancelled";
                sub.UpdatedAt = now;
            }
            return companyId.Value;
        }

        if (string.Equals(evt.EventType, "charge.refunded", StringComparison.OrdinalIgnoreCase))
        {
            BillingInvoice? invoice = null;
            if (!string.IsNullOrWhiteSpace(evt.ExternalPaymentIntentId))
            {
                invoice = await _db.BillingInvoices.IgnoreQueryFilters()
                    .FirstOrDefaultAsync(i => i.CompanyId == companyId.Value && i.ExternalPaymentIntentId == evt.ExternalPaymentIntentId, ct);
            }
            if (invoice == null && !string.IsNullOrWhiteSpace(evt.ExternalInvoiceId))
            {
                invoice = await _db.BillingInvoices.IgnoreQueryFilters()
                    .FirstOrDefaultAsync(i => i.CompanyId == companyId.Value && i.ExternalInvoiceId == evt.ExternalInvoiceId, ct);
            }
            invoice ??= await _db.BillingInvoices.IgnoreQueryFilters()
                .Where(i => i.CompanyId == companyId.Value)
                .OrderByDescending(i => i.IssuedAt)
                .FirstOrDefaultAsync(ct);

            if (invoice == null)
                throw new InvalidOperationException("No matching invoice found for refund event.");

            var refundId = evt.ExternalRefundId ?? $"re_{evt.ExternalEventId}";
            var alreadyRecorded = await _db.BillingRefunds.IgnoreQueryFilters()
                .AnyAsync(r => r.Provider == evt.Provider && r.ExternalRefundId == refundId, ct);

            if (!alreadyRecorded)
            {
                var refundCents = Math.Clamp(evt.RefundAmountCents ?? invoice.AmountCents, 1, invoice.AmountCents);
                _db.BillingRefunds.Add(new BillingRefund
                {
                    CompanyId = companyId.Value,
                    InvoiceId = invoice.InvoiceId,
                    Provider = evt.Provider,
                    ExternalRefundId = refundId,
                    AmountCents = refundCents,
                    Currency = evt.Currency ?? invoice.Currency,
                    Status = "Succeeded",
                    Reason = "Webhook refund confirmation",
                    CreatedAt = now
                });

                invoice.RefundedCents = Math.Min(invoice.AmountCents, invoice.RefundedCents + refundCents);
                invoice.RefundedAt = now;
                invoice.Status = invoice.RefundedCents >= invoice.AmountCents ? "Refunded" : "PartiallyRefunded";
            }
            return companyId.Value;
        }

        if (string.Equals(evt.EventType, "charge.dispute.created", StringComparison.OrdinalIgnoreCase))
        {
            var sub = await _db.TenantSubscriptions.IgnoreQueryFilters()
                .SingleOrDefaultAsync(s => s.CompanyId == companyId.Value, ct);
            if (sub != null)
            {
                sub.Status = "PastDue";
                sub.PastDueSince ??= now;
                sub.UpdatedAt = now;
            }
            return companyId.Value;
        }

        return companyId.Value;
    }
}

public sealed record BillingWebhookPayload(
    string EventId,
    string EventType,
    string? Provider = "sandbox",
    int? CompanyId = null,
    string? SessionToken = null);
