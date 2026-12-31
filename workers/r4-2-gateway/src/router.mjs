// R4-2 Foundation: Central Router & Request Lifecycle
// Single authorization path; zero duplicated auth checks across handlers.
import {
  BlockedPasswordHasher,
  InMemoryLoginLockout,
  InMemoryRefreshTokenRotator,
  InMemorySessionManager,
  SessionRevoker,
  UnconfiguredMfaVerifier,
  WebCryptoJwtService,
} from "./core/auth_boundary.mjs";
import { InMemoryAuditLogger } from "./core/audit.mjs";
import { InMemoryTenantStore, TenantScopedRepository } from "./core/d1_repo.mjs";
import { validateEnvBindings } from "./core/env.mjs";
import { GatewayError, errorResponse, getCorrelationId, jsonResponse, readBoundedBody, readBoundedJson } from "./core/errors.mjs";
import { DEFAULT_SECURITY_HEADERS, emitStructuredLog, parseOrCreateTraceparent } from "./core/observability.mjs";
import { InMemoryReplayGuard, verifyHmacEnvelopeV4 } from "./core/hmac.mjs";
import { InMemoryRateLimiter } from "./core/rate_limit.mjs";
import { assertBodyTenantMatches, requireRole, resolveTenantContextFromBearer } from "./core/rbac.mjs";
import { handleP1D1Route } from "./p1_routes.mjs";
import { handlePersistentAuthRoute, handlePlatformAuthRoute } from "./core/cf05_auth_service.mjs";
import { resolvePlatformContextFromBearer } from "./core/platform_auth.mjs";
import {
  acceptUserInvitation,
  createOnboardingWorkspace,
  getAvailableOnboardingPlans,
  handlePlatformRoute,
} from "./core/control_plane_repo.mjs";
import { handleBillingWebhook, resolveBillingProvider } from "./core/billing_service.mjs";
import { handleEmailDeliveryWebhook, handleSignedScanCallback } from "./core/cf06_integrations.mjs";
import { classifyDataPlaneAction, classifySuspensionCategory, isActionAllowedInLifecycle } from "./core/tenant_lifecycle.mjs";
import { LocalAbuseLimiterStore, assertAbuseRateLimit, createDurableAbuseStore } from "./core/abuse_limiter_do.mjs";
import { resolveTurnstileMode, verifyTurnstileChallenge } from "./core/turnstile.mjs";
import { assertNotPlatformReadOnly } from "./core/region_and_free_controls.mjs";
import { getRuntimeCapabilitiesSnapshot } from "./core/vendor_adapters.mjs";
import { handleContactInquiry, resolveRequestLocale } from "./core/email_service.mjs";
import {
  enforcePlatformRoutePermission,
  enforceTenantRoutePermission,
  serializePermissionMatrix,
} from "./core/permission_matrix.mjs";
import { evaluateQuotaDecision } from "./core/quota_guard.mjs";
import { D1TenantScopedRepository } from "./core/d1_sql_repo.mjs";
import { runAgent1Ts } from "./agents/agent1_ts.mjs";
import {
  runAgent2TaskGuidanceTs,
  runAgent3ProgressTrackingTs,
  runAgent4ReportTs,
  runAgent5EmailTs,
} from "./agents/agents_2_to_5_ts.mjs";

