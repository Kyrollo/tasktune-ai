import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import { computeBcryptHash, verifyBcrypt } from "../src/bcrypt_pure.mjs";
import {
  PBKDF2_DEFAULT_ITERATIONS,
  hashPasswordPbkdf2,
  isBcryptHash,
  isPbkdf2Hash,
  verifyPasswordPbkdf2,
  verifyWithProgressiveMigration,
} from "../src/password_security.mjs";
import { protectSecretV2, unprotectSecret } from "../src/byok_keyring_crypto.mjs";
import {
  TenantRateLimiterBucket,
  TenantScopedD1Repository,
  createTenantContextFromClaims,
  signJwtHs256,
  verifyJwtHs256,
} from "../src/jwt_and_tenancy.mjs";
import {
  LocalD1ContractAdapter,
  addTextDocIfStorageAvailable,
  approvePayrollRun,
  claimNextOutboxItem,
  initTaskTuneD1Schema,
  inviteUserIfSeatAvailable,
  nextInvoiceNumber,
  reserveAiQuota,
  settleOrRefundAiQuota,
} from "../src/d1_adapter_and_workloads.mjs";

test("BCrypt pure-JS matches official OpenBSD reference vectors ($2a$/$2b$)", () => {
  // Known OpenBSD / jBCrypt / crypt_blowfish reference vectors
  const vectors = [
    ["", "$2a$06$DCq7YPn5Rq63x1Lad4cll.TV4S6ytwfsfvkgY8jIucDrjc8deX1s."],
    ["a", "$2a$06$m0CrhHm10qJ3lXRY.5zDGO3rS2KdeeWLuGmsfGlMfOxih58VYVfxe"],
    ["abc", "$2a$06$If6bvum7DFjUnE9p2uDeDu0YHzrHM6tf.iqN8.yx.jNN1ILEf7h0i"],
    ["abcdefghijklmnopqrstuvwxyz", "$2a$06$.rCVZVOThsIa97pEDOxvGuRRgzG64bvtJ0938xuqzv18d3ZpQhstC"],
    ["~!@#$%^&*()      ~!@#$%^&*()PNBFRD", "$2a$06$fPIsBO8qRqkjj273rfaOI.HtSV9jLDpTbZn782DC6/t7qT67P6FfO"],
  ];
  for (const [pw, hash] of vectors) {
    assert.equal(computeBcryptHash(pw, hash), hash, `Vector mismatch for ${JSON.stringify(pw)}`);
    assert.equal(verifyBcrypt(pw, hash), true);
    assert.equal(verifyBcrypt(pw + "x", hash), false);
  }
});

test("Password security: progressive BCrypt -> WebCrypto PBKDF2 (100k iter) & benchmark", async () => {
  const pw = "TaskTune!Strong#2026";
  // Synthetic cost-11 hash generated locally using our Eksblowfish implementation
  const saltPrefix11 = "$2b$11$N9qo8uLOickgx2ZMRZoMye";
  const bcrypt11Hash = computeBcryptHash(pw, saltPrefix11);
  assert.equal(isBcryptHash(bcrypt11Hash), true);

  // Wrong password must NOT trigger upgrade
  const bad = await verifyWithProgressiveMigration("wrong-password", bcrypt11Hash);
  assert.equal(bad.valid, false);
  assert.equal(bad.needsUpgrade, false);
  assert.equal(bad.upgradedHash, null);

  // Valid legacy BCrypt password verifies and produces upgraded PBKDF2 envelope
  const ok = await verifyWithProgressiveMigration(pw, bcrypt11Hash);
  assert.equal(ok.valid, true);
  assert.equal(ok.algorithm, "bcrypt");
  assert.equal(ok.needsUpgrade, true);
  assert.equal(isPbkdf2Hash(ok.upgradedHash), true);
  assert.ok(ok.upgradedHash.startsWith(`pbkdf2$sha256$${PBKDF2_DEFAULT_ITERATIONS}$`));

  // Upgraded hash verifies cleanly with no further upgrade needed
  const post = await verifyWithProgressiveMigration(pw, ok.upgradedHash);
  assert.equal(post.valid, true);
  assert.equal(post.algorithm, "pbkdf2");
  assert.equal(post.needsUpgrade, false);

  // Reject downgraded / weak PBKDF2 iteration count (< 100,000)
  const tamperedWeak = ok.upgradedHash.replace(`$${PBKDF2_DEFAULT_ITERATIONS}$`, "$1000$");
  assert.equal(await verifyPasswordPbkdf2(pw, tamperedWeak), false);

  // Reject unknown/plaintext format fail-closed
  assert.equal((await verifyWithProgressiveMigration(pw, "plaintext-not-hashed")).valid, false);

  // Record LOCAL Node 24 CPU benchmark (explicitly NOT a substitute for Cloudflare Free 10 ms benchmark!)
  const bench = {};
  for (const cost of ["10", "11"]) {
    const h = computeBcryptHash(pw, `$2b$${cost}$N9qo8uLOickgx2ZMRZoMye`);
    const t0 = performance.now();
    assert.equal(verifyBcrypt(pw, h), true);
    bench[`bcrypt_cost_${cost}_ms`] = Number((performance.now() - t0).toFixed(2));
  }
  const pbkHash = await hashPasswordPbkdf2(pw, PBKDF2_DEFAULT_ITERATIONS);
  const t1 = performance.now();
  assert.equal(await verifyPasswordPbkdf2(pw, pbkHash), true);
  bench.webcrypto_pbkdf2_100k_ms = Number((performance.now() - t1).toFixed(2));
  console.log("LOCAL_NODE24_PASSWORD_BENCH_JSON=" + JSON.stringify(bench));
});

