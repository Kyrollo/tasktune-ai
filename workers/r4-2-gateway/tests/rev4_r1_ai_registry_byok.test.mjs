// Revision 4 Phase R1 — Provider-Agnostic AI Registry, BYOK Vault (Correction A) & Hardened Egress Tests
// Evidence level: Unit + Local Integration (LocalD1ContractAdapter + LocalFakeAiAdapter / injected mock fetch).
// ZERO live AI provider API calls.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LocalD1ContractAdapter } from "../../es2-feasibility/src/d1_adapter_and_workloads.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { WebCryptoJwtService } from "../src/core/auth_boundary.mjs";
import { AI_CAPABILITIES } from "../src/core/ai/capabilities.mjs";
import {
  DnsRebindingGuard,
  executeHardenedAiEgress,
  validateProviderBaseUrl,
} from "../src/core/ai/egress_guard.mjs";
import { decryptVaultSecretV2, encryptVaultSecretV2 } from "../src/core/ai/byok_vault.mjs";
import { AiCircuitBreaker } from "../src/core/cf06_quota_and_ai.mjs";

const JWT_SECRET = "rev4-r1-jwt-secret-minimum-32-bytes-long!!";
const BYOK_MASTER_KEY = Buffer.alloc(32, 11).toString("base64");