export function createR42Gateway(deps = {}) {
  const store = deps.store || new InMemoryTenantStore();
  const audit = deps.audit || new InMemoryAuditLogger();
  const rateLimiter = deps.rateLimiter || new InMemoryRateLimiter({ maxRequests: 120, windowMs: 60_000 });
  const replayGuard = deps.replayGuard || new InMemoryReplayGuard();
  const passwordHasher = deps.passwordHasher || new BlockedPasswordHasher();
  const sessionManager = deps.sessionManager || new InMemorySessionManager();
  const refreshRotator = deps.refreshRotator || new InMemoryRefreshTokenRotator();
  const loginLockout = deps.loginLockout || new InMemoryLoginLockout();
  const mfaVerifier = deps.mfaVerifier || new UnconfiguredMfaVerifier();
  const sessionRevoker = deps.sessionRevoker || new SessionRevoker(sessionManager);
  const localLimiter = deps.abuseLimiter || new LocalAbuseLimiterStore();

  return {
    deps: { store, audit, rateLimiter, replayGuard, passwordHasher, sessionManager, refreshRotator, loginLockout, mfaVerifier, sessionRevoker, abuseLimiter: localLimiter },
    async fetch(request, env = {}) {
      const abuseLimiter = deps.abuseLimiter || createDurableAbuseStore(env, localLimiter) || localLimiter;
      const startedAt = performance.now();
      const correlationId = getCorrelationId(request);
      const trace = parseOrCreateTraceparent(request);
      const url = new URL(request.url);
      const path = url.pathname;
      const envInfo = validateEnvBindings(env);
      let resolvedCompanyId = null;
      let logErrorCode = null;
      let logErrorMsg = null;

      const finalize = (resp) => {
        const headers = new Headers(resp.headers);
        for (const [k, v] of Object.entries(DEFAULT_SECURITY_HEADERS)) {
          if (!headers.has(k)) headers.set(k, v);
        }
        if (!headers.has("x-correlation-id") && correlationId) headers.set("x-correlation-id", correlationId);
        if (!headers.has("traceparent")) headers.set("traceparent", trace.traceparent);

        if (typeof deps.onLog === "function" || env?.ENABLE_STRUCTURED_LOGS === "true") {
          emitStructuredLog(
            {
              level: resp.status >= 500 ? "error" : resp.status >= 400 ? "warn" : "info",
              method: request.method,
              path,
              status: resp.status,
              durationMs: performance.now() - startedAt,
              correlationId,
              traceId: trace.traceId,
              spanId: trace.spanId,
              companyId: resolvedCompanyId,
              errorCode: logErrorCode,
              message: logErrorMsg,
            },
            deps.onLog || null,
          );
        }
        return new Response(resp.status === 204 || resp.status === 304 ? null : resp.body, {
          status: resp.status,
          statusText: resp.statusText,
          headers,
        });
      };

      const handleRequest = async () => {
        // ── P0 Public Health & Auth Policy Status ───────────────────────
        if (path === "/api/health" && request.method === "GET") {
          const timestamp = new Date().toISOString();
          try {
            if (env?.DB) {
              await env.DB.prepare("SELECT 1 AS ok").first();
              return jsonResponse({ status: "Healthy", timestamp }, 200, correlationId);
            }
            return jsonResponse({ status: "Degraded", timestamp }, 503, correlationId);
          } catch {
            return jsonResponse({ status: "Unhealthy", timestamp }, 503, correlationId);
          }
        }
        if (path === "/api/health/live" && request.method === "GET") {
          return jsonResponse({ status: "live", service: "tasktune-r4-2-gateway" }, 200, correlationId);
        }
        if (path === "/api/health/ready" && request.method === "GET") {
          return jsonResponse(
            {
              status: "ready-foundation-only",
              hasD1: envInfo.hasD1,
              hasJwtSecret: envInfo.hasJwtSecret,
              hasHmacKeyring: envInfo.hasHmacKeyring,
              passwordPolicy: passwordHasher.status || "CUSTOM",
              productionAuthReady: false,
            },
            200,
            correlationId,
          );
        }
        if (path === "/api/auth/policy-status" && request.method === "GET") {
          return jsonResponse(
            {
              passwordHasher: passwordHasher.status || "CUSTOM",
              mfa: mfaVerifier.status || "CUSTOM",
              productionLoginEnabled: false,
              selectedOption: null,
            },
            200,
            correlationId,
          );
        }
        if (path === "/api/runtime/capabilities" && request.method === "GET") {
          return jsonResponse(getRuntimeCapabilitiesSnapshot(env), 200, correlationId);
        }

        // Global PLATFORM_READ_ONLY guard (always keeps GDPR export, user erasure, health, and logout open!)
        assertNotPlatformReadOnly(env, request.method, path);

        // ── Public Contact / Inquiry Form (Protected by Turnstile + DO Rate Limit) ─
        if (path === "/api/public/contact" && request.method === "POST") {
          const body = await readBoundedJson(request);
          const clientIp = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
          await assertAbuseRateLimit(abuseLimiter, `public_form:${clientIp}`, { maxRequests: 6, windowMs: 60_000 });
          if (resolveTurnstileMode(env) !== "disabled") {
            await verifyTurnstileChallenge({
              token: body?.turnstileToken || request.headers.get("cf-turnstile-response") || "",
              remoteIp: clientIp,
              expectedAction: "public_form",
              env,
              replayStore: abuseLimiter,
              failClosed: true,
            });
          }
          if (!env?.DB) {
            const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
            const message = typeof body?.message === "string" ? body.message.trim() : "";
            if (!email || !email.includes("@") || !message || message.length > 2000) {
              throw new GatewayError(400, "VALIDATION_ERROR", "Valid email and message (1..2000 chars) are required.");
            }
            return jsonResponse({ accepted: true, emailDeliveryMode: env?.EMAIL_PROVIDER || "disabled", deliveryStatus: "DeliveryDisabled" }, 202, correlationId);
          }
          const contactRes = await handleContactInquiry(env.DB, env, {
            name: body?.name || "",
            email: body?.email || "",
            companyName: body?.companyName || "",
            subject: body?.subject || "",
            message: body?.message || "",
            locale: resolveRequestLocale(request, body),
            ip: clientIp,
            correlationId,
          });
          return jsonResponse(contactRes, 202, correlationId);
        }

        // ── Track X1 / Phase 1: Platform Admin Auth (/api/platform/auth/*) ─
        if (path.startsWith("/api/platform/auth/")) {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          const jwtPlatAuth = deps.jwtService || new WebCryptoJwtService(env.JWT_SECRET);
          return await handlePlatformAuthRoute({
            request,
            env,
            path,
            correlationId,
            jwtService: jwtPlatAuth,
            abuseLimiter,
          });
        }

        // ── Track X1 / Phase C: Platform Control Plane (/api/platform/*) ─
        if (path.startsWith("/api/platform/")) {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          const jwtPlat = deps.jwtService || new WebCryptoJwtService(env.JWT_SECRET);
          const isMutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
          const platformCtx = await resolvePlatformContextFromBearer(request, jwtPlat, env.DB, { requireStepUp: isMutation, env });
          enforcePlatformRoutePermission(request.method, path, platformCtx);
          return await handlePlatformRoute({ request, db: env.DB, path, url, platformCtx, correlationId, env });
        }

        // ── Phase C Public Onboarding & Invitation Acceptance ───────────
        if (path === "/api/onboarding/plans" && request.method === "GET") {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          return jsonResponse(await getAvailableOnboardingPlans(env.DB), 200, correlationId);
        }
        if (path === "/api/onboarding/workspaces" && request.method === "POST") {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          const clientIp = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
          await assertAbuseRateLimit(abuseLimiter, `onboarding:${clientIp}`, {
            maxRequests: Number(env?.RATE_LIMIT_ONBOARDING_MAX || 10),
            windowMs: 60_000,
          });
          const body = await readBoundedJson(request);
          if (resolveTurnstileMode(env) !== "disabled") {
            await verifyTurnstileChallenge({
              token: body?.turnstileToken || request.headers.get("cf-turnstile-response") || "",
              remoteIp: clientIp,
              expectedAction: "workspace_onboarding",
              env,
              replayStore: abuseLimiter,
              failClosed: true,
            });
          }
          const jwtOnb = deps.jwtService || new WebCryptoJwtService(env.JWT_SECRET);
          const created = await createOnboardingWorkspace(env.DB, jwtOnb, body, correlationId, request.headers.get("idempotency-key"), sessionManager, env);
          return jsonResponse(created, created.idempotentReplay ? 200 : 201, correlationId);
        }
        if (path === "/api/users/invitations/accept" && request.method === "POST") {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          const clientIp = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";
          await assertAbuseRateLimit(abuseLimiter, `invite_accept:${clientIp}`, {
            maxRequests: Number(env?.RATE_LIMIT_INVITE_MAX || 10),
            windowMs: 60_000,
          });
          const body = await readBoundedJson(request);
          if (resolveTurnstileMode(env) !== "disabled") {
            await verifyTurnstileChallenge({
              token: body?.turnstileToken || request.headers.get("cf-turnstile-response") || "",
              remoteIp: clientIp,
              expectedAction: "invitation_accept",
              env,
              replayStore: abuseLimiter,
              failClosed: true,
            });
          }
          const jwtInv = deps.jwtService || new WebCryptoJwtService(env.JWT_SECRET);
          return jsonResponse(await acceptUserInvitation(env.DB, jwtInv, body, sessionManager), 200, correlationId);
        }

        // ── Phase D / Phase 5 Public Billing Webhooks (HMAC-verified, pre-Bearer) ──
        if ((path === "/api/billing/webhooks" || path === "/api/billing/webhooks/paddle") && request.method === "POST") {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          return await handleBillingWebhook({ request, db: env.DB, env, correlationId });
        }

        // ── Phase E Internal HMAC-Verified Callbacks (pre-Bearer) ───────
        if (path === "/api/internal/scan-callback" && request.method === "POST") {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          return await handleSignedScanCallback({ request, db: env.DB, env, correlationId });
        }
        if (path === "/api/internal/email-webhook" && request.method === "POST") {
          if (!env?.DB) throw new GatewayError(503, "DB_UNAVAILABLE", "Database unavailable.");
          return await handleEmailDeliveryWebhook({ request, db: env.DB, env, correlationId });
        }

        const durableSessions = !deps.sessionManager && !deps.useInMemory && env?.ENABLE_PERSISTENT_AUTH === "true";

        // ── CF-05 Persistent Auth (when enabled via env.ENABLE_PERSISTENT_AUTH === "true")
        if (
          env?.ENABLE_PERSISTENT_AUTH === "true" &&
          path.startsWith("/api/auth/") &&
          !["/api/auth/policy-status", "/api/auth/workspaces", "/api/auth/switch-workspace"].includes(path)
        ) {
          const authResp = await handlePersistentAuthRoute({
            request,
            env,
            path,
            correlationId,
            jwtService: deps.jwtService,
            sessionManager,
            abuseLimiter,
            durableSessions,
          });
          if (authResp) return authResp;
        }

        // ── P0 Blocked Auth Endpoints (NO algorithm selected!) ──────────
        if ((path === "/api/auth/login" || path === "/api/auth/register") && request.method === "POST") {
          await passwordHasher.verify("probe", "probe");
        }
        if ((request.method === "POST" && ["/api/auth/refresh-token", "/api/auth/logout",
            "/api/auth/mfa/setup", "/api/auth/mfa/enable", "/api/auth/mfa/disable"].includes(path)) ||
            (request.method === "GET" && ["/api/auth/sessions", "/api/auth/mfa/status"].includes(path)) ||
            (request.method === "DELETE" && /^\/api\/auth\/sessions(?:\/[a-f0-9-]+)?$/i.test(path))) {
          throw new GatewayError(503, "AUTH_UNAVAILABLE", "Persistent authentication is not configured.");
        }

        // ── DEFERRED $0-Excluded Endpoints (explicit 501 unless enabled via env flag) ─
        if (env?.ENABLE_ATTACHMENTS !== "true" &&
            ((path.startsWith("/api/attachments") && request.method === "POST") ||
             /^\/api\/tasks\/\d+\/attachments(?:\/\d+)?$/.test(path))) {
          throw new GatewayError(501, "FEATURE_DISABLED_ZERO_COST_PILOT", "Binary uploads require R2/ClamAV (excluded on $0 Free).");
        }
        if (["/api/auth/forgot-password", "/api/auth/reset-password"].includes(path) && request.method === "POST") {
          throw new GatewayError(501, "ADMIN_ASSISTED_RECOVERY_ONLY", "Outbound reset email is deferred on Free plan.");
        }

        // ── P0 Internal Hardened HMAC V4 Verification Probe ─────────────
        if (path === "/api/security/hmac-verify" && request.method === "POST") {
          const rawBody = await readBoundedBody(request);
          const verified = await verifyHmacEnvelopeV4({
            keyring: envInfo.keyring,
            activeKeyId: envInfo.activeKeyId,
            tenantId: request.headers.get("x-tasktune-tenant-id"),
            agentKey: request.headers.get("x-tasktune-agent-key"),
            timestampSec: request.headers.get("x-tasktune-timestamp"),
            nonce: request.headers.get("x-tasktune-nonce"),
            keyId: request.headers.get("x-tasktune-key-id"),
            signature: request.headers.get("x-tasktune-signature"),
            rawBodyBytes: rawBody,
            replayGuard,
          });
          return jsonResponse({ ok: true, verified }, 200, correlationId);
        }

        // ── Central Authentication + TenantContext Gate ─────────────────
        const protectedPrefixes = [
          "/api/notifications",
          "/api/settings",
          "/api/bugs",
          "/api/departments",
          "/api/positions",
          "/api/org-chart",
          "/api/companies",
          "/api/projects",
          "/api/tasks",
          "/api/evaluations",
          "/api/attendance",
          "/api/leave",
          "/api/hr-workforce",
          "/api/payroll",
          "/api/subtasks",
          "/api/agents/",
          "/api/ai/",
          "/api/ai-configs",
          "/api/users",
          "/api/user-permissions",
          "/api/audit-logs",
          "/api/communications",
          "/api/reports",
          "/api/knowledge",
          "/api/role-permissions",
          "/api/reporting-lines",
          "/api/dashboards",
          "/api/search",
          "/api/chatbot",
          "/api/security/",
          "/api/tenant/",
          "/api/tenant-export",
          "/api/gdpr/",
          "/api/billing",
          "/api/jobs",
          "/api/onboarding/state",
          "/api/auth/workspaces",
          "/api/auth/switch-workspace",
        ];
        if (!protectedPrefixes.some((p) => path.startsWith(p))) {
          throw new GatewayError(404, "NOT_FOUND", `Route not migrated or unknown: ${path}`);
        }

        const jwt = deps.jwtService || new WebCryptoJwtService(env.JWT_SECRET);
        // With persistent auth, D1 user_sessions (checked below) is the authority; per-isolate memory is not.
        const tenant = await resolveTenantContextFromBearer(request, jwt, durableSessions ? null : sessionManager);
        resolvedCompanyId = tenant.companyId;
        const rl = await rateLimiter.consume(`tenant:${tenant.companyId}`);
        const quotaHeaders = {};
        if (!deps.useInMemory && path !== "/api/security/roles") {
          // 1. Check persistent session revocation FIRST -> 401 SESSION_REVOKED
          if (env?.ENABLE_PERSISTENT_AUTH === "true" && tenant.sessionId) {
            const sessRow = await env.DB
              .prepare("SELECT revoked_at, expires_at FROM user_sessions WHERE company_id = ? AND id = ? AND user_id = ?")
              .bind(tenant.companyId, tenant.sessionId, tenant.userId)
              .first();
            if (!sessRow || sessRow.revoked_at !== null || sessRow.expires_at <= new Date().toISOString()) {
              throw new GatewayError(401, "SESSION_REVOKED", "Session has been revoked or expired.");
            }
          }
          // 2. Track X1 / Phase C: Tenant lifecycle enforcement (backwards-compatible if tenant_lifecycle absent in legacy tests)
          let allowNonActiveCompany = false;
          try {
            const lcRow = await env.DB
              .prepare("SELECT state, state_reason, ai_enabled FROM tenant_lifecycle WHERE company_id = ?")
              .bind(tenant.companyId)
              .first();
            if (lcRow) {
              const actionClass = classifyDataPlaneAction(request.method, path);
              let allowedByLifecycle = isActionAllowedInLifecycle(lcRow.state, actionClass);
              // Phase 5: Permit renewal billing ONLY when suspended for subscription/billing AND Paddle (paddle_sandbox/paddle_live) is enabled.
              // Keeps Phase 1 export-only policy strictly enforced when BILLING_PROVIDER=disabled, legacy test modes, or security/admin suspensions.
              const billingProvider = resolveBillingProvider(env);
              if (!allowedByLifecycle && lcRow.state === "suspended" && actionClass === "billing_pay" && (billingProvider === "paddle_sandbox" || billingProvider === "paddle_live")) {
                const subRow = await env.DB
                  .prepare("SELECT status FROM tenant_subscriptions WHERE company_id = ?")
                  .bind(tenant.companyId)
                  .first();
                const category = classifySuspensionCategory({
                  lifecycleState: lcRow.state,
                  stateReason: lcRow.state_reason,
                  subscriptionStatus: subRow?.status ?? null,
                });
                if (category === "subscription") allowedByLifecycle = true;
              }
              if (!allowedByLifecycle) {
                throw new GatewayError(403, `TENANT_${String(lcRow.state).toUpperCase()}`, `Action '${actionClass}' is not permitted while workspace is '${lcRow.state}'.`);
              }
              if (actionClass === "ai" && Number(lcRow.ai_enabled) !== 1) {
                throw new GatewayError(403, "AI_ACCESS_DISABLED", "AI access is currently disabled for this workspace by platform policy.");
              }
              if (lcRow.state !== "active" && lcRow.state !== "trialing") {
                allowNonActiveCompany = true;
              }
            }
          } catch (err) {
            if (err instanceof GatewayError) throw err;
            if (!/no such table:\s*tenant_lifecycle/i.test(String(err?.message || ""))) throw err;
          }
          // 3. Verify active user membership and role match
          const d1Repo = new D1TenantScopedRepository(env.DB, tenant);
          await d1Repo.assertActiveMembership({ allowNonActiveCompany });
        }
        // 4. Phase 3: Unified server-side permission matrix enforcement (single policy layer)
        enforceTenantRoutePermission(request.method, path, tenant);
        if (!deps.useInMemory && env.ENFORCE_DAILY_QUOTA === "true") {
          const usage = await new D1TenantScopedRepository(env.DB, tenant).countDailyRequest();
          const isCritical = !path.startsWith("/api/agents/") && !path.startsWith("/api/knowledge/");
          const decision = evaluateQuotaDecision({ ...usage, isCritical });
          if (decision.warningHeader) quotaHeaders["x-tasktune-quota-status"] = decision.warningHeader;
          if (decision.status === 503) {
            const code = decision.action === "reject" ? "QUOTA_EXHAUSTED" : "QUOTA_SHED_NON_CRITICAL";
            throw new GatewayError(503, code, "Daily request quota reached.", {
              ...quotaHeaders, "retry-after": String(decision.retryAfterSec),
            });
          }
        }

        // R4-6: Real D1 path — NEVER silently fall back to in-memory when DB is missing!
        if (!deps.useInMemory && path !== "/api/security/roles") {
          const p1Resp = await handleP1D1Route({ request, env, path, url, tenant, correlationId, sessionManager });
          if (p1Resp) {
            for (const [name, value] of Object.entries(quotaHeaders)) p1Resp.headers.set(name, value);
            return p1Resp;
          }
          throw new GatewayError(404, "NOT_FOUND", `Route not migrated or unknown: ${path}`);
        }

        const repo = new TenantScopedRepository(store, tenant, audit);

        // ── P0 Security / Audit Routes ──────────────────────────────────
        if (path === "/api/security/roles" && request.method === "GET") {
          return jsonResponse({ role: tenant.role, companyId: tenant.companyId, userId: tenant.userId }, 200, correlationId, quotaHeaders);
        }
        if (path === "/api/security/permission-matrix" && request.method === "GET") {
          if (!["CEO", "Admin"].includes(tenant.role)) {
            throw new GatewayError(403, "FORBIDDEN", "Only CEO or Admin may view the server permission matrix.");
          }
          return jsonResponse(serializePermissionMatrix(), 200, correlationId, quotaHeaders);
        }
        if (path === "/api/audit-logs" && request.method === "GET") {
          requireRole(tenant, "Admin");
          return jsonResponse({ items: await audit.listByTenant(tenant.companyId, url.searchParams.get("limit")) }, 200, correlationId);
        }

        // ── P1 Projects ─────────────────────────────────────────────────
        if (path === "/api/projects" && request.method === "GET") {
          return jsonResponse({ items: await repo.listProjects(url.searchParams.get("limit")) }, 200, correlationId);
        }
        if (path === "/api/projects" && request.method === "POST") {
          requireRole(tenant, "Manager");
          const body = await readBoundedJson(request);
          assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
          if (!body?.name || String(body.name).trim().length < 2) {
            throw new GatewayError(400, "VALIDATION_ERROR", "Project name (>=2 chars) required.");
          }
          const created = await repo.createProject({ name: body.name, description: body.description || "", correlationId });
          return jsonResponse(created, 201, correlationId);
        }
        const projMatch = path.match(/^\/api\/projects\/(\d+)$/);
        if (projMatch && request.method === "GET") {
          const row = await repo.getProject(projMatch[1]);
          if (!row) throw new GatewayError(404, "NOT_FOUND", "Project not found.");
          return jsonResponse(row, 200, correlationId);
        }

        // ── P1 Tasks / Comments / Subtasks ──────────────────────────────
        if (path === "/api/tasks" && request.method === "GET") {
          return jsonResponse({ items: await repo.listTasks({ status: url.searchParams.get("status"), limit: url.searchParams.get("limit") }) }, 200, correlationId);
        }
        if (path === "/api/tasks" && request.method === "POST") {
          const body = await readBoundedJson(request);
          assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
          if (!body?.title || String(body.title).trim().length < 2) {
            throw new GatewayError(400, "VALIDATION_ERROR", "Task title (>=2 chars) required.");
          }
          const created = await repo.createTask({
            projectId: body.projectId ?? null,
            title: body.title,
            description: body.description || "",
            status: body.status || "Todo",
            correlationId,
          });
          return jsonResponse(created, 201, correlationId);
        }
        const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
        if (taskMatch && request.method === "GET") {
          const row = await repo.getTask(taskMatch[1]);
          if (!row) throw new GatewayError(404, "NOT_FOUND", "Task not found.");
          return jsonResponse(row, 200, correlationId);
        }
        if (taskMatch && request.method === "PATCH") {
          const body = await readBoundedJson(request);
          assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
          if (!body?.status || !Number.isInteger(Number(body?.expectedVersion))) {
            throw new GatewayError(400, "VALIDATION_ERROR", "status and expectedVersion (int) required.");
          }
          return jsonResponse(await repo.updateTaskStatusOptimistic(taskMatch[1], { status: body.status, expectedVersion: body.expectedVersion, correlationId }), 200, correlationId);
        }
        const commentMatch = path.match(/^\/api\/tasks\/(\d+)\/comments$/);
        if (commentMatch && request.method === "GET") {
          return jsonResponse({ items: await repo.listTaskComments(commentMatch[1]) }, 200, correlationId);
        }
        if (commentMatch && request.method === "POST") {
          const body = await readBoundedJson(request);
          if (!body?.content || !String(body.content).trim()) {
            throw new GatewayError(400, "VALIDATION_ERROR", "Comment content required.");
          }
          return jsonResponse(await repo.addTaskComment(commentMatch[1], { content: body.content, correlationId }), 201, correlationId);
        }
        const subListMatch = path.match(/^\/api\/tasks\/(\d+)\/subtasks$/);
        if (subListMatch && request.method === "GET") {
          return jsonResponse({ items: await repo.listSubtasks(subListMatch[1]) }, 200, correlationId);
        }
        if (subListMatch && request.method === "POST") {
          const body = await readBoundedJson(request);
          if (!body?.title || !String(body.title).trim()) {
            throw new GatewayError(400, "VALIDATION_ERROR", "Subtask title required.");
          }
          return jsonResponse(await repo.createSubtask(subListMatch[1], { title: body.title }), 201, correlationId);
        }
        const subMatch = path.match(/^\/api\/subtasks\/(\d+)$/);
        if (subMatch && request.method === "PATCH") {
          const body = await readBoundedJson(request);
          if (typeof body?.isCompleted !== "boolean" || !Number.isInteger(Number(body?.expectedVersion))) {
            throw new GatewayError(400, "VALIDATION_ERROR", "isCompleted (bool) and expectedVersion (int) required.");
          }
          return jsonResponse(await repo.toggleSubtaskOptimistic(subMatch[1], { expectedVersion: body.expectedVersion, isCompleted: body.isCompleted }), 200, correlationId);
        }

        // ── P1 Safe Users Read & Masked AI Configs ──────────────────────
        if (path === "/api/users" && request.method === "GET") {
          requireRole(tenant, "Admin");
          return jsonResponse({ items: await repo.listUsersSafe() }, 200, correlationId);
        }
        if (path === "/api/ai-configs" && request.method === "GET") {
          requireRole(tenant, "Admin");
          return jsonResponse({ items: await repo.listAiConfigsMasked() }, 200, correlationId);
        }
        const aiMatch = path.match(/^\/api\/ai-configs\/([a-z0-9_-]{2,64})$/i);
        if (aiMatch && request.method === "PUT") {
          requireRole(tenant, "Admin");
          const body = await readBoundedJson(request);
          assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
          if (!body?.provider || !body?.model) {
            throw new GatewayError(400, "VALIDATION_ERROR", "provider and model required.");
          }
          return jsonResponse(
            await repo.upsertAiConfig({
              agentKey: aiMatch[1],
              provider: body.provider,
              model: body.model,
              baseUrl: body.baseUrl || "",
              isEnabled: body.isEnabled !== false,
              correlationId,
            }),
            200,
            correlationId,
          );
        }

        // ── P1 Tenant Usage Summary ─────────────────────────────────────
        if (path === "/api/tenant/usage" && request.method === "GET") {
          return jsonResponse({ companyId: tenant.companyId, rateLimitRemaining: rl.remaining }, 200, correlationId);
        }

        // ── P1 Isolated Agent Dispatch (dryRun default — no paid LLM) ───
        const agentMatch = path.match(/^\/api\/agents\/([a-z0-9_]+)\/invoke$/i);
        if (agentMatch && request.method === "POST") {
          if (!deps.useInMemory) {
            const d1Repo = new D1TenantScopedRepository(env.DB, tenant);
            if (await d1Repo.isAiSuspended()) {
              throw new GatewayError(403, "AI_SUSPENDED", "AI operations are suspended for this company.");
            }
          }
          const body = await readBoundedJson(request);
          assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
          const dryRun = body?.dryRun !== false;
          if (!dryRun) {
            throw new GatewayError(503, "AI_RESERVATION_UNAVAILABLE", "Live invocation requires an atomic quota reservation.");
          }
          const payload = body?.input ?? body;
          const key = agentMatch[1];
          let result;
          if (key === "agent1_chatbot") result = await runAgent1Ts(payload, { dryRun });
          else if (key === "agent2_task_guidance") result = await runAgent2TaskGuidanceTs(payload, { dryRun });
          else if (key === "agent3_progress_tracking") result = await runAgent3ProgressTrackingTs(payload, { dryRun });
          else if (key === "agent4_Report_Agent") result = await runAgent4ReportTs(payload, { dryRun });
          else if (key === "agent5_email") result = await runAgent5EmailTs(payload, { dryRun });
          else throw new GatewayError(404, "UNKNOWN_AGENT", `Unknown agent: ${key}`);
          return jsonResponse({ ...result, companyId: tenant.companyId }, 200, correlationId, quotaHeaders);
        }

        throw new GatewayError(404, "NOT_FOUND", `Route not migrated or unknown: ${path}`);
      };

      try {
        return finalize(await handleRequest());
      } catch (err) {
        logErrorCode = err instanceof GatewayError ? err.code : "INTERNAL_ERROR";
        logErrorMsg = err instanceof GatewayError ? err.message : String(err?.message || "Unexpected gateway error.");
        return finalize(errorResponse(err, correlationId));
      }
    },
  };
}
