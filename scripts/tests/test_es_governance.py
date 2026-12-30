"""Tests for ES-0 governance verifier."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import verify_es_governance as gov

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_real_repo_passes_es0_governance() -> None:
    result = gov.run_verification(REPO_ROOT, check_git=True)
    assert result["status"] == "PASS", f"Governance errors: {result['errors']}"
    assert result["protected_files_checked"] == 2
    if result.get("mode") == "consolidated_master_report":
        assert result["rev3_docs_checked"] == 2
    else:
        assert result["archived_rev2_verified"] == 13
        assert result["rev3_docs_checked"] == 18
    assert result["broken_links"] == 0
    assert result["mojibake_hits"] == 0
    assert result["stale_infra_hits"] == 0


def test_detects_tampered_protected_file(tmp_path: Path) -> None:
    p = tmp_path / "scripts/data/endpoint-authorization-matrix.csv"
    p.parent.mkdir(parents=True)
    p.write_text("tampered", encoding="utf-8")
    errs = gov.check_protected_files(tmp_path)
    assert len(errs) == 2  # mismatch + missing second file


def test_detects_broken_link_and_forbidden_infra(tmp_path: Path) -> None:
    plan_dir = tmp_path / "docs/engineering/enterprise-scalability-plan"
    plan_dir.mkdir(parents=True)
    for name in gov.EXPECTED_REV3_DOCS:
        (plan_dir / name).write_text("# Clean\n", encoding="utf-8")
    (plan_dir / "TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md").write_text(
        "# Test\nSee [Missing](NON_EXISTENT.md)\nDeploy on AWS Lambda.\n",
        encoding="utf-8",
    )
    errs, stats = gov.check_rev3_docs(plan_dir)
    assert stats["broken_links"] == 1
    assert stats["stale_infra_hits"] == 1
    assert any("NON_EXISTENT.md" in e for e in errs)
    assert any("AWS" in e for e in errs)


def test_detects_archive_sha_mismatch(tmp_path: Path) -> None:
    plan_dir = tmp_path / "docs/engineering/enterprise-scalability-plan"
    arch_dir = plan_dir / "_revision-2-archive"
    arch_dir.mkdir(parents=True)
    content = b"original bytes"
    good_sha = hashlib.sha256(content).hexdigest().upper()
    (arch_dir / "doc.md").write_bytes(b"corrupted bytes")
    (arch_dir / "ARCHIVE_MANIFEST.json").write_text(
        json.dumps({"files": [{"filename": "doc.md", "size_bytes": len(content), "sha256": good_sha}]}),
        encoding="utf-8",
    )
    errs, verified = gov.check_archive(plan_dir)
    assert verified == 0
    assert any("SHA mismatch" in e for e in errs)
