// Phase 3 Domain Module: AI Registry/Config, Audit Logs, Security Center, Jobs, Region, GDPR, Export & Billing
// Zero direct SQL — delegates strictly to allowlisted repositories.

import { listAuditLogsDto, exportAuditLogsCsv } from "../../core/p1_identity_repo.mjs";
import {
  discoverProviderModels,
  upsertAiConfigWithByok,
  listAiLogs,
  getSecurityOverview,
  listSecurityEvents,
  createSecurityBlock,
  unblockSecurityTarget,
  verifySecurityChain,
  getTenantSessions,
  revokeTenantSession,
} from "../../core/p3_ai_kb_core_repo.mjs";
import { listDeadLetterJobs, replayDeadLetterJob } from "../../core/cf06_integrations.mjs";
import {
  downloadTenantExport,
  getMyTenantEntitlements,
  listTenantExportHistory,
} from "../../core/control_plane_repo.mjs";
import {
  assertFeatureEnabled,
  consumePartitionedMeter,
  currentUtcMonthKey,
} from "../../core/entitlement_engine.mjs";
import { handleBillingRoute } from "../../core/billing_service.mjs";
import { handleAiRegistryRoute } from "../../core/ai/provider_registry_service.mjs";
import { handleRegionAndGdprRoute } from "../../core/region_and_free_controls.mjs";
import { serializePermissionMatrix } from "../../core/permission_matrix.mjs";
import { GatewayError, jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { SUPPORTED_PROVIDERS } from "../../core/provider_egress.mjs";
import { assertBodyTenantMatches } from "../../core/rbac.mjs";

function requireCompanyAdmin(tenant) {
  if (!["CEO", "Admin"].includes(tenant.role)) {
    throw new GatewayError(403, "FORBIDDEN", "Company administration permission required.");
  }
}

export async function handleGovernanceRoutes({ request, env, path, url, tenant, repo, correlationId, sessionManager = null }) {
  // ── Provider-Agnostic AI Registry & BYOK Vault ─────────────────────────
  if (path.startsWith("/api/ai/registry/")) {
    const regResp = await handleAiRegistryRoute({ request, env, path, url, tenant, correlationId });
    if (regResp) return regResp;
  }

  // ── AI Config & Usage Metadata ─────────────────────────────────────────
  if (path === "/api/ai/models" && request.method === "GET") {
    return jsonResponse({ providers: SUPPORTED_PROVIDERS }, 200, correlationId);
  }
  if (path === "/api/ai/models/discover" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    return jsonResponse(discoverProviderModels(body), 200, correlationId);
  }
  if (path === "/api/ai/config" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse({ items: await repo.listAiConfigsMasked() }, 200, correlationId);
  }
  if (path === "/api/ai/config" && request.method === "PUT") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    if (typeof body?.apiKey === "string" && body.apiKey.trim().length > 0) {
      await assertFeatureEnabled(env.DB, tenant, "ai.byok");
    }
    return jsonResponse(await upsertAiConfigWithByok(repo, env, body, correlationId), 200, correlationId);
  }
  if (path === "/api/ai/logs" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(
      await listAiLogs(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/ai/usage-by-key" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse({ items: await repo.getAiUsageByKey() }, 200, correlationId);
  }

  // ── Audit Logs ─────────────────────────────────────────────────────────
  if (path === "/api/audit-logs" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(
      await listAuditLogsDto(repo, {
        resourceType: url.searchParams.get("resourceType"),
        action: url.searchParams.get("action"),
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? url.searchParams.get("limit") ?? 50,
        cursor: url.searchParams.get("cursor"),
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/audit-logs/export" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    const { csv, filename } = await exportAuditLogsCsv(repo, {
      resourceType: url.searchParams.get("resourceType"),
      action: url.searchParams.get("action"),
      correlationId,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "x-correlation-id": correlationId,
      },
    });
  }

  // ── Security Center & Unified Permission Matrix Snapshot ───────────────
  if (path === "/api/security/permission-matrix" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(serializePermissionMatrix(), 200, correlationId);
  }
  if (path === "/api/security/overview" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getSecurityOverview(repo), 200, correlationId);
  }
  if (path === "/api/security/events" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await listSecurityEvents(repo, { page: url.searchParams.get("page") ?? 1, pageSize: url.searchParams.get("pageSize") ?? 50 }), 200, correlationId);
  }
  if (path === "/api/security/blocks" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    return jsonResponse(await createSecurityBlock(repo, body, correlationId), 201, correlationId);
  }
  const secBlk = path.match(/^\/api\/security\/blocks\/(\d+)$/);
  if (secBlk && request.method === "DELETE") {
    requireCompanyAdmin(tenant);
    await unblockSecurityTarget(repo, Number(secBlk[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }
  if (path === "/api/security/verify-chain" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await verifySecurityChain(repo), 200, correlationId);
  }
  if (path === "/api/security/tenant-sessions" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await getTenantSessions(repo), 200, correlationId);
  }
  const secSess = path.match(/^\/api\/security\/tenant-sessions\/([a-f0-9-]+)$/i);
  if (secSess && request.method === "DELETE") {
    requireCompanyAdmin(tenant);
    await revokeTenantSession(repo, secSess[1], { correlationId, sessionManager });
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }

  // ── Async Jobs DLQ ─────────────────────────────────────────────────────
  if (path === "/api/jobs/dead-letter" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await listDeadLetterJobs(repo), 200, correlationId);
  }
  const jobReplay = path.match(/^\/api\/jobs\/(\d+)\/replay$/);
  if (jobReplay && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await replayDeadLetterJob(repo, Number(jobReplay[1]), correlationId), 200, correlationId);
  }

  // ── Tenant Usage, Region, GDPR, Entitlements, Export & Billing ─────────
  if (path === "/api/tenant/usage" && request.method === "GET") {
    const yParam = url.searchParams.get("year");
    const mParam = url.searchParams.get("month");
    if (yParam !== null && (!/^\d+$/.test(yParam) || Number(yParam) < 2000 || Number(yParam) > 2100)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Year must be between 2000 and 2100.");
    }
    if (mParam !== null && (!/^\d+$/.test(mParam) || Number(mParam) < 1 || Number(mParam) > 12)) {
      throw new GatewayError(400, "VALIDATION_ERROR", "Month must be between 1 and 12.");
    }
    return jsonResponse(await repo.getTenantUsage(), 200, correlationId);
  }
  if (path === "/api/tenant/region" || path === "/api/tenant/free-tier-status" || path.startsWith("/api/gdpr/")) {
    const regGdprResp = await handleRegionAndGdprRoute({ request, env, path, tenant, correlationId, sessionManager });
    if (regGdprResp) return regGdprResp;
  }
  if (path === "/api/tenant/entitlements" && request.method === "GET") {
    return jsonResponse(await getMyTenantEntitlements(env.DB, tenant, env.ENVIRONMENT || "local"), 200, correlationId);
  }
  if (path === "/api/tenant-export/history" && request.method === "GET") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await listTenantExportHistory(env.DB, tenant), 200, correlationId);
  }
  if (path === "/api/tenant-export/download" && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    await consumePartitionedMeter(env.DB, tenant, {
      meterCode: "exports.monthly",
      periodKey: currentUtcMonthKey(),
      delta: 1,
      limitFeatureCode: "exports.monthly",
    });
    return jsonResponse(await downloadTenantExport(env.DB, tenant, correlationId), 200, correlationId);
  }
  if (path.startsWith("/api/billing/")) {
    const billingResp = await handleBillingRoute({ request, env, path, tenant, correlationId });
    if (billingResp) return billingResp;
  }

  return null;
}

