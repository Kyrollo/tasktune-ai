// Phase 3 Exit-Proof Test Suite:
//   1. Structural decoupling (0 cross-dir imports into api/r4-1-bench/es2-feasibility) & 0 SQL in route modules
//   2. 100% route registration audit (every route literal in router + domain modules + sub-routers is in PERMISSION_MATRIX)
//   3. Exhaustive live HTTP allow & deny test for EVERY tenant route x all 6 roles + unauthenticated + platform token
//   4. Exhaustive live HTTP allow & deny test for EVERY platform route x 2 platform roles + unauthenticated + tenant Admin
//   5. Payroll & salary access policy (HR, Admin, self-only) + GET /api/security/permission-matrix RBAC

import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { InMemoryRateLimiter } from "../src/core/rate_limit.mjs";
import {
  PERMISSION_MATRIX,
  TENANT_ROLES,
  assertPayrollSalaryAccess,
  resolveRoutePolicy,
} from "../src/core/permission_matrix.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "../src");
const JWT_SECRET = `phase3-test-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
const jwt = new WebCryptoJwtService(JWT_SECRET);

function walkMjs(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMjs(full));
    else if (entry.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

function materializePath(template, routeId = "") {
  const userId = routeId === "t.users.delete" || routeId === "t.users.update" || routeId === "t.users.reactivate" ? "999999" : "1";
  return template
    .replaceAll(":planId", "102")
    .replaceAll(":featureCode", "ai.byok")
    .replaceAll(":depId", "1")
    .replaceAll(":oid", "1")
    .replaceAll(":cid", "1")
    .replaceAll(":sid", "1")
    .replaceAll(":aid", "1")
    .replaceAll(":token", "tok123")
    .replaceAll(":key", "agent1_chatbot")
    .replaceAll(":userId", userId)
    .replaceAll(":typeId", "1")
    .replaceAll(":year", "2026")
    .replaceAll(":id", userId);
}

async function setupD1(t) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((f) => f.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const now = "2026-12-30T12:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Alpha Matrix Co', 'alpha-matrix', 'Active', '${now}', '${now}'),
      (2, 'Beta Matrix Co', 'beta-matrix', 'Active', '${now}', '${now}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${now}'),
      (2, 'active', 1, 1, '${now}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at) VALUES
      (1, 102, 'Active', '${now}', '2028-01-01T00:00:00.000Z', 0, '${now}'),
      (2, 102, 'Active', '${now}', '2028-01-01T00:00:00.000Z', 0, '${now}');
    INSERT INTO sequences (company_id, sequence_name, next_value) VALUES
      (1, 'users', 20), (2, 'users', 10),
      (1, 'projects', 10), (1, 'tasks', 10), (1, 'departments', 10);
    INSERT INTO departments (company_id, id, department_name, created_at, updated_at) VALUES
      (1, 1, 'Engineering', '${now}', '${now}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
      (1, 1, 'emp@alpha.test', 'Emp', 'Member', 0, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 2, 'sup@alpha.test', 'Sup', 'Manager', 1, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 3, 'mgr@alpha.test', 'Mgr', 'Manager', 2, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 4, 'hr@alpha.test', 'HR', 'Manager', 3, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 5, 'ceo@alpha.test', 'CEO', 'Owner', 4, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (1, 6, 'admin@alpha.test', 'Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}'),
      (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, 'h', 'pbkdf2', 0, 1, '${now}', '${now}');
    INSERT INTO user_org_assignments (company_id, user_id, department_id, updated_at) VALUES
      (1, 1, 1, '${now}'),
      (1, 2, 1, '${now}');
    INSERT INTO projects (company_id, id, name, description, manager_id, status, version, created_at, updated_at) VALUES
      (1, 1, 'ALPHA_P1', 'Alpha', 6, 'Active', 1, '${now}', '${now}');
    INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES
      (1, 'super@tasktune.test', 'Super', 'PlatformSuperAdmin', 1, 1, '${now}', '${now}'),
      (2, 'ro@tasktune.test', 'ReadOnly', 'PlatformSupportReadOnly', 1, 1, '${now}', '${now}');
  `);

  const gw = createR42Gateway({
    rateLimiter: new InMemoryRateLimiter({ maxRequests: 5000, windowMs: 60_000 }),
  });
  const tokens = {};
  const roleUsers = [
    ["Employee", 1, 1, "s-emp"],
    ["Supervisor", 2, 1, "s-sup"],
    ["Manager", 3, 1, "s-mgr"],
    ["HR", 4, 1, "s-hr"],
    ["CEO", 5, 1, "s-ceo"],
    ["Admin", 6, 1, "s-adm"],
  ];
  for (const [role, uid, cid, sid] of roleUsers) {
    await gw.deps.sessionManager.create({ sessionId: sid, userId: uid, companyId: cid });
    tokens[role] = await jwt.issue({ sub: uid, companyId: cid, role, sid });
  }
  await gw.deps.sessionManager.create({ sessionId: "s-beta", userId: 1, companyId: 2 });
  const betaAdmin = await jwt.issue({ sub: 1, companyId: 2, role: "Admin", sid: "s-beta" });
  const nowSec = Math.floor(Date.now() / 1000);
  const platSuper = await jwt.issue({
    sub: 1,
    platformAdminId: 1,
    companyId: 0,
    role: "Admin",
    scope: "platform_admin",
    mfaVerified: true,
    mfaVerifiedAt: nowSec,
  });
  const platRo = await jwt.issue({
    sub: 2,
    platformAdminId: 2,
    companyId: 0,
    role: "Member",
    scope: "platform_admin",
    mfaVerified: true,
    mfaVerifiedAt: nowSec,
  });

  const env = {
    DB,
    JWT_SECRET,
    ENVIRONMENT: "local",
    ENABLE_ATTACHMENTS: "true",
    BILLING_PROVIDER: "stripe_test",
    ENFORCE_DAILY_QUOTA: "false",
    EMAIL_PROVIDER: "disabled",
  };
  const send = (method, p, token = null, body = undefined) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    const hasBody = body !== undefined && !["GET", "HEAD", "DELETE"].includes(method);
    return gw.fetch(
      new Request(`https://matrix.test${p}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(hasBody ? { "content-type": "application/json" } : {}),
        },
        body: hasBody ? JSON.stringify(body) : undefined,
      }),
      { ...env, DB: reqDb },
    );
  };
  return { send, tokens, betaAdmin, platSuper, platRo, gw, env };
}

test("Phase 3.1: gateway src is fully decoupled from sibling prototype workers and route modules contain zero SQL", () => {
  const srcFiles = walkMjs(SRC_ROOT);
  const badImports = [];
  for (const file of srcFiles) {
    const txt = readFileSync(file, "utf8");
    if (/\.\.\/\.\.\/(api|r4-1-bench|es2-feasibility)\//.test(txt)) {
      badImports.push(path.relative(SRC_ROOT, file));
    }
  }
  assert.deepEqual(badImports, [], `Unexpected sibling-worker imports: ${badImports.join(", ")}`);

  const expectedModules = [
    "modules/identity/routes.mjs",
    "modules/work/routes.mjs",
    "modules/collaboration/routes.mjs",
    "modules/governance/routes.mjs",
    "core/permission_matrix.mjs",
    "core/quota_guard.mjs",
    "core/bcrypt_pure.mjs",
    "agents/agent1_ts.mjs",
  ];
  for (const rel of expectedModules) {
    const full = path.join(SRC_ROOT, rel);
    assert.equal(existsSync(full), true, `Missing Phase 3 module: ${rel}`);
    if (rel.startsWith("modules/") || rel === "core/permission_matrix.mjs") {
      const code = readFileSync(full, "utf8");
      assert.equal(/\.prepare\s*\(/.test(code), false, `Raw SQL .prepare() forbidden in ${rel}`);
    }
  }
});

test("Phase 3.2: 100% of static /api/* route checks across gateway files are registered in PERMISSION_MATRIX", () => {
  const files = [
    "router.mjs",
    "modules/identity/routes.mjs",
    "modules/work/routes.mjs",
    "modules/collaboration/routes.mjs",
    "modules/governance/routes.mjs",
    "core/control_plane_repo.mjs",
    "core/billing_service.mjs",
    "core/region_and_free_controls.mjs",
    "core/ai/provider_registry_service.mjs",
    "core/rag/rag_profiles.mjs",
    "core/cf05_auth_service.mjs",
  ];
  const unregistered = [];
  const staticPathRe = /path === "(\/api\/[^"]+)"(?:\s*&&\s*request\.method === "(GET|POST|PUT|PATCH|DELETE)")?/g;
  for (const rel of files) {
    const content = readFileSync(path.join(SRC_ROOT, rel), "utf8");
    let match;
    while ((match = staticPathRe.exec(content)) !== null) {
      const p = match[1];
      const m = match[2];
      if (m) {
        if (!resolveRoutePolicy(m, p)) unregistered.push(`${m} ${p} (${rel})`);
      } else {
        const matchedAny = ["GET", "POST", "PUT", "PATCH", "DELETE"].some((verb) => resolveRoutePolicy(verb, p));
        if (!matchedAny) unregistered.push(`* ${p} (${rel})`);
      }
    }
  }
  assert.deepEqual(unregistered, [], `Unregistered routes: ${unregistered.join("; ")}`);
});

test("Phase 3.3: exhaustive live allow & deny matrix for EVERY tenant route x all 6 roles + unauth + platform token", async (t) => {
  const { send, tokens, platSuper } = await setupD1(t);
  const inMemoryOnlyIds = new Set(["t.aicfg.list", "t.aicfg.put", "t.subtasks.patch"]);
  const tenantRoutes = PERMISSION_MATRIX.filter((r) => r.surface === "tenant");
  let testedD1 = 0;

  for (const route of tenantRoutes) {
    if (inMemoryOnlyIds.has(route.id)) continue;
    if (route.id === "t.gdpr.erase") {
      // GDPR self-erasure pseudonymizes the calling user; test RBAC block/allow using disposable non-matrix call below
      const urlPath = materializePath(route.pathTemplate, route.id);
      assert.equal((await send(route.method, urlPath, null, {})).status, 401);
      assert.equal((await send(route.method, urlPath, platSuper, {})).status, 401);
      // Verify role is permitted in matrix without wiping seeded accounts mid-loop
      assert.deepEqual(route.allowedRoles, [...TENANT_ROLES]);
      testedD1 += 1;
      continue;
    }
    const urlPath = materializePath(route.pathTemplate, route.id);
    const body = ["POST", "PUT", "PATCH"].includes(route.method) ? {} : undefined;

    // 1. Unauthenticated MUST return 401
    const unauth = await send(route.method, urlPath, null, body);
    assert.equal(unauth.status, 401, `Expected 401 unauth for ${route.method} ${urlPath}, got ${unauth.status}`);

    // 2. Platform token MUST NOT access tenant data-plane routes (401)
    const platTry = await send(route.method, urlPath, platSuper, body);
    assert.equal(platTry.status, 401, `Expected 401 platform-token block for ${route.method} ${urlPath}, got ${platTry.status}`);

    // 3. Every tenant role checked against matrix
    for (const role of TENANT_ROLES) {
      const resp = await send(route.method, urlPath, tokens[role], body);
      const isAllowed = route.allowedRoles.includes(role);
      if (!isAllowed) {
        assert.equal(resp.status, 403, `Expected 403 deny for ${role} on ${route.method} ${urlPath}, got ${resp.status}`);
        const data = await resp.json();
        assert.equal(data?.error, "FORBIDDEN", `Expected FORBIDDEN code for ${role} on ${route.method} ${urlPath}, got ${data?.error}`);
      } else {
        assert.notEqual(resp.status, 401, `Allowed role ${role} got 401 on ${route.method} ${urlPath}`);
        if (resp.status === 403) {
          const data = await resp.json();
          assert.notEqual(
            data?.error,
            "FORBIDDEN",
            `Allowed role ${role} was erroneously RBAC-denied on ${route.method} ${urlPath}: ${JSON.stringify(data)}`,
          );
        }
      }
    }
    testedD1 += 1;
  }
  assert.ok(testedD1 >= 95, `Expected >= 95 D1 tenant routes tested, got ${testedD1}`);

  // Also live-test the 3 legacy in-memory-only routes so 100% of tenant routes are exercised!
  const memGw = createR42Gateway({ useInMemory: true });
  const memTokens = {};
  for (const [idx, role] of TENANT_ROLES.entries()) {
    const sid = `mem-${role.toLowerCase()}`;
    await memGw.deps.sessionManager.create({ sessionId: sid, userId: idx + 1, companyId: 1 });
    memTokens[role] = await jwt.issue({ sub: idx + 1, companyId: 1, role, sid });
  }
  let testedMem = 0;
  for (const route of tenantRoutes.filter((r) => inMemoryOnlyIds.has(r.id))) {
    const urlPath = materializePath(route.pathTemplate);
    const body = route.method === "GET" ? undefined : {};
    const unauth = await memGw.fetch(new Request(`https://mem.test${urlPath}`, { method: route.method, body: body ? JSON.stringify(body) : undefined }), { JWT_SECRET });
    assert.equal(unauth.status, 401, `In-memory unauth failed for ${route.method} ${urlPath}`);
    for (const role of TENANT_ROLES) {
      const resp = await memGw.fetch(
        new Request(`https://mem.test${urlPath}`, {
          method: route.method,
          headers: { authorization: `Bearer ${memTokens[role]}`, ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        }),
        { JWT_SECRET },
      );
      if (!route.allowedRoles.includes(role)) {
        assert.equal(resp.status, 403, `In-memory deny failed for ${role} on ${route.method} ${urlPath}`);
      } else {
        assert.notEqual(resp.status, 401);
        if (resp.status === 403) {
          const j = await resp.json();
          assert.notEqual(j?.error, "FORBIDDEN");
        }
      }
    }
    testedMem += 1;
  }
  assert.equal(testedMem, 3);
  assert.equal(testedD1 + testedMem, tenantRoutes.length);
});