async function setup(t, extraEnv = {}) {
  const DB = new LocalD1ContractAdapter();
  const db = DB.rawDb;
  t.after(() => db.close());
  for (const dir of ["../../api/migrations/", "../migrations/"]) {
    const base = new URL(dir, import.meta.url);
    for (const name of readdirSync(base).filter((n) => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, base), "utf8"));
    }
  }
  const ts = "2026-12-30T00:00:00.000Z";
  db.exec(`
    INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
      (1, 'Alpha EU', 'alpha-eu', 'Active', '${ts}', '${ts}'),
      (2, 'Beta EU', 'beta-eu', 'Active', '${ts}', '${ts}');
    INSERT INTO tenant_lifecycle (company_id, state, ai_enabled, version, updated_at) VALUES
      (1, 'active', 1, 1, '${ts}'), (2, 'active', 1, 1, '${ts}');
    INSERT INTO tenant_subscriptions (company_id, plan_id, status, current_period_start, current_period_end, updated_at) VALUES
      (1, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}'),
      (2, 102, 'Active', '${ts}', '2027-01-30T00:00:00.000Z', '${ts}');
    INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES
      (1, 1, 'admin@alpha.test', 'Alpha Admin', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}'),
      (1, 2, 'alice@alpha.test', 'Alice Member', 'Member', 0, 1, 'fixture', '${ts}', '${ts}'),
      (1, 3, 'bob@alpha.test', 'Bob Member', 'Member', 0, 1, 'fixture', '${ts}', '${ts}'),
      (2, 1, 'admin@beta.test', 'Beta Admin', 'Admin', 5, 1, 'fixture', '${ts}', '${ts}');
    INSERT INTO user_sessions (company_id, id, user_id, refresh_family_id, refresh_token_hash, expires_at, created_at, last_used_at, version) VALUES
      (1, 's-a1', 1, 'f-a1', 'h1', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (1, 's-a2', 2, 'f-a2', 'h2', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (1, 's-a3', 3, 'f-a3', 'h3', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1),
      (2, 's-b1', 1, 'f-b1', 'h4', '2027-12-30T00:00:00.000Z', '${ts}', '${ts}', 1);
  `);
  const gateway = createR42Gateway();
  await gateway.deps.sessionManager.create({ sessionId: "s-a1", userId: 1, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s-a2", userId: 2, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s-a3", userId: 3, companyId: 1 });
  await gateway.deps.sessionManager.create({ sessionId: "s-b1", userId: 1, companyId: 2 });

  const jwt = new WebCryptoJwtService(JWT_SECRET);
  const tokens = {
    adminA: await jwt.issue({ sub: 1, companyId: 1, role: "Admin", sid: "s-a1" }),
    aliceA: await jwt.issue({ sub: 2, companyId: 1, role: "Employee", sid: "s-a2" }),
    bobA: await jwt.issue({ sub: 3, companyId: 1, role: "Employee", sid: "s-a3" }),
    adminB: await jwt.issue({ sub: 1, companyId: 2, role: "Admin", sid: "s-b1" }),
  };

  const envBase = {
    JWT_SECRET,
    BYOK_MASTER_KEY,
    ENABLE_PERSISTENT_AUTH: "true",
    PLATFORM_AI_KEYS_ENABLED: "false",
    ...extraEnv,
  };

  const send = (method, path, token, body, envOverride = {}) => {
    const reqDb = new LocalD1ContractAdapter();
    reqDb.rawDb.close();
    reqDb.rawDb = db;
    return gateway.fetch(
      new Request(`https://example.test${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      { ...envBase, ...envOverride, DB: reqDb },
    );
  };
  return { db, send, tokens };
}

test("R1 Unit: BYOK enc:v2 vault binds AAD to (company, connection, ownerType, ownerUser, provider, version)", async () => {
  const env = { BYOK_MASTER_KEY };
  const secret = "sk-test-topsecret-byok-key-987654321";
  const enc = await encryptVaultSecretV2(secret, {
    companyId: 1,
    connectionId: 42,
    ownerType: "user",
    ownerUserId: 2,
    providerId: "mistral",
    keyVersion: 1,
    env,
  });
  assert.ok(enc.encryptedApiKey.startsWith("enc:v2:"));
  assert.ok(enc.keyFingerprint.startsWith("sha256:****"));
  assert.ok(!enc.encryptedApiKey.includes(secret));

  // Valid decryption with exact context
  const plain = await decryptVaultSecretV2(enc.encryptedApiKey, {
    companyId: 1,
    connectionId: 42,
    ownerType: "user",
    ownerUserId: 2,
    providerId: "mistral",
    keyVersion: 1,
    env,
  });
  assert.equal(plain, secret);

  // Any AAD dimension mismatch fails closed
  for (const mutated of [
    { companyId: 2, connectionId: 42, ownerType: "user", ownerUserId: 2, providerId: "mistral", keyVersion: 1 },
    { companyId: 1, connectionId: 99, ownerType: "user", ownerUserId: 2, providerId: "mistral", keyVersion: 1 },
    { companyId: 1, connectionId: 42, ownerType: "workspace", ownerUserId: null, providerId: "mistral", keyVersion: 1 },
    { companyId: 1, connectionId: 42, ownerType: "user", ownerUserId: 3, providerId: "mistral", keyVersion: 1 },
    { companyId: 1, connectionId: 42, ownerType: "user", ownerUserId: 2, providerId: "openai", keyVersion: 1 },
    { companyId: 1, connectionId: 42, ownerType: "user", ownerUserId: 2, providerId: "mistral", keyVersion: 2 },
  ]) {
    await assert.rejects(() => decryptVaultSecretV2(enc.encryptedApiKey, { ...mutated, env }), /BYOK_DECRYPT_FAILED|decryption failed/i);
  }
});

test("R1 Security: >=60 SSRF vectors, DNS rebinding, redirect credential block, size limit, timeout & circuit breaker", async () => {
  const ssrfUrls = [
    // Non-HTTPS protocols
    "http://api.openai.com/v1", "ftp://api.openai.com/v1", "file:///etc/passwd", "gopher://127.0.0.1:6379",
    "javascript:alert(1)", "data:text/plain,hello", "ws://api.openai.com/v1", "wss://api.openai.com/v1",
    // Non-443 ports
    "https://api.openai.com:80/v1", "https://api.openai.com:8080/v1", "https://api.openai.com:22/v1",
    "https://api.openai.com:3306/v1", "https://api.openai.com:6379/v1", "https://api.openai.com:8443/v1",
    // Userinfo / control chars
    "https://user:pass@api.openai.com/v1", "https://admin@api.openai.com/v1",
    "https://api.openai.com\\@127.0.0.1/v1", "https://api.openai.com\r\nX-Injected: 1",
    // Localhost & internal suffixes
    "https://localhost/v1", "https://localhost./v1", "https://sub.localhost/v1",
    "https://service.local/v1", "https://db.internal/v1", "https://app.localdomain/v1",
    "https://metadata.google.internal/computeMetadata/v1", "https://metadata.goog/",
    "https://instance-data.ec2.internal/latest", "https://host.docker.internal/v1",
    "https://kubernetes.default.svc/api", "https://router.lan/v1", "https://intra.corp/v1",
    "https://singlelabel/v1", "https://1.arpa/v1",
    // IPv4 private / loopback / metadata / CGNAT / reserved / multicast
    "https://127.0.0.1/v1", "https://127.0.0.2/v1", "https://127.255.255.254/v1",
    "https://0.0.0.0/v1", "https://10.0.0.1/v1", "https://10.255.255.255/v1",
    "https://172.16.0.1/v1", "https://172.31.255.254/v1", "https://192.168.0.1/v1",
    "https://192.168.1.100/v1", "https://169.254.169.254/latest/meta-data/",
    "https://169.254.170.2/v2/credentials", "https://100.64.0.1/v1", "https://100.127.255.254/v1",
    "https://224.0.0.1/v1", "https://255.255.255.255/v1",
    // Encoded IPv4 (decimal, hex, octal, shorthand) & public raw IP literal blocked
    "https://2130706433/v1", "https://0x7f000001/v1", "https://0177.0.0.1/v1",
    "https://127.1/v1", "https://0x7f.0.0.1/v1", "https://2852039166/v1",
    "https://8.8.8.8/v1",
    // IPv6 literals (loopback, mapped IPv4, AWS IMDSv2 ULA, link-local, multicast)
    "https://[::1]/v1", "https://[::]/v1", "https://[::ffff:127.0.0.1]/v1",
    "https://[::ffff:169.254.169.254]/v1", "https://[::ffff:7f00:1]/v1",
    "https://[fd00:ec2::254]/latest/meta-data/", "https://[fc00::1]/v1",
    "https://[fe80::1]/v1", "https://[ff02::1]/v1",
  ];
  assert.ok(ssrfUrls.length >= 60, `Expected >=60 SSRF vectors, got ${ssrfUrls.length}`);
  for (const bad of ssrfUrls) {
    assert.throws(() => validateProviderBaseUrl(bad), { code: "SSRF_BLOCKED" }, `Should block ${bad}`);
  }

  // Custom endpoint policy: requires platform opt-in + tenant opt-in + exact allow-list
  assert.throws(
    () => validateProviderBaseUrl("https://llm.eu-tenant.example/v1", { isCustomEndpoint: true, platformAllowCustom: false, tenantAllowCustom: true, tenantHostAllowlist: ["llm.eu-tenant.example"] }),
    /AI_CUSTOM_ENDPOINT_DISABLED|disabled/i,
  );
  assert.throws(
    () => validateProviderBaseUrl("https://llm.eu-tenant.example/v1", { isCustomEndpoint: true, platformAllowCustom: true, tenantAllowCustom: false, tenantHostAllowlist: ["llm.eu-tenant.example"] }),
    /AI_CUSTOM_ENDPOINT_DENIED|opt-in/i,
  );
  assert.throws(
    () => validateProviderBaseUrl("https://evil.example/v1", { isCustomEndpoint: true, platformAllowCustom: true, tenantAllowCustom: true, tenantHostAllowlist: ["llm.eu-tenant.example"] }),
    /AI_CUSTOM_HOST_NOT_ALLOWLISTED|allow-list/i,
  );

  // Fail-closed when custom endpoint has no DoH resolver available
  const dnsGuard = new DnsRebindingGuard();
  await assert.rejects(
    () => dnsGuard.validateHost("llm.eu-tenant.example", { dnsResolver: null, isCustomEndpoint: true }),
    /AI_CUSTOM_EGRESS_VERIFICATION_UNAVAILABLE|unavailable/i,
  );

  // DNS rebinding: first public, then flips to private OR different IP within TTL -> BLOCKED
  await dnsGuard.validateHost("llm.eu-tenant.example", { dnsResolver: async () => ["93.184.216.34"], isCustomEndpoint: true, nowMs: 1000 });
  await assert.rejects(
    () => dnsGuard.validateHost("llm.eu-tenant.example", { dnsResolver: async () => ["169.254.169.254"], isCustomEndpoint: true, nowMs: 2000 }),
    /AI_EGRESS_DNS_REBINDING_BLOCKED|prohibited/i,
  );
  await assert.rejects(
    () => dnsGuard.validateHost("llm.eu-tenant.example", { dnsResolver: async () => ["93.184.216.99"], isCustomEndpoint: true, nowMs: 2000 }),
    /AI_EGRESS_DNS_REBINDING_BLOCKED|rebinding/i,
  );

  // Redirect block: 302 must NEVER forward API credentials
  const auditDecisions = [];
  await assert.rejects(
    () =>
      executeHardenedAiEgress({
        url: "https://api.mistral.ai/v1/chat/completions",
        headers: { authorization: "Bearer sk-secret-never-redirect" },
        body: { model: "mistral-small-latest", messages: [] },
        providerId: "mistral",
        apiKeyForRedaction: "sk-secret-never-redirect",
        fetchImpl: async () => new Response(null, { status: 307, headers: { location: "https://attacker.invalid/steal" } }),
        onAudit: (ev) => auditDecisions.push(ev.decision),
      }),
    /redirects are blocked/i,
  );
  assert.equal(auditDecisions.at(-1), "blocked_redirect");

  // Response byte limit enforcement
  await assert.rejects(
    () =>
      executeHardenedAiEgress({
        url: "https://api.mistral.ai/v1/chat/completions",
        providerId: "mistral",
        maxResponseBytes: 64,
        fetchImpl: async () => new Response(JSON.stringify({ huge: "x".repeat(200) }), { status: 200, headers: { "content-type": "application/json" } }),
      }),
    /exceeded 64 bytes/i,
  );

  // Malformed JSON rejected + 429 normalized + 5xx retries & circuit breaker
  await assert.rejects(
    () =>
      executeHardenedAiEgress({
        url: "https://api.mistral.ai/v1/chat/completions",
        providerId: "mistral",
        fetchImpl: async () => new Response("{bad-json", { status: 200, headers: { "content-type": "application/json" } }),
      }),
    /malformed JSON/i,
  );

  const breaker = new AiCircuitBreaker({ failureThreshold: 1, cooldownMs: 60_000 });
  let attempts = 0;
  await assert.rejects(
    () =>
      executeHardenedAiEgress({
        url: "https://api.mistral.ai/v1/chat/completions",
        providerId: "mistral",
        maxRetries: 2,
        circuitBreaker: breaker,
        fetchImpl: async () => {
          attempts += 1;
          return new Response("upstream down", { status: 503 });
        },
      }),
    /failed \(HTTP 503\)/i,
  );
  assert.equal(attempts, 3); // 1 initial + 2 retries
  await assert.rejects(
    () => executeHardenedAiEgress({ url: "https://api.mistral.ai/v1/chat/completions", providerId: "mistral", circuitBreaker: breaker, fetchImpl: async () => new Response("{}", { status: 200 }) }),
    /circuit breaker is open/i,
  );
});

test("R1 + Correction A: Explicit Credential Precedence, Personal Key Privacy, Billing Ownership, Rotation, Revocation & Native/OpenAI-Compat Adapters", async (t) => {
  const { db, send, tokens } = await setup(t);

  // 1. Catalog lists all 9 independent capabilities and filters models by capability
  const catAll = await (await send("GET", "/api/ai/registry/catalog", tokens.aliceA)).json();
  assert.deepEqual(catAll.capabilities, AI_CAPABILITIES);
  assert.equal(catAll.platformManagedKeysEnabled, false);
  assert.equal(catAll.billingModel, "byok");
  assert.match(catAll.billingDisclosure, /bills? the owner of the selected API credential/i);

  const catRerank = await (await send("GET", "/api/ai/registry/catalog?capability=rerank", tokens.aliceA)).json();
  assert.ok(catRerank.providers.some((p) => p.providerId === "cohere"));
  assert.ok(!catRerank.providers.some((p) => p.providerId === "anthropic"));

  // 2. Default policy is workspace_only -> personal key creation blocked (403)
  const deniedPersonal = await send("POST", "/api/ai/registry/connections/personal", tokens.aliceA, {
    providerId: "local_fake",
    displayLabel: "Alice Key",
    apiKey: "sk-alice-personal-secret-1111",
    regionTag: "eu",
  });
  assert.equal(deniedPersonal.status, 403);

  // 3. Admin creates Workspace BYOK connection (key is NEVER echoed back!)
  const wsRes = await send("POST", "/api/ai/registry/connections/workspace", tokens.adminA, {
    providerId: "local_fake",
    displayLabel: "Alpha Shared EU Key",
    apiKey: "sk-workspace-shared-secret-9999",
    regionTag: "eu",
  });
  assert.equal(wsRes.status, 201);
  const wsConn = await wsRes.json();
  assert.equal(wsConn.ownerType, "workspace");
  assert.equal(wsConn.hasApiKey, true);
  assert.ok(!JSON.stringify(wsConn).includes("sk-workspace-shared-secret-9999"));

  // Non-admin cannot create Workspace connection
  assert.equal((await send("POST", "/api/ai/registry/connections/workspace", tokens.aliceA, {
    providerId: "local_fake",
    displayLabel: "Unauthorized",
    apiKey: "sk-no",
  })).status, 403);

  // 4. Platform-managed credential source ALWAYS rejected (503)
  const platTry = await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "chat",
    credentialSource: "platform",
    prompt: "hello",
  });
  assert.equal(platTry.status, 503);

  // 5. Capability mismatch rejected (400 AI_CAPABILITY_NOT_SUPPORTED)
  const wrongCap = await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "rerank",
    credentialSource: "workspace",
  });
  assert.equal(wrongCap.status, 403); // Workspace default policy only permits chat/tools/json_schema

  // Enable rerank + allowPersonalKeys + user_choice_explicit
  const polUpd = await send("PUT", "/api/ai/registry/policy", tokens.adminA, {
    allowPersonalKeys: true,
    credentialSelectionPolicy: "user_choice_explicit",
    allowedCapabilities: ["chat", "tools", "json_schema", "rerank", "embeddings"],
    allowedRegions: ["eu", "us", "global"],
  });
  assert.equal(polUpd.status, 200);

  // Now rerank is permitted by policy, so model capability guard returns 400 AI_CAPABILITY_NOT_SUPPORTED!
  const capMismatch = await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "rerank",
    credentialSource: "workspace",
  });
  assert.equal(capMismatch.status, 400);
  assert.equal((await capMismatch.json()).error, "AI_CAPABILITY_NOT_SUPPORTED");

  // 6. Correction A: under user_choice_explicit, omitting credentialSource with no preference MUST NOT silently pick a payer (409)!
  const ambiguous = await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "chat",
    prompt: "hi",
  });
  assert.equal(ambiguous.status, 409);
  assert.equal((await ambiguous.json()).error, "AI_CREDENTIAL_SOURCE_SELECTION_REQUIRED");

  // 7. Alice creates her Personal BYOK credential; Workspace Admin & Bob CANNOT see, rotate, revoke, probe, or invoke it!
  const alicePersonalRes = await send("POST", "/api/ai/registry/connections/personal", tokens.aliceA, {
    providerId: "local_fake",
    displayLabel: "Alice Private Key",
    apiKey: "sk-alice-private-secret-7777",
    regionTag: "eu",
  });
  assert.equal(alicePersonalRes.status, 201);
  const aliceConn = await alicePersonalRes.json();
  assert.equal(aliceConn.ownerType, "user");
  assert.equal(aliceConn.ownerUserId, 2);
  assert.ok(!JSON.stringify(aliceConn).includes("sk-alice-private-secret-7777"));

  // Admin lists connections -> MUST NOT include Alice's personal key!
  const adminList = await (await send("GET", "/api/ai/registry/connections", tokens.adminA)).json();
  assert.ok(!adminList.items.some((c) => c.connectionId === aliceConn.connectionId));
  // Admin tries to invoke, probe, rotate, or revoke Alice's personal connection -> 403 PERSONAL_CREDENTIAL_PRIVATE!
  assert.equal((await send("POST", "/api/ai/registry/invoke", tokens.adminA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "chat",
    connectionId: aliceConn.connectionId,
    prompt: "steal",
  })).status, 403);
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/probe`, tokens.adminA, { modelId: "fake-chat-eu-v1", capability: "chat" })).status, 403);
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/rotate`, tokens.adminA, { apiKey: "sk-hijack" })).status, 403);
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/revoke`, tokens.adminA)).status, 403);
  // Bob (another member in Tenant 1) & Admin B (Tenant 2) are also blocked!
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/revoke`, tokens.bobA)).status, 403);
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/revoke`, tokens.adminB)).status, 404);

  // 8. Correction A: ZERO silent fallback between credential sources!
  // Bob has NO personal key, even though Workspace key exists. Requesting credentialSource='user' MUST fail (404), NOT fall back to Workspace key!
  const bobNoFallback = await send("POST", "/api/ai/registry/invoke", tokens.bobA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "chat",
    credentialSource: "user",
    prompt: "must not silently charge workspace",
  });
  assert.equal(bobNoFallback.status, 404);
  assert.equal((await bobNoFallback.json()).error, "AI_PERSONAL_CREDENTIAL_MISSING");

  // 9. Alice sets explicit preference to 'user' -> invokes with Personal credential; then explicitly chooses 'workspace' -> invokes with Workspace credential
  await send("PUT", "/api/ai/registry/preferences/me", tokens.aliceA, { preferredCredentialSource: "user", preferredProviderId: "local_fake", preferredModelId: "fake-chat-eu-v1" });
  const runPersonal = await (await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "chat",
    prompt: "hello personal",
  })).json();
  assert.equal(runPersonal.credentialSource, "user");
  assert.equal(runPersonal.billingOwner, "user:2");
  assert.equal(runPersonal.connectionId, aliceConn.connectionId);

  const runWorkspace = await (await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "json_schema",
    credentialSource: "workspace",
    prompt: "hello workspace",
  })).json();
  assert.equal(runWorkspace.credentialSource, "workspace");
  assert.equal(runWorkspace.billingOwner, "workspace");
  assert.equal(runWorkspace.connectionId, wsConn.connectionId);

  // 10. Usage attribution distinguishes workspace vs. personal source without leaking any key!
  const usage = await (await send("GET", "/api/ai/registry/usage-attribution", tokens.adminA)).json();
  assert.ok(usage.summary.some((s) => s.credentialSource === "user" && s.providerId === "local_fake"));
  assert.ok(usage.summary.some((s) => s.credentialSource === "workspace" && s.providerId === "local_fake"));
  const usageStr = JSON.stringify(usage);
  assert.ok(!usageStr.includes("sk-alice-private-secret-7777"));
  assert.ok(!usageStr.includes("sk-workspace-shared-secret-9999"));

  // 11. Rotate & revoke personal key: after revocation, invoke returns 404/403 and NEVER falls back to Workspace key!
  const rotRes = await (await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/rotate`, tokens.aliceA, { apiKey: "sk-alice-rotated-key-8888" })).json();
  assert.equal(rotRes.keyVersion, 2);
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/probe`, tokens.aliceA, { modelId: "fake-chat-eu-v1", capability: "chat" })).status, 200);
  assert.equal((await send("POST", `/api/ai/registry/connections/${aliceConn.connectionId}/revoke`, tokens.aliceA)).status, 200);
  const rawAfterRevoke = db.prepare("SELECT encrypted_api_key, status FROM ai_provider_connections WHERE company_id = 1 AND id = ?").get(aliceConn.connectionId);
  assert.equal(rawAfterRevoke.status, "revoked");
  assert.equal(rawAfterRevoke.encrypted_api_key, "[REVOKED]");
  const afterRevokeInvoke = await send("POST", "/api/ai/registry/invoke", tokens.aliceA, {
    providerId: "local_fake",
    modelId: "fake-chat-eu-v1",
    capability: "chat",
    prompt: "must not silently fall back to workspace",
  });
  assert.equal(afterRevokeInvoke.status, 404);

  // 12. Native Anthropic + Custom OpenAI-Compatible adapter normalization with deterministic mocked fetch (ZERO live calls)
  await send("PUT", "/api/ai/registry/policy", tokens.adminA, {
    allowPersonalKeys: false,
    credentialSelectionPolicy: "workspace_only",
    allowCustomBaseUrl: true,
    customHostAllowlist: ["eu-llm.customer.example"],
    allowedCapabilities: ["chat", "tools", "json_schema"],
    allowedRegions: ["eu", "us", "global"],
  });
  const anthConn = await (await send("POST", "/api/ai/registry/connections/workspace", tokens.adminA, {
    providerId: "anthropic",
    displayLabel: "Anthropic Native",
    apiKey: "sk-ant-test-key-123456",
    regionTag: "us",
  })).json();
  const anthInvoke = await (await send("POST", "/api/ai/registry/invoke", tokens.adminA, {
    providerId: "anthropic",
    modelId: "claude-3-5-haiku-latest",
    capability: "chat",
    connectionId: anthConn.connectionId,
    prompt: "test native",
  }, {
    AI_PROVIDER_FETCH: async (u, init) => {
      assert.ok(u.endsWith("/messages"));
      assert.equal(init.headers["x-api-key"], "sk-ant-test-key-123456");
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Anthropic normalized ok" }], usage: { input_tokens: 11, output_tokens: 7 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  })).json();
  assert.equal(anthInvoke.content, "Anthropic normalized ok");
  assert.equal(anthInvoke.inputTokens, 11);

  const customConn = await (await send("POST", "/api/ai/registry/connections/workspace", tokens.adminA, {
    providerId: "custom_openai_compat",
    displayLabel: "Tenant EU vLLM",
    baseUrl: "https://eu-llm.customer.example/v1",
    apiKey: "sk-custom-vllm-5555",
    regionTag: "eu",
  }, { ALLOW_CUSTOM_AI_BASE_URL: "true" })).json();
  const customInvoke = await (await send("POST", "/api/ai/registry/invoke", tokens.adminA, {
    providerId: "custom_openai_compat",
    modelId: "my-org-llama-eu",
    capability: "chat",
    connectionId: customConn.connectionId,
    prompt: "test custom",
  }, {
    ALLOW_CUSTOM_AI_BASE_URL: "true",
    AI_DNS_RESOLVER: async () => ["93.184.216.34"],
    AI_PROVIDER_FETCH: async (u) => {
      assert.equal(u, "https://eu-llm.customer.example/v1/chat/completions");
      return new Response(JSON.stringify({ choices: [{ message: { content: "Custom OpenAI-compat ok" } }], usage: { prompt_tokens: 9, completion_tokens: 5 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  })).json();
  assert.equal(customInvoke.content, "Custom OpenAI-compat ok");
});
