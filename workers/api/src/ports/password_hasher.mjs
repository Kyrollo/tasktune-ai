// PasswordHasherPort — Abstraction keeping password hashing strategy decoupled
// until the owner approves the Password Hashing Technical Security Decision Report.
// NO irreversible password migration is performed here.

export class PasswordHasherPort {
  /**
   * @param {string} _plaintext
   * @returns {Promise<{ hash: string, algo: "bcrypt" | "pbkdf2" | "pbkdf2p1" }>}
   */
  async hash(_plaintext) {
    throw new Error("PasswordHasherPort.hash() must be implemented by an approved adapter.");
  }

  /**
   * @param {string} _plaintext
   * @param {string} _storedHash
   * @returns {Promise<{ valid: boolean, algo: string, upgradeCandidate: boolean }>}
   */
  async verify(_plaintext, _storedHash) {
    throw new Error("PasswordHasherPort.verify() must be implemented by an approved adapter.");
  }
}

/**
 * Interim read-only legacy verifier adapter: preserves existing .NET BCrypt ($2a$/$2b$/$2y$)
 * verification WITHOUT migrating hashes or weakening security parameters.
 */
export function createLegacyBcryptOnlyAdapter(verifyBcryptFn) {
  return {
    async hash() {
      throw new Error(
        "NEW_HASH_BLOCKED_PENDING_OWNER_DECISION: Approve Option A, C, or D in PASSWORD_HASHING_SECURITY_DECISION.md."
      );
    },
    async verify(plaintext, storedHash) {
      if (typeof storedHash !== "string" || !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(storedHash)) {
        return { valid: false, algo: "unknown", upgradeCandidate: false };
      }
      const valid = Boolean(verifyBcryptFn(plaintext, storedHash));
      return { valid, algo: "bcrypt", upgradeCandidate: false };
    },
  };
}
