// Phase 8 Domain Module: Guarded AI Agents (Strictly 5 agents)
// Zero direct SQL — delegates strictly to allowlisted ai_agents_runtime.mjs.

import {
  approveAgentDraft,
  getAgentDraft,
  getAgentRun,
  invokeGuardedAgent,
  listAgentCatalog,
  listAgentControls,
  listAgentDrafts,
  listAgentRuns,
  rejectAgentDraft,
  updateAgentControl,
  updateAgentDraft,
} from "../../core/ai_agents_runtime.mjs";
import { jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { assertBodyTenantMatches } from "../../core/rbac.mjs";

export async function handleAgentRoutes({ request, env, path, url, tenant, repo, correlationId }) {
  if (!path.startsWith("/api/agents")) return null;
  const m = request.method;

  if (path === "/api/agents/catalog" && m === "GET") {
    return jsonResponse(await listAgentCatalog(repo, env), 200, correlationId);
  }
  if (path === "/api/agents/controls" && m === "GET") {
    return jsonResponse(await listAgentControls(repo, env), 200, correlationId);
  }
  if (path === "/api/agents/runs" && m === "GET") {
    return jsonResponse(
      await listAgentRuns(repo, {
        agentKey: url.searchParams.get("agentKey"),
        status: url.searchParams.get("status"),
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 25,
      }),
      200,
      correlationId,
    );
  }
  const runGet = path.match(/^\/api\/agents\/runs\/(\d+)$/);
  if (runGet && m === "GET") {
    return jsonResponse(await getAgentRun(repo, Number(runGet[1])), 200, correlationId);
  }
  if (path === "/api/agents/drafts" && m === "GET") {
    return jsonResponse(
      await listAgentDrafts(repo, {
        status: url.searchParams.get("status"),
        agentKey: url.searchParams.get("agentKey"),
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 25,
      }),
      200,
      correlationId,
    );
  }
  const draftApprove = path.match(/^\/api\/agents\/drafts\/(\d+)\/approve$/);
  if (draftApprove && m === "POST") {
    const idemKey = request.headers.get("idempotency-key") || request.headers.get("x-idempotency-key");
    return jsonResponse(await approveAgentDraft(repo, Number(draftApprove[1]), { idempotencyKey: idemKey, correlationId }), 200, correlationId);
  }
  const draftReject = path.match(/^\/api\/agents\/drafts\/(\d+)\/reject$/);
  if (draftReject && m === "POST") {
    const body = await readBoundedJson(request).catch(() => ({}));
    return jsonResponse(await rejectAgentDraft(repo, Number(draftReject[1]), { reason: body?.reason ?? null, correlationId }), 200, correlationId);
  }
  const draftItem = path.match(/^\/api\/agents\/drafts\/(\d+)$/);
  if (draftItem && m === "GET") {
    return jsonResponse(await getAgentDraft(repo, Number(draftItem[1])), 200, correlationId);
  }
  if (draftItem && m === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateAgentDraft(repo, Number(draftItem[1]), body, correlationId), 200, correlationId);
  }
  const ksMatch = path.match(/^\/api\/agents\/([a-z0-9_]+)\/kill-switch$/i);
  if (ksMatch && m === "PUT") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await updateAgentControl(repo, ksMatch[1], body, correlationId), 200, correlationId);
  }
  const invMatch = path.match(/^\/api\/agents\/([a-z0-9_]+)\/invoke$/i);
  if (invMatch && m === "POST") {
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.companyId ?? body?.company_id);
    return jsonResponse(await invokeGuardedAgent(repo, env, invMatch[1], body, correlationId), 200, correlationId);
  }

  return null;
}
