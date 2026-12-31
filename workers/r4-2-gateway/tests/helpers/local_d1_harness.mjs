// Self-contained local SQLite D1-compatible test harness for r4-2-gateway tests.
// Eliminates brittle cross-worker imports for new test suites while matching Cloudflare D1
// `.prepare().bind().first()/all()/run()` and atomic `.batch()` semantics.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../..");

export const MIGRATION_DIRS = Object.freeze([
  path.join(REPO_ROOT, "workers/api/migrations"),
  path.join(REPO_ROOT, "workers/r4-2-gateway/migrations"),
]);

export function listAllMigrationFiles() {
  const files = [];
  for (const dir of MIGRATION_DIRS) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      files.push({ dir, name, fullPath: path.join(dir, name) });
    }
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

export function applyAllMigrations(sqliteDb, { maxPrefix = null } = {}) {
  for (const entry of listAllMigrationFiles()) {
    if (maxPrefix && entry.name.slice(0, 4) > maxPrefix) continue;
    sqliteDb.exec(readFileSync(entry.fullPath, "utf8"));
  }
}

class LocalD1Statement {
  constructor(rawDb, sql, args = []) {
    this.rawDb = rawDb;
    this.sql = sql;
    this.args = args;
  }

  bind(...args) {
    return new LocalD1Statement(this.rawDb, this.sql, args);
  }

  _execute(mode) {
    const stmt = this.rawDb.prepare(this.sql);
    if (mode === "first") return stmt.get(...this.args) ?? null;
    if (mode === "all") return { success: true, results: stmt.all(...this.args), meta: { changes: 0 } };
    const info = stmt.run(...this.args);
    return {
      success: true,
      results: [],
      meta: {
        changes: Number(info.changes || 0),
        last_row_id: Number(info.lastInsertRowid || 0),
      },
    };
  }

  async first(colName = null) {
    const row = this._execute("first");
    if (colName && row) return row[colName] ?? null;
    return row;
  }

  async all() {
    return this._execute("all");
  }

  async run() {
    return this._execute("run");
  }
}

export class LocalD1Harness {
  constructor({ filename = ":memory:", autoMigrate = true, maxPrefix = null } = {}) {
    this.rawDb = new DatabaseSync(filename);
    this.rawDb.exec("PRAGMA foreign_keys = ON;");
    this.rawDb.exec("PRAGMA journal_mode = WAL;");
    this.rawDb.exec("PRAGMA busy_timeout = 5000;");
    if (autoMigrate) {
      applyAllMigrations(this.rawDb, { maxPrefix });
    }
  }

  prepare(sql) {
    return new LocalD1Statement(this.rawDb, sql);
  }

  async exec(sql) {
    this.rawDb.exec(sql);
    return { count: 1, duration: 0 };
  }

  async batch(statements) {
    this.rawDb.exec("BEGIN IMMEDIATE");
    const out = [];
    try {
      for (const s of statements) {
        out.push(s._execute(/^\s*SELECT\b/i.test(s.sql) ? "all" : "run"));
      }
      this.rawDb.exec("COMMIT");
      return out;
    } catch (err) {
      try { this.rawDb.exec("ROLLBACK"); } catch { /* ignore */ }
      throw err;
    }
  }

  close() {
    this.rawDb.close();
  }
}
