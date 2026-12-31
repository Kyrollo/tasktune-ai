// R4-2 Foundation: Environment & secret binding validation (fail-closed)
import { GatewayError } from "./errors.mjs";

export function isDeployedEnv(env = {}) {
  const name = typeof env?.ENVIRONMENT === "string" ? env.ENVIRONMENT.trim().toLowerCase() : "";
  return name === "staging" || name === "production";
}

export function assertSafeEnvironmentConfig(env = {}) {
  if (!isDeployedEnv(env)) return;
  const envName = String(env.ENVIRONMENT).trim().toLowerCase();
  const billing = typeof env?.BILLING_PROVIDER === "string" ? env.BILLING_PROVIDER.trim().toLowerCase() : "";
  const email = typeof env?.EMAIL_PROVIDER === "string" ? env.EMAIL_PROVIDER.trim().toLowerCase() : "";
  const scanner = typeof env?.MALWARE_SCANNER_PROVIDER === "string" ? env.MALWARE_SCANNER_PROVIDER.trim().toLowerCase() : "";
  const storage = typeof env?.STORAGE_ADAPTER === "string" ? env.STORAGE_ADAPTER.trim().toLowerCase() : "";

  const violations = [];
  if (billing === "sandbox" || billing === "stripe_test") {
    violations.push(`BILLING_PROVIDER=${billing}`);
  }
  if (String(env?.ALLOW_SANDBOX_CHECKOUT || "").trim().toLowerCase() === "true") {
    violations.push("ALLOW_SANDBOX_CHECKOUT=true");
  }
  if (email === "local_fake") {
    violations.push("EMAIL_PROVIDER=local_fake");
  }
  if (scanner === "local_eicar") {
    violations.push("MALWARE_SCANNER_PROVIDER=local_eicar");
  }
  if (storage === "in_memory") {
    violations.push("STORAGE_ADAPTER=in_memory");
  }
  if (violations.length > 0) {
    throw new GatewayError(
      503,
      "UNSAFE_ENVIRONMENT_CONFIG",
      `Unsafe test/demo configuration forbidden in ${envName}: ${violations.join(", ")}.`,
    );
  }
}

export function validateEnvBindings(env = {}) {
  const issues = [];
  const hasJwtSecret = typeof env.JWT_SECRET === "string" && env.JWT_SECRET.length >= 32;
  let keyring = null;
  if (typeof env.HMAC_KEYRING_JSON === "string" && env.HMAC_KEYRING_JSON.trim()) {
    try {
      const parsed = JSON.parse(env.HMAC_KEYRING_JSON);
      if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
        keyring = parsed;
      } else {
        issues.push("HMAC_KEYRING_JSON must be a non-empty JSON object.");
      }
    } catch {
      issues.push("HMAC_KEYRING_JSON is invalid JSON.");
    }
  }
  const hasByokKey = typeof env.BYOK_MASTER_KEY === "string" && env.BYOK_MASTER_KEY.trim().length >= 32;
  const hasMfaKey = typeof env.MFA_ENC_KEY === "string" && env.MFA_ENC_KEY.trim().length >= 32;
  if (isDeployedEnv(env)) {
    if (env.JWT_SECRET && /replace|changeme|example|placeholder|test-secret/i.test(String(env.JWT_SECRET))) {
      issues.push("JWT_SECRET contains an insecure placeholder pattern.");
    }
    if (env.BYOK_MASTER_KEY && !hasByokKey) {
      issues.push("BYOK_MASTER_KEY must be at least 32 characters.");
    }
    if (env.MFA_ENC_KEY && !hasMfaKey) {
      issues.push("MFA_ENC_KEY must be at least 32 characters.");
    }
  }
  return {
    hasD1: Boolean(env.DB),
    hasJwtSecret,
    hasHmacKeyring: Boolean(keyring),
    hasByokKey,
    hasMfaKey,
    keyring,
    activeKeyId: typeof env.HMAC_ACTIVE_KEY_ID === "string" ? env.HMAC_ACTIVE_KEY_ID : "k2",
    issues,
  };
}