test("BYOK AES-GCM keyring: enc:v2 round-trip, rotation, tamper & unencrypted rejection", async () => {
  const key1 = btoa(String.fromCharCode(...globalThis.crypto.getRandomValues(new Uint8Array(32))));
  const key2 = btoa(String.fromCharCode(...globalThis.crypto.getRandomValues(new Uint8Array(32))));
  const env = {
    AI_SECRETS_ENCRYPTION_KEY: key1,
    AI_SECRETS_ACTIVE_KEY_ID: "k2026",
    AI_SECRETS_KEYRING_JSON: JSON.stringify({ k2025: key1, k2026: key2 }),
  };

  const encV2 = await protectSecretV2("sk-test-byok-secret-123456", env);
  assert.ok(encV2.startsWith("enc:v2:k2026:"));
  assert.equal(await unprotectSecret(encV2, env), "sk-test-byok-secret-123456");

  // Tampering fails decryption
  const lastChar = encV2.endsWith("A") ? "B" : "A";
  await assert.rejects(() => unprotectSecret(encV2.slice(0, -1) + lastChar, env));

  // Unencrypted value is rejected fail-closed
  await assert.rejects(() => unprotectSecret("sk-raw-plaintext", env));

  // Wrong keyId fails closed
  await assert.rejects(() => unprotectSecret(encV2, { AI_SECRETS_ENCRYPTION_KEY: key1 }));
});

test("JWT HS256, TenantContext fail-closed, TenantScopedD1Repository & RateLimiter", async () => {
  const secret = "super-secret-jwt-key-minimum-32-bytes-long!!";
  const token = await signJwtHs256(
    { sub: 7, email: "a@tenant-a.test", companyId: 10, role: "Admin" },
    secret,
    { issuer: "TaskTune", audience: "TaskTuneClient", nowSec: 1000 },
  );
  const claims = await verifyJwtHs256(token, secret, { issuer: "TaskTune", audience: "TaskTuneClient", nowSec: 1100 });
  const ctxA = createTenantContextFromClaims(claims);
  assert.equal(ctxA.companyId, 10);

  // Tampered/expired/wrong audience rejected
  await assert.rejects(() => verifyJwtHs256(token, secret, { issuer: "TaskTune", audience: "WrongAud", nowSec: 1100 }));
  await assert.rejects(() => verifyJwtHs256(token, secret, { issuer: "TaskTune", audience: "TaskTuneClient", nowSec: 5000 }));
  await assert.rejects(() => verifyJwtHs256(token.slice(0, -2) + "xx", secret, { issuer: "TaskTune", audience: "TaskTuneClient", nowSec: 1100 }));

  // Missing/zero/invalid companyId fails closed
  assert.throws(() => createTenantContextFromClaims({ sub: 7 }));
  assert.throws(() => createTenantContextFromClaims({ sub: 7, companyId: 0 }));

  // Rate limiter isolates Tenant A from Tenant B
  const limiter = new TenantRateLimiterBucket({ limitPerWindow: 2, windowMs: 60_000 });
  assert.equal(limiter.checkAndConsume(10, 1000).allowed, true);
  assert.equal(limiter.checkAndConsume(10, 1001).allowed, true);
  const blockedA = limiter.checkAndConsume(10, 1002);
  assert.equal(blockedA.allowed, false);
  assert.ok(blockedA.retryAfterSeconds >= 1);
  assert.equal(limiter.checkAndConsume(20, 1002).allowed, true);
});

