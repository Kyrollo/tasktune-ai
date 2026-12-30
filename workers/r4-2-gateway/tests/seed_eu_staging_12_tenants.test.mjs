// Local Remediation Tests for scripts/seed_eu_staging_12_tenants.mjs
// Verifies all 4 security/collision findings (ZERO remote calls, disposable SQLite only).
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  SYNTHETIC_COMPANIES,
  COMPANY_DEPENDENT_TABLES_FK_ORDER,
  assertNoCollisions,
  buildCollisionPreflightSql,
  buildPreflightProof,
  validatePreflightProof,
  evaluateCollisionPreflightResults,
  applyAndVerifyWindowsAcl,
  writeProtectedCredentialsFile,
  writeSafeLocalFile,
  generateSyntheticSeedBundle,
  generateSyntheticResetSql,
} from "../../../scripts/seed_eu_staging_12_tenants.mjs";
import { sha256Hex } from "../src/core/password_policy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function createMigratedMemoryDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const rel of ["workers/api/migrations", "workers/r4-2-gateway/migrations"]) {
    const dir = path.join(REPO_ROOT, rel);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(path.join(dir, f), "utf8"));
    }
  }
  return db;
}

test("Seeder F1/F2: zero hardcoded passwords, unique CSPRNG passwords & random invite tokens not leaked into SQL", async () => {
  const src = readFileSync(path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "utf8");
  assert.doesNotMatch(src, /SyntheticStaging#2026!/);
  assert.doesNotMatch(src, /inv_synth_valid_\$\{/);
  // Ensure generator function itself never uses conflict-masking inserts
  const genStart = src.indexOf("export async function generateSyntheticSeedBundle");
  const genEnd = src.indexOf("export function generateSyntheticResetSql");
  assert.doesNotMatch(src.slice(genStart, genEnd), /INSERT\s+OR\s+IGNORE/i);

  const a = await generateSyntheticSeedBundle();
  const b = await generateSyntheticSeedBundle();

  // Different CSPRNG passwords and invite tokens across runs
  assert.notEqual(a.credentials.globalIdentity.password, b.credentials.globalIdentity.password);
  assert.notEqual(a.credentials.tenants[0].users[0].password, b.credentials.tenants[0].users[0].password);
  assert.notEqual(a.credentials.tenants[0].invitations[0].rawToken, b.credentials.tenants[0].invitations[0].rawToken);

  // Every user across all 12 tenants + global identity has an independent password
  const allPw = [
    a.credentials.globalIdentity.password,
    ...a.credentials.tenants.flatMap((t) => t.users.map((u) => u.password)),
  ];
  assert.equal(new Set(allPw).size, 1 + 12 * 5);

  // SQL contains SHA-256 hash of invite tokens, NEVER raw tokens or plaintext passwords
  for (const pw of allPw) {
    assert.equal(a.sql.includes(pw), false, "Plaintext password must never appear in SQL");
  }
  for (const t of a.credentials.tenants) {
    for (const inv of t.invitations) {
      assert.equal(a.sql.includes(inv.rawToken), false, "Raw invite token must never appear in SQL");
      const hash = await sha256Hex(inv.rawToken);
      assert.equal(a.sql.includes(hash), true, "Hashed invite token must appear in SQL");
    }
  }
  assert.equal(/INSERT\s+OR\s+IGNORE/i.test(a.sql), false);
});

test("Seeder F3: strict collision preflight aborts on colliding ID, slug, or email and does not mask conflicts", async () => {
  const db = createMigratedMemoryDb();
  assertNoCollisions(db);
  const preflightSql = buildCollisionPreflightSql();
  assert.match(preflightSql, /companies_collision/);
  assert.match(preflightSql, /users_collision/);

  // Inject an unrelated company occupying synthetic ID 9001 with a non-synthetic slug
  db.exec(`INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES (9001, 'Real Customer', 'real-customer-co', 'Active', '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');`);
  assert.throws(
    () => assertNoCollisions(db),
    (err) => err.code === "SYNTHETIC_SEED_COLLISION_ABORT",
  );

  // Even bypassing preflight, SQL must fail loudly rather than silently ignoring conflict
  const { sql } = await generateSyntheticSeedBundle();
  assert.throws(() => db.exec(sql));
  db.close();
});

test("Seeder F4: hardened reset preserves non-synthetic rows sharing ID 9001, deletes all dependent tables, and requires confirm flag", async () => {
  const db = createMigratedMemoryDb();
  // Seed a non-synthetic company that hypothetically occupies ID 9001 (wrong slug!)
  db.exec(`
    INSERT INTO companies(id, name, slug, status, created_at, updated_at) VALUES (9001, 'Non-Synthetic Protected Co', 'protected-real-co', 'Active', '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');
    INSERT INTO projects(company_id, id, name, description, status, created_at, updated_at) VALUES (9001, 1, 'Protected Project', 'Must survive reset', 'Active', '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z');
  `);

  const resetSql = generateSyntheticResetSql();
  db.exec(resetSql);

  // Non-synthetic company AND its child project must BOTH survive intact!
  const protectedCo = db.prepare("SELECT slug FROM companies WHERE id = 9001").get();
  const protectedProj = db.prepare("SELECT name FROM projects WHERE company_id = 9001 AND id = 1").get();
  assert.equal(protectedCo?.slug, "protected-real-co");
  assert.equal(protectedProj?.name, "Protected Project");
  db.close();

  // Verify ALL company_id tables in schema 0001-0019 are covered by COMPANY_DEPENDENT_TABLES_FK_ORDER
  const db2 = createMigratedMemoryDb();
  const allTables = db2
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'knowledge_chunks_fts%'")
    .all()
    .map((r) => r.name);
  const missing = [];
  for (const t of allTables) {
    const cols = db2.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
    if (cols.includes("company_id") && !COMPANY_DEPENDENT_TABLES_FK_ORDER.includes(t)) {
      missing.push(t);
    }
  }
  assert.deepEqual(missing, [], `Reset missing company_id tables: ${missing.join(", ")}`);

  // Seed all 12 synthetic companies + dynamic child rows (comments, audit_logs, sessions) and verify full clean reset
  const { sql } = await generateSyntheticSeedBundle();
  db2.exec(sql);
  db2.exec(`
    INSERT INTO audit_logs(company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at)
      VALUES (9001, 1, 'TEST_ACTION', 'Project', '1', 'corr-1', '{}', '2026-12-30T00:00:00.000Z');
    INSERT INTO task_comments(company_id, id, task_id, author_user_id, body, created_at)
      VALUES (9002, 1, 1, 1, 'Synthetic comment', '2026-12-30T00:00:00.000Z');
    INSERT INTO security_chain_heads(chain_key, last_seq, last_hash_hex, updated_at)
      VALUES ('tenant:9001', 1, 'abc', '2026-12-30T00:00:00.000Z');
    INSERT INTO platform_audit_logs(platform_admin_id, actor_email, action, target_company_id, target_entity_type, target_entity_id, reason, metadata_json, correlation_id, created_at)
      VALUES (9001, 'platform.super@example.invalid', 'TEST_SUSPEND', 9009, 'Company', '9009', 'Synthetic audit', '{}', 'corr-p1', '2026-12-30T00:00:00.000Z');
  `);
  db2.exec(resetSql);
  assert.equal(db2.prepare("SELECT COUNT(*) AS cnt FROM companies WHERE id BETWEEN 9001 AND 9012").get().cnt, 0);
  assert.equal(db2.prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE company_id = 9001").get().cnt, 0);
  assert.equal(db2.prepare("SELECT COUNT(*) AS cnt FROM task_comments WHERE company_id = 9002").get().cnt, 0);
  assert.equal(db2.prepare("SELECT COUNT(*) AS cnt FROM security_chain_heads WHERE chain_key = 'tenant:9001'").get().cnt, 0);
  assert.equal(db2.prepare("SELECT COUNT(*) AS cnt FROM platform_audit_logs WHERE target_company_id = 9009").get().cnt, 0);
  assert.deepEqual(db2.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db2.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(SYNTHETIC_COMPANIES.length, 12);
  db2.close();

  // CLI guards: refuse reset without confirm flag, refuse --emit-sql without gitignored --credentials-out
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tt-seed-test-"));
  try {
    const noConfirm = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--emit-reset-sql", path.join(tmpDir, "r.sql")], { encoding: "utf8" });
    assert.equal(noConfirm.status, 2);
    assert.equal(existsSync(path.join(tmpDir, "r.sql")), false);

    const noCreds = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--emit-sql", path.join(tmpDir, "s.sql")], { encoding: "utf8" });
    assert.equal(noCreds.status, 2);

    const nonIgnoredCreds = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--emit-sql", path.join(tmpDir, "s.sql"), "--credentials-out", path.join(REPO_ROOT, "scripts/should-refuse-creds.json")], { encoding: "utf8" });
    assert.notEqual(nonIgnoredCreds.status, 0);
    assert.equal(existsSync(path.join(REPO_ROOT, "scripts/should-refuse-creds.json")), false);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Seeder F5: Windows credentials ACL secures directory first, fails closed on icacls error/broad ACE, and removes partial file", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tt-acl-test-"));
  try {
    const credsDir = path.join(tmpDir, "protected");
    const credsFile = path.join(credsDir, "creds.json");

    // 1. Missing USERNAME fails closed before writing file
    assert.throws(
      () => applyAndVerifyWindowsAcl(credsFile, { username: "", runIcacls: () => ({ status: 0, stdout: "" }) }),
      (err) => err.code === "ACL_FAIL",
    );

    // 2. Non-zero icacls exit code on file removes any partial credentials file
    let calls = [];
    assert.throws(
      () => writeProtectedCredentialsFile(credsFile, { secret: "never-printed" }, {
        platform: "win32",
        username: "TestUser",
        ignoreCheck: () => true,
        runIcacls: (args) => {
          calls.push(args);
          if (args[0] === credsDir && args.length > 1) return { status: 0, stdout: "" };
          if (args[0] === credsDir) return { status: 0, stdout: `${credsDir} HOST\\TestUser:(OI)(CI)(F)\n` };
          if (args[0] === credsFile && args.length > 1) return { status: 5, stdout: "" }; // Simulated icacls failure
          return { status: 0, stdout: "" };
        },
      }),
      (err) => err.code === "ACL_FAIL",
    );
    assert.equal(existsSync(credsFile), false, "Partial credentials file must be removed when icacls fails");
    assert.equal(calls[0][0], credsDir, "Directory ACL must be applied BEFORE file write");

    // 3. Overbroad principal (BUILTIN\Users) in ACL verification fails closed & deletes file
    assert.throws(
      () => writeProtectedCredentialsFile(credsFile, { secret: "never-printed" }, {
        platform: "win32",
        username: "TestUser",
        ignoreCheck: () => true,
        runIcacls: (args) => {
          if (args[0] === credsDir && args.length > 1) return { status: 0, stdout: "" };
          if (args[0] === credsDir) return { status: 0, stdout: `${credsDir} HOST\\TestUser:(OI)(CI)(F)\n` };
          if (args[0] === credsFile && args.length > 1) return { status: 0, stdout: "" };
          return { status: 0, stdout: `${credsFile} HOST\\TestUser:(F)\n BUILTIN\\Users:(RX)\n` };
        },
      }),
      (err) => err.code === "ACL_FAIL",
    );
    assert.equal(existsSync(credsFile), false, "Partial credentials file must be removed on overbroad ACL");

    // 4. Clean user-only ACL succeeds on both dir and file
    writeProtectedCredentialsFile(credsFile, { ok: true }, {
      platform: "win32",
      username: "TestUser",
      ignoreCheck: () => true,
      runIcacls: (args) => {
        if (args.length > 1) return { status: 0, stdout: "" };
        return args[0] === credsDir
          ? { status: 0, stdout: `${credsDir} HOST\\TestUser:(OI)(CI)(F)\n` }
          : { status: 0, stdout: `${credsFile} HOST\\TestUser:(F)\n` };
      },
    });
    assert.equal(existsSync(credsFile), true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Seeder F6: remote collision-preflight gate rejects missing, duplicate, or nonzero results and accepts all-zero wrangler JSON", () => {
  const zeroWrangler = [
    { results: [{ check_name: "companies_collision", conflicts: 0 }] },
    { results: [{ check_name: "identities_collision", conflicts: 0 }] },
    { results: [{ check_name: "platform_admins_collision", conflicts: 0 }] },
    { results: [{ check_name: "users_collision", conflicts: 0 }] },
  ];
  assert.equal(evaluateCollisionPreflightResults(zeroWrangler).status, "PASS");

  // Missing result fails closed
  assert.throws(() => evaluateCollisionPreflightResults([]), (e) => e.code === "PREFLIGHT_GATE_FAIL");
  assert.throws(() => evaluateCollisionPreflightResults(zeroWrangler.slice(0, 3)), (e) => e.code === "PREFLIGHT_GATE_FAIL");

  // Duplicate check fails closed
  assert.throws(() => evaluateCollisionPreflightResults([...zeroWrangler, zeroWrangler[0]]), (e) => e.code === "PREFLIGHT_GATE_FAIL");

  // Nonzero count fails closed
  const bad = structuredClone(zeroWrangler);
  bad[2].results[0].conflicts = 1;
  assert.throws(() => evaluateCollisionPreflightResults(bad), (e) => e.code === "PREFLIGHT_GATE_FAIL");

  // CLI --verify-preflight-json gate test
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tt-pf-test-"));
  try {
    const okPath = path.join(tmpDir, "ok.json");
    const badPath = path.join(tmpDir, "bad.json");
    writeFileSync(okPath, JSON.stringify(zeroWrangler), "utf8");
    writeFileSync(badPath, JSON.stringify(bad), "utf8");

    const okCli = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--verify-preflight-json", okPath], { encoding: "utf8" });
    assert.equal(okCli.status, 0);
    const badCli = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--verify-preflight-json", badPath], { encoding: "utf8" });
    assert.notEqual(badCli.status, 0);
    const missingCli = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--verify-preflight-json", path.join(tmpDir, "nope.json")], { encoding: "utf8" });
    assert.equal(missingCli.status, 2);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Seeder F7/F8: atomic preflight output dir creation + bound preflight proof required before --emit-sql", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tt-f7f8-test-"));
  try {
    // F7: nested non-existent directory created safely & atomically, refuses overwrite without force
    const pfOut = path.join(tmpDir, "nested", "preflight.sql");
    writeSafeLocalFile(pfOut, buildCollisionPreflightSql(), { platform: "linux", ignoreCheck: () => true });
    assert.equal(existsSync(pfOut), true);
    assert.throws(() => writeSafeLocalFile(pfOut, "overwrite", { platform: "linux", ignoreCheck: () => true }));

    // F8: valid bound proof passes, mismatched account/DB/name/SQL/stale all fail closed
    const zeroWrangler = [
      { results: [{ check_name: "companies_collision", conflicts: 0 }] },
      { results: [{ check_name: "identities_collision", conflicts: 0 }] },
      { results: [{ check_name: "platform_admins_collision", conflicts: 0 }] },
      { results: [{ check_name: "users_collision", conflicts: 0 }] },
    ];
    const proof = buildPreflightProof({
      accountId: "776f0b633de4beac53f0148f457c14ec",
      databaseUuid: "11111111-2222-3333-4444-555555555555",
      databaseName: "tasktune-d1-eu-staging",
      preflightSql: buildCollisionPreflightSql(),
      rawPreflightResults: zeroWrangler,
    });
    assert.equal(
      validatePreflightProof(proof, {
        expectedAccountId: "776f0b633de4beac53f0148f457c14ec",
        expectedDatabaseUuid: "11111111-2222-3333-4444-555555555555",
        expectedDatabaseName: "tasktune-d1-eu-staging",
      }).status,
      "PASS",
    );
    assert.throws(() => validatePreflightProof(proof, { expectedAccountId: "3aad91176119269f60c7bde41c66045d", expectedDatabaseUuid: proof.databaseUuid, expectedDatabaseName: proof.databaseName }), (e) => e.code === "PREFLIGHT_PROOF_FAIL");
    assert.throws(() => validatePreflightProof(proof, { expectedAccountId: proof.accountId, expectedDatabaseUuid: "other-db", expectedDatabaseName: proof.databaseName }), (e) => e.code === "PREFLIGHT_PROOF_FAIL");
    assert.throws(() => validatePreflightProof(proof, { expectedAccountId: proof.accountId, expectedDatabaseUuid: proof.databaseUuid, expectedDatabaseName: "other-name" }), (e) => e.code === "PREFLIGHT_PROOF_FAIL");
    assert.throws(() => validatePreflightProof({ ...proof, preflightSqlSha256: "0".repeat(64) }, { expectedAccountId: proof.accountId, expectedDatabaseUuid: proof.databaseUuid, expectedDatabaseName: proof.databaseName }), (e) => e.code === "PREFLIGHT_PROOF_FAIL");
    assert.throws(() => validatePreflightProof({ ...proof, executedAt: "2020-01-01T00:00:00.000Z" }, { expectedAccountId: proof.accountId, expectedDatabaseUuid: proof.databaseUuid, expectedDatabaseName: proof.databaseName }), (e) => e.code === "PREFLIGHT_PROOF_FAIL");

    // CLI refuses --emit-sql without proof
    const noProofCli = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts/seed_eu_staging_12_tenants.mjs"), "--emit-sql", path.join(tmpDir, "s.sql"), "--credentials-out", path.join(tmpDir, "c.json")], { encoding: "utf8" });
    assert.equal(noProofCli.status, 2);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Seeder F9: strict allowlist ACL rejects Administrators, SYSTEM, domain groups, unknown local users & inherited ACEs + real Windows temp smoke", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tt-f9-test-"));
  try {
    const f = path.join(tmpDir, "dummy.json");
    const badPrincipals = [
      "BUILTIN\\Administrators:(F)",
      "NT AUTHORITY\\SYSTEM:(F)",
      "CORP\\Domain Users:(R)",
      "HOST\\OtherLocalUser:(F)",
      "HOST\\TestUser:(I)(F)",
    ];
    for (const ace of badPrincipals) {
      assert.throws(
        () => applyAndVerifyWindowsAcl(f, {
          username: "TestUser",
          runIcacls: (args) => (args.length > 1 ? { status: 0, stdout: "" } : { status: 0, stdout: `${f} HOST\\TestUser:(F)\n ${ace}\n` }),
        }),
        (err) => err.code === "ACL_FAIL",
        `Expected ACL_FAIL for unapproved ACE: ${ace}`,
      );
    }

    // Real disposable Windows ACL smoke test (NO staging credentials!)
    if (process.platform === "win32" && process.env.USERNAME) {
      const smokeFile = path.join(tmpDir, "smoke-dir", "smoke-dummy.json");
      writeProtectedCredentialsFile(smokeFile, { disposableSmokeTest: true }, { ignoreCheck: () => true });
      assert.equal(existsSync(smokeFile), true);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Seeder F10: synthetic platform admins explicitly document signed-JWT-only model (no MFA bypass)", async () => {
  const { credentials } = await generateSyntheticSeedBundle();
  assert.equal(credentials.platformAdmins.length, 2);
  for (const admin of credentials.platformAdmins) {
    assert.equal(admin.authModel, "platform_context_signed_jwt_only_no_interactive_mfa_login_route");
    assert.equal("password" in admin, false);
    assert.equal("totpSecret" in admin, false);
  }
});
