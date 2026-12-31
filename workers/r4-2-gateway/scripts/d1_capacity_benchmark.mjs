#!/usr/bin/env node
/**
 * Empirical 200-Tenant Local SQLite/D1 Capacity & Contention Benchmark (Phase 4).
 *
 * Strictly local Node.js + node:sqlite (NOT live Cloudflare D1 edge latency).
 * Measures Option A (single optimized D1 schema 0001-0027) across 200 tenants to ground
 * Option A vs Option B (horizontal D1 sharding) vs Option C (PostgreSQL via Hyperdrive)
 * in real measured query timings.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalD1Harness } from "../tests/helpers/local_d1_harness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 1000) / 1000;
}

function run() {
  const harness = new LocalD1Harness({ autoMigrate: true });
  const db = harness.rawDb;
  const ts = "2026-12-31T00:00:00.000Z";
  const tenants = 200;
  const usersPerTenant = 5;
  const tasksPerTenant = 25;

  const tSeed0 = performance.now();
  db.exec("BEGIN");
  const insCo = db.prepare("INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES (?, ?, ?, 'Active', ?, ?)");
  const insUsr = db.prepare("INSERT INTO users (company_id, id, email, display_name, role, role_code, is_active, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 'x', ?, ?)");
  const insProj = db.prepare("INSERT INTO projects (company_id, id, name, status, manager_id, version, created_at, updated_at) VALUES (?, ?, ?, 'Active', 1, 1, ?, ?)");
  const insTask = db.prepare("INSERT INTO tasks (company_id, id, project_id, title, status, priority, assignee_user_id, version, created_at, updated_at) VALUES (?, ?, 1, ?, 'Open', 'Medium', ?, 1, ?, ?)");
  for (let c = 1; c <= tenants; c++) {
    insCo.run(c, `Tenant ${c}`, `tenant-${c}`, ts, ts);
    for (let u = 1; u <= usersPerTenant; u++) {
      insUsr.run(c, u, `u${u}@t${c}.test`, `User ${u}`, u === 1 ? "Admin" : "Member", u === 1 ? 5 : 0, ts, ts);
    }
    insProj.run(c, 1, `Proj ${c}`, ts, ts);
    for (let k = 1; k <= tasksPerTenant; k++) {
      insTask.run(c, k, `Task ${c}-${k}`, ((k - 1) % usersPerTenant) + 1, ts, ts);
    }
  }
  db.exec("COMMIT");
  db.exec("ANALYZE");
  const seedMs = Math.round(performance.now() - tSeed0);

  // Measure 2,000 indexed tenant reads across all 200 tenants
  const readStmt = db.prepare(
    "SELECT id, project_id, title, status, priority, assignee_user_id FROM tasks WHERE company_id = ? AND project_id = 1 AND status = 'Open' ORDER BY id DESC LIMIT 20",
  );
  const readDurs = [];
  const tR0 = performance.now();
  for (let i = 0; i < 2000; i++) {
    const cid = (i % tenants) + 1;
    const s = performance.now();
    readStmt.all(cid);
    readDurs.push(performance.now() - s);
  }
  const readTotalMs = performance.now() - tR0;
  readDurs.sort((a, b) => a - b);

  // Measure 1,000 serialized writes across 200 tenants (single-writer contention model)
  const writeStmt = db.prepare(
    "INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, correlation_id, metadata_json, created_at) VALUES (?, 1, 'BENCH_WRITE', 'Task', ?, 'bench', '{}', ?)",
  );
  const writeDurs = [];
  const tW0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    const cid = (i % tenants) + 1;
    const s = performance.now();
    writeStmt.run(cid, String(i), ts);
    writeDurs.push(performance.now() - s);
  }
  const writeTotalMs = performance.now() - tW0;
  writeDurs.sort((a, b) => a - b);

  // Compare DB file footprint
  const pageCount = db.prepare("PRAGMA page_count").get().page_count;
  const pageSize = db.prepare("PRAGMA page_size").get().page_size;
  const dbBytes = pageCount * pageSize;

  // Verify EXPLAIN QUERY PLAN uses index
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT id, title FROM tasks WHERE company_id = 42 AND project_id = 1 AND status = 'Open' ORDER BY id DESC LIMIT 20").all();
  harness.close();

  const report = {
    mode: "LOCAL_NODE_SQLITE_NOT_CLOUDFLARE_EDGE",
    generatedAt: new Date().toISOString(),
    dataset: { tenants, usersPerTenant, tasksPerTenant, totalUsers: tenants * usersPerTenant, totalTasks: tenants * tasksPerTenant, dbBytes, seedMs },
    reads: { ops: 2000, totalMs: Math.round(readTotalMs * 100) / 100, qps: Math.round((2000 / (readTotalMs / 1000)) * 10) / 10, p50Ms: pct(readDurs, 50), p95Ms: pct(readDurs, 95), p99Ms: pct(readDurs, 99) },
    writes: { ops: 1000, totalMs: Math.round(writeTotalMs * 100) / 100, qps: Math.round((1000 / (writeTotalMs / 1000)) * 10) / 10, p50Ms: pct(writeDurs, 50), p95Ms: pct(writeDurs, 95), p99Ms: pct(writeDurs, 99) },
    queryPlan: plan.map((r) => r.detail),
    cloudflareFreeBudgetMath: {
      freeDailyRequestsCap: 100000,
      requestsPerCompanyPerDayAt200: 500,
      requestsPerUserPerDayAt1000Users: 100,
      freeDailyD1WritesCap: 100000,
      freeDailyD1ReadsCap: 5000000,
      projectedDbBytesAt2000Tenants: dbBytes * 10,
      d1FreeTotalBytesCap: 5 * 1024 * 1024 * 1024,
      workersFreeExceededBy: ["PBKDF2-100k CPU (15-22ms vs 10ms cap)", "200 companies x 5 users x 300 req/day = 300,000 req/day (> 100k Free cap)"],
    },
  };

  const outDir = path.join(REPO_ROOT, "artifacts/perf-tmp");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "d1-benchmark.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(report, null, 2));
}

run();