test("D1 contract limits & TaskTune transactional workloads W1-W5", async () => {
  const db = new LocalD1ContractAdapter({ maxQueriesPerInvocation: 50 });
  await initTaskTuneD1Schema(db);

  // Seed Tenants A (1) and B (2)
  await db.batch([
    db.prepare("INSERT INTO companies (id, name, max_users, max_storage_bytes, monthly_ai_token_limit) VALUES (1, 'Tenant A', 2, 1000, 500)"),
    db.prepare("INSERT INTO companies (id, name, max_users, max_storage_bytes, monthly_ai_token_limit) VALUES (2, 'Tenant B', 2, 1000, 500)"),
    db.prepare("INSERT INTO users (id, company_id, email, role) VALUES (1, 1, 'maker@a.test', 'Admin')"),
    db.prepare("INSERT INTO users (id, company_id, email, role) VALUES (2, 1, 'checker@a.test', 'Owner')"),
    db.prepare("INSERT INTO users (id, company_id, email, role) VALUES (3, 2, 'u@b.test', 'Admin')"),
    db.prepare("INSERT INTO projects (id, company_id, name) VALUES (10, 1, 'Proj A')"),
    db.prepare("INSERT INTO projects (id, company_id, name) VALUES (20, 2, 'Proj B')"),
  ]);

  // Real D1 constraint: BEGIN/COMMIT/ROLLBACK rejected
  await assert.rejects(() => db.prepare("BEGIN TRANSACTION").run(), /D1_ERROR/);
  await assert.rejects(() => db.prepare("COMMIT").run(), /D1_ERROR/);

  // Real D1 constraint: > 100 bound params rejected
  const manyParams = Array.from({ length: 101 }, (_, i) => i);
  assert.throws(() => db.prepare("SELECT ?").bind(...manyParams), /exceeds max 100/);

  // TenantScopedD1Repository isolates reads & composite FK blocks cross-tenant write smuggling
  const repoA = new TenantScopedD1Repository(db, { companyId: 1, userId: 1 });
  const repoB = new TenantScopedD1Repository(db, { companyId: 2, userId: 3 });
  const taskB = await repoB.createTask({ projectId: 20, title: "Secret B Task" });
  assert.equal(await repoA.getTaskById(taskB.id), null);
  await assert.rejects(() => repoA.createTask({ projectId: 20, title: "Smuggle B project" }), /FOREIGN KEY constraint failed/);

  // W1: Atomic AI quota reservation + idempotency + settle/refund
  db.resetInvocationCounter();
  assert.equal((await reserveAiQuota(db, { companyId: 1, idempotencyKey: "k1", tokens: 300 })).status, "Reserved");
  assert.equal((await reserveAiQuota(db, { companyId: 1, idempotencyKey: "k1", tokens: 300 })).status, "Reused");
  assert.equal((await reserveAiQuota(db, { companyId: 1, idempotencyKey: "k2", tokens: 250 })).status, "QuotaExceeded");
  // Refund frees balance; Tenant B unaffected
  assert.equal(await settleOrRefundAiQuota(db, { companyId: 1, idempotencyKey: "k1", refund: true }), true);
  assert.equal((await reserveAiQuota(db, { companyId: 1, idempotencyKey: "k2", tokens: 250 })).status, "Reserved");
  assert.equal((await reserveAiQuota(db, { companyId: 2, idempotencyKey: "k-b", tokens: 500 })).status, "Reserved");

  // W2: Seat & storage capacity
  assert.equal(await inviteUserIfSeatAvailable(db, { companyId: 1, email: "third@a.test", role: "Member" }), false); // already 2 active users
  assert.equal(await inviteUserIfSeatAvailable(db, { companyId: 2, email: "second@b.test", role: "Member" }), true);
  assert.equal(await inviteUserIfSeatAvailable(db, { companyId: 2, email: "third@b.test", role: "Member" }), false);
  assert.equal(await addTextDocIfStorageAvailable(db, { companyId: 1, title: "Doc1", byteSize: 700 }), true);
  assert.equal(await addTextDocIfStorageAvailable(db, { companyId: 1, title: "Doc2", byteSize: 400 }), false);

  // W3: Payroll maker-checker + integer version optimistic concurrency
  await db.batch([
    db.prepare("INSERT INTO payroll_runs (id, company_id, period, total_minor_units, maker_user_id, status, version) VALUES (50, 1, '2026-12', 1250000, 1, 'PendingApproval', 1)"),
  ]);
  // Maker cannot self-approve
  assert.equal(await approvePayrollRun(db, { companyId: 1, runId: 50, expectedVersion: 1, checkerUserId: 1 }), false);
  // Tenant B user cannot approve Tenant A payroll
  assert.equal(await approvePayrollRun(db, { companyId: 2, runId: 50, expectedVersion: 1, checkerUserId: 3 }), false);
  // Valid checker succeeds; stale version replay fails
  assert.equal(await approvePayrollRun(db, { companyId: 1, runId: 50, expectedVersion: 1, checkerUserId: 2 }), true);
  assert.equal(await approvePayrollRun(db, { companyId: 1, runId: 50, expectedVersion: 1, checkerUserId: 2 }), false);

  // W4: Outbox atomic lease claim, expired-lease reclaim, and dead-letter transition
  await db.batch([
    db.prepare("INSERT INTO communication_outbox (id, company_id, status, attempts, max_attempts, next_attempt_at) VALUES (90, 1, 'Pending', 0, 2, '2026-12-21T09:00:00Z')"),
  ]);
  const c1 = await claimNextOutboxItem(db, { nowIso: "2026-12-21T10:00:00Z", leaseExpiresIso: "2026-12-21T10:03:00Z", leaseToken: "tok-1" });
  assert.equal(c1?.id, 90);
  assert.equal(c1?.attempts, 1);
  // Second worker before expiry gets nothing
  assert.equal(await claimNextOutboxItem(db, { nowIso: "2026-12-21T10:01:00Z", leaseExpiresIso: "2026-12-21T10:04:00Z", leaseToken: "tok-2" }), null);
  // After expiry, reclaimed (attempts=2)
  const c2 = await claimNextOutboxItem(db, { nowIso: "2026-12-21T10:05:00Z", leaseExpiresIso: "2026-12-21T10:08:00Z", leaseToken: "tok-3" });
  assert.equal(c2?.attempts, 2);
  // After second expiry, moved to DeadLetter
  assert.equal(await claimNextOutboxItem(db, { nowIso: "2026-12-21T10:10:00Z", leaseExpiresIso: "2026-12-21T10:13:00Z", leaseToken: "tok-4" }), null);
  const dl = await db.prepare("SELECT status FROM communication_outbox WHERE id = 90").first();
  assert.equal(dl.status, "DeadLetter");

  // W5: Multi-statement db.batch() partial-failure full rollback + sequence monotonicity
  const beforeCount = (await db.prepare("SELECT COUNT(*) AS c FROM tasks").first()).c;
  await assert.rejects(
    () =>
      db.batch([
        db.prepare("INSERT INTO tasks (company_id, project_id, title, status, version) VALUES (1, 10, 'Rollback Me 1', 'Open', 1)"),
        db.prepare("INSERT INTO tasks (company_id, project_id, title, status, version) VALUES (1, 10, 'Rollback Me 2', 'Open', 1)"),
        db.prepare("INSERT INTO tasks (company_id, project_id, title, status, version) VALUES (1, 20, 'Cross-Tenant FK Fail', 'Open', 1)"),
      ]),
    /FOREIGN KEY constraint failed/,
  );
  const afterCount = (await db.prepare("SELECT COUNT(*) AS c FROM tasks").first()).c;
  assert.equal(afterCount, beforeCount, "Partial batch writes MUST be completely rolled back");

  assert.equal(await nextInvoiceNumber(db), 1001);
  assert.equal(await nextInvoiceNumber(db), 1002);

  // Real D1 constraint: > 50 unbatched queries per invocation rejected
  db.resetInvocationCounter();
  for (let i = 0; i < 50; i++) await db.prepare("SELECT 1").first();
  await assert.rejects(() => db.prepare("SELECT 1").first(), /Too many API requests/);

  db.close();
});
