// The real AbuseLimiterDO class on SQLite, shared by two gateway instances.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createR42Gateway } from "../src/router.mjs";
import { AbuseLimiterDO } from "../src/core/abuse_limiter_do.mjs";

function namespace() {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (q, ...p) => { if (!p.length && !/^\s*select/i.test(q)) { db.exec(q); return []; } return db.prepare(q).all(...p); } };
  const obj = new AbuseLimiterDO({ storage: { sql }, blockConcurrencyWhile: (f) => f() }, {});
  return { idFromName: (n) => n, get: () => ({ fetch: (u, i) => obj.fetch(new Request(u, i)) }) };
}

test("the contact form limit holds across instances", async () => {
  const env = { ABUSE_LIMITER_DO: namespace(), TURNSTILE_MODE: "disabled" };
  const gateways = [createR42Gateway(), createR42Gateway()];
  const statuses = [];
  for (let i = 0; i < 8; i++) {
    const res = await gateways[i % 2].fetch(new Request("https://x.test/api/public/contact", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "a@b.co", message: "hi" }) }), env);
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [202, 202, 202, 202, 202, 202, 429, 429]);
});
