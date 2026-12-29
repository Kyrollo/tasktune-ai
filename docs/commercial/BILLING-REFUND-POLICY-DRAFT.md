# Billing & Refund Policy (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** Decisions D4 (Stripe test mode only), D5 (configurable placeholder profiles), and open Owner Decision O3 (commercial pricing, currency, tax, refunds, supported countries).

## 1. Current Implementation Status
- **Live Payments:** **DISABLED.** Only deterministic local Stripe test-mode adapter (`BILLING_PROVIDER=stripe_test`) is implemented and tested locally. Real Stripe test-mode API integration is gated for Phase H; live production payment processing requires separate approval (O3, O9).
- **Commercial Prices:** **NOT FINALIZED.** The `minimal`, `default`, and `max` tenant profiles seeded in migration `0014` (`monthly_price_cents = 0`) are engineering test placeholders only (`isPlaceholderPricing: true`). No final prices are advertised.

## 2. Subscription Lifecycle Rules (Engineered Behavior)
- **Server-Side Pricing:** Checkout sessions resolve plan pricing strictly from the server-side catalog (`subscription_plans`); client-supplied amounts are ignored.
- **Activation:** Subscriptions activate **only** upon cryptographically verified provider webhook (`checkout.session.completed`) in Stripe mode—never upon browser redirect.
- **Cancellation:** CEO/Admin can schedule `cancelAtPeriodEnd = true` (`cancellation_pending`) or request immediate cancellation (`suspended`). Reactivation clears scheduled cancellation and restores `active`.
- **Failed Payments / Disputes:** `invoice.payment_failed` or `charge.dispute.created` transitions the workspace to `past_due` (writes/AI blocked; billing recovery & data export remain available).

## 3. Refunds & Tax (Placeholders Pending O3)
- **Partial & Full Refunds:** Supported in the billing engine (`POST /api/billing/invoices/:invoiceId/refund` and `charge.refunded` webhook) up to the remaining refundable invoice amount (`400` on over-refund, `409` on already-refunded).
- **Commercial Policy Placeholders (TBD — O3):**
  - Trial duration & conversion rules: `TBD`
  - Refund eligibility window (e.g., 14-day / pro-rated / non-refundable): `TBD`
  - Grace period duration in `past_due` before suspension/deletion: `TBD`
  - Supported billing currencies & VAT/tax invoicing rules (Egypt / EU / US / MENA): `TBD`
  - Payment countries & sanctions screening policy: `TBD`
