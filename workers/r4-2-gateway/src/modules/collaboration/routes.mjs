// Phase 3 Domain Module: Communications, Reports, Knowledge Base, Dashboards, Search & Chatbot
// Zero direct SQL — delegates strictly to allowlisted repositories.

import {
  listCommunications,
  getCommunicationsOverview,
  createCommunication,
  listCommunicationApprovals,
  decideCommunicationApproval,
  getOutboxMetrics,
  listDeadLetterOutbox,
  replayDeadLetterOutbox,
  listReports,
  getReportById,
  generateReport,
  createManualReport,
} from "../../core/p2_collab_repo.mjs";
import {
  getKbAssignees,
  listKbCollections,
  createKbCollection,
  updateKbCollection,
  deleteKbCollection,
  listKbDocuments,
  uploadKbDocument,
  deleteKbDocument,
  getDashboardSummary,
  globalSearch,
  listChatThreads,
  createChatThread,
  getChatThread,
} from "../../core/p3_ai_kb_core_repo.mjs";
import {
  runChatbotAiMessage,
  runCommunicationRecommendationAi,
  runReportAiGenerate,
} from "../../core/cf06_quota_and_ai.mjs";
import { hybridRagSearchWithD1Acl } from "../../core/cf06_hybrid_rag.mjs";
import { assertKbCollectionQuota, assertKbDocumentQuota } from "../../core/entitlement_engine.mjs";
import { fts5LexicalSearchWithD1Acl, handleRagProfileRoute } from "../../core/rag/rag_profiles.mjs";
import { GatewayError, jsonResponse, readBoundedJson } from "../../core/errors.mjs";
import { assertBodyTenantMatches } from "../../core/rbac.mjs";

function requireCompanyAdmin(tenant, allowHR = false) {
  if (!["CEO", "Admin"].includes(tenant.role) && !(allowHR && tenant.role === "HR")) {
    throw new GatewayError(403, "FORBIDDEN", "Company administration permission required.");
  }
}