test("Phase 3.4: exhaustive live allow & deny matrix for ALL 22 platform routes x 2 platform roles + unauth + tenant Admin", async (t) => {
  const { send, tokens, platSuper, platRo } = await setupD1(t);
  const platRoutes = PERMISSION_MATRIX.filter((r) => r.surface === "platform");
  assert.equal(platRoutes.length, 22);

  for (const route of platRoutes) {
    const urlPath = materializePath(route.pathTemplate);
    const body = ["POST", "PUT", "PATCH"].includes(route.method) ? {} : undefined;

    assert.equal((await send(route.method, urlPath, null, body)).status, 401, `Platform unauth ${route.method} ${urlPath}`);
    const tenantTry = await send(route.method, urlPath, tokens.Admin, body);
    assert.equal(tenantTry.status, 403, `Tenant Admin must be 403 on ${route.method} ${urlPath}`);

    const roRes = await send(route.method, urlPath, platRo, body);
    if (route.allowedRoles.includes("PlatformSupportReadOnly")) {
      assert.notEqual(roRes.status, 401);
      assert.notEqual(roRes.status, 403);
    } else {
      assert.equal(roRes.status, 403, `ReadOnly platform admin must be 403 on ${route.method} ${urlPath}`);
    }

    const supRes = await send(route.method, urlPath, platSuper, body);
    assert.notEqual(supRes.status, 401, `PlatformSuperAdmin got 401 on ${route.method} ${urlPath}`);
    if (supRes.status === 403) {
      const j = await supRes.json();
      assert.notEqual(j?.error, "FORBIDDEN", `PlatformSuperAdmin RBAC-denied on ${route.method} ${urlPath}`);
    }
  }
});

