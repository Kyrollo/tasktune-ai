#!/usr/bin/env python3
"""ES-6 static tenant-isolation lint for Cloudflare D1 API Workers (`workers/api/src/`).

Enforces:
1. Raw `env.DB.prepare` / `.db.prepare` only inside allow-listed repository files.
2. Every query inside `tenant_scoped_repo.mjs` references `company_id`.
3. Never return `password_hash` or `encrypted_api_key` in `SELECT` projections.
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

REPO_ALLOWLIST = {"tenant_scoped_repo.mjs"}
RAW_PREPARE_RE = re.compile(r"\b(?:env\.DB|this\.db|db)\.prepare\s*\(")
SELECT_FORBIDDEN_RE = re.compile(r"\bSELECT\b[^;\"']*\b(password_hash|encrypted_api_key)\b", re.IGNORECASE)
LINE_COMMENT_RE = re.compile(r"//[^\n]*")
BLOCK_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")


def _strip_comments(text: str) -> str:
    return LINE_COMMENT_RE.sub("", BLOCK_COMMENT_RE.sub("", text))


def audit_workers_api(api_src_dir: pathlib.Path) -> dict:
    errors: list[str] = []
    files_checked = 0
    for path in sorted(api_src_dir.rglob("*.mjs")):
        files_checked += 1
        raw_text = path.read_text(encoding="utf-8")
        text = _strip_comments(raw_text)
        if path.name not in REPO_ALLOWLIST and RAW_PREPARE_RE.search(text):
            errors.append(f"Raw DB prepare() outside allow-listed repository: {path}")
        if path.name == "tenant_scoped_repo.mjs":
            for m in re.finditer(r'\.prepare\(\s*([`"])([\s\S]*?)\1', text):
                sql = m.group(2)
                if "company_id" not in sql:
                    errors.append(f"Query missing company_id scoping in {path.name}: {sql[:80]}")
        # Flag any SELECT projection leaking raw password_hash or encrypted_api_key
        for m in re.finditer(r'"([^"]*\bSELECT\b[^"]*)"|`([^`]*\bSELECT\b[^`]*)`', text, re.IGNORECASE):
            sql = m.group(1) or m.group(2)
            # Strip safe boolean check LENGTH(encrypted_api_key) before checking raw column leakage
            sanitized = re.sub(r"LENGTH\s*\(\s*encrypted_api_key\s*\)", "LEN_CHECK", sql, flags=re.IGNORECASE)
            if re.search(r"\b(password_hash|encrypted_api_key)\b", sanitized, re.IGNORECASE):
                errors.append(f"Forbidden secret column in SELECT projection ({path.name}): {sql[:80]}")
    return {
        "status": "PASS" if not errors else "FAIL",
        "files_checked": files_checked,
        "error_count": len(errors),
        "errors": errors,
    }


if __name__ == "__main__":
    root = pathlib.Path(__file__).resolve().parents[1] / "workers" / "api" / "src"
    report = audit_workers_api(root)
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["status"] == "PASS" else 1)
