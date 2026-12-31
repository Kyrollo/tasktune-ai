#!/usr/bin/env node
// Read-only audit of multi-company identity links and orphaned memberships.
// Usage: node scripts/audit_identity_links.mjs <path-to-sqlite.db> [--json]
import { DatabaseSync } from "node:sqlite";
import path from "node:path";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const dbPath = args.find((a) => !a.startsWith("--"));

if (!dbPath) {
  console.error("Usage: node scripts/audit_identity_links.mjs <path-to-sqlite.db> [--json]");
  process.exit(2);
}

const resolved = path.resolve(dbPath);
const db = new DatabaseSync(resolved, { readOnly: true });

try {
  const multiCompany = db
    .prepare(
      `SELECT m.identity_id, i.email, i.email_verified_at, COUNT(*) AS membership_count, GROUP_CONCAT(m.company_id) AS company_ids
       FROM tenant_memberships m
       JOIN identities i ON i.id = m.identity_id
       GROUP BY m.identity_id
       HAVING COUNT(*) > 1
       ORDER BY membership_count DESC, m.identity_id ASC`,
    )
    .all();

  const unverifiedMulti = multiCompany.filter((row) => !row.email_verified_at);

  const usersWithoutMembership = db
    .prepare(
      `SELECT u.company_id, u.id AS user_id, u.email, u.role, u.is_active
       FROM users u
       LEFT JOIN tenant_memberships m ON m.company_id = u.company_id AND m.user_id = u.id
       WHERE m.identity_id IS NULL
       ORDER BY u.company_id, u.id`,
    )
    .all();

  const duplicateUserEmails = db
    .prepare(
      `SELECT lower(email) AS normalized_email, COUNT(*) AS user_rows, GROUP_CONCAT(company_id) AS company_ids
       FROM users
       GROUP BY lower(email)
       HAVING COUNT(*) > 1
       ORDER BY user_rows DESC, normalized_email ASC`,
    )
    .all();

  const report = {
    database: resolved,
    mode: "read-only",
    auditedAt: new Date().toISOString(),
    summary: {
      multiCompanyIdentities: multiCompany.length,
      unverifiedMultiCompanyIdentities: unverifiedMulti.length,
      usersWithoutMembership: usersWithoutMembership.length,
      duplicateEmailsAcrossUsers: duplicateUserEmails.length,
    },
    multiCompanyIdentities: multiCompany,
    unverifiedMultiCompanyIdentities: unverifiedMulti,
    usersWithoutMembership,
    duplicateEmailsAcrossUsers: duplicateUserEmails,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Identity Link Audit (read-only): ${resolved}`);
    console.log(`  Multi-company identities:            ${report.summary.multiCompanyIdentities}`);
    console.log(`  Unverified multi-company identities: ${report.summary.unverifiedMultiCompanyIdentities}`);
    console.log(`  Users without tenant_memberships:    ${report.summary.usersWithoutMembership}`);
    console.log(`  Duplicate emails across users:       ${report.summary.duplicateEmailsAcrossUsers}`);
  }
} finally {
  db.close();
}
