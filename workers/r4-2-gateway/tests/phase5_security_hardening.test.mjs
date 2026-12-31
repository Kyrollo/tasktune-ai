// Phase 5 — Enterprise Security Hardening Tests (Log Redaction, Env Entropy, No-Store Headers, Readiness)
import assert from "node:assert/strict";
import test from "node:test";
import { emitStructuredLog, redactSensitiveData, DEFAULT_SECURITY_HEADERS } from "../src/core/observability.mjs";
import { validateEnvBindings } from "../src/core/env.mjs";
import { createR42Gateway } from "../src/router.mjs";
import { LocalD1Harness } from "./helpers/local_d1_harness.mjs";

test("Phase 5: Structured log redaction strips Paddle, Resend, Cloudflare, BYOK, JWT, and MFA secrets", () => {
  const sample = {
    "paddle-signature": "ts=1;h1=abcdef",
    "cf-access-jwt-assertion": "eyJhbGciOiJSUzI1NiJ9.payload12345.sig123",
    resend_api_key: "re_1234567890abcdef",
    recoveryCode: "ABCD-EFGH",
    message: "leaked pdl_sdbx_apikey_123456789 re_ABCDEF1234567890 sk-ant-abcdef1234567890 WXYZ-1234 Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghij.klmnop",
  };
  const redacted = redactSensitiveData(sample);
  assert.equal(redacted["paddle-signature"], "[REDACTED]");
  assert.equal(redacted["cf-access-jwt-assertion"], "[REDACTED]");
  assert.equal(redacted.resend_api_key, "[REDACTED]");
  assert.equal(redacted.recoveryCode, "[REDACTED]");
  assert.doesNotMatch(redacted.message, /pdl_sdbx_apikey_|re_ABCDEF|sk-ant-|WXYZ-1234|eyJhbGci/);

  let captured = "";
  emitStructuredLog({ level: "error", path: "/api/billing/webhooks/paddle", status: 401, message: "pdl_ntfset_secretvalue999" }, (line) => { captured = line; });
  assert.doesNotMatch(captured, /pdl_ntfset_secretvalue999/);
  assert.equal(DEFAULT_SECURITY_HEADERS["cache-control"], "no-store");
});

test("Phase 5: validateEnvBindings flags placeholder secrets and short encryption keys in staging/prod", () => {
  const bad = validateEnvBindings({
    ENVIRONMENT: "production",
    JWT_SECRET: "please-replace-with-real-secret-value-12345",
    BYOK_MASTER_KEY: "short",
    MFA_ENC_KEY: "short",
  });
  assert.ok(bad.issues.length >= 3, `Expected >= 3 issues, got ${JSON.stringify(bad.issues)}`);
  const good = validateEnvBindings({
    ENVIRONMENT: "production",
    JWT_SECRET: "a8f5e2c91b4d70e3f6a9b2c5d8e1f4a7b0c3d6e9f2a5",
    BYOK_MASTER_KEY: "b9e6d3f02c5a81b4e7d0a3f6c9b2e5a8d1f4c7b0e3a6",
    MFA_ENC_KEY: "c0d7e4a13f6b92c5d8e1b4a7f0c3d6e9b2a5f8c1d4e7",
    HMAC_KEYRING_JSON: JSON.stringify({ k2: "d1e8f5b24a7c03d6e9f2c5b8a1d4e7f0c3b6a9d2e5f8" }),
  });
  assert.equal(good.issues.length, 0);
});

test("Phase 5: /api/health/ready, /api/auth/policy-status & security headers reflect live runtime accurately", async () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    const gw = createR42Gateway();
    const env = {
      DB: harness,
      ENVIRONMENT: "local",
      ENABLE_PERSISTENT_AUTH: "true",
      JWT_SECRET: "a8f5e2c91b4d70e3f6a9b2c5d8e1f4a7b0c3d6e9f2a5",
    };
    const r = await gw.fetch(new Request("https://gw/api/health/ready"), env);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    const rJson = await r.json();
    assert.equal(rJson.status, "ready");
    assert.equal(rJson.persistentAuthEnabled, true);
    assert.equal(rJson.passwordPolicy, "PBKDF2-SHA256-100000");

    const p = await gw.fetch(new Request("https://gw/api/auth/policy-status"), env);
    assert.equal(p.status, 200);
    const pJson = await p.json();
    assert.equal(pJson.productionLoginEnabled, true);
    assert.equal(pJson.mfa, "TOTP-RFC6238-AES256GCM");
  } finally {
    harness.close();
  }
});
