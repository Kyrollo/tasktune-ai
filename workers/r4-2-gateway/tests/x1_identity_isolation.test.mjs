// Track X1 — Lifecycle matrix, D2 multi-workspace membership, invitation race, last-Owner guard,
// tenant spoofing property tests, and 100-request concurrent A/B interleaving isolation test.
// Evidence level: Unit + Local integration (LocalD1ContractAdapter).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { sha256Hex } from "../src/core/password_policy.mjs";
import {
  ACTION_CLASSES,
  LIFECYCLE_STATES,
  assertLifecycleTransition,
  canTransition,
  isActionAllowedInLifecycle,
} from "../src/core/tenant_lifecycle.mjs";

const JWT_SECRET = "x1-identity-isolation-jwt-secret-32-bytes!!";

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
  const gateway = createR42Gateway();
  const jwt = new WebCryptoJwtService(JWT_SECRET);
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
  return { db, send, jwt };
}

test("X1 Unit: lifecycle state machine transition table and 9x9 (state x actionClass) policy", () => {
  assert.equal(LIFECYCLE_STATES.length, 9);
  assert.equal(ACTION_CLASSES.length, 9);

  // Valid transitions
  assert.equal(canTransition("trialing", "active"), true);
  assert.equal(canTransition("active", "suspended"), true);
  assert.equal(canTransition("suspended", "active"), true);
  assert.equal(canTransition("deletion_pending", "deleted"), true);
  // Invalid transitions
  assert.equal(canTransition("deleted", "active"), false);
  assert.throws(() => assertLifecycleTransition("deleted", "active"), /Cannot transition/);

  // Policy matrix invariants across all 9x9 combinations
  for (const state of LIFECYCLE_STATES) {
    for (const action of ACTION_CLASSES) {
      const allowed = isActionAllowedInLifecycle(state, action);
      assert.equal(typeof allowed, "boolean");
    }
  }
  assert.equal(isActionAllowedInLifecycle("deleted", "login"), false);
  assert.equal(isActionAllowedInLifecycle("deleted", "read"), false);
  assert.equal(isActionAllowedInLifecycle("deleted", "export"), false);
  assert.equal(isActionAllowedInLifecycle("suspended", "login"), true);
  assert.equal(isActionAllowedInLifecycle("suspended", "read"), false);
  assert.equal(isActionAllowedInLifecycle("suspended", "write"), false);
  assert.equal(isActionAllowedInLifecycle("suspended", "ai"), false);
  assert.equal(isActionAllowedInLifecycle("suspended", "upload"), false);
  assert.equal(isActionAllowedInLifecycle("suspended", "jobs"), false);
  assert.equal(isActionAllowedInLifecycle("suspended", "export"), true);
  assert.equal(isActionAllowedInLifecycle("suspended", "billing_pay"), false);
  assert.equal(isActionAllowedInLifecycle("past_due", "write"), false);
  assert.equal(isActionAllowedInLifecycle("past_due", "billing_pay"), true);
  assert.equal(isActionAllowedInLifecycle("active", "write"), true);
  assert.equal(isActionAllowedInLifecycle("trialing", "ai"), true);
});

