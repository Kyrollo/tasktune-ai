// Phase F.3 — Local 3-Tenant SaaS E2E Harness (Chromium + built Vite dist + real Worker Gateway + SQLite D1 0001-0015)
// Evidence level: Browser E2E (local deterministic Stripe/R2/scanner/AI/Vectorize adapters; zero remote calls).
import http from "node:http";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalD1ContractAdapter } from "../../workers/es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../../workers/r4-2-gateway/src/router.mjs";
import { WebCryptoJwtService } from "../../workers/r4-2-gateway/src/core/auth_boundary.mjs";
import { hashPassword, sha256Hex } from "../../workers/r4-2-gateway/src/core/password_policy.mjs";
import { signStripeWebhookPayload } from "../../workers/r4-2-gateway/src/core/billing_service.mjs";
import { createDeterministicMalwareScanner, signWebhookHmac } from "../../workers/r4-2-gateway/src/core/cf06_integrations.mjs";
import { LocalVectorizeMockIndex } from "../../workers/r4-2-gateway/src/core/cf06_hybrid_rag.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../dist");
const REPO_ROOT = path.resolve(__dirname, "../..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const ALLOWED_TABLES = new Set([
  "companies", "users", "identities", "tenant_memberships", "tenant_lifecycle",
  "onboarding_states", "projects", "tasks", "subtasks", "task_comments",
  "task_attachments", "knowledge_collections", "knowledge_chunks",
  "knowledge_access_grants", "reports", "communications", "billing_invoices",
  "billing_refunds", "billing_webhook_events", "tenant_exports",
  "tenant_subscriptions", "platform_audit_logs", "audit_logs", "user_invitations",
  "departments", "positions", "employee_reporting_lines",
  "ai_provider_connections", "ai_tenant_policy", "ai_request_audit_metadata",
  "knowledge_collection_profiles", "tenant_region_config", "gdpr_user_requests",
]);

