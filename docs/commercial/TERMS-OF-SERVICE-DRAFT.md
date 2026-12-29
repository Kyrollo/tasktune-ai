# Terms of Service (DRAFT)

> **Status:** `DRAFT — REQUIRES QUALIFIED LEGAL REVIEW (NOT LEGAL ADVICE, NOT COMPLIANCE CERTIFICATION)`
> **Effective Date:** `TBD (set prior to public launch)`
> **Provider Legal Entity:** `[LEGAL_ENTITY_NAME — TBD]` | **Governing Law:** `[JURISDICTION — TBD]`

## 1. Accounts, Workspaces & Ownership
- Human users authenticate via global identities (`identities`) and hold explicit tenant-scoped memberships (`tenant_memberships`).
- Each workspace Owner/Admin controls membership invitations, role assignments, exports, and deletion requests for their tenant.
- At least one active Owner/Admin must remain assigned per active workspace (`409 LAST_OWNER_PROTECTED`).

## 2. Acceptable Use
Customers must not:
- Attempt cross-tenant access, spoofing, credential stuffing, or unauthorized security testing outside written scope.
- Upload malware, illegal content, or disguised executable files.
- Use AI endpoints to bypass provider safety policies or submit regulated data prohibited under their selected DPA.

## 3. AI-Generated Outputs (Non-Reliance Disclaimer)
AI responses, task recommendations, communication drafts, and generated reports are assistive outputs and may contain inaccuracies. Customers remain solely responsible for reviewing and approving outputs before acting on them or sending external communications.

## 4. Service Lifecycle, Suspension & Termination
Workspace access follows the documented lifecycle (`pending_verification` → `provisioning` → `trialing` / `active` → `past_due` → `suspended` → `cancellation_pending` → `deletion_pending` → `deleted`). During `past_due`, `suspended`, or `cancellation_pending`, writes and AI execution are blocked while billing recovery and tenant data export remain available. See [DATA-RETENTION-DELETION-POLICY.md](DATA-RETENTION-DELETION-POLICY.md).

## 5. Plans, Fees & Billing Placeholders
No final commercial prices are published in this draft (D5). See [BILLING-REFUND-POLICY-DRAFT.md](BILLING-REFUND-POLICY-DRAFT.md) and [COMMERCIAL-PRICING-OPTIONS-PACKET.md](COMMERCIAL-PRICING-OPTIONS-PACKET.md) (Owner Decision O3).

## 6. Placeholders Requiring Legal Counsel
- Service-level commitments (SLA/uptime credits pending O7).
- Warranty disclaimers, indemnification, limitation of liability caps.
- Dispute resolution, arbitration/venue, notice procedures.
