# ADR-008 — Cloudflare Turnstile & Layered Abuse Protection (Revision 4)

- **Status:** `CONFIRMED` (`D10`) / `SELECTED DEFAULT` (server-side validation, replay cache, CSP, local test adapter)
- **Date:** `2026-12-30` (Revision 4 finalized)
- **Official Cloudflare references verified (`2026-12-30`):**
  - Plans: <https://developers.cloudflare.com/turnstile/plans/>
  - Server-Side Validation: <https://developers.cloudflare.com/turnstile/get-started/server-side-validation/>
  - Testing / Dummy Keys: <https://developers.cloudflare.com/turnstile/troubleshooting/testing/>

## 1. Verified Free-Plan Capabilities (`2026-12-30`)
- **Pricing:** Free (`$0.00`), **unlimited** challenges/verifications.
- **Widgets & Hostnames:** Up to `20` widgets/account, `10` hostnames/widget. **`*.workers.dev` FQDNs** (e.g., `tasktune-saas-staging.<subdomain>.workers.dev`, no scheme/path) are supported on Free.
- **Modes & Accessibility:** Managed (selected starting mode), Non-Interactive, Invisible; WCAG 2.2 AAA compliant.
- **Free Limitations:** `7-day` analytics lookback; no China domain support; no ephemeral IDs; no offlabel branding removal.

## 2. Non-Negotiable Security Architecture
> **Hard Rule:** A frontend-only Turnstile widget is **NOT** acceptable security. Every protected endpoint MUST verify tokens server-side via Siteverify AND enforce independent layered rate limiting.

1. **Managed Mode Widget** integrated into onboarding/registration, password reset, invitation acceptance, public forms, and risk-based login challenges.
2. **Server-Side Siteverify (`POST https://challenges.cloudflare.com/turnstile/v0/siteverify`):**
   - Gateway module `workers/r4-2-gateway/src/core/turnstile.mjs` (Phase R3) verifies `secret` (`TURNSTILE_SECRET_KEY`), `response` (`1..2048` chars), `remoteip` (`CF-Connecting-IP`), and fresh UUID `idempotency_key`.
   - Enforces `success === true`, `hostname` allow-list match, and explicit `action` match (`onboarding`, `forgot_password`, `reset_password`, `accept_invite`, `login`, `public_form`) so a token minted for one flow cannot be reused on another.
3. **Token Expiry, Single-Use & Replay Guard:**
   - Official Turnstile tokens expire after **`300 seconds` (5 minutes)** and are single-use (`timeout-or-duplicate`), subject to global convergence lag.
   - Store `sha256(token)` in EU `AbuseLimiterDO` (or short-TTL table) for 5 minutes so parallel replay attacks inside the convergence window fail deterministically (`403 CHALLENGE_REPLAYED`).
4. **Timeout, Retry & Failure Handling:**
   - Timeout `3,000 ms`, max `1` retry on network/5xx error with the **same `idempotency_key`**.
   - **Fail Closed (`503 CHALLENGE_UNAVAILABLE`):** `/api/onboarding/workspaces`, `/api/auth/forgot-password`, `/api/auth/reset-password`, `/api/users/invitations/accept`, public forms — NEVER bypass silently on Siteverify outage.
   - **Risk-Based Login (`/api/auth/login`):** Clean attempt #1 has no friction; after `3` failed attempts per `(email_hash | ip_hash)` or high-velocity IP burst, return `403 CHALLENGE_REQUIRED`. On Siteverify outage during risk-login, degrade to stricter DO lockout (never bypass password or MFA).
5. **Layered Rate Limiting:** Isolate-local burst bucket + EU SQLite `AbuseLimiterDO` (strictly scoped to auth/abuse routes to preserve DO Free `100k req/day`) + per-tenant daily limits.
6. **Content Security Policy (CSP):**
   - API (`observability.mjs`) keeps strict `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
   - SPA HTML (`tasktune-frontend/public/_headers`) adds only `script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com` (zero `'unsafe-inline'`/`'unsafe-eval'`).
7. **Offline Test Adapter & Official Dummy Keys (Zero Live Calls in CI):**
   - `TURNSTILE_MODE=local_test` uses deterministic `LocalTurnstileVerifier` (accepts single-use pass token, rejects fail/expired/replayed/wrong-action/wrong-hostname, simulates timeout `503`).
   - For staging smoke tests without live bot scoring, Cloudflare official test keys (`2026-12-30`) are available: site keys `1x00000000000000000000AA` (always pass), `2x00000000000000000000AB` (always fail), `3x00000000000000000000FF` (force interactive); secret keys `1x0000000000000000000000000000000AA` (pass), `2x0000000000000000000000000000000AA` (fail), `3x0000000000000000000000000000000AA` (already spent).
