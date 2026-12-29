// R4-2 Foundation: Environment & secret binding validation (fail-closed)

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
  return {
    hasD1: Boolean(env.DB),
    hasJwtSecret,
    hasHmacKeyring: Boolean(keyring),
    keyring,
    activeKeyId: typeof env.HMAC_ACTIVE_KEY_ID === "string" ? env.HMAC_ACTIVE_KEY_ID : "k2",
    issues,
  };
}
