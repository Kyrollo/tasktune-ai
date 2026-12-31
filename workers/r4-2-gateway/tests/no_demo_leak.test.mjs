// Phase 2 — Automated Demo Removal & Production Fail-Closed Guards
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalD1Harness } from "./helpers/local_d1_harness.mjs";
import { assertSafeEnvironmentConfig } from "../src/core/env.mjs";
import { resolveBillingProvider, getBillingAdapter } from "../src/modules/billing/adapters.mjs";
import { resolveEmailProviderMode, resolveScannerMode } from "../src/core/vendor_adapters.mjs";
import { resolveTurnstileMode } from "../src/core/turnstile.mjs";
import { createR42Gateway } from "../src/router.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function collectFiles(dir, exts) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["test", "tests", "e2e", "node_modules", "__pycache__"].includes(entry.name)) continue;
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test("Phase 2: staging and production reject all demo/sandbox/fake provider configurations", async () => {
  for (const envName of ["staging", "production"]) {
    assert.throws(() => assertSafeEnvironmentConfig({ ENVIRONMENT: envName, BILLING_PROVIDER: "sandbox" }), /UNSAFE_ENVIRONMENT_CONFIG|sandbox/i);
    assert.throws(() => assertSafeEnvironmentConfig({ ENVIRONMENT: envName, BILLING_PROVIDER: "stripe_test" }), /stripe_test/i);
    assert.throws(() => assertSafeEnvironmentConfig({ ENVIRONMENT: envName, ALLOW_SANDBOX_CHECKOUT: "true" }), /ALLOW_SANDBOX_CHECKOUT/i);
    assert.throws(() => assertSafeEnvironmentConfig({ ENVIRONMENT: envName, EMAIL_PROVIDER: "local_fake" }), /local_fake/i);
    assert.throws(() => assertSafeEnvironmentConfig({ ENVIRONMENT: envName, MALWARE_SCANNER_PROVIDER: "local_eicar" }), /local_eicar/i);
    assert.throws(() => assertSafeEnvironmentConfig({ ENVIRONMENT: envName, STORAGE_ADAPTER: "in_memory" }), /in_memory/i);

    assert.throws(() => resolveBillingProvider({ ENVIRONMENT: envName, BILLING_PROVIDER: "sandbox", ALLOW_SANDBOX_CHECKOUT: "true" }));
    assert.throws(() => resolveBillingProvider({ ENVIRONMENT: envName, BILLING_PROVIDER: "stripe_test" }));
    assert.throws(() => getBillingAdapter("sandbox", { ENVIRONMENT: envName, ALLOW_SANDBOX_CHECKOUT: "true" }));
    assert.throws(() => getBillingAdapter("stripe_test", { ENVIRONMENT: envName }));
    assert.throws(() => resolveEmailProviderMode({ ENVIRONMENT: envName, EMAIL_PROVIDER: "local_fake" }));
    assert.throws(() => resolveScannerMode({ ENVIRONMENT: envName, MALWARE_SCANNER_PROVIDER: "local_eicar" }));

    assert.equal(resolveTurnstileMode({ ENVIRONMENT: envName, TURNSTILE_MODE: "disabled" }), "enforce");
    assert.equal(resolveTurnstileMode({ ENVIRONMENT: envName, TURNSTILE_MODE: "local_test" }), "enforce");

    // Router returns 503 UNSAFE_ENVIRONMENT_CONFIG when unsafe flags leak into staging/production
    const gw = createR42Gateway();
    const res = await gw.fetch(
      new Request("https://example.invalid/api/projects"),
      { ENVIRONMENT: envName, BILLING_PROVIDER: "sandbox", JWT_SECRET: "x".repeat(40) },
    );
    assert.equal(res.status, 503);
    const json = await res.json();
    assert.equal(json.error, "UNSAFE_ENVIRONMENT_CONFIG");
  }
});

test("Phase 2: fresh D1 migration chain seeds ZERO demo companies, users, identities, admins, or invoices", () => {
  const harness = new LocalD1Harness({ autoMigrate: true });
  try {
    for (const tbl of ["companies", "users", "identities", "platform_admins", "billing_invoices", "tenant_subscriptions"]) {
      const row = harness.rawDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get();
      assert.equal(Number(row.c), 0, `Fresh migration must not seed demo rows in ${tbl}`);
    }
  } finally {
    harness.close();
  }
});

test("Phase 2: frontend src and load scripts contain zero hardcoded demo credentials or demo login flows", () => {
  const forbidden = /Password123!|Admin@123|ceo@tasktune\.ai|demo@tasktune|DemoLogin|Quick Login|Try Demo|TaskTune Demo Corp/i;
  const frontendFiles = collectFiles(path.join(REPO_ROOT, "tasktune-frontend/src"), [".js", ".jsx", ".ts", ".tsx"]);
  const loadFiles = collectFiles(path.join(REPO_ROOT, "load"), [".js", ".mjs"]);
  for (const file of [...frontendFiles, ...loadFiles]) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, forbidden, `Forbidden demo artifact found in ${path.relative(REPO_ROOT, file)}`);
  }
  assert.equal(existsSync(path.join(REPO_ROOT, "tasktune-agents/agent2_task_guidance/demo.py")), false);
  assert.equal(existsSync(path.join(REPO_ROOT, "tasktune-agents/agent3_progress_tracking/demo.py")), false);
});
