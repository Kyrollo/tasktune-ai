# ADR-003 — Global Identity, Tenant Memberships & Platform Admin Boundary

- **Status:** `ACCEPTED & IMPLEMENTING` (2026-12-30, Owner Decision D2)
- **Context:** Legacy tables anchor `users` directly to `(company_id, id)`. A multi-tenant SaaS requires: (a) one human identity able to belong to multiple independent workspaces with explicit workspace switching; (b) zero breaking changes to legacy users/sessions/auth; (c) an isolated Platform Admin control-plane boundary that never masquerades as a tenant Admin with a magic `company_id`.
- **Decision:**
  1. **Additive Dual-Anchored Schema (Migration `0014`):**
     - Global `identities` table (`id`, `email UNIQUE`, `display_name`, `password_hash`, `password_algo`, `email_verified_at`, `status`).
     - Join table `tenant_memberships` (`company_id`, `user_id`, `identity_id`, `role`, `role_code`, `is_owner`, `status`) with composite FK `(company_id, user_id) -> users(company_id, id)` and `UNIQUE(company_id, identity_id)`. All operational tables keep their existing composite `(company_id, *user_id)` FKs untouched.
     - Existing users can be backfilled 1:1 into `identities` + `tenant_memberships` additively without altering existing auth hashes or sessions.
  2. **Explicit Workspace Selection & Switching:**
     - `GET /api/auth/workspaces` lists active memberships (plus company lifecycle state) for the authenticated human identity.
     - `POST /api/auth/switch-workspace` verifies an active membership AND an active/login-allowed tenant lifecycle state in D1, then issues a fresh single-tenant JWT scoped strictly to that `(companyId, userId, role)`! No request header, query string, or body `company_id` can switch tenant context.
  3. **Last-Owner Protection:**
     - A company cannot deactivate or remove its last active Owner/Admin membership (`409 LAST_OWNER_PROTECTED`).
  4. **Isolated `PlatformContext` Boundary:**
     - Platform administrators live in `platform_admins` (completely separate from `users`).
     - Every `/api/platform/*` route requires `resolvePlatformContextFromBearer`: JWT `scope === "platform_admin"`, `platform_admins.is_active === 1`, `mfa_enabled === 1`, `payload.mfaVerified === true`, and step-up freshness (`<= 900s` since `mfaVerifiedAt`) on mutations.
     - Every platform mutation requires an explicit non-empty `reason` and writes ONLY to `platform_audit_logs` (NEVER to tenant `audit_logs`).
- **Consequences:** Enables genuine multi-workspace SaaS UX, preserves 100% backward compatibility with `0001`–`0013`, prevents cross-tenant privilege confusion, and supports future D1 shard-routing seams without breaking foreign keys.