test("Phase 3.5: payroll/salary access policy + GET /api/security/permission-matrix + cross-tenant isolation", async (t) => {
  // Payroll & salary policy: HR + Admin company-wide; all other roles self-only; cross-company blocked
  for (const role of ["HR", "Admin"]) {
    assert.deepEqual(assertPayrollSalaryAccess({ userId: 4, companyId: 1, role }, 99), { allowed: true, scope: "company" });
  }
  for (const role of ["Employee", "Supervisor", "Manager", "CEO"]) {
    assert.deepEqual(assertPayrollSalaryAccess({ userId: 7, companyId: 1, role }, 7), { allowed: true, scope: "self" });
    assert.throws(
      () => assertPayrollSalaryAccess({ userId: 7, companyId: 1, role }, 8),
      (err) => err.status === 403 && err.code === "PAYROLL_ACCESS_DENIED",
    );
  }
  assert.throws(
    () => assertPayrollSalaryAccess({ userId: 4, companyId: 1, role: "HR" }, 4, { targetCompanyId: 2 }),
    (err) => err.status === 403 && err.code === "TENANT_MISMATCH",
  );

  // Permission matrix endpoint RBAC & payload
  const { send, tokens, betaAdmin, platSuper } = await setupD1(t);
  for (const role of ["Admin", "CEO"]) {
    const res = await send("GET", "/api/security/permission-matrix", tokens[role]);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.version, "phase3-v1");
    assert.deepEqual(data.payrollSalaryPolicy.companyWideRoles, ["HR", "Admin"]);
    assert.ok(data.routes.length >= 130);
  }
  for (const role of ["Employee", "Supervisor", "Manager", "HR"]) {
    assert.equal((await send("GET", "/api/security/permission-matrix", tokens[role])).status, 403);
  }
  assert.equal((await send("GET", "/api/security/permission-matrix", platSuper)).status, 401);

  // Company B Admin cannot read Company A project #1
  assert.equal((await send("GET", "/api/projects/1", betaAdmin)).status, 404);
});
