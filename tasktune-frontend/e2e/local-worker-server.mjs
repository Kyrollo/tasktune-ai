// Local-only HTTP Server combining built Vite SPA (dist/) + real Cloudflare Worker Gateway (createR42Gateway + local D1 0001-0013)
// Zero remote calls, zero paid services.
import http from "node:http";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalD1ContractAdapter } from "../../workers/es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../../workers/r4-2-gateway/src/router.mjs";
import { D1TenantScopedRepository } from "../../workers/r4-2-gateway/src/core/d1_sql_repo.mjs";
import { uploadAttachmentToQuarantine, processMalwareScan, authorizeAttachmentDownload } from "../../workers/r4-2-gateway/src/core/cf06_integrations.mjs";
import { reserveAiQuota } from "../../workers/r4-2-gateway/src/core/cf06_quota_and_ai.mjs";
import { hashPassword } from "../../workers/r4-2-gateway/src/core/password_policy.mjs";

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

export async function startLocalRcServer(port = 0) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(path.join(dir, f), "utf8"));
    }
  }

  const now = "2026-12-29T20:00:00.000Z";
  const pw = await hashPassword("StrongPass#2026!");
  db.exec(`
    INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Acme E2E', 'acme-e2e', 'Active', '${now}', '${now}'),
      (2, 'Other E2E', 'other-e2e', 'Active', '${now}', '${now}');
    INSERT INTO subscription_plans(id, code, name, monthly_price_cents, max_users, max_daily_ai_tokens, max_storage_mb, created_at) VALUES
      (1, 'e2e_starter', 'E2E Starter', 0, 20, 1500, 512, '${now}');
    INSERT INTO tenant_subscriptions(company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 1, 'Active', '2026-12-01', '2026-12-31', '${now}');
    INSERT INTO sequences(company_id, sequence_name, next_value) VALUES
      (1, 'users', 20), (2, 'users', 30);
  `);
  const insUser = db.prepare(`
    INSERT INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, 1, ?, 'pbkdf2', 0, 1, ?, ?)
  `);
  insUser.run(1, 10, "admin@acme.test", "Ada Admin", "Admin", 5, pw.hash, now, now);
  insUser.run(1, 11, "emp@acme.test", "Eve Employee", "Member", 0, pw.hash, now, now);
  insUser.run(2, 20, "admin@other.test", "Other Admin", "Admin", 5, pw.hash, now, now);
  db.prepare(`INSERT INTO notifications(company_id, id, user_id, notification_type, title, message, is_read, sent_at)
              VALUES(1, 1, 10, 1, 'Welcome', 'Welcome to TaskTune E2E', 0, ?)`).run(now);

  const gateway = createR42Gateway();
  const r2Fake = new Map();
  const mockR2 = { put: async (k, v, opts) => { r2Fake.set(k, { v, opts }); } };
  const JWT_SECRET = "e2e-local-worker-jwt-secret-32-bytes-min!!";
  const BYOK_MASTER_KEY = "e2e-local-byok-master-key-32-bytes-min!!";

  const mockAiFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ guidance_text: "Mock E2E guidance", suggested_subtasks: ["Verify E2E"] }) } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", "http://127.0.0.1");
      if (urlObj.pathname.startsWith("/api/")) {
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const bodyBuf = Buffer.concat(chunks);

        const scopedDb = new LocalD1ContractAdapter();
        scopedDb.rawDb.close();
        scopedDb.rawDb = db;

        // Local E2E helper routes for R2 quarantine + fake scanner + quota check (no remote services!)
        if (urlObj.pathname === "/api/e2e/quarantine-upload" && req.method === "POST") {
          const payload = JSON.parse(bodyBuf.toString("utf8") || "{}");
          const repo = new D1TenantScopedRepository(scopedDb, { companyId: 1, userId: 10, role: "Admin" });
          const att = await uploadAttachmentToQuarantine(repo, mockR2, {
            taskId: payload.taskId,
            fileName: payload.fileName || "doc.pdf",
            contentType: payload.contentType || "application/pdf",
            contentBytes: new TextEncoder().encode(payload.content || "%PDF-1.4 e2e"),
          });
          res.writeHead(201, { "content-type": "application/json" });
          res.end(JSON.stringify(att));
          return;
        }
        if (urlObj.pathname === "/api/e2e/quarantine-scan" && req.method === "POST") {
          const payload = JSON.parse(bodyBuf.toString("utf8") || "{}");
          const repo = new D1TenantScopedRepository(scopedDb, { companyId: 1, userId: 10, role: "Admin" });
          const scanned = await processMalwareScan(repo, {
            attachmentId: payload.attachmentId,
            scannerAdapter: async () => ({ status: payload.verdict || "Clean", reference: "e2e-scan-1" }),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(scanned));
          return;
        }
        if (urlObj.pathname.startsWith("/api/e2e/quarantine-download/") && req.method === "GET") {
          const attId = Number(urlObj.pathname.split("/").pop());
          const repo = new D1TenantScopedRepository(scopedDb, { companyId: 1, userId: 10, role: "Admin" });
          try {
            const dl = await authorizeAttachmentDownload(repo, attId);
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify(dl));
          } catch (err) {
            res.writeHead(err.status || 403, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: err.code || "FORBIDDEN", message: err.message }));
          }
          return;
        }
        if (urlObj.pathname === "/api/e2e/quota-reserve" && req.method === "POST") {
          const payload = JSON.parse(bodyBuf.toString("utf8") || "{}");
          const repo = new D1TenantScopedRepository(scopedDb, { companyId: 1, userId: 10, role: "Admin" });
          try {
            const r = await reserveAiQuota(repo, {
              idempotencyKey: payload.idempotencyKey,
              agentKey: "agent2_task_guidance",
              featureKey: "ai.e2e",
              reserveTokens: Number(payload.reserveTokens || 1000),
            });
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify(r));
          } catch (err) {
            res.writeHead(err.status || 429, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: err.code || "AI_QUOTA_EXCEEDED", message: err.message }));
          }
          return;
        }

        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(",") : String(v));
        }
        const workerReq = new Request(`http://127.0.0.1${req.url}`, {
          method: req.method,
          headers,
          body: ["GET", "HEAD"].includes(req.method) ? undefined : bodyBuf,
        });
        const workerResp = await gateway.fetch(workerReq, {
          DB: scopedDb,
          JWT_SECRET,
          BYOK_MASTER_KEY,
          MFA_ENC_KEY: BYOK_MASTER_KEY,
          ENABLE_PERSISTENT_AUTH: "true",
          ENFORCE_DAILY_QUOTA: "false",
          AI_PROVIDER_FETCH: mockAiFetch,
        });
        const outHeaders = {};
        workerResp.headers.forEach((v, k) => { outHeaders[k] = v; });
        res.writeHead(workerResp.status, outHeaders);
        const outBuf = Buffer.from(await workerResp.arrayBuffer());
        res.end(outBuf);
        return;
      }

      // Serve static built SPA assets
      let filePath = path.join(DIST_DIR, urlObj.pathname === "/" ? "index.html" : urlObj.pathname);
      if (!existsSync(filePath) || path.extname(filePath) === "") {
        filePath = path.join(DIST_DIR, "index.html");
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "E2E_SERVER_ERROR", message: String(err?.message || err) }));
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
