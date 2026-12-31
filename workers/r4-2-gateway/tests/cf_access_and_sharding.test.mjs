// Phase 4 — Cloudflare Access JWT Verification, Sharded DO Routing, DB Router, Cache Guard & Storage Hardening
import assert from "node:assert/strict";
import test from "node:test";
import { verifyCloudflareAccessAssertion } from "../src/core/platform_auth.mjs";
import { shardForAbuseKey, DEFAULT_ABUSE_SHARDS } from "../src/core/abuse_limiter_do.mjs";
import { resolveTenantDb, resolveTenantShardBindingName, withReadSession } from "../src/core/db_router.mjs";
import { buildTenantCacheKey, TenantScopedMemoryCache } from "../src/core/cache_guard.mjs";
import { buildTenantObjectKey, validateUploadMagicBytes, createQueuePublisher } from "../src/core/vendor_adapters.mjs";

function b64url(bytes) {
  let s = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signAccessJwt(privateKey, header, payload) {
  const enc = new TextEncoder();
  const input = `${b64url(enc.encode(JSON.stringify(header)))}.${b64url(enc.encode(JSON.stringify(payload)))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, enc.encode(input));
  return `${input}.${b64url(sig)}`;
}

test("Phase 4: Cloudflare Access RS256 JWKS verification enforces header, iss, aud, exp & signature", async () => {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  pubJwk.kid = "cf-test-kid-1";
  const env = {
    REQUIRE_CF_ACCESS_FOR_PLATFORM: "true",
    CF_ACCESS_TEAM_DOMAIN: "tasktune-test.cloudflareaccess.com",
    CF_ACCESS_AUD: "aud-tag-12345",
    CF_ACCESS_JWKS_JSON: JSON.stringify({ keys: [pubJwk] }),
  };
  const nowSec = Math.floor(Date.now() / 1000);

  // Disabled flag skips enforcement
  assert.deepEqual(await verifyCloudflareAccessAssertion(new Request("https://x/api/platform/tenants"), {}), { enforced: false, ok: true });

  // Missing header fails closed 403
  await assert.rejects(
    () => verifyCloudflareAccessAssertion(new Request("https://x/api/platform/tenants"), env),
    /CF_ACCESS_REQUIRED|assertion header/i,
  );

  // Valid RS256 assertion passes
  const validTok = await signAccessJwt(kp.privateKey, { alg: "RS256", kid: "cf-test-kid-1" }, {
    iss: "https://tasktune-test.cloudflareaccess.com",
    aud: ["aud-tag-12345"],
    exp: nowSec + 300,
    email: "operator@example.invalid",
  });
  const ok = await verifyCloudflareAccessAssertion(
    new Request("https://x/api/platform/tenants", { headers: { "cf-access-jwt-assertion": validTok } }),
    env,
  );
  assert.equal(ok.enforced, true);
  assert.equal(ok.ok, true);
  assert.equal(ok.email, "operator@example.invalid");

  // Expired assertion rejected
  const expTok = await signAccessJwt(kp.privateKey, { alg: "RSASSA-PKCS1-v1_5".replace("RSASSA-PKCS1-v1_5", "RS256"), kid: "cf-test-kid-1" }, {
    iss: "https://tasktune-test.cloudflareaccess.com",
    aud: ["aud-tag-12345"],
    exp: nowSec - 60,
  });
  await assert.rejects(
    () => verifyCloudflareAccessAssertion(new Request("https://x/api/platform/tenants", { headers: { "cf-access-jwt-assertion": expTok } }), env),
    /expired/i,
  );

  // Wrong audience rejected
  const badAud = await signAccessJwt(kp.privateKey, { alg: "RS256", kid: "cf-test-kid-1" }, {
    iss: "https://tasktune-test.cloudflareaccess.com",
    aud: ["wrong-aud"],
    exp: nowSec + 300,
  });
  await assert.rejects(
    () => verifyCloudflareAccessAssertion(new Request("https://x/api/platform/tenants", { headers: { "cf-access-jwt-assertion": badAud } }), env),
    /audience/i,
  );

  // Tampered payload rejected
  const parts = validTok.split(".");
  parts[1] = b64url(new TextEncoder().encode(JSON.stringify({
    iss: "https://tasktune-test.cloudflareaccess.com",
    aud: ["aud-tag-12345"],
    exp: nowSec + 9999,
    email: "evil@example.invalid",
  })));
  await assert.rejects(
    () => verifyCloudflareAccessAssertion(new Request("https://x/api/platform/tenants", { headers: { "cf-access-jwt-assertion": parts.join(".") } }), env),
    /signature/i,
  );
});

test("Phase 4: Sharded DO routing, tenant DB router, cache guard & object storage hardening", async () => {
  // Deterministic 16-shard spread + dedicated per-tenant shards
  const shards = new Set();
  for (let i = 0; i < 64; i++) shards.add(shardForAbuseKey(`public_form:203.0.113.${i}`));
  assert.ok(shards.size > 4 && shards.size <= DEFAULT_ABUSE_SHARDS);
  assert.equal(shardForAbuseKey("tenant:42"), "tenant-rl:42");
  assert.equal(shardForAbuseKey("tenant:99"), "tenant-rl:99");

  // DB router supports default DB & shard registry without dual-writing
  const db0 = { tag: "main" };
  const db1 = { tag: "shard1", withSession: (bm) => ({ tag: "session", bm }) };
  assert.equal(resolveTenantDb({ DB: db0 }, 10), db0);
  const shardedEnv = { DB: db0, DB_SHARD_1: db1, TENANT_SHARD_MAP_JSON: JSON.stringify({ "20": "DB_SHARD_1", default: "DB" }) };
  assert.equal(resolveTenantShardBindingName(shardedEnv, 20), "DB_SHARD_1");
  assert.equal(resolveTenantDb(shardedEnv, 20), db1);
  assert.deepEqual(withReadSession(db1, "bm-123"), { tag: "session", bm: "bm-123" });
  assert.throws(() => resolveTenantDb({ DB: db0, TENANT_SHARD_MAP_JSON: JSON.stringify({ "1": "EVIL_BINDING" }) }, 1), /Invalid shard/);

  // Cache guard isolates tenants & refuses sensitive namespaces
  const cache = new TenantScopedMemoryCache();
  cache.set(1, "reports", "summary", { secret: "A" });
  cache.set(2, "reports", "summary", { secret: "B" });
  assert.deepEqual(cache.get(1, "reports", "summary"), { secret: "A" });
  assert.deepEqual(cache.get(2, "reports", "summary"), { secret: "B" });
  cache.invalidateTenant(1);
  assert.equal(cache.get(1, "reports", "summary"), null);
  assert.deepEqual(cache.get(2, "reports", "summary"), { secret: "B" });
  for (const badNs of ["auth", "session", "mfa", "payroll", "secrets", "byok"]) {
    assert.throws(() => buildTenantCacheKey(1, badNs, "k1"), /never be cached/);
  }

  // Object storage opaque key + magic-byte validation
  const key = buildTenantObjectKey(7, "documents", "pdf");
  assert.match(key, /^tenants\/7\/documents\/[0-9a-f-]+\.pdf$/);
  assert.throws(() => buildTenantObjectKey(7, "../other", "pdf"), /Invalid storage entity/);
  assert.throws(() => buildTenantObjectKey(7, "docs", "exe"), /Unsupported file extension/);
  assert.equal(validateUploadMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), "pdf"), true);
  assert.throws(() => validateUploadMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), "pdf"), /PDF header/);

  // QueuePublisher falls back cleanly to d1_outbox_cron when no Queue binding exists
  const pub = createQueuePublisher({});
  assert.equal(pub.mode, "d1_outbox_cron");
  assert.deepEqual(await pub.publish({ companyId: 1, jobType: "email" }), { queued: false, mode: "d1_outbox_cron" });
});
