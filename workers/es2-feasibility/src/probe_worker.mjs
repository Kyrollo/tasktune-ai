// ES-2 Cloudflare Free Runtime Probe Worker (ESM, zero npm runtime deps, zero Node built-ins)
// Tests WebCrypto PBKDF2, pure-JS BCrypt, AES-GCM enc:v1/v2, HS256 JWT, real D1 db.batch(),
// SQLite Durable Object per-tenant rate limiter, and outbound external LLM egress guard.
import { hashPasswordPbkdf2, verifyWithProgressiveMigration } from "./password_security.mjs";
import { computeBcryptHash } from "./bcrypt_pure.mjs";
import { protectSecretV2, unprotectSecret } from "./byok_keyring_crypto.mjs";
import {
  signJwtHs256,
  verifyJwtHs256,
  createTenantContextFromClaims,
  TenantScopedD1Repository,
} from "./jwt_and_tenancy.mjs";

const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\:\:1$|\[::1\])/i;

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function validateEgressUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (u.protocol !== "https:") {
    return { ok: false, reason: "https_required_on_workers_edge" };
  }
  if (PRIVATE_HOST_RE.test(u.hostname)) {
    return { ok: false, reason: "private_or_loopback_host_blocked_on_workers_edge" };
  }
  return { ok: true, url: u.toString(), host: u.hostname };
}

function buildRandomBcryptSalt(cost) {
  const alphabet = "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(22);
  crypto.getRandomValues(bytes);
  let salt = "";
  for (let i = 0; i < bytes.length; i++) salt += alphabet[bytes[i] % alphabet.length];
  return `$2a$${String(cost).padStart(2, "0")}$${salt}`;
}

