#!/usr/bin/env python3
"""Static D1 tenant-isolation & SQL-hygiene lint for Cloudflare D1 API Workers.

Enforces:
1. Raw `env.DB.prepare` / `.db.prepare` only inside allow-listed repository/service files.
2. Every query inside `tenant_scoped_repo.mjs` references `company_id`.
3. Never return raw `password_hash`, `encrypted_api_key`, or `secret_encrypted` in SELECT projections
   outside explicitly allow-listed auth/crypto modules.
4. (Gateway mode) ZERO `SELECT *` queries in runtime source files.
5. (Gateway mode) ZERO dynamic table interpolation (`FROM ${`, `INTO ${`, `UPDATE ${`, `JOIN ${`) in SQL.
6. (Gateway mode) ZERO unbounded `.all()` SELECT queries lacking `LIMIT`, `COUNT(`, or `GROUP BY`
   (except narrow fixed-size catalog/auth lookups explicitly allow-listed below).
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

REPO_ALLOWLIST = {"tenant_scoped_repo.mjs"}
GATEWAY_RAW_DB_ALLOWLIST = {
    "d1_sql_repo.mjs",
    "organization_repo.mjs",
    "core_domain_repo.mjs",
    "task_workflow_repo.mjs",
    "p1_identity_repo.mjs",
    "p2_collab_repo.mjs",
    "p3_ai_kb_core_repo.mjs",
    "cf05_auth_service.mjs",
    "cf06_quota_and_ai.mjs",
    "cf06_integrations.mjs",
    "cf06_hybrid_rag.mjs",
    "platform_auth.mjs",
    "control_plane_repo.mjs",
    "entitlement_engine.mjs",
    "billing_service.mjs",
    "router.mjs",
    "provider_registry_service.mjs",
    "byok_vault.mjs",
    "rag_profiles.mjs",
    "region_and_free_controls.mjs",
    "email_service.mjs",
    "evaluations_repo.mjs",
    "hr_attendance_repo.mjs",
    "hr_leave_repo.mjs",
    "hr_workforce_repo.mjs",
    "hr_payroll_repo.mjs",
    "ai_agents_runtime.mjs",
    "auth_helpers.mjs",
    "platform_auth_service.mjs",
    "export_service.mjs",
}
SECRET_COLUMN_ALLOWLIST = {
    "cf05_auth_service.mjs",
    "platform_auth_service.mjs",
    "control_plane_repo.mjs",
    "password_policy.mjs",
    "byok_crypto.mjs",
    "byok_vault.mjs",
}
RAW_PREPARE_RE = re.compile(r"\b(?:env\.DB|this\.db|db)\.prepare\s*\(")
SELECT_STAR_RE = re.compile(r"\bSELECT\s+\*", re.IGNORECASE)
DYNAMIC_TABLE_SQL_RE = re.compile(r"\b(?:FROM|INTO|UPDATE|JOIN)\s+\$\{", re.IGNORECASE)
LINE_COMMENT_RE = re.compile(r"//[^\n]*")
BLOCK_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")
# Fixed-size global/reference tables & internal auth/export helpers that manage their own bound
UNBOUNDED_ALL_EXEMPT_FILES = {
    "export_service.mjs", # keyset chunked loop LIMIT 500
    "email_templates.mjs",
}
FIXED_BOUND_TABLES = (
    "subscription_plans",
    "plan_features",
    "ai_provider_catalog",
    "ai_model_catalog",
    "role_permissions",
    "tenant_memberships",
    "user_org_assignments",
    "companies",
)


def _strip_comments(text: str) -> str:
    return LINE_COMMENT_RE.sub("", BLOCK_COMMENT_RE.sub("", text))


def audit_workers_api(api_src_dir: pathlib.Path, *, mode: str = "api") -> dict:
    errors: list[str] = []
    files_checked = 0
    allowlist = REPO_ALLOWLIST if mode == "api" else GATEWAY_RAW_DB_ALLOWLIST
    for path in sorted(api_src_dir.rglob("*.mjs")):
        files_checked += 1
        raw_text = path.read_text(encoding="utf-8")
        text = _strip_comments(raw_text)
        if path.name not in allowlist and RAW_PREPARE_RE.search(text):
            errors.append(f"Raw DB prepare() outside allow-listed repository: {path}")
        if path.name == "tenant_scoped_repo.mjs":
            for m in re.finditer(r'\.prepare\(\s*([`"])([\s\S]*?)\1', text):
                sql = m.group(2)
                if "company_id" not in sql:
                    errors.append(f"Query missing company_id scoping in {path.name}: {sql[:80]}")
        # Flag any SELECT projection leaking raw secrets outside allow-listed auth/crypto modules
        if path.name not in SECRET_COLUMN_ALLOWLIST:
            for m in re.finditer(r'"([^"]*\bSELECT\b[^"]*)"|`([^`]*\bSELECT\b[^`]*)`', text, re.IGNORECASE):
                sql = m.group(1) or m.group(2)
                sanitized = re.sub(r"LENGTH\s*\(\s*encrypted_api_key\s*\)", "LEN_CHECK", sql, flags=re.IGNORECASE)
                if re.search(r"\b(password_hash|encrypted_api_key|secret_encrypted)\b", sanitized, re.IGNORECASE):
                    errors.append(f"Forbidden secret column in SELECT projection ({path.name}): {sql[:80]}")

        if mode == "gateway":
            # 4. Zero SELECT * inside SQL strings
            for m in re.finditer(r'"([^"]*\bSELECT\s+\*[^"]*)"|`([^`]*\bSELECT\s+\*[^`]*)`', text, re.IGNORECASE):
                sql = (m.group(1) or m.group(2)).strip()
                errors.append(f"Forbidden SELECT * in {path.name}: {sql[:80]}")

            # 5. Zero dynamic SQL table interpolation in SQL strings
            for m in re.finditer(r'`([^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*)`', text, re.IGNORECASE):
                sql = m.group(1)
                if DYNAMIC_TABLE_SQL_RE.search(sql):
                    errors.append(f"Forbidden dynamic table interpolation in {path.name}: {sql[:80]}")

            # 6. Flag obviously unbounded inline SELECT ... .all() missing LIMIT/COUNT/GROUP BY
            if path.name not in UNBOUNDED_ALL_EXEMPT_FILES:
                for m in re.finditer(r'\.prepare\(\s*([`"])([\s\S]{8,800}?)\1\s*\)(?:\.bind\([^)]*\))?\.all\(\)', text):
                    sql = m.group(2)
                    up = sql.upper()
                    if "SELECT" not in up:
                        continue
                    if "LIMIT" in up or "COUNT(" in up or "GROUP BY" in up:
                        continue
                    if any(tbl in sql.lower() for tbl in FIXED_BOUND_TABLES):
                        continue
                    errors.append(f"Unbounded .all() SELECT without LIMIT in {path.name}: {' '.join(sql.split())[:80]}")
    return {
        "status": "PASS" if not errors else "FAIL",
        "files_checked": files_checked,
        "error_count": len(errors),
        "errors": errors,
    }


if __name__ == "__main__":
    root_dir = pathlib.Path(__file__).resolve().parents[1]
    api_report = audit_workers_api(root_dir / "workers" / "api" / "src", mode="api")
    gw_report = audit_workers_api(root_dir / "workers" / "r4-2-gateway" / "src", mode="gateway")
    combined_errors = api_report["errors"] + gw_report["errors"]
    report = {
        "status": "PASS" if not combined_errors else "FAIL",
        "files_checked": api_report["files_checked"] + gw_report["files_checked"],
        "api_files_checked": api_report["files_checked"],
        "gateway_files_checked": gw_report["files_checked"],
        "error_count": len(combined_errors),
        "errors": combined_errors,
    }
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["status"] == "PASS" else 1)
