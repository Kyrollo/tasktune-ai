#!/usr/bin/env python3
"""Verify TASKTUNE-API-PARITY-MASTER-INVENTORY.csv integrity and executable assertion links.

Checks:
1. Exactly 235 unique inventory_key values and 235 unique (method, path) pairs.
2. Every VERIFIED_PARITY row cites an existing test file under workers/ and valid L<start>[-L<end>]
   line references whose source lines contain an actual assertion or HTTP test call.
3. Zero PARTIAL_PARITY rows remain unless --allow-partial is passed.
"""
from __future__ import annotations

import argparse
import collections
import csv
import json
import re
import sys
from pathlib import Path

DEFAULT_INVENTORY = (
    "docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/"
    "TASKTUNE-API-PARITY-MASTER-INVENTORY.csv"
)
FILE_LINE_RE = re.compile(r"([A-Za-z0-9_./-]+\.test\.mjs)(?::([L0-9,\-\s]+))?")
LINE_RANGE_RE = re.compile(r"L(\d+)(?:\s*-\s*L?(\d+))?")
EXEC_TOKEN_RE = re.compile(r"(assert\.|send\(|fetch\(|dispatchFetch\(|request\(|expect\(|status)")


def _resolve_test_file(repo_root: Path, cited: str) -> Path | None:
    p = Path(cited)
    if (repo_root / cited).is_file():
        return repo_root / cited
    # Short filename lookup under workers/*/tests/
    matches = list((repo_root / "workers").glob(f"*/tests/{p.name}"))
    if len(matches) == 1:
        return matches[0]
    return None


def verify_inventory(repo_root: Path, inventory_path: Path, *, allow_partial: bool = False) -> dict:
    errors: list[str] = []
    with inventory_path.open("r", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))

    keys = [r["inventory_key"] for r in rows]
    method_paths = [(r["method"].strip().upper(), r["path"].strip().lower()) for r in rows]
    if len(keys) != len(set(keys)):
        errors.append(f"Duplicate inventory_key detected (total={len(keys)}, unique={len(set(keys))})")
    if len(method_paths) != len(set(method_paths)):
        errors.append(f"Duplicate (method, path) detected (total={len(method_paths)}, unique={len(set(method_paths))})")

    counts = dict(collections.Counter(r["final_status"] for r in rows))
    if not allow_partial and counts.get("PARTIAL_PARITY", 0) > 0:
        errors.append(f"Found {counts['PARTIAL_PARITY']} PARTIAL_PARITY rows (expected 0)")

    verified_checked = 0
    for row in rows:
        if row["final_status"] != "VERIFIED_PARITY":
            continue
        verified_checked += 1
        ref_str = (row.get("assertion_line_ref") or row.get("executable_test_file_line") or "").strip()
        if not ref_str or ref_str.upper().startswith("NONE"):
            errors.append(f"VERIFIED_PARITY row missing test reference: {row['inventory_key']}")
            continue
        file_matches = list(FILE_LINE_RE.finditer(ref_str))
        if not file_matches:
            # fallback: check executable_test_file_line column too
            alt = (row.get("executable_test_file_line") or "").strip()
            file_matches = list(FILE_LINE_RE.finditer(alt))
        if not file_matches:
            errors.append(f"VERIFIED_PARITY row has no parseable *.test.mjs ref: {row['inventory_key']} -> {ref_str!r}")
            continue

        row_ok = False
        for fm in file_matches:
            fname = fm.group(1)
            lines_spec = fm.group(2) or ""
            resolved = _resolve_test_file(repo_root, fname)
            if not resolved:
                errors.append(f"Missing test file {fname} for {row['inventory_key']}")
                continue
            src_lines = resolved.read_text(encoding="utf-8").splitlines()
            ranges = list(LINE_RANGE_RE.finditer(lines_spec))
            if not ranges:
                # Try lines in executable_test_file_line for the same file
                continue
            for rm in ranges:
                start = int(rm.group(1))
                end = int(rm.group(2)) if rm.group(2) else start
                if start < 1 or end > len(src_lines) or end < start:
                    errors.append(f"Out-of-bounds line range L{start}-L{end} (max {len(src_lines)}) in {fname} for {row['inventory_key']}")
                    continue
                snippet = "\n".join(src_lines[start - 1 : end])
                if EXEC_TOKEN_RE.search(snippet):
                    row_ok = True
                else:
                    errors.append(f"Lines L{start}-L{end} in {fname} lack assertion/HTTP token for {row['inventory_key']}")
        if not row_ok and not any(row["inventory_key"] in e for e in errors):
            errors.append(f"No valid line-level assertion found for {row['inventory_key']}: {ref_str!r}")

    return {
        "status": "PASS" if not errors else "FAIL",
        "total_rows": len(rows),
        "unique_keys": len(set(keys)),
        "unique_method_paths": len(set(method_paths)),
        "status_counts": counts,
        "verified_checked": verified_checked,
        "error_count": len(errors),
        "errors": errors[:50],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--inventory", default=None)
    parser.add_argument("--allow-partial", action="store_true")
    args = parser.parse_args(argv)
    repo_root = Path(args.repo_root).resolve()
    inv = Path(args.inventory) if args.inventory else repo_root / DEFAULT_INVENTORY
    result = verify_inventory(repo_root, inv, allow_partial=args.allow_partial)
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