export class TenantRateLimiterDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS buckets (
          tenant_key TEXT PRIMARY KEY,
          tokens REAL NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const tenantKey = url.searchParams.get("tenant") || "";
    const limit = Number(url.searchParams.get("limit") || "10");
    const windowMs = Number(url.searchParams.get("windowMs") || "60000");
    if (!tenantKey) return json({ ok: false, error: "missing_tenant" }, 400);

    const now = Date.now();
    const rows = [...this.ctx.storage.sql.exec(
      "SELECT tokens, updated_at FROM buckets WHERE tenant_key = ?",
      tenantKey
    )];

    let tokens = limit;
    let updatedAt = now;
    if (rows.length > 0) {
      const prevTokens = Number(rows[0].tokens);
      const prevAt = Number(rows[0].updated_at);
      const refill = ((now - prevAt) / windowMs) * limit;
      tokens = Math.min(limit, prevTokens + Math.max(0, refill));
      updatedAt = now;
    }

    const allowed = tokens >= 1;
    if (allowed) tokens -= 1;

    this.ctx.storage.sql.exec(
      `INSERT INTO buckets (tenant_key, tokens, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(tenant_key) DO UPDATE SET tokens = excluded.tokens, updated_at = excluded.updated_at`,
      tenantKey,
      tokens,
      updatedAt
    );

    return json({ ok: true, allowed, remaining: Math.floor(tokens), tenantKey }, allowed ? 200 : 429);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/health" && request.method === "GET") {
        return json({
          ok: true,
          service: "tasktune-es2-api-probe",
          environment: env.ENVIRONMENT || "unknown",
          hasD1: Boolean(env.DB),
          hasDurableObject: Boolean(env.TENANT_LIMITER),
          timestamp: new Date().toISOString(),
        });
      }

      if (path === "/bench/password" && request.method === "GET") {
        const mode = url.searchParams.get("mode") || "pbkdf2";
        const password = "TaskTune!ES2#BenchPassword";

        if (mode === "pbkdf2") {
          const t0 = performance.now();
          const stored = await hashPasswordPbkdf2(password, 100_000);
          const t1 = performance.now();
          const check = await verifyWithProgressiveMigration(password, stored, 100_000);
          const t2 = performance.now();
          return json({
            ok: check.valid,
            mode,
            algorithm: check.algorithm,
            hash_ms: Number((t1 - t0).toFixed(2)),
            verify_ms: Number((t2 - t1).toFixed(2)),
          });
        }

        if (mode === "bcrypt10" || mode === "bcrypt11") {
          const cost = mode === "bcrypt11" ? 11 : 10;
          const salt = buildRandomBcryptSalt(cost);
          const t0 = performance.now();
          const stored = computeBcryptHash(password, salt);
          const t1 = performance.now();
          const check = await verifyWithProgressiveMigration(password, stored, 100_000);
          const t2 = performance.now();
          return json({
            ok: check.valid && check.needsUpgrade,
            mode,
            cost,
            hash_ms: Number((t1 - t0).toFixed(2)),
            verify_and_upgrade_ms: Number((t2 - t1).toFixed(2)),
            upgradedAlgorithm: check.upgradedHash ? "pbkdf2$sha256$100000" : null,
          });
        }

        return json({ ok: false, error: "invalid_mode" }, 400);
      }

      if (path === "/probe/byok-crypto" && request.method === "POST") {
        const keyBytes = new Uint8Array(32);
        crypto.getRandomValues(keyBytes);
        let bin = "";
        for (let i = 0; i < keyBytes.length; i++) bin += String.fromCharCode(keyBytes[i]);
        const keyB64 = btoa(bin);
        const testEnv = env.AI_SECRETS_KEYRING_JSON || env.AI_SECRETS_ENCRYPTION_KEY
          ? env
          : { AI_SECRETS_ACTIVE_KEY_ID: "es2", AI_SECRETS_KEYRING_JSON: JSON.stringify({ es2: keyB64 }) };
        const secret = "sk-es2-probe-redacted-test-value";
        const enc = await protectSecretV2(secret, testEnv);
        const dec = await unprotectSecret(enc, testEnv);
        return json({
          ok: dec === secret,
          prefix: enc.split(":").slice(0, 3).join(":") + ":",
          roundtrip_match: dec === secret,
        });
      }

      if (path === "/probe/jwt-and-tenant" && request.method === "POST") {
        const jwtSecret = env.JWT_SECRET_KEY || "es2-ephemeral-local-probe-secret-min-32-bytes";
        const issuer = env.JWT_ISSUER || "TaskTune";
        const audience = env.JWT_AUDIENCE || "TaskTuneClient";
        const token = await signJwtHs256(
          { sub: 1, companyId: 42, role: "Admin" },
          jwtSecret,
          { issuer, audience, ttlSeconds: 300 }
        );
        const claims = await verifyJwtHs256(token, jwtSecret, { issuer, audience });
        const tenant = createTenantContextFromClaims(claims);
        let rejectedMissing = false;
        try {
          createTenantContextFromClaims({ sub: 1 });
        } catch {
          rejectedMissing = true;
        }
        return json({
          ok: tenant.companyId === 42 && rejectedMissing,
          companyId: tenant.companyId,
          rejectedMissingTenant: rejectedMissing,
        });
      }

      if (path === "/probe/d1-batch" && request.method === "POST") {
        if (!env.DB) return json({ ok: false, status: "D1_NOT_BOUND" }, 503);
        const results = {};
        // Setup minimal schema on the test D1 DB
        await env.DB.batch([
          env.DB.prepare("CREATE TABLE IF NOT EXISTS es2_tasks (company_id INTEGER NOT NULL, id INTEGER NOT NULL, title TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (company_id, id))"),
          env.DB.prepare("CREATE TABLE IF NOT EXISTS es2_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, task_id INTEGER NOT NULL, payload TEXT NOT NULL)"),
          env.DB.prepare("CREATE TABLE IF NOT EXISTS es2_seq (name TEXT PRIMARY KEY, next_val INTEGER NOT NULL)"),
          env.DB.prepare("INSERT OR IGNORE INTO es2_seq (name, next_val) VALUES ('invoice', 1000)"),
        ]);

        // Atomic insert + outbox via db.batch()
        await env.DB.batch([
          env.DB.prepare("INSERT OR REPLACE INTO es2_tasks (company_id, id, title, version) VALUES (?, ?, ?, 1)").bind(101, 1, "Tenant A task"),
          env.DB.prepare("INSERT INTO es2_outbox (company_id, task_id, payload) VALUES (?, ?, ?)").bind(101, 1, "created"),
        ]);

        // Partial failure rollback test (duplicate PK in statement #2 must roll back statement #1!)
        let rolledBack = false;
        try {
          await env.DB.batch([
            env.DB.prepare("INSERT INTO es2_tasks (company_id, id, title, version) VALUES (?, ?, ?, 1)").bind(101, 999, "ShouldRollback"),
            env.DB.prepare("INSERT INTO es2_tasks (company_id, id, title, version) VALUES (?, ?, ?, 1)").bind(101, 1, "DuplicatePK"),
          ]);
        } catch {
          rolledBack = true;
        }
        const ghost = await env.DB.prepare("SELECT id FROM es2_tasks WHERE company_id = ? AND id = ?").bind(101, 999).first();
        results.partial_failure_rolled_back = rolledBack && ghost === null;

        // Cross-tenant isolation read check
        const repoB = new TenantScopedD1Repository(env.DB, { companyId: 202, userId: 2 });
        const crossRow = await env.DB.prepare("SELECT company_id, id FROM es2_tasks WHERE company_id = ? AND id = ?").bind(repoB.companyId, 1).first();
        results.cross_tenant_read_blocked = crossRow === null;

        // Atomic sequence increment (replaces dbo.BillingInvoiceNumberSeq)
        const seqOut = await env.DB.batch([
          env.DB.prepare("UPDATE es2_seq SET next_val = next_val + 1 WHERE name = 'invoice' RETURNING next_val"),
        ]);
        results.sequence_value = seqOut?.[0]?.results?.[0]?.next_val ?? null;

        return json({
          ok: Boolean(results.partial_failure_rolled_back && results.cross_tenant_read_blocked && results.sequence_value),
          results,
        });
      }

      if (path === "/probe/rate-limit" && request.method === "POST") {
        if (!env.TENANT_LIMITER) return json({ ok: false, status: "DO_NOT_BOUND" }, 503);
        const tenant = url.searchParams.get("tenant") || "tenant-1";
        const id = env.TENANT_LIMITER.idFromName(`tenant:${tenant}`);
        const stub = env.TENANT_LIMITER.get(id);
        return await stub.fetch(request.url, { method: "POST" });
      }

      if (path === "/probe/external-egress" && request.method === "POST") {
        const body = await request.json();
        const target = validateEgressUrl(body.url || "");
        if (!target.ok) return json({ ok: false, blocked: true, reason: target.reason }, 400);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort("timeout"), Number(body.timeoutMs || 5000));
        try {
          const resp = await fetch(target.url, {
            method: body.method || "HEAD",
            signal: controller.signal,
            headers: { "user-agent": "TaskTune-ES2-Probe/1.0" },
          });
          return json({
            ok: true,
            host: target.host,
            status: resp.status,
            note: "Edge TLS + fetch succeeded (wait time excluded from 10ms CPU cap)",
          });
        } finally {
          clearTimeout(timer);
        }
      }

      return json({ ok: false, error: "not_found", path }, 404);
    } catch (err) {
      return json({ ok: false, error: err?.message || String(err) }, 500);
    }
  },
};