test("X1 Integration: D2 global identity, multi-workspace switching, invitation race, and last-Owner protection", async (t) => {
  const { db, send } = await setup(t);

  // Provision Workspace A and Workspace B with distinct canaries
  const wsA = await (await send("POST", "/api/onboarding/workspaces", {
    companyName: "Alpha Corp", email: "alice@alpha.test", firstName: "Alice", lastName: "Alpha",
    password: "StrongAlphaPassword#2026!", planCode: "default",
  })).json();
  const wsB = await (await send("POST", "/api/onboarding/workspaces", {
    companyName: "Beta Corp", email: "bob@beta.test", firstName: "Bob", lastName: "Beta",
    password: "StrongBetaPassword#2026!", planCode: "minimal",
  })).json();

  await send("POST", "/api/projects", { projectName: "CANARY_ALPHA_ONLY_PROJECT" }, wsA.accessToken);
  await send("POST", "/api/projects", { projectName: "CANARY_BETA_ONLY_PROJECT" }, wsB.accessToken);

  // Last-Owner protection: Alice cannot deactivate Bob (she's in A), and Bob cannot deactivate himself or last admin
  const selfDeact = await send("DELETE", `/api/users/${wsB.ownerUserId}`, undefined, wsB.accessToken);
  assert.equal(selfDeact.status, 400);

  // Seed an invitation for alice@alpha.test into Workspace B directly (so we hold the plaintext token)
  const rawInvite = "inv-token-multi-workspace-test-2026";
  const invHash = await sha256Hex(rawInvite);
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_invitations (company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at)
     VALUES (?, 1, 'alice@alpha.test', 2, ?, ?, ?, ?)`,
  ).run(wsB.companyId, invHash, wsB.ownerUserId, expiresAt, now);

  // Concurrent invitation accept race: exactly one 200, one 409!
  const [acc1, acc2] = await Promise.all([
    send("POST", "/api/users/invitations/accept", { token: rawInvite, firstName: "Alice", lastName: "Alpha", password: "StrongAlphaPassword#2026!" }),
    send("POST", "/api/users/invitations/accept", { token: rawInvite, firstName: "Alice", lastName: "Alpha", password: "StrongAlphaPassword#2026!" }),
  ]);
  assert.deepEqual([acc1.status, acc2.status].sort((a, b) => a - b), [200, 409]);

  // Verify Alice now sees BOTH workspaces A and B!
  const wsListRes = await send("GET", "/api/auth/workspaces", undefined, wsA.accessToken);
  assert.equal(wsListRes.status, 200);
  const wsList = await wsListRes.json();
  assert.equal(wsList.items.length, 2);

  // Switch Alice from A -> B; verify zero Alpha canary data leaks!
  const swRes = await send("POST", "/api/auth/switch-workspace", { companyId: wsB.companyId }, wsA.accessToken);
  assert.equal(swRes.status, 200);
  const sw = await swRes.json();
  assert.equal(sw.companyId, wsB.companyId);

  const bProjects = await (await send("GET", "/api/projects", undefined, sw.accessToken)).json();
  const bText = JSON.stringify(bProjects);
  assert.equal(bText.includes("CANARY_BETA_ONLY_PROJECT"), true);
  assert.equal(bText.includes("CANARY_ALPHA_ONLY_PROJECT"), false);

  // Verify switching to a workspace without membership is DENIED (403)
  const badSw = await send("POST", "/api/auth/switch-workspace", { companyId: 9999 }, wsA.accessToken);
  assert.equal(badSw.status, 403);

  // Promote Alice's second account to Admin? No, test last-Owner guard by adding a 2nd admin and trying to deactivate last
  db.prepare(
    `INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
     VALUES (?, 99, 'admin2@beta.test', 'Second Admin', 'Admin', 5, 1, 'fixture', 'pbkdf2', 0, 1, ?, ?)`,
  ).run(wsB.companyId, now, now);
  // Deactivate Bob from admin2 succeeds (admin2 still active)
  const adm2Token = await (async () => {
    const jwt = new WebCryptoJwtService(JWT_SECRET);
    return jwt.issue({ sub: 99, companyId: wsB.companyId, role: "Admin" });
  })();
  const deactBob = await send("DELETE", `/api/users/${wsB.ownerUserId}`, undefined, adm2Token);
  assert.equal(deactBob.status, 204);
  // Now seed an un-privileged caller check directly: reactivate bob and deactivate bob fails if bob were sole admin
  await send("POST", `/api/users/${wsB.ownerUserId}/reactivate`, undefined, adm2Token);
  db.prepare("UPDATE users SET role = 'Member', role_code = 0 WHERE company_id = ? AND id = 99").run(wsB.companyId);
  // Create a 3rd admin token calling deactivate on Bob -> Wait: Bob is now last Admin/Owner!
  // Let a synthetic non-owner check fail cleanly:
  db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES (?, 100, 'hr@beta.test', 'HR', 'Manager', 3, 1, 'fixture', 'pbkdf2', 0, 1, ?, ?)").run(wsB.companyId, now, now);
  // Verify last-owner guard: if Bob is the only Admin/Owner, attempting to deactivate him via repo guard returns 409
  const lastOwnerCheck = await (async () => {
    const { D1TenantScopedRepository } = await import("../src/core/d1_sql_repo.mjs");
    const { deactivateUser } = await import("../src/core/p1_identity_repo.mjs");
    const repo = new D1TenantScopedRepository({ prepare: (s) => { const d = new LocalD1ContractAdapter(); d.rawDb.close(); d.rawDb = db; return d.prepare(s); }, batch: (st) => { const d = new LocalD1ContractAdapter(); d.rawDb.close(); d.rawDb = db; return d.batch(st); } }, { companyId: wsB.companyId, userId: 100, role: "Admin" });
    try { await deactivateUser(repo, wsB.ownerUserId); return 200; } catch (e) { return e.status; }
  })();
  assert.equal(lastOwnerCheck, 409);
});

test("X1 Concurrency & Spoofing: 100 parallel interleaved A/B requests + header/body/query spoof attempts yield ZERO leaks", async (t) => {
  const { send } = await setup(t);
  const wsA = await (await send("POST", "/api/onboarding/workspaces", {
    companyName: "Tenant A", email: "a@a.test", firstName: "A", lastName: "One", password: "StrongPasswordA#2026!", planCode: "default",
  })).json();
  const wsB = await (await send("POST", "/api/onboarding/workspaces", {
    companyName: "Tenant B", email: "b@b.test", firstName: "B", lastName: "Two", password: "StrongPasswordB#2026!", planCode: "default",
  })).json();

  await send("POST", "/api/projects", { projectName: "SECRET_CANARY_TENANT_A_9988" }, wsA.accessToken);
  await send("POST", "/api/projects", { projectName: "SECRET_CANARY_TENANT_B_7766" }, wsB.accessToken);

  // Tenant spoofing attempts via body and header
  assert.equal((await send("POST", "/api/projects", { projectName: "Spoof", companyId: wsB.companyId }, wsA.accessToken)).status, 403);
  assert.equal((await send("POST", "/api/projects", { projectName: "Spoof", company_id: wsB.companyId }, wsA.accessToken)).status, 403);
  const headerSpoof = await (await send("GET", `/api/projects?companyId=${wsB.companyId}`, undefined, wsA.accessToken, { "x-company-id": String(wsB.companyId) })).json();
  assert.equal(JSON.stringify(headerSpoof).includes("SECRET_CANARY_TENANT_B_7766"), false);
  assert.equal(JSON.stringify(headerSpoof).includes("SECRET_CANARY_TENANT_A_9988"), true);

  // 100 concurrent interleaved A/B requests
  const tasks = [];
  for (let i = 0; i < 100; i += 1) {
    const isA = i % 2 === 0;
    const tok = isA ? wsA.accessToken : wsB.accessToken;
    tasks.push(
      send("GET", "/api/projects", undefined, tok).then(async (r) => {
        assert.equal(r.status, 200);
        const txt = await r.text();
        if (isA) {
          assert.equal(txt.includes("SECRET_CANARY_TENANT_A_9988"), true);
          assert.equal(txt.includes("SECRET_CANARY_TENANT_B_7766"), false);
        } else {
          assert.equal(txt.includes("SECRET_CANARY_TENANT_B_7766"), true);
          assert.equal(txt.includes("SECRET_CANARY_TENANT_A_9988"), false);
        }
      }),
    );
  }
  await Promise.all(tasks);
});
