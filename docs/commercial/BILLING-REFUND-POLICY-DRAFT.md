# Billing & Refund Policy (DRAFT — Revision 4: Billing Disabled, Provider-Independent, EU-27 First)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Dependencies:** `D4` (`SELECTED DEFAULT`: `BILLING_PROVIDER=disabled`), `D5` (`CONFIRMED`: placeholder profiles only), `O2` (`CONFIRMED`: `$0` budget), `O3` (`OWNER INPUT REQUIRED`: prices, currency, VAT, refunds, payment provider), `O6` (`OWNER INPUT REQUIRED`: operating legal entity).
> **Technical Reference:** [ADR-009](../engineering/DECISIONS/ADR-009-provider-abstractions-billing-email-scanning-analytics.md)

## 1. Current Posture (`SELECTED DEFAULT`)
- **Live Payments & Checkout:** **DISABLED (`BILLING_PROVIDER=disabled`).** No live payment processing, no checkout, no published prices, and no mandatory payment vendor. Local deterministic billing test adapters (plus Stripe as an optional local plugin) exist solely for offline contract verification.
- **Commercial Prices:** **NOT PUBLISHED.** Internal profiles `minimal` (101), `default` (102), and `max` (103) (`monthly_price_cents = 0`) are non-commercial engineering entitlement profiles only.
- **BYOK Third-Party AI Charges (`O4a` `CONFIRMED`):** External AI provider inference fees are billed directly by the selected AI provider to the Workspace or user credential owner — TaskTune does **not** bill, subsidize, or guarantee third-party AI provider rates.

## 2. Provider-Independent Subscription Lifecycle Rules (Future Phase R12)
- **Server-Side Pricing:** Checkout resolves prices strictly from the server-side catalog (`subscription_plans`); client-supplied amounts are ignored.
- **Webhook-Verified Activation:** Subscriptions activate **only** upon cryptographically verified provider webhook mapped to provider-agnostic internal events—never on browser redirect.
- **Cancellation, Failed Payments & Refunds:** Schedule end-of-period cancellation (`cancellation_pending`), immediate suspension (`suspended`), or `past_due` read-only protection (keeping GDPR data export available); partial/full refunds tracked idempotently.

## 3. Market Research Options (Unapproved — Pending `O3` & `O6`)
- **EU-27 First (Phase R12):** Evaluate **Merchant of Record (Paddle / Lemon Squeezy)** vs **EU Payment Gateways (Stripe Billing / Mollie)** once operating legal entity (`O6`) and VAT strategy are established. *No provider is assumed approved or available to the owner; Stripe is not natively supported directly from Egypt.*
- **Egypt Afterward (Phase R14):** Evaluate local gateways (**Paymob** / **Kashier**; optional B2B **Fawry**) supporting EGP, Meeza, and mobile wallets behind the same `BillingProvider` interface.
- **Commercial Placeholders Requiring Owner Decision (`O3`):** Trial duration, EU B2B vs consumer refund/withdrawal rules, `past_due` grace period, currencies (`EUR` first), EU VAT/reverse-charge invoicing, supported countries & sanctions screening.
