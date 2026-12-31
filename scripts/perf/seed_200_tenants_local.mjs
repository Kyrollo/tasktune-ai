// Phase 9 — Local-Only 200-Tenant Enterprise Load-Test Seeder (NEVER touches remote Cloudflare or SQL Server!)
// Seeds 200 isolated active companies x 5 users = 1,000 users into a disposable local Wrangler D1 persist dir
// and writes ephemeral JWTs (ttl=4h) ONLY to gitignored artifacts/perf-tmp/k6-200-tokens.json.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import crypto from "node:crypto";
import { hashPassword } from "../../workers/r4-2-gateway/src/core/password_policy.mjs";
import { WebCryptoJwtService } from "../../workers/r4-2-gateway/src/core/auth_boundary.mjs";

const REPO_ROOT = process.cwd();
const PERF_DIR = path.join(REPO_ROOT, "artifacts", "perf-tmp");
const PERSIST_DIR = path.join(PERF_DIR, "wrangler-state-200");
const SQL_FILE = path.join(PERF_DIR, "seed-200-tenants.sql");
const TOKENS_FILE = path.join(PERF_DIR, "k6-200-tokens.json");
const WRANGLER_CFG = path.join(REPO_ROOT, "workers", "r4-2-gateway", "wrangler.local-e2e.toml");
const IS_WIN = process.platform === "win32";
const NPX_BIN = IS_WIN ? "npx.cmd" : "npx";

const TENANTS = Number(process.env.SEED_TENANTS || 200);
const USERS_PER_TENANT = Number(process.env.SEED_USERS_PER_TENANT || 5);

function sqlStr(v) {
  return `'${String(v).replaceAll("'", "''")}'`;
}

function batchedInsert(header, rows, chunkSize = 50) {
  const out = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    out.push(`${header} VALUES\n  ${rows.slice(i, i + chunkSize).join(",\n  ")};`);
  }
  return out;
}

