// Phase C — Complete executable contract & security tests for all 19 control-plane actions:
//   PlatformTenants (7), Onboarding (4), PlatformPlans (2), PlatformSubscriptions (2),
//   TenantEntitlements (1), TenantExport (2), PlatformAudit (1).
// Evidence level: Local integration (LocalD1ContractAdapter).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";

const JWT_SECRET = "phase-c-control-plane-jwt-secret-32-bytes!!";

async function setup(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const directory of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(directory, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = new Date().toISOString();
  db.exec(`
    INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES
      (1, 'ops@platform.test', 'Platform Ops', 'PlatformSuperAdmin', 1, 1, '${now}', '${now}'),
      (2, 'support@platform.test', 'Read Only Support', 'PlatformSupportReadOnly', 1, 1, '${now}', '${now}');
  `);

  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const gateway = createR42Gateway();
  const send = (method, path, body, token = null, extraHeaders = {}) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    return gateway.fetch(
      new Request(`https://example.test${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...extraHeaders,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { DB: reqDb, JWT_SECRET, ENABLE_PERSISTENT_AUTH: "true", ENFORCE_DAILY_QUOTA: "false" },
    );
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const platToken = await jwt.issue({ sub: 1, platformAdminId: 1, scope: "platform_admin", mfaVerified: true, mfaVerifiedAt: nowSec, role: "Admin", companyId: 0 });
  const platNoMfa = await jwt.issue({ sub: 1, platformAdminId: 1, scope: "platform_admin", mfaVerified: false, role: "Admin", companyId: 0 });
  const platStaleMfa = await jwt.issue({ sub: 1, platformAdminId: 1, scope: "platform_admin", mfaVerified: true, mfaVerifiedAt: nowSec - 3600, role: "Admin", companyId: 0 });
  const platReadOnly = await jwt.issue({ sub: 2, platformAdminId: 2, scope: "platform_admin", mfaVerified: true, mfaVerifiedAt: nowSec, role: "Member", companyId: 0 });
  return { db, send, jwt, platToken, platNoMfa, platStaleMfa, platReadOnly };
}

test("Phase C: Onboarding (4 actions) + PlatformTenants (7 actions) + Isolation & Lifecycle", async (t) => {
  const { send, platToken, platNoMfa, platStaleMfa, platReadOnly } = await setup(t);

  // OnboardingController.GetAvailablePlans (public) -> minimal/default/max placeholders
  const plansRes = await send("GET", "/api/onboarding/plans");
  assert.equal(plansRes.status, 200);
  const plansJson = await plansRes.json();
  assert.deepEqual(plansJson.items.map((p) => p.code), ["minimal", "default", "max", "trial", "starter", "business", "scale"]);
  assert.equal(plansJson.items[0].pricingStatus, "PLACEHOLDER_NOT_FINAL");

  // OnboardingController.CreateWorkspace (idempotent)
  const wsBody = {
    companyName: "Tenant A Corp", email: "owner@a.test", firstName: "Ada", lastName: "Owner",
    password: "StrongTenantAPassword#2026!", planCode: "default",
  };
  const ws1 = await send("POST", "/api/onboarding/workspaces", wsBody, null, { "idempotency-key": "onb-idem-1" });
  assert.equal(ws1.status, 201);
  const wsA = await ws1.json();
  assert.ok(wsA.accessToken && wsA.companyId >= 1);
  const wsReplay = await send("POST", "/api/onboarding/workspaces", wsBody, null, { "idempotency-key": "onb-idem-1" });
  assert.equal(wsReplay.status, 200);
  assert.equal((await wsReplay.json()).companyId, wsA.companyId);

  // OnboardingController.GetState & UpdateState
  const stGet = await send("GET", "/api/onboarding/state", undefined, wsA.accessToken);
  assert.equal(stGet.status, 200);
  assert.equal((await stGet.json()).isCompleted, false);
  const stPut = await send("PUT", "/api/onboarding/state", {
    currentStep: "completed", completedSteps: ["workspace_created", "team_invited", "completed"], isCompleted: true, selectedPlanCode: "default",
  }, wsA.accessToken);
  assert.equal(stPut.status, 200);
  assert.equal((await stPut.json()).isCompleted, true);

  // Platform security boundary: tenant token, missing MFA, stale step-up, read-only role all blocked!
  assert.equal((await send("GET", "/api/platform/tenants")).status, 401);
  assert.equal((await send("GET", "/api/platform/tenants", undefined, wsA.accessToken)).status, 403);
  assert.equal((await send("GET", "/api/platform/tenants", undefined, platNoMfa)).status, 403);
  assert.equal((await send("POST", "/api/platform/tenants", { companyName: "X", ownerEmail: "x@x.test", ownerPassword: "StrongPassword#2026!", reason: "Stale test" }, platStaleMfa)).status, 403);
  assert.equal((await send("POST", "/api/platform/tenants", { companyName: "X", ownerEmail: "x@x.test", ownerPassword: "StrongPassword#2026!", reason: "RO test" }, platReadOnly)).status, 403);
  // Missing audit reason -> 400
  assert.equal((await send("POST", "/api/platform/tenants", { companyName: "X", ownerEmail: "x@x.test", ownerPassword: "StrongPassword#2026!" }, platToken)).status, 400);

  // PlatformTenantsController.CreateTenant (idempotent)
  const ctRes = await send("POST", "/api/platform/tenants", {
    companyName: "Tenant B Corp", ownerEmail: "owner@b.test", ownerPassword: "StrongTenantBPassword#2026!",
    planCode: "minimal", initialState: "active", reason: "Provision synthetic enterprise test tenant",
  }, platToken, { "idempotency-key": "plat-idem-b" });
  assert.equal(ctRes.status, 201);
  const wsB = await ctRes.json();
  const ctDup = await send("POST", "/api/platform/tenants", {
    companyName: "Tenant B Corp", ownerEmail: "owner@b.test", ownerPassword: "StrongTenantBPassword#2026!",
    planCode: "minimal", initialState: "active", reason: "Idempotent retry",
  }, platToken, { "idempotency-key": "plat-idem-b" });
  assert.equal(ctDup.status, 200);
  assert.equal((await ctDup.json()).companyId, wsB.companyId);

  // PlatformTenantsController.GetTenants
  const listRes = await send("GET", "/api/platform/tenants", undefined, platToken);
  assert.equal(listRes.status, 200);
  assert.equal((await listRes.json()).totalCount, 2);

  // PlatformTenantsController.GetTenant & GetTenantUsage
  const detRes = await send("GET", `/api/platform/tenants/${wsA.companyId}`, undefined, platToken);
  assert.equal(detRes.status, 200);
  assert.equal((await detRes.json()).company.companyId, wsA.companyId);
  const usgRes = await send("GET", `/api/platform/tenants/${wsA.companyId}/usage`, undefined, platToken);
  assert.equal(usgRes.status, 200);
  assert.equal((await usgRes.json()).activeUsers, 1);

  // PlatformTenantsController.SetAiAccess (blocks AI routes when disabled!)
  const aiOff = await send("POST", `/api/platform/tenants/${wsA.companyId}/ai-access`, { aiEnabled: false, reason: "Abuse investigation" }, platToken);
  assert.equal(aiOff.status, 200);
  assert.equal((await aiOff.json()).aiEnabled, false);
  assert.equal((await send("GET", "/api/ai/models", undefined, wsA.accessToken)).status, 403);
  const aiOn = await send("POST", `/api/platform/tenants/${wsA.companyId}/ai-access`, { aiEnabled: true, reason: "Investigation cleared" }, platToken);
  assert.equal(aiOn.status, 200);
  assert.equal((await send("GET", "/api/ai/models", undefined, wsA.accessToken)).status, 200);

  // PlatformTenantsController.SuspendTenant -> revokes sessions + blocks write/AI while allowing export
  const suspRes = await send("POST", `/api/platform/tenants/${wsA.companyId}/suspend`, { reason: "Non-payment hold" }, platToken);
  assert.equal(suspRes.status, 200);
  assert.equal((await suspRes.json()).state, "suspended");
  // Old session was revoked!
  assert.equal((await send("GET", "/api/projects", undefined, wsA.accessToken)).status, 401);
  // Fresh token for suspended tenant: ONLY export allowed; read, billing, write, and AI all blocked (403 TENANT_SUSPENDED)!
  const jwtFresh = new WebCryptoJwtService(JWT_SECRET);
  const suspendedTok = await jwtFresh.issue({ sub: wsA.ownerUserId, companyId: wsA.companyId, role: "Admin" });
  const suspRead = await send("GET", "/api/projects", undefined, suspendedTok);
  assert.equal(suspRead.status, 403);
  assert.equal((await suspRead.json()).error, "TENANT_SUSPENDED");
  const suspBilling = await send("GET", "/api/billing/summary", undefined, suspendedTok);
  assert.equal(suspBilling.status, 403);
  assert.equal((await suspBilling.json()).error, "TENANT_SUSPENDED");
  assert.equal((await send("POST", "/api/projects", { projectName: "Blocked" }, suspendedTok)).status, 403);
  assert.equal((await send("GET", "/api/ai/models", undefined, suspendedTok)).status, 403);
  assert.equal((await send("POST", "/api/tenant-export/download", undefined, suspendedTok)).status, 200);

  // PlatformTenantsController.ReactivateTenant -> restores write access
  const reacRes = await send("POST", `/api/platform/tenants/${wsA.companyId}/reactivate`, { reason: "Payment settled" }, platToken);
  assert.equal(reacRes.status, 200);
  assert.equal((await reacRes.json()).state, "active");
  assert.equal((await send("POST", "/api/projects", { projectName: "CANARY_A_REACTIVATED" }, suspendedTok)).status, 201);
});

test("Phase C: PlatformPlans (2), PlatformSubscriptions (2), Entitlements (1), TenantExport (2), PlatformAudit (1)", async (t) => {
  const { db, send, platToken } = await setup(t);

  const wsA = await (await send("POST", "/api/onboarding/workspaces", {
    companyName: "Export Co A", email: "ea@a.test", firstName: "Eva", lastName: "A", password: "StrongExportAPassword#2026!", planCode: "minimal",
  })).json();
  const wsB = await (await send("POST", "/api/onboarding/workspaces", {
    companyName: "Export Co B", email: "eb@b.test", firstName: "Ben", lastName: "B", password: "StrongExportBPassword#2026!", planCode: "max",
  })).json();

  await send("POST", "/api/projects", { projectName: "EXPORT_CANARY_TENANT_A" }, wsA.accessToken);
  await send("POST", "/api/projects", { projectName: "EXPORT_CANARY_TENANT_B" }, wsB.accessToken);

  // PlatformPlansController.GetPlans & SetFeature
  const pList = await send("GET", "/api/platform/plans", undefined, platToken);
  assert.equal(pList.status, 200);
  const minimalPlan = (await pList.json()).items.find((p) => p.code === "minimal");
  assert.ok(minimalPlan);
  const setFeat = await send("PUT", `/api/platform/plans/${minimalPlan.planId}/features/projects.max`, { isEnabled: true, limitValue: 8, reason: "Adjust pilot limit" }, platToken);
  assert.equal(setFeat.status, 200);
  assert.equal((await setFeat.json()).limitValue, 8);

  // PlatformSubscriptionsController.AssignTenantSubscription & GetTenantSubscription
  const assign = await send("PUT", `/api/platform/subscriptions/tenants/${wsA.companyId}`, { planCode: "default", status: "Active", reason: "Upgrade Tenant A" }, platToken);
  assert.equal(assign.status, 200);
  assert.equal((await assign.json()).planCode, "default");
  const getSub = await send("GET", `/api/platform/subscriptions/tenants/${wsA.companyId}`, undefined, platToken);
  assert.equal(getSub.status, 200);
  const getSubJson = await getSub.json();
  assert.equal(getSubJson.subscription.planCode, "default");
  assert.ok(getSubJson.events.length >= 2);

  // TenantEntitlementsController.GetMyEntitlements
  const entRes = await send("GET", "/api/tenant/entitlements", undefined, wsA.accessToken);
  assert.equal(entRes.status, 200);
  const entJson = await entRes.json();
  assert.equal(entJson.companyId, wsA.companyId);
  assert.equal(entJson.planCode, "default");
  assert.ok(entJson.cacheKey.includes(`tenant:${wsA.companyId}:`));
  assert.equal(entJson.features.find((f) => f.featureCode === "ai.byok").isEnabled, true);

  // TenantExportController.DownloadExport & GetHistory (zero Tenant B canary leak!)
  const expRes = await send("POST", "/api/tenant-export/download", undefined, wsA.accessToken);
  assert.equal(expRes.status, 200);
  const expJson = await expRes.json();
  assert.ok(expJson.payloadSha256 && expJson.recordCount >= 2);
  const expText = JSON.stringify(expJson.data);
  assert.equal(expText.includes("EXPORT_CANARY_TENANT_A"), true);
  assert.equal(expText.includes("EXPORT_CANARY_TENANT_B"), false);
  const histRes = await send("GET", "/api/tenant-export/history", undefined, wsA.accessToken);
  assert.equal(histRes.status, 200);
  assert.equal((await histRes.json()).items.length, 1);
  // Tenant B cannot see Tenant A's export history!
  assert.equal((await (await send("GET", "/api/tenant-export/history", undefined, wsB.accessToken)).json()).items.length, 0);

  // PlatformAuditLogsController.GetLogs + strict isolation from tenant audit_logs (R-26!)
  const paRes = await send("GET", `/api/platform/audit-logs?targetCompanyId=${wsA.companyId}`, undefined, platToken);
  assert.equal(paRes.status, 200);
  const paJson = await paRes.json();
  assert.ok(paJson.totalCount >= 1 && paJson.items.every((i) => i.targetCompanyId === wsA.companyId));
  const tenantAudit = await (await send("GET", "/api/audit-logs", undefined, wsA.accessToken)).json();
  assert.equal(JSON.stringify(tenantAudit).includes("ASSIGN_SUBSCRIPTION"), false);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE company_id = ? AND action = 'ASSIGN_SUBSCRIPTION'").get(wsA.companyId).c, 0);
});