export async function startSaas3TenantServer(port = 0) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(path.join(dir, f), "utf8"));
    }
  }

  const now = "2026-12-30T00:00:00.000Z";
  const pw = await hashPassword("StrongPass#2026!");
  const pwHash = pw.hash;

  // Seed 3 tenants (minimal 101, default 102, max 103), all roles, suspended user, expired invite, shared multi-workspace identity
  db.exec(`
    UPDATE subscription_plans SET monthly_price_cents = 2900 WHERE code = 'minimal';
    UPDATE subscription_plans SET monthly_price_cents = 9900 WHERE code = 'default';
    UPDATE subscription_plans SET monthly_price_cents = 29900 WHERE code = 'max';

    INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Alpha Minimal', 'alpha-minimal', 'Active', '${now}', '${now}'),
      (2, 'Beta Default', 'beta-default', 'Active', '${now}', '${now}'),
      (3, 'Gamma Max', 'gamma-max', 'Active', '${now}', '${now}');

    INSERT INTO tenant_lifecycle(company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${now}'),
      (2, 'active', 1, 1, '${now}'),
      (3, 'active', 1, 1, '${now}');

    INSERT INTO tenant_subscriptions(company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 101, 'Active', '${now}', '2027-01-30T00:00:00.000Z', '${now}'),
      (2, 102, 'Active', '${now}', '2027-01-30T00:00:00.000Z', '${now}'),
      (3, 103, 'Active', '${now}', '2027-01-30T00:00:00.000Z', '${now}');

    INSERT INTO sequences(company_id, sequence_name, next_value) VALUES
      (1, 'users', 20), (2, 'users', 30), (3, 'users', 20),
      (1, 'projects', 10), (2, 'projects', 10), (3, 'projects', 10),
      (1, 'tasks', 10), (2, 'tasks', 10), (3, 'tasks', 10),
      (1, 'knowledge_collections', 10), (2, 'knowledge_collections', 10), (3, 'knowledge_collections', 10),
      (1, 'knowledge_chunks', 10), (2, 'knowledge_chunks', 10), (3, 'knowledge_chunks', 10);

    INSERT INTO platform_admins(id, email, display_name, role, mfa_enabled, is_active, created_at, updated_at) VALUES
      (1, 'ops@tasktune.test', 'Ops SuperAdmin', 'PlatformSuperAdmin', 1, 1, '${now}', '${now}'),
      (2, 'ro@tasktune.test', 'Support ReadOnly', 'PlatformSupportReadOnly', 1, 1, '${now}', '${now}');
  `);

  const insUser = db.prepare(`
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'pbkdf2', 0, 1, ?, ?)
  `);
  // Tenant 1 (minimal)
  insUser.run(1, 1, "admin@alpha.test", "Alpha Admin", "Admin", 5, 1, pwHash, now, now);
  insUser.run(1, 2, "emp@alpha.test", "Alpha Employee", "Member", 0, 1, pwHash, now, now);
  insUser.run(1, 3, "suspended@alpha.test", "Suspended User", "Member", 0, 0, pwHash, now, now);
  insUser.run(1, 4, "multi@shared.test", "Maya Multi", "Admin", 5, 1, pwHash, now, now);
  // Tenant 2 (default)
  insUser.run(2, 1, "admin@beta.test", "Beta Admin", "Admin", 5, 1, pwHash, now, now);
  insUser.run(2, 2, "sup@beta.test", "Beta Supervisor", "Manager", 1, 1, pwHash, now, now);
  insUser.run(2, 3, "mgr@beta.test", "Beta Manager", "Manager", 2, 1, pwHash, now, now);
  insUser.run(2, 4, "hr@beta.test", "Beta HR", "Manager", 3, 1, pwHash, now, now);
  insUser.run(2, 5, "emp@beta.test", "Beta Employee", "Member", 0, 1, pwHash, now, now);
  insUser.run(2, 6, "multi@shared.test", "Maya Multi", "Member", 0, 1, pwHash, now, now);
  // Tenant 3 (max)
  insUser.run(3, 1, "admin@gamma.test", "Gamma Admin", "Admin", 5, 1, pwHash, now, now);
  insUser.run(3, 2, "emp@gamma.test", "Gamma Employee", "Member", 0, 1, pwHash, now, now);

  // Global identity + dual-tenant memberships for multi@shared.test
  const insIdent = db.prepare("INSERT INTO identities(id, email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at) VALUES(?, ?, ?, ?, 'pbkdf2', ?, 'Active', ?, ?)");
  insIdent.run(1, "multi@shared.test", "Maya Multi", pwHash, now, now, now);
  const insMem = db.prepare("INSERT INTO tenant_memberships(company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at) VALUES(?, ?, 1, ?, ?, ?, 'Active', ?, ?)");
  insMem.run(1, 4, "Admin", 5, 1, now, now);
  insMem.run(2, 6, "Member", 0, 0, now, now);

  // Expired invitation in Tenant 1
  const expiredHash = await sha256Hex("inv_expired_token_001");
  db.prepare("INSERT INTO user_invitations(company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at) VALUES(1, 1, 'exp@alpha.test', 0, ?, 1, '2025-01-02T00:00:00.000Z', '2025-01-01T00:00:00.000Z')").run(expiredHash);

  // Canary projects & tasks per tenant
  db.exec(`
    INSERT INTO projects(company_id, id, name, description, status, created_at, updated_at) VALUES
      (1, 1, 'CANARY_T1_MIN_PROJECT', 'Alpha Minimal Canary', 'Active', '${now}', '${now}'),
      (2, 1, 'CANARY_T2_DEF_PROJECT', 'Beta Default Canary', 'Active', '${now}', '${now}'),
      (3, 1, 'CANARY_T3_MAX_PROJECT', 'Gamma Max Canary', 'Active', '${now}', '${now}');
    INSERT INTO tasks(company_id, id, project_id, title, description, assignee_user_id, status, priority, version, created_at, updated_at) VALUES
      (1, 1, 1, 'CANARY_T1_TASK', 'Alpha task', 2, 'Open', 'High', 1, '${now}', '${now}'),
      (2, 1, 1, 'CANARY_T2_TASK', 'Beta task', 5, 'Open', 'High', 1, '${now}', '${now}'),
      (3, 1, 1, 'CANARY_T3_TASK', 'Gamma task', 2, 'Open', 'High', 1, '${now}', '${now}');
    INSERT INTO notifications(company_id, id, user_id, notification_type, title, message, is_read, sent_at) VALUES
      (1, 1, 1, 'Task', 'Welcome Alpha', 'CANARY_T1_NOTIF', 0, '${now}'),
      (2, 1, 1, 'Task', 'Welcome Beta', 'CANARY_T2_NOTIF', 0, '${now}');
  `);

  const gateway = createR42Gateway();
  const r2Store = new Map();
  const mockR2 = {
    async put(key, bytes, opts) { r2Store.set(key, { bytes: new Uint8Array(bytes), opts }); },
    async get(key) {
      const entry = r2Store.get(key);
      if (!entry) return null;
      return { arrayBuffer: async () => entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength) };
    },
    async delete(key) { r2Store.delete(key); },
  };
  const vectorIndex = new LocalVectorizeMockIndex();
  const scanner = createDeterministicMalwareScanner();
  const JWT_SECRET = "saas-e2e-jwt-secret-minimum-32-bytes-long!!";
  const BYOK_MASTER_KEY = Buffer.alloc(32, 9).toString("base64");
  const STRIPE_WEBHOOK_SECRET = "whsec_e2e_local_stripe_secret_32_bytes!!";
  const SCAN_CALLBACK_SECRET = "scan_e2e_local_callback_secret_32_bytes!";
  const EMAIL_WEBHOOK_SECRET = "email_e2e_local_webhook_secret_32_bytes!";
  const jwtSvc = new WebCryptoJwtService(JWT_SECRET);

  const mockAiFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ recommendedSubject: "E2E Update", recommendedBody: "Deterministic local AI reply.", tone: "professional" }) } }],
        usage: { prompt_tokens: 40, completion_tokens: 20 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", "http://127.0.0.1");
      if (urlObj.pathname.startsWith("/api/__e2e/")) {
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const bodyText = Buffer.concat(chunks).toString("utf8");
        const body = bodyText ? JSON.parse(bodyText) : {};

        if (urlObj.pathname === "/api/__e2e/db-query" && req.method === "GET") {
          const table = urlObj.searchParams.get("table") || "";
          if (!ALLOWED_TABLES.has(table)) {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "TABLE_NOT_ALLOWED" }));
            return;
          }
          const cid = urlObj.searchParams.get("companyId");
          const rows = cid
            ? (table === "companies"
                ? db.prepare(`SELECT * FROM ${table} WHERE id = ?`).all(Number(cid))
                : table === "platform_audit_logs"
                  ? db.prepare(`SELECT * FROM ${table} WHERE target_company_id = ?`).all(Number(cid))
                  : db.prepare(`SELECT * FROM ${table} WHERE company_id = ?`).all(Number(cid)))
            : db.prepare(`SELECT * FROM ${table} LIMIT 200`).all();
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ count: rows.length, rows }));
          return;
        }
        if (urlObj.pathname === "/api/__e2e/mint-platform-token" && req.method === "POST") {
          const isRo = body.readOnly === true;
          const nowSec = Math.floor(Date.now() / 1000);
          const token = await jwtSvc.issue({
            sub: isRo ? 2 : 1,
            platformAdminId: isRo ? 2 : 1,
            email: isRo ? "ro@tasktune.test" : "ops@tasktune.test",
            scope: "platform_admin",
            role: isRo ? "Member" : "Admin",
            companyId: 0,
            mfaVerified: true,
            mfaVerifiedAt: nowSec,
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            accessToken: token,
            user: {
              userId: isRo ? 2 : 1,
              email: isRo ? "ro@tasktune.test" : "ops@tasktune.test",
              fullName: isRo ? "Support ReadOnly" : "Ops SuperAdmin",
              role: isRo ? "Member" : "Admin",
              companyId: 0,
            },
          }));
          return;
        }
        if (urlObj.pathname === "/api/__e2e/sign-stripe-webhook" && req.method === "POST") {
          const raw = JSON.stringify(body.event || {});
          const ts = body.timestampSec ?? Math.floor(Date.now() / 1000);
          const signature = await signStripeWebhookPayload(raw, STRIPE_WEBHOOK_SECRET, ts);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ raw, signature }));
          return;
        }
        if (urlObj.pathname === "/api/__e2e/sign-scan-callback" && req.method === "POST") {
          const raw = JSON.stringify(body.payload || {});
          const ts = Math.floor(Date.now() / 1000);
          const signature = await signWebhookHmac(SCAN_CALLBACK_SECRET, `${ts}.${raw}`);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ raw, timestamp: String(ts), signature }));
          return;
        }
        if (urlObj.pathname === "/api/__e2e/r2-count" && req.method === "GET") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ count: r2Store.size }));
          return;
        }
        if (urlObj.pathname === "/api/__e2e/seed-invite" && req.method === "POST") {
          const rawTok = `inv_e2e_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
          const hash = await sha256Hex(rawTok);
          const idRow = db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM user_invitations WHERE company_id = ?").get(Number(body.companyId || 2));
          db.prepare("INSERT INTO user_invitations(company_id, id, email, invited_role, token_hash, invited_by_user_id, expires_at, created_at) VALUES(?, ?, ?, ?, ?, 1, '2027-12-30T00:00:00.000Z', ?)")
            .run(Number(body.companyId || 2), idRow.next_id, String(body.email).toLowerCase(), Number(body.role ?? 0), hash, now);
          res.writeHead(201, { "content-type": "application/json" });
          res.end(JSON.stringify({ inviteToken: rawTok }));
          return;
        }
      }

      if (urlObj.pathname.startsWith("/api/")) {
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const bodyBuf = Buffer.concat(chunks);
        const scopedDb = new LocalD1ContractAdapter();
        scopedDb.rawDb.close();
        scopedDb.rawDb = db;

        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(",") : String(v));
        }
        const workerReq = new Request(`http://127.0.0.1${req.url}`, {
          method: req.method,
          headers,
          body: ["GET", "HEAD"].includes(req.method) ? undefined : bodyBuf,
        });
        const useSyncScan = req.headers["x-e2e-sync-scan"] === "true";
        const zeroBudgetMode = req.headers["x-e2e-zero-budget"] === "true";
        const turnstileMode = req.headers["x-e2e-turnstile-mode"] || "disabled";
        const workerResp = await gateway.fetch(workerReq, {
          DB: scopedDb,
          JWT_SECRET,
          BYOK_MASTER_KEY,
          MFA_ENC_KEY: BYOK_MASTER_KEY,
          STRIPE_WEBHOOK_SECRET,
          SCAN_CALLBACK_SECRET,
          EMAIL_WEBHOOK_SECRET,
          BILLING_PROVIDER: zeroBudgetMode ? "disabled" : "stripe_test",
          EMAIL_PROVIDER: zeroBudgetMode ? "disabled" : "local_fake",
          TURNSTILE_MODE: String(turnstileMode),
          PLATFORM_AI_KEYS_ENABLED: "false",
          SEMANTIC_VECTOR_SEARCH_ENABLED: "false",
          ENABLE_PERSISTENT_AUTH: "true",
          ENABLE_ATTACHMENTS: zeroBudgetMode ? "false" : "true",
          ENFORCE_DAILY_QUOTA: "false",
          R2_BUCKET: mockR2,
          VECTORIZE: vectorIndex,
          AI_PROVIDER_FETCH: mockAiFetch,
          ...(useSyncScan ? { SCANNER_ADAPTER: scanner } : {}),
        });
        const outHeaders = {};
        workerResp.headers.forEach((v, k) => { outHeaders[k] = v; });
        res.writeHead(workerResp.status, outHeaders);
        res.end(Buffer.from(await workerResp.arrayBuffer()));
        return;
      }

      let filePath = path.join(DIST_DIR, urlObj.pathname === "/" ? "index.html" : urlObj.pathname);
      if (!existsSync(filePath) || path.extname(filePath) === "") {
        filePath = path.join(DIST_DIR, "index.html");
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "SAAS_E2E_SERVER_ERROR", message: String(err?.message || err) }));
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}
