// Revision 4 Correction B — Auth Password Hashing Benchmark Harness (Wall-Clock vs. Platform CPU Separation)
// CRITICAL HONESTY NOTICE:
//   - Local runs measure Node.js wall-clock (`performance.now()`) and local OS `process.cpuUsage()`,
//     which DO NOT equal Cloudflare Workers platform CPU accounting!
//   - Never claim Workers Free 10 ms CPU compatibility or incompatibility from local runs.
//   - Live Free-tier compatibility can ONLY be measured in Phase R10 under the exact deployed Workers Free runtime.
//   - Never weaken PBKDF2-100k or legacy BCrypt parameters (`ADR-004`).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword, verifyPassword } from "../src/core/password_policy.mjs";

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1));
  return Number(sortedNums[idx].toFixed(3));
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    minMs: sorted.length ? Number(sorted[0].toFixed(3)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(3)) : 0,
  };
}

function readLocalProcessCpuMs() {
  if (typeof process !== "undefined" && typeof process.cpuUsage === "function") {
    const u = process.cpuUsage();
    return (u.user + u.system) / 1000;
  }
  return null;
}

function readMemorySnapshot() {
  if (typeof process !== "undefined" && typeof process.memoryUsage === "function") {
    const m = process.memoryUsage();
    return {
      rssBytes: m.rss,
      heapTotalBytes: m.heapTotal,
      heapUsedBytes: m.heapUsed,
    };
  }
  return null;
}

export async function runLocalAuthBenchmark({ warmIterations = 5, concurrentBatch = 4 } = {}) {
  const samplePassword = "Benchmark-Strong-Password-#2026!";

  // 1. Cold-start hash + verify measured separately
  const coldHashCpu0 = readLocalProcessCpuMs();
  const coldHashT0 = performance.now();
  const coldHashed = await hashPassword(samplePassword);
  const coldHashWallMs = Number((performance.now() - coldHashT0).toFixed(3));
  const coldHashCpu1 = readLocalProcessCpuMs();
  const coldHashLocalCpuMs = coldHashCpu0 !== null && coldHashCpu1 !== null ? Number((coldHashCpu1 - coldHashCpu0).toFixed(3)) : null;

  const coldVerifyCpu0 = readLocalProcessCpuMs();
  const coldVerifyT0 = performance.now();
  const coldVerified = await verifyPassword(samplePassword, coldHashed.hash);
  const coldVerifyWallMs = Number((performance.now() - coldVerifyT0).toFixed(3));
  const coldVerifyCpu1 = readLocalProcessCpuMs();
  const coldVerifyLocalCpuMs = coldVerifyCpu0 !== null && coldVerifyCpu1 !== null ? Number((coldVerifyCpu1 - coldVerifyCpu0).toFixed(3)) : null;

  // 2. Warm sequential hash & verify distributions
  const warmHashWall = [];
  const warmHashLocalCpu = [];
  const warmVerifyWall = [];
  const warmVerifyLocalCpu = [];

  for (let i = 0; i < warmIterations; i += 1) {
    const hc0 = readLocalProcessCpuMs();
    const ht0 = performance.now();
    const h = await hashPassword(`${samplePassword}-${i}`);
    warmHashWall.push(performance.now() - ht0);
    const hc1 = readLocalProcessCpuMs();
    if (hc0 !== null && hc1 !== null) warmHashLocalCpu.push(hc1 - hc0);

    const vc0 = readLocalProcessCpuMs();
    const vt0 = performance.now();
    const v = await verifyPassword(`${samplePassword}-${i}`, h.hash);
    warmVerifyWall.push(performance.now() - vt0);
    const vc1 = readLocalProcessCpuMs();
    if (vc0 !== null && vc1 !== null) warmVerifyLocalCpu.push(vc1 - vc0);
    if (!v.valid) throw new Error("Benchmark password verification unexpectedly failed.");
  }

  // 3. Concurrent login burst simulation
  const burstCpu0 = readLocalProcessCpuMs();
  const burstT0 = performance.now();
  const burstResults = await Promise.all(
    Array.from({ length: concurrentBatch }, async () => {
      const t0 = performance.now();
      const res = await verifyPassword(samplePassword, coldHashed.hash);
      return { valid: res.valid, wallMs: performance.now() - t0 };
    }),
  );
  const burstTotalWallMs = Number((performance.now() - burstT0).toFixed(3));
  const burstCpu1 = readLocalProcessCpuMs();

  return {
    schemaVersion: "auth-cpu-benchmark-v1",
    evidenceClass: "Local",
    runtimeLabel: "LOCAL_NODE_INSTRUMENTATION_NOT_CLOUDFLARE_PLATFORM_CPU",
    disclaimer:
      "Local Node.js measurements validate benchmark instrumentation ONLY and MUST NOT be treated as Cloudflare Workers Free 10 ms CPU compatibility proof. Execute live in Phase R10.",
    algorithm: coldHashed.algo,
    measuredAt: new Date().toISOString(),
    coldStart: {
      hashWallClockMs: coldHashWallMs,
      hashLocalProcessCpuMs: coldHashLocalCpuMs,
      hashCloudflarePlatformCpuMs: null,
      verifyWallClockMs: coldVerifyWallMs,
      verifyLocalProcessCpuMs: coldVerifyLocalCpuMs,
      verifyCloudflarePlatformCpuMs: null,
      verifyValid: coldVerified.valid,
    },
    warm: {
      hashWallClock: summarize(warmHashWall),
      hashLocalProcessCpu: summarize(warmHashLocalCpu),
      hashCloudflarePlatformCpu: null,
      verifyWallClock: summarize(warmVerifyWall),
      verifyLocalProcessCpu: summarize(warmVerifyLocalCpu),
      verifyCloudflarePlatformCpu: null,
    },
    concurrentBurst: {
      concurrency: concurrentBatch,
      allValid: burstResults.every((r) => r.valid),
      totalWallClockMs: burstTotalWallMs,
      perRequestWallClock: summarize(burstResults.map((r) => r.wallMs)),
      totalLocalProcessCpuMs: burstCpu0 !== null && burstCpu1 !== null ? Number((burstCpu1 - burstCpu0).toFixed(3)) : null,
      cloudflarePlatformCpuDistribution: null,
      http1102Errors: null, // Populated ONLY during live Cloudflare Workers Free staging R10
    },
    memoryUsage: readMemorySnapshot(),
    freeTierCompatibilityConclusion: "UNMEASURED_PENDING_R10_LIVE_WORKERS_FREE_BENCHMARK",
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await runLocalAuthBenchmark();
  console.log(JSON.stringify(report, null, 2));
}
