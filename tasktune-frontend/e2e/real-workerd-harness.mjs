// Real local Cloudflare workerd harness for Phase 1 Playwright E2E (NO injected doubles).
// Boots `npx.cmd wrangler dev --local` serving the built Vite SPA ([assets]), real SQLite D1, and real AbuseLimiterDO.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { hashPassword, sha256Hex } from "../../workers/r4-2-gateway/src/core/password_policy.mjs";
import { encryptByokSecret } from "../../workers/r4-2-gateway/src/core/byok_crypto.mjs";
import { generateTotpSecret, generateRecoveryCodes } from "../../workers/r4-2-gateway/src/core/totp_mfa.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const WRANGLER_CONFIG = path.join(REPO_ROOT, "workers/r4-2-gateway/wrangler.local-e2e.toml");
const IS_WIN = process.platform === "win32";
const NPX_BIN = IS_WIN ? "npx.cmd" : "npx";

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 8787;
      srv.close(() => resolve(port));
    });
  });
}

function sqlStr(v) {
  return `'${String(v).replaceAll("'", "''")}'`;
}

function runWrangler(args, cwd) {
  const res = spawnSync(NPX_BIN, ["wrangler", ...args], {
    cwd,
    encoding: "utf8",
    shell: IS_WIN,
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true", CI: "1" },
  });
  if (res.status !== 0) {
    throw new Error(`wrangler ${args.join(" ")} failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
  return res.stdout;
}

export async function startRealWorkerdServer(options = {}) {
  const { extraVars = {}, seedSqlExtra = "" } = options || {};
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tasktune-p1-e2e-"));
  const persistDir = path.join(tmpDir, "wrangler-state");
  const sqlFile = path.join(tmpDir, "bootstrap.sql");
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const jwtSecret = `e2e-ephemeral-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const mfaEncKey = `e2e-ephemeral-mfa-${crypto.randomUUID()}`;
  const password = "StrongE2EPassword#2026!";
  const pw = await hashPassword(password);
  const now = new Date().toISOString();
  const futureExp = "2028-01-01T00:00:00.000Z";
  const pastExp = "2025-01-01T00:00:00.000Z";

  const platformTotpSecret = generateTotpSecret();
  const platformTotpEnc = await encryptByokSecret(platformTotpSecret, {
    companyId: 0,
    agentKey: "platform_mfa:1",
    provider: "totp",
    keyring: { mfa1: mfaEncKey },
    keyId: "mfa1",
  });
  const { plain: platformRecoveryPlain, hashed: platformRecoveryHashed } = await generateRecoveryCodes(4);

  const validVerifyToken = `valid-verify-${crypto.randomUUID()}`;
  const expiredVerifyToken = `expired-verify-${crypto.randomUUID()}`;
  const validVerifyHash = await sha256Hex(validVerifyToken);
  const expiredVerifyHash = await sha256Hex(expiredVerifyToken);

  const migrationChunks = [];
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      migrationChunks.push(`-- ${rel}/${name}\n${readFileSync(path.join(dir, name), "utf8")}`);
    }
  }

  const seedSql = `
INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
  (1, 'Alpha Synthetic Co', 'alpha-synthetic', 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 'Beta Synthetic Co', 'beta-synthetic', 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 'Frozen Subscription Co', 'frozen-sub', 'Suspended', ${sqlStr(now)}, ${sqlStr(now)}),
  (4, 'Security Hold Co', 'security-hold', 'Suspended', ${sqlStr(now)}, ${sqlStr(now)}),
  (5, 'Deleted Synthetic Co', 'deleted-co', 'Archived', ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, suspended_at, updated_at) VALUES
  (1, 'active', 'Seed', 1, 1, NULL, ${sqlStr(now)}),
  (2, 'active', 'Seed', 1, 1, NULL, ${sqlStr(now)}),
  (3, 'suspended', 'subscription_deleted', 0, 2, ${sqlStr(now)}, ${sqlStr(now)}),
  (4, 'suspended', 'Security abuse investigation', 0, 2, ${sqlStr(now)}, ${sqlStr(now)}),
  (5, 'deleted', 'Workspace deleted', 0, 3, ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at) VALUES
  (1, 102, 'Active', ${sqlStr(now)}, ${sqlStr(futureExp)}, 0, ${sqlStr(now)}),
  (2, 102, 'Active', ${sqlStr(now)}, ${sqlStr(futureExp)}, 0, ${sqlStr(now)}),
  (3, 102, 'Canceled', ${sqlStr(now)}, ${sqlStr(pastExp)}, 0, ${sqlStr(now)}),
  (4, 102, 'Active', ${sqlStr(now)}, ${sqlStr(futureExp)}, 0, ${sqlStr(now)});

INSERT INTO sequences (company_id, sequence_name, next_value) VALUES
  (1, 'users', 20), (2, 'users', 20), (3, 'users', 10), (4, 'users', 10), (5, 'users', 10),
  (1, 'projects', 10), (2, 'projects', 10), (3, 'projects', 10), (4, 'projects', 10),
  (1, 'tasks', 10), (2, 'tasks', 10),
  (1, 'departments', 10), (2, 'departments', 10),
  (1, 'account_security_tokens', 10);

INSERT INTO identities (id, email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at) VALUES
  (1, 'emp@alpha.test', 'Alpha Employee', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 'sup@alpha.test', 'Alpha Supervisor', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 'mgr@alpha.test', 'Alpha Manager', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (4, 'hr@alpha.test', 'Alpha HR', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (5, 'ceo@alpha.test', 'Alpha CEO', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (6, 'admin@alpha.test', 'Alpha Admin', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (7, 'admin@beta.test', 'Beta Admin', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (8, 'multi@shared.test', 'Maya Multi', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (9, 'unverified@alpha.test', 'Unverified User', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, NULL, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (10, 'admin@frozen-sub.test', 'Frozen Sub Admin', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (11, 'emp@frozen-sub.test', 'Frozen Sub Employee', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (12, 'admin@sec-hold.test', 'Security Hold Admin', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (13, 'admin@deleted.test', 'Deleted Co Admin', ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(now)}, 'Active', ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at) VALUES
  (1, 1, 'emp@alpha.test', 'Alpha Employee', 'Member', 0, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 2, 'sup@alpha.test', 'Alpha Supervisor', 'Manager', 1, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 3, 'mgr@alpha.test', 'Alpha Manager', 'Manager', 2, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 4, 'hr@alpha.test', 'Alpha HR', 'Manager', 3, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 5, 'ceo@alpha.test', 'Alpha CEO', 'Owner', 4, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 6, 'admin@alpha.test', 'Alpha Admin', 'Admin', 5, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 7, 'multi@shared.test', 'Maya Multi', 'Admin', 5, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 8, 'unverified@alpha.test', 'Unverified User', 'Member', 0, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 2, 'multi@shared.test', 'Maya Multi', 'Member', 0, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 1, 'admin@frozen-sub.test', 'Frozen Sub Admin', 'Admin', 5, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 2, 'emp@frozen-sub.test', 'Frozen Sub Employee', 'Member', 0, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (4, 1, 'admin@sec-hold.test', 'Security Hold Admin', 'Admin', 5, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (5, 1, 'admin@deleted.test', 'Deleted Co Admin', 'Admin', 5, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO tenant_memberships (company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at) VALUES
  (1, 1, 1, 'Member', 0, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 2, 2, 'Manager', 1, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 3, 3, 'Manager', 2, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 4, 4, 'Manager', 3, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 5, 5, 'Owner', 4, 1, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 6, 6, 'Admin', 5, 1, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 7, 8, 'Admin', 5, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (1, 8, 9, 'Member', 0, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 1, 7, 'Admin', 5, 1, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 2, 8, 'Member', 0, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 1, 10, 'Admin', 5, 1, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 2, 11, 'Member', 0, 0, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (4, 1, 12, 'Admin', 5, 1, 'Active', ${sqlStr(now)}, ${sqlStr(now)}),
  (5, 1, 13, 'Admin', 5, 1, 'Active', ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO projects (company_id, id, name, description, manager_id, status, version, created_at, updated_at) VALUES
  (1, 1, 'ALPHA_CANARY_PROJECT', 'Tenant A only', 6, 'Active', 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (2, 1, 'BETA_CANARY_PROJECT', 'Tenant B only', 1, 'Active', 1, ${sqlStr(now)}, ${sqlStr(now)}),
  (3, 1, 'FROZEN_SUB_CANARY_PROJECT', 'Frozen Tenant 3 only', 1, 'Active', 1, ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO departments (company_id, id, department_name, created_at, updated_at) VALUES
  (1, 1, 'Engineering', ${sqlStr(now)}, ${sqlStr(now)});

INSERT INTO user_org_assignments (company_id, user_id, department_id, updated_at) VALUES
  (1, 1, 1, ${sqlStr(now)}),
  (1, 2, 1, ${sqlStr(now)});

INSERT INTO account_security_tokens (company_id, id, user_id, email, purpose, token_hash, expires_at, created_at) VALUES
  (1, 1, 8, 'unverified@alpha.test', 'EmailVerification', ${sqlStr(validVerifyHash)}, ${sqlStr(futureExp)}, ${sqlStr(now)}),
  (1, 2, 8, 'unverified@alpha.test', 'EmailVerification', ${sqlStr(expiredVerifyHash)}, ${sqlStr(pastExp)}, ${sqlStr(now)});

INSERT INTO platform_admins (id, email, display_name, role, mfa_enabled, is_active, password_hash, password_algo, totp_secret_encrypted, recovery_codes_json, created_at, updated_at) VALUES
  (1, 'ops@tasktune.test', 'Ops SuperAdmin', 'PlatformSuperAdmin', 1, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(platformTotpEnc)}, ${sqlStr(JSON.stringify(platformRecoveryHashed))}, ${sqlStr(now)}, ${sqlStr(now)});
`;

  writeFileSync(sqlFile, `${migrationChunks.join("\n\n")}\n\n${seedSql}\n${seedSqlExtra ? `\n${seedSqlExtra}\n` : ""}`, "utf8");

  runWrangler(
    ["d1", "execute", "DB", "--local", "--config", WRANGLER_CONFIG, "--persist-to", persistDir, "--file", sqlFile],
    REPO_ROOT,
  );

  const varArgs = [
    "--var",
    `JWT_SECRET:${jwtSecret}`,
    "--var",
    `MFA_ENC_KEY:${mfaEncKey}`,
  ];
  if (!Object.prototype.hasOwnProperty.call(extraVars, "APP_BASE_URL")) {
    varArgs.push("--var", `APP_BASE_URL:${baseUrl}`);
  }
  for (const [k, v] of Object.entries(extraVars)) {
    if (v !== undefined && v !== null) {
      varArgs.push("--var", `${k}:${String(v)}`);
    }
  }

  const child = spawn(
    NPX_BIN,
    [
      "wrangler",
      "dev",
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--persist-to",
      persistDir,
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      ...varArgs,
    ],
    {
      cwd: REPO_ROOT,
      shell: IS_WIN,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true", CI: "1" },
    },
  );

  let logs = "";
  child.stdout?.on("data", (d) => { logs += d.toString(); });
  child.stderr?.on("data", (d) => { logs += d.toString(); });

  const deadline = Date.now() + 45_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited prematurely (code ${child.exitCode}):\n${logs}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status === 200) {
        ready = true;
        break;
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!ready) {
    try { child.kill(); } catch { /* ignore */ }
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(`wrangler dev failed to become healthy within 45s:\n${logs}`);
  }

  return {
    url: baseUrl,
    password,
    platformTotpSecret,
    platformRecoveryPlain,
    validVerifyToken,
    expiredVerifyToken,
    close: async () => {
      if (child.exitCode === null) {
        if (IS_WIN && child.pid) {
          spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          child.kill("SIGTERM");
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}
