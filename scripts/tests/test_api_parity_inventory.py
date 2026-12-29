"""Unit tests for scripts/verify_api_parity_inventory.py."""
from __future__ import annotations

import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import verify_api_parity_inventory as vp

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_real_inventory_passes_strict() -> None:
    inv = REPO_ROOT / vp.DEFAULT_INVENTORY
    res = vp.verify_inventory(REPO_ROOT, inv, allow_partial=False)
    assert res["status"] == "PASS", f"Parity verifier errors: {res['errors'][:10]}"
    assert res["total_rows"] == 235
    assert res["unique_keys"] == 235
    assert res["unique_method_paths"] == 235
    assert res["status_counts"].get("PARTIAL_PARITY", 0) == 0


def test_rejects_fabricated_lines_and_partial(tmp_path: Path) -> None:
    tdir = tmp_path / "workers" / "r4-2-gateway" / "tests"
    tdir.mkdir(parents=True)
    (tdir / "fake.test.mjs").write_text("// comment only\n// nothing here\n", encoding="utf-8")
    inv = tmp_path / "inv.csv"
    with inv.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["inventory_key", "method", "path", "final_status", "executable_test_file_line", "assertion_line_ref"])
        w.writeheader()
        w.writerow({"inventory_key": "A.One", "method": "GET", "path": "api/a", "final_status": "VERIFIED_PARITY", "executable_test_file_line": "fake.test.mjs:L1-L2", "assertion_line_ref": "fake.test.mjs:L1-L2"})
        w.writerow({"inventory_key": "A.Two", "method": "GET", "path": "api/b", "final_status": "PARTIAL_PARITY", "executable_test_file_line": "", "assertion_line_ref": ""})
        w.writerow({"inventory_key": "A.Three", "method": "GET", "path": "api/c", "final_status": "VERIFIED_PARITY", "executable_test_file_line": "fake.test.mjs:L1-L99", "assertion_line_ref": "fake.test.mjs:L1-L99"})
    res = vp.verify_inventory(tmp_path, inv, allow_partial=False)
    assert res["status"] == "FAIL"
    assert any("PARTIAL_PARITY" in e for e in res["errors"])
    assert any("lack assertion" in e for e in res["errors"])
    assert any("Out-of-bounds" in e for e in res["errors"])
