import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, constantTimeEqualBytes, MAX_PASSWORD_LENGTH } from "../src/core/password_policy.mjs";
import { computeBcryptHash } from "../../es2-feasibility/src/bcrypt_pure.mjs";

test("CF-05 Password Policy: unique salts, verify, reject, legacy BCrypt, parameter upgrade, corrupt hashes, long & Unicode inputs, constant-time, concurrency", async () => {
  // 1-2. New password hashing & random unique salts
  const h1 = await hashPassword("ValidPassword#2026!");
  const h2 = await hashPassword("ValidPassword#2026!");
  assert.notEqual(h1.hash, h2.hash, "Random unique salts required");
  assert.ok(h1.hash.startsWith("pbkdf2_sha256$100000$"));

  // 3-4. Correct verification & incorrect rejection
  assert.deepEqual(await verifyPassword("ValidPassword#2026!", h1.hash), { valid: true, needsRehash: false });
  assert.deepEqual(await verifyPassword("WrongPassword#2026!", h1.hash), { valid: false, needsRehash: false });

  // 5-6. Legacy BCrypt verification & progressive rehash flag
  const bcHash = computeBcryptHash("LegacySecret#2026!", "$2b$04$abcdefghijklmnopqrstuu");
  assert.deepEqual(await verifyPassword("LegacySecret#2026!", bcHash), { valid: true, needsRehash: true });
  assert.deepEqual(await verifyPassword("WrongLegacy#2026!", bcHash), { valid: false, needsRehash: false });

  // 7. Parameter version upgrade detection
  assert.deepEqual(await verifyPassword("ValidPassword#2026!", h1.hash, { targetIterations: 200000 }), { valid: true, needsRehash: true });

  // 8. Corrupted hash parsing never throws; returns valid:false
  for (const bad of ["", "plain", "pbkdf2_sha256$1000$a$b", "pbkdf2_sha256$100000$!!!notb64!!!$abc", "$2b$11$corrupted", null, undefined]) {
    assert.deepEqual(await verifyPassword("ValidPassword#2026!", bad), { valid: false, needsRehash: false });
  }

  // 9. Very long input handling (DoS guard > 1024 chars rejected safely)
  const tooLong = "A".repeat(MAX_PASSWORD_LENGTH + 1);
  await assert.rejects(() => hashPassword(tooLong), /1024/);
  assert.deepEqual(await verifyPassword(tooLong, h1.hash), { valid: false, needsRehash: false });

  // 10. Unicode password behavior (NFC equivalence + Arabic/emoji)
  const arPass = "كلمة-مرور-قوية-🔐-2026!";
  const arHash = await hashPassword(arPass);
  assert.equal((await verifyPassword(arPass, arHash.hash)).valid, true);
  // NFD vs NFC equivalence
  const nfc = "caf\u00e9Password#2026!";
  const nfd = "cafe\u0301Password#2026!";
  const uHash = await hashPassword(nfc);
  assert.equal((await verifyPassword(nfd, uHash.hash)).valid, true);

  // 11. Constant-time byte comparison
  const a = new Uint8Array([1, 2, 3, 4]);
  const b = new Uint8Array([1, 2, 3, 4]);
  const c = new Uint8Array([1, 2, 3, 5]);
  assert.equal(constantTimeEqualBytes(a, b), true);
  assert.equal(constantTimeEqualBytes(a, c), false);
  assert.equal(constantTimeEqualBytes(a, new Uint8Array([1, 2, 3])), false);

  // 12. Concurrent password verification stability
  const concurrent = await Promise.all(
    Array.from({ length: 6 }, (_, i) => verifyPassword(i % 2 === 0 ? "ValidPassword#2026!" : "Bad#2026!", h1.hash)),
  );
  assert.deepEqual(concurrent.map((r) => r.valid), [true, false, true, false, true, false]);
});
