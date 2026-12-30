# Terms of Service (DRAFT — Revision 4: EU-27 First, BYOK Disclosure, Billing Disabled)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Effective Date:** `TBD (set prior to public/beta launch)`
> **Provider Legal Entity:** `[LEGAL_ENTITY_NAME & REGISTRATION COUNTRY — OWNER INPUT REQUIRED (O6)]` | **Governing Law:** `[EU-27 JURISDICTION — TBD (O6)]`

## 1. Accounts, Workspaces & Ownership
- Human users authenticate via global identities (`identities`) and hold explicit tenant-scoped memberships (`tenant_memberships`).
- Each Workspace Owner/Admin controls membership invitations, role assignments, tenant AI policy, exports, and deletion requests for their tenant.
- At least one active Owner/Admin must remain assigned per active workspace (`409 LAST_OWNER_PROTECTED`).

## 2. Acceptable Use & Anti-Abuse
Customers must not:
- Attempt cross-tenant access, spoofing, credential stuffing, Turnstile bypass, or unauthorized security testing outside written scope.
- Attempt to use custom AI provider endpoints as an HTTP proxy or target private, loopback, link-local, or internal infrastructure addresses.
- Submit regulated or unlawful content prohibited under applicable law or their selected AI provider's terms and DPA.

## 3. Bring Your Own Key (BYOK) AI Services & Non-Reliance (`O4a` `CONFIRMED`)
- **Provider Billing Responsibility:** TaskTune AI operates under a **Bring Your Own Key (BYOK)** model. **All external AI provider API charges, rate limits, and vendor billing obligations are billed directly by the chosen provider to the owner of the selected API credential (Workspace or individual user) — TaskTune AI does not pay, subsidize, or guarantee third-party provider inference fees.**
- **Explicit Credential Selection & No Silent Substitution:** TaskTune AI clearly displays whether a Workspace credential or Personal user credential is selected, enforces Workspace policy and explicit user preferences, never exposes personal user credentials to Workspace administrators, and **never silently switches credential sources (changing who pays) or falls back silently to another credential, vendor, or TaskTune key**.
- **Usage & Audit Attribution:** TaskTune AI records tenant, user, provider, model, and credential-source attribution metadata for auditing and cost transparency without logging secret keys, prompts, or raw document contents.
- **Assistive Outputs Only:** AI responses, task guidance, communication drafts, and generated reports may contain inaccuracies. Customers remain solely responsible for reviewing and approving outputs before acting on them.

## 4. Service Lifecycle, Disabled `$0` Features & Termination
- Workspace access follows the documented lifecycle (`pending_verification` → `provisioning` → `trialing` / `active` → `past_due` → `suspended` → `cancellation_pending` → `deletion_pending` → `deleted`). During `past_due`, `suspended`, or `cancellation_pending`, writes and AI execution are blocked while GDPR data export remains available. See [DATA-RETENTION-DELETION-POLICY.md](DATA-RETENTION-DELETION-POLICY.md).
- During the initial zero-budget beta phase, **file attachments (`ENABLE_ATTACHMENTS=false`), live checkout (`BILLING_PROVIDER=disabled`), semantic vector search, and live transactional email** remain disabled unless explicitly enabled in a subsequent funded release.

## 5. Plans, Fees & Placeholders
- No final commercial prices are published (`D5`, `O3`). Checkout and payment collection remain **disabled** until commercial terms, pricing, VAT/tax, and a payment provider are approved. See [BILLING-REFUND-POLICY-DRAFT.md](BILLING-REFUND-POLICY-DRAFT.md) and [COMMERCIAL-PRICING-OPTIONS-PACKET.md](COMMERCIAL-PRICING-OPTIONS-PACKET.md).

## 6. Placeholders Requiring Legal Counsel (`O6`, `O7`)
- Best-effort beta notice vs future SLA/uptime credits (`O7` — no SLA on Free tier).
- Warranty disclaimers, indemnification, limitation of liability caps, and EU B2B vs consumer protections.
- Dispute resolution, venue, notice procedures, and future Egypt-specific addendum (Phase R14).