export async function handleCollaborationRoutes({ request, env, path, url, tenant, repo, correlationId }) {
  // ── Communications ─────────────────────────────────────────────────────
  if (path === "/api/communications" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listCommunications(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/communications" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const created = await createCommunication(repo, body, correlationId);
    return jsonResponse(created, created.idempotentReplay ? 200 : 201, correlationId);
  }
  if (path === "/api/communications/overview" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await getCommunicationsOverview(repo), 200, correlationId);
  }
  if (path === "/api/communications/recommendation" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    if (typeof env?.AI_PROVIDER_FETCH !== "function") {
      throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live AI communication recommendation is deferred to CF-06.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await runCommunicationRecommendationAi(repo, env, { body, correlationId }), 200, correlationId);
  }
  if (path === "/api/communications/approvals" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listCommunicationApprovals(repo, {
        status: url.searchParams.get("status"),
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  const commApp = path.match(/^\/api\/communications\/approvals\/(\d+)\/(approve|reject)$/);
  if (commApp && request.method === "POST") {
    requireCompanyAdmin(tenant);
    const body = await readBoundedJson(request);
    const decision = commApp[2] === "approve" ? "Approved" : "Rejected";
    return jsonResponse(
      await decideCommunicationApproval(repo, Number(commApp[1]), {
        decision,
        reason: body?.reason ?? null,
        correlationId,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/communications/outbox/metrics" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await getOutboxMetrics(repo), 200, correlationId);
  }
  if (path === "/api/communications/outbox/dead-letter" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(
      await listDeadLetterOutbox(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  const commReplay = path.match(/^\/api\/communications\/outbox\/(\d+)\/replay$/);
  if (commReplay && request.method === "POST") {
    requireCompanyAdmin(tenant);
    return jsonResponse(await replayDeadLetterOutbox(repo, Number(commReplay[1]), correlationId), 200, correlationId);
  }

  // ── Reports ────────────────────────────────────────────────────────────
  const reportReaders = new Set(["Supervisor", "Manager", "CEO", "HR", "Admin"]);
  if (path === "/api/reports/ai-health" && request.method === "GET") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    if (typeof env?.AI_PROVIDER_FETCH === "function") {
      return jsonResponse({ online: true, statusCode: 200 }, 200, correlationId);
    }
    return jsonResponse({ online: false, statusCode: 503 }, 200, correlationId);
  }
  if (path === "/api/reports/ai-generate" && request.method === "POST") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    if (typeof env?.AI_PROVIDER_FETCH !== "function") {
      throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live AI report generation is deferred to CF-06.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await runReportAiGenerate(repo, env, { body, correlationId }), 200, correlationId);
  }
  if (path === "/api/reports/generate" && request.method === "POST") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    return jsonResponse(await generateReport(repo, body, correlationId), 200, correlationId);
  }
  if (path === "/api/reports" && request.method === "GET") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    return jsonResponse(
      await listReports(repo, {
        page: url.searchParams.get("page") ?? 1,
        pageSize: url.searchParams.get("pageSize") ?? 50,
      }),
      200,
      correlationId,
    );
  }
  if (path === "/api/reports" && request.method === "POST") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const created = await createManualReport(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/reports/${created.reportId}` });
  }
  const repItem = path.match(/^\/api\/reports\/(\d+)$/);
  if (repItem && request.method === "GET") {
    if (!reportReaders.has(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Report access required.");
    return jsonResponse(await getReportById(repo, Number(repItem[1])), 200, correlationId);
  }

  // ── Knowledge Base ─────────────────────────────────────────────────────
  if (path === "/api/knowledge/assignees" && request.method === "GET") {
    requireCompanyAdmin(tenant, true);
    return jsonResponse(await getKbAssignees(repo), 200, correlationId);
  }
  if (path === "/api/knowledge/collections" && request.method === "GET") {
    return jsonResponse(await listKbCollections(repo), 200, correlationId);
  }
  if (path === "/api/knowledge/collections" && request.method === "POST") {
    requireCompanyAdmin(tenant, true);
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    await assertKbCollectionQuota(env.DB, tenant);
    const created = await createKbCollection(repo, body, correlationId);
    return jsonResponse(created, 201, correlationId, { location: `/api/knowledge/collections/${created.collectionId}` });
  }
  const kbCol = path.match(/^\/api\/knowledge\/collections\/(\d+)$/);
  if (kbCol) {
    requireCompanyAdmin(tenant, true);
    if (request.method === "PUT") {
      const body = await readBoundedJson(request);
      return jsonResponse(await updateKbCollection(repo, Number(kbCol[1]), body, correlationId), 200, correlationId);
    }
    if (request.method === "DELETE") {
      await deleteKbCollection(repo, Number(kbCol[1]), correlationId);
      return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    }
  }
  const kbDocs = path.match(/^\/api\/knowledge\/collections\/(\d+)\/documents$/);
  if (kbDocs) {
    if (request.method === "GET") {
      return jsonResponse(await listKbDocuments(repo, Number(kbDocs[1])), 200, correlationId);
    }
    if (request.method === "POST") {
      requireCompanyAdmin(tenant, true);
      const contentType = String(request.headers.get("content-type") || "").toLowerCase();
      let body;
      if (contentType.includes("multipart/form-data")) {
        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof file.arrayBuffer !== "function") {
          throw new GatewayError(400, "VALIDATION_ERROR", "A file upload field named 'file' is required.");
        }
        const fileName = String(file.name || "document.txt").trim();
        const allowedExt = [".txt", ".md", ".csv", ".json", ".pdf", ".docx", ".xlsx", ".pptx"];
        const lower = fileName.toLowerCase();
        if (!allowedExt.some((ext) => lower.endsWith(ext))) {
          throw new GatewayError(400, "VALIDATION_ERROR", "Unsupported knowledge file type.");
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > 25 * 1024 * 1024) {
          throw new GatewayError(400, "VALIDATION_ERROR", "File must be between 1 byte and 25 MB.");
        }
        let decoded = "";
        try {
          decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/\u0000/g, "").trim();
        } catch {
          decoded = "";
        }
        const title = String(form.get("title") || fileName).trim() || fileName;
        const content = decoded || `Binary document uploaded: ${fileName} (${bytes.byteLength} bytes)`;
        body = { title, content: content.slice(0, 100000), sizeBytes: bytes.byteLength };
      } else {
        body = await readBoundedJson(request);
      }
      await assertKbDocumentQuota(env.DB, tenant);
      const created = await uploadKbDocument(repo, Number(kbDocs[1]), body, correlationId);
      return jsonResponse(created, 201, correlationId);
    }
  }
  const kbDocDel = path.match(/^\/api\/knowledge\/documents\/(\d+)$/);
  if (kbDocDel && request.method === "DELETE") {
    requireCompanyAdmin(tenant, true);
    await deleteKbDocument(repo, Number(kbDocDel[1]), correlationId);
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
  }
  if (path === "/api/knowledge/query" && request.method === "POST") {
    const body = await readBoundedJson(request);
    return jsonResponse(
      await fts5LexicalSearchWithD1Acl(env.DB, tenant, {
        query: body?.query,
        collectionId: body?.collectionId ?? null,
        topK: body?.topK ?? 5,
      }),
      200,
      correlationId,
    );
  }
  if (path.startsWith("/api/knowledge/")) {
    const ragResp = await handleRagProfileRoute({ request, env, path, tenant, correlationId });
    if (ragResp) return ragResp;
  }

  // ── Dashboards & Search ────────────────────────────────────────────────
  const dash = path.match(/^\/api\/dashboards\/(employee|supervisor|executive|hr|admin)$/);
  if (dash && request.method === "GET") {
    const kind = dash[1];
    if (kind === "admin" && tenant.role !== "Admin") throw new GatewayError(403, "FORBIDDEN", "Admin dashboard required.");
    if (kind === "executive" && !["Manager", "CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Executive dashboard required.");
    if (kind === "hr" && !["HR", "CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "HR dashboard required.");
    if (kind === "supervisor" && !["Supervisor", "Manager", "CEO", "Admin"].includes(tenant.role)) throw new GatewayError(403, "FORBIDDEN", "Supervisor dashboard required.");
    return jsonResponse(await getDashboardSummary(repo, kind), 200, correlationId);
  }
  if (path === "/api/search" && request.method === "GET") {
    return jsonResponse(await globalSearch(repo, url.searchParams.get("q") || ""), 200, correlationId);
  }

  // ── Chatbot ────────────────────────────────────────────────────────────
  if (path === "/api/chatbot/threads" && request.method === "GET") {
    return jsonResponse(await listChatThreads(repo), 200, correlationId);
  }
  if (path === "/api/chatbot/threads" && request.method === "POST") {
    const body = await readBoundedJson(request);
    return jsonResponse(await createChatThread(repo, body), 201, correlationId);
  }
  const chatThread = path.match(/^\/api\/chatbot\/threads\/(\d+)$/);
  if (chatThread && request.method === "GET") {
    return jsonResponse(await getChatThread(repo, Number(chatThread[1])), 200, correlationId);
  }
  const chatMsg = path.match(/^\/api\/chatbot\/threads\/(\d+)\/messages$/);
  if (chatMsg && request.method === "POST") {
    if (typeof env?.AI_PROVIDER_FETCH !== "function") {
      throw new GatewayError(503, "AI_PROVIDER_DISABLED", "Live AI chatbot reply is deferred to CF-06.");
    }
    const body = await readBoundedJson(request);
    assertBodyTenantMatches(tenant, body?.company_id ?? body?.companyId);
    const ragSearchFn = ({ query }) =>
      hybridRagSearchWithD1Acl({
        db: env.DB,
        tenant,
        query,
        collectionId: body?.collectionId ?? null,
        topK: 5,
        vectorIndex: env?.VECTORIZE ?? null,
        embedFn: typeof env?.EMBEDDING_FN === "function" ? env.EMBEDDING_FN : null,
      });
    return jsonResponse(await runChatbotAiMessage(repo, env, { threadId: Number(chatMsg[1]), body, correlationId, ragSearchFn }), 200, correlationId);
  }

  return null;
}

