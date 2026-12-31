"""Unit tests proving ES-6 D1 tenant-isolation static lint catches real violations."""
from __future__ import annotations

import pathlib
import sys

SCRIPTS_DIR = pathlib.Path(__file__).resolve().parents[1]
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from verify_d1_tenant_isolation import audit_workers_api  # noqa: E402


def test_real_workers_api_src_passes_lint():
    api_src = SCRIPTS_DIR.parent / "workers" / "api" / "src"
    report = audit_workers_api(api_src)
    assert report["status"] == "PASS", report["errors"]
    assert report["error_count"] == 0


def test_lint_flags_raw_prepare_and_password_hash_leak(tmp_path):
    (tmp_path / "bad_route.mjs").write_text(
        'export async function f(env){ return env.DB.prepare("SELECT password_hash FROM users"); }\n',
        encoding="utf-8",
    )
    report = audit_workers_api(tmp_path)
    assert report["status"] == "FAIL"
    assert report["error_count"] >= 2


def test_real_gateway_src_passes_lint():
    gw_src = SCRIPTS_DIR.parent / "workers" / "r4-2-gateway" / "src"
    report = audit_workers_api(gw_src, mode="gateway")
    assert report["status"] == "PASS", report["errors"]
    assert report["error_count"] == 0


def test_gateway_lint_flags_raw_prepare_and_secret_columns(tmp_path):
    (tmp_path / "unlisted_handler.mjs").write_text(
        'export async function h(db){ return db.prepare("SELECT encrypted_api_key, secret_encrypted, password_hash FROM users"); }\n',
        encoding="utf-8",
    )
    report = audit_workers_api(tmp_path, mode="gateway")
    assert report["status"] == "FAIL"
    assert report["error_count"] >= 2


def test_gateway_lint_flags_select_star_dynamic_table_and_unbounded_all(tmp_path):
    (tmp_path / "d1_sql_repo.mjs").write_text(
        'export async function bad(db, tbl){ '
        'await db.prepare("SELECT * FROM tasks WHERE company_id = ?").bind(1).all(); '
        'await db.prepare(`SELECT id FROM ${tbl} WHERE company_id = ?`).bind(1).all(); }\n',
        encoding="utf-8",
    )
    report = audit_workers_api(tmp_path, mode="gateway")
    assert report["status"] == "FAIL"
    errs = " | ".join(report["errors"])
    assert "SELECT *" in errs
    assert "dynamic table interpolation" in errs
    assert "Unbounded .all()" in errs
