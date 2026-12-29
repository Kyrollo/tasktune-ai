// Isolated R4-1 Benchmark Worker entrypoint (Cloudflare Workers Free — $0.00/mo)
import { hashOptionC, hashOptionD, probePbkdf2Cap, verifyOptionA, verifyOptionC, verifyOptionD } from "./password_bench.mjs";
import { computeBcryptHash } from "../../es2-feasibility/src/bcrypt_pure.mjs";
import { runAgent1Ts } from "./agent1_ts.mjs";

// Precomputed synthetic fixtures (synthetic test password only — never real user hashes!)
const SYNTH_PW = "TaskTune-Synth-R4-1!2026";
const SYNTH_PEPPER = "r4-1-synthetic-pepper-not-a-prod-secret";
const SYNTH_BCRYPT_SALT = "$2a$11$abcdefghijklmnopqrstuu";
let cachedHashA = null;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

let cachedHashC = null;
let cachedHashD = null;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const t0 = performance.now();

    if (url.pathname === "/health") {
      return json({ status: "ok", worker: "tasktune-r4-1-bench", isolated: true });
    }

    if (url.pathname === "/bench/password/cap-check" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const iter = Number(body?.iterations || 100_001);
      return json(await probePbkdf2Cap(iter));
    }

    if (url.pathname === "/bench/password/a" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const pw = typeof body?.password === "string" ? body.password : SYNTH_PW;
      if (!cachedHashA) cachedHashA = computeBcryptHash(SYNTH_PW, SYNTH_BCRYPT_SALT);
      const hash = typeof body?.hash === "string" ? body.hash : cachedHashA;
      const tVerify = performance.now();
      const valid = verifyOptionA(pw, hash);
      return json({ option: "A_bcrypt_cost11", valid, verify_wall_ms: +(performance.now() - tVerify).toFixed(2) });
    }

    if (url.pathname === "/bench/password/c" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const pw = typeof body?.password === "string" ? body.password : SYNTH_PW;
      if (!cachedHashC) cachedHashC = await hashOptionC(SYNTH_PW, SYNTH_PEPPER);
      const hash = typeof body?.hash === "string" ? body.hash : cachedHashC;
      const tVerify = performance.now();
      const valid = await verifyOptionC(pw, SYNTH_PEPPER, hash);
      return json({ option: "C_pbkdf2_100k_peppered", valid, verify_wall_ms: +(performance.now() - tVerify).toFixed(2) });
    }

    if (url.pathname === "/bench/password/d" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const pw = typeof body?.password === "string" ? body.password : SYNTH_PW;
      if (!cachedHashD) cachedHashD = await hashOptionD(SYNTH_PW, SYNTH_PEPPER);
      const hash = typeof body?.hash === "string" ? body.hash : cachedHashD;
      const tVerify = performance.now();
      const valid = await verifyOptionD(pw, SYNTH_PEPPER, hash);
      return json({ option: "D_pbkdf2_6x100k_peppered", valid, verify_wall_ms: +(performance.now() - tVerify).toFixed(2) });
    }

    if (url.pathname === "/bench/agent1" && request.method === "POST") {
      try {
        const body = await request.json();
        const dryRun = body?.dryRun !== false;
        const out = await runAgent1Ts(body?.request ?? body, { dryRun });
        return json({ ...out, wall_ms: +(performance.now() - t0).toFixed(2) });
      } catch (err) {
        return json({ ok: false, error: err?.message || String(err) }, 400);
      }
    }

    return json({ error: "NOT_FOUND", path: url.pathname }, 404);
  },
};