async function main() {
  rmSync(PERSIST_DIR, { recursive: true, force: true });
  mkdirSync(PERF_DIR, { recursive: true });
  mkdirSync(PERSIST_DIR, { recursive: true });

  const jwtSecret = `local-k6-ephemeral-jwt-${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const jwt = new WebCryptoJwtService(jwtSecret);
  const pw = await hashPassword(`LocalK6#${crypto.randomUUID().slice(0, 12)}!`);
  const ts = new Date().toISOString();
  const futureExp = "2028-01-01T00:00:00.000Z";

  const chunks = [];
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      chunks.push(`-- ${rel}/${name}\n${readFileSync(path.join(dir, name), "utf8")}`);
    }
  }

  const coRows = [];
  const lcRows = [];
  const subRows = [];
  const seqRows = [];
  const idRows = [];
  const usrRows = [];
  const memRows = [];
  const sesRows = [];
  const prjRows = [];
  const tskRows = [];
  const ppRows = [];
  const psRows = [];
  const tokenRecords = [];
  let globalIdentityId = 1;

  for (let cid = 1; cid <= TENANTS; cid += 1) {
    const canary = `CANARY_CO_${cid}`;
    coRows.push(`(${cid}, ${sqlStr(`Load Co ${cid} ${canary}`)}, ${sqlStr(`load-co-${cid}`)}, 'Active', ${sqlStr(ts)}, ${sqlStr(ts)})`);
    lcRows.push(`(${cid}, 'active', 'Local k6 seed', 0, 1, ${sqlStr(ts)})`);
    subRows.push(`(${cid}, 103, 'Active', ${sqlStr(ts)}, ${sqlStr(futureExp)}, 0, ${sqlStr(ts)})`);
    seqRows.push(
      `(${cid}, 'users', 20)`,
      `(${cid}, 'projects', 20)`,
      `(${cid}, 'tasks', 50000)`,
      `(${cid}, 'payroll_periods', 10)`,
      `(${cid}, 'payslips', 50)`,
    );

    const tenantTokens = [];
    for (let uid = 1; uid <= USERS_PER_TENANT; uid += 1) {
      const roleInfo =
        uid === 1 ? { dbRole: "Admin", jwtRole: "Admin", code: 5, isOwner: 1 }
        : uid === 2 ? { dbRole: "Manager", jwtRole: "HR", code: 3, isOwner: 0 }
        : uid === 3 ? { dbRole: "Manager", jwtRole: "Supervisor", code: 1, isOwner: 0 }
        : { dbRole: "Member", jwtRole: "Employee", code: 0, isOwner: 0 };
      const email = `u${uid}@co${cid}.local.test`;
      const sid = `k6-sess-${cid}-${uid}`;
      const iid = globalIdentityId++;
      idRows.push(`(${iid}, ${sqlStr(email)}, ${sqlStr(`User ${uid} ${canary}`)}, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, ${sqlStr(ts)}, 'Active', ${sqlStr(ts)}, ${sqlStr(ts)})`);
      usrRows.push(`(${cid}, ${uid}, ${sqlStr(email)}, ${sqlStr(`User ${uid} ${canary}`)}, ${sqlStr(roleInfo.dbRole)}, ${roleInfo.code}, 1, ${sqlStr(pw.hash)}, ${sqlStr(pw.algo)}, 0, 1, ${sqlStr(ts)}, ${sqlStr(ts)})`);
      memRows.push(`(${cid}, ${uid}, ${iid}, ${sqlStr(roleInfo.dbRole)}, ${roleInfo.code}, ${roleInfo.isOwner}, 'Active', ${sqlStr(ts)}, ${sqlStr(ts)})`);
      sesRows.push(`(${cid}, ${sqlStr(sid)}, ${uid}, ${sqlStr(`fam-${cid}-${uid}`)}, ${sqlStr(`rth-${cid}-${uid}`)}, ${sqlStr(futureExp)}, ${sqlStr(ts)}, ${sqlStr(ts)}, 1)`);
      tenantTokens.push(await jwt.issue({ sub: uid, companyId: cid, role: roleInfo.jwtRole, sid }, 14400));
    }

    prjRows.push(`(${cid}, 1, ${sqlStr(`Project ${canary}`)}, ${sqlStr(`Isolated project ${canary}`)}, 1, 'Active', 1, ${sqlStr(ts)}, ${sqlStr(ts)})`);
    tskRows.push(
      `(${cid}, 1, 1, ${sqlStr(`Task1 ${canary}`)}, ${sqlStr(canary)}, 'Open', 'High', 4, 1, ${sqlStr(ts)}, ${sqlStr(ts)})`,
      `(${cid}, 2, 1, ${sqlStr(`Task2 ${canary}`)}, ${sqlStr(canary)}, 'InProgress', 'Medium', 5, 1, ${sqlStr(ts)}, ${sqlStr(ts)})`,
    );
    ppRows.push(`(${cid}, 1, '2026-12-01', '2026-12-31', 'USD', 'draft', 2, 1, ${sqlStr(ts)}, ${sqlStr(ts)})`);
    psRows.push(`(${cid}, 1, 1, 4, ${10000 + cid}, 0, 0, 0, 0, 0, '[]', ${10000 + cid}, 0, ${10000 + cid}, 'USD', 'draft', 1, ${sqlStr(ts)}, ${sqlStr(ts)})`);
    tokenRecords.push({ companyId: cid, projectId: 1, tokens: tenantTokens });
  }

  const seedSql = [
    ...batchedInsert("INSERT INTO companies (id, name, slug, status, created_at, updated_at)", coRows),
    ...batchedInsert("INSERT INTO tenant_lifecycle (company_id, state, state_reason, ai_enabled, version, updated_at)", lcRows),
    ...batchedInsert("INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, updated_at)", subRows),
    ...batchedInsert("INSERT INTO sequences (company_id, sequence_name, next_value)", seqRows),
    ...batchedInsert("INSERT INTO identities (id, email, display_name, password_hash, password_algo, email_verified_at, status, created_at, updated_at)", idRows),
    ...batchedInsert("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)", usrRows),
    ...batchedInsert("INSERT INTO tenant_memberships (company_id, user_id, identity_id, role, role_code, is_owner, status, created_at, updated_at)", memRows),
    ...batchedInsert("INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version)", sesRows),
    ...batchedInsert("INSERT INTO projects (company_id, id, name, description, manager_id, status, version, created_at, updated_at)", prjRows),
    ...batchedInsert("INSERT INTO tasks (company_id, id, project_id, title, description, status, priority, assignee_user_id, version, created_at, updated_at)", tskRows),
    ...batchedInsert("INSERT INTO payroll_periods (company_id, id, period_start, period_end, currency_code, status, created_by, version, created_at, updated_at)", ppRows),
    ...batchedInsert("INSERT INTO payslips (company_id, id, payroll_period_id, user_id, base_salary, allowances, bonus, income_tax_deduction, social_insurance_deduction, other_deductions, custom_lines_json, gross_pay, total_deductions, net_pay, currency_code, status, version, created_at, updated_at)", psRows),
  ].join("\n\n");

  writeFileSync(SQL_FILE, `${chunks.join("\n\n")}\n\n${seedSql}\n`, "utf8");
  console.log(`Wrote ${SQL_FILE} (${TENANTS} tenants, ${TENANTS * USERS_PER_TENANT} users)`);

  const res = spawnSync(
    NPX_BIN,
    ["wrangler", "d1", "execute", "DB", "--local", "--config", WRANGLER_CFG, "--persist-to", PERSIST_DIR, "--file", SQL_FILE],
    { cwd: REPO_ROOT, encoding: "utf8", shell: IS_WIN, env: { ...process.env, WRANGLER_HIDE_BANNER: "true", CI: "1" } },
  );
  if (res.status !== 0) {
    throw new Error(`wrangler d1 execute --local failed:\n${res.stdout}\n${res.stderr}`);
  }

  writeFileSync(TOKENS_FILE, JSON.stringify({ jwtSecret, generatedAt: ts, tenants: tokenRecords }), "utf8");
  rmSync(SQL_FILE, { force: true });
  console.log(`Seeded local D1 at ${PERSIST_DIR}; ephemeral tokens written to ${TOKENS_FILE} (gitignored)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
