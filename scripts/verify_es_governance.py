"""ES-0 governance, Revision 3 documentation, archive integrity, and protected-file verifier.

Read-only verifier: never mutates repository files or Git state.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

EXPECTED_BRANCH = "feat/production-remediation"
ALLOWED_BRANCHES = ("feat/production-remediation", "feat/saas-v1", "development", "main")
EXPECTED_HEAD = "12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53"

PROTECTED_FILES: dict[str, str] = {
    "scripts/data/endpoint-authorization-matrix.csv": (
        "A01DF428A953B17490BD2D2714C536951409F5890BB6F10FA481C55B5B290119"
    ),
    "tasktune-agents/agent1_chatbot/nodes.py": (
        "35B82D5876C4B466CF7E617B11849FD05B456CF67061FF304DB38EAC63DB85ED"
    ),
}

EXPECTED_REV3_DOCS: tuple[str, ...] = (
    "TASKTUNE_ENTERPRISE_SCALABILITY_MASTER_PLAN.md",
    "CURRENT_ARCHITECTURE_AND_BOTTLENECK_ASSESSMENT.md",
    "MULTI_TENANT_ISOLATION_ARCHITECTURE.md",
    "DATABASE_SCALABILITY_AND_PERFORMANCE_PLAN.md",
    "INFRASTRUCTURE_AND_RESOURCE_CAPACITY_PLAN.md",
    "LOAD_AND_STRESS_TESTING_STRATEGY.md",
    "HIGH_AVAILABILITY_AND_DISASTER_RECOVERY_PLAN.md",
    "OBSERVABILITY_AND_OPERATIONS_PLAN.md",
    "CENTRALIZED_DEPLOYMENT_AND_RELEASE_STRATEGY.md",
    "ARCHITECTURE_DECISION_RECORDS.md",
    "IMPLEMENTATION_PHASES_AND_ACCEPTANCE_CRITERIA.md",
    "AEKB_RESEARCH_AND_EVIDENCE_INDEX.md",
    "REVISION_CHANGELOG.md",
    "CLOUDFLARE_HYBRID_TARGET_ARCHITECTURE.md",
    "CLOUDFLARE_COMPATIBILITY_MATRIX.md",
    "CLOUDFLARE_FREE_TIER_COST_AND_QUOTA_MODEL.md",
    "CLOUDFLARE_REAL_TESTING_AND_RELEASE_GATES.md",
    "EXTERNAL_LLM_AND_BYOK_PRESERVATION_PLAN.md",
)

MOJIBAKE_MARKERS: tuple[str, ...] = ("â€”", "â€“", "Ã¢", "â†’", "â‰¤", "â‰¥", "Â§")

FORBIDDEN_INFRA_PATTERNS: tuple[tuple[str, str], ...] = (
    ("AWS", r"\bAWS\b"),
    ("Google Cloud", r"\bGoogle Cloud\b"),
    ("Oracle Cloud", r"\bOracle(?: Cloud)?\b"),
    ("Render", r"\bRender\b"),
    ("Railway", r"\bRailway\b"),
    ("Fly.io", r"\bFly\.io\b"),
    ("Supabase", r"\bSupabase\b"),
    ("Neon", r"\bNeon\b"),
    ("Azure Container Apps", r"\bAzure Container Apps\b"),
    ("Azure SQL", r"\bAzure SQL\b"),
)

# Lines that legitimately mention forbidden vendors or superseded SQL Server RLS
EXEMPTION_MARKERS = re.compile(
    r"(forbidden|superseded|archived|historical|excluded|not feasible|do not|never|"
    r"replaces?|replaced|migration|legacy|revision 2|rev 2|out of scope|no r2|"
    r"not the selected|cannot run|rejected|tenant[- ]owned|byok|azure_openai|"
    r"azure openai|no paid|not recommended|prohibit|strict \$0)",
    re.IGNORECASE,
)

LINK_RE = re.compile(r"\]\(([^)#\s]+)(?:#[^)]*)?\)")


def sha256_upper(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest().upper()


def check_protected_files(repo_root: Path) -> list[str]:
    errors: list[str] = []
    for rel, expected in PROTECTED_FILES.items():
        full = repo_root / rel
        if not full.is_file():
            errors.append(f"Protected file missing: {rel}")
            continue
        actual = sha256_upper(full)
        if actual != expected:
            errors.append(f"Protected file hash mismatch for {rel}: expected {expected}, got {actual}")
    return errors


def check_git_state(repo_root: Path) -> list[str]:
    errors: list[str] = []
    branch = subprocess.check_output(
        ["git", "-C", str(repo_root), "branch", "--show-current"],
        text=True,
        encoding="utf-8",
    ).strip()
    head = subprocess.check_output(
        ["git", "-C", str(repo_root), "rev-parse", "HEAD"],
        text=True,
        encoding="utf-8",
    ).strip()
    # GitHub Actions checks out pull_request merge refs in detached-HEAD mode.
    # Permit that exact CI state, but still require the frozen baseline to be an
    # ancestor of HEAD below; this does not weaken the ancestry or protected-file checks.
    is_detached_github_pr = (
        not branch
        and os.environ.get("GITHUB_ACTIONS") == "true"
        and os.environ.get("GITHUB_EVENT_NAME") == "pull_request"
        and re.fullmatch(r"refs/pull/[0-9]+/merge", os.environ.get("GITHUB_REF", "")) is not None
    )
    if branch not in ALLOWED_BRANCHES and not branch.startswith(("feat/", "fix/")) and not is_detached_github_pr:
        errors.append(f"Unexpected Git branch: expected one of {ALLOWED_BRANCHES}, got {branch}")
    if branch == EXPECTED_BRANCH:
        if head != EXPECTED_HEAD:
            errors.append(f"Unexpected Git HEAD: expected {EXPECTED_HEAD}, got {head}")
    else:
        anc = subprocess.run(
            ["git", "-C", str(repo_root), "merge-base", "--is-ancestor", EXPECTED_HEAD, head],
            capture_output=True,
        )
        if anc.returncode != 0:
            errors.append(f"Git HEAD {head} does not descend from frozen baseline {EXPECTED_HEAD}")
    return errors


def check_archive(plan_dir: Path) -> tuple[list[str], int]:
    errors: list[str] = []
    arch_dir = plan_dir / "_revision-2-archive"
    manifest_path = arch_dir / "ARCHIVE_MANIFEST.json"
    if not manifest_path.is_file():
        return [f"Missing archive manifest: {manifest_path}"], 0
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries = data.get("files", [])
    if len(entries) != 13:
        errors.append(f"Expected 13 archived Revision 2 files, found {len(entries)}")
    verified = 0
    for entry in entries:
        fname = entry["filename"]
        fpath = arch_dir / fname
        if not fpath.is_file():
            errors.append(f"Missing archived file: {fname}")
            continue
        actual_bytes = fpath.read_bytes()
        actual_sha = hashlib.sha256(actual_bytes).hexdigest().upper()
        if actual_sha != entry["sha256"].upper():
            errors.append(f"Archive SHA mismatch for {fname}: expected {entry['sha256']}, got {actual_sha}")
            continue
        if len(actual_bytes) != int(entry["size_bytes"]):
            errors.append(f"Archive size mismatch for {fname}: expected {entry['size_bytes']}, got {len(actual_bytes)}")
            continue
        verified += 1
    return errors, verified


def check_rev3_docs(plan_dir: Path) -> tuple[list[str], dict[str, int]]:
    errors: list[str] = []
    stats = {"doc_count": 0, "broken_links": 0, "mojibake_hits": 0, "stale_infra_hits": 0}
    for doc_name in EXPECTED_REV3_DOCS:
        doc_path = plan_dir / doc_name
        if not doc_path.is_file():
            errors.append(f"Missing Revision 3 doc: {doc_name}")
            continue
        stats["doc_count"] += 1
        raw = doc_path.read_bytes()
        if raw.startswith(b"\xef\xbb\xbf"):
            errors.append(f"UTF-8 BOM detected in {doc_name}")
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            errors.append(f"Invalid UTF-8 in {doc_name}: {exc}")
            continue

        for marker in MOJIBAKE_MARKERS:
            if marker in text:
                errors.append(f"Mojibake marker {marker!r} found in {doc_name}")
                stats["mojibake_hits"] += 1

        for m in LINK_RE.finditer(text):
            target = m.group(1)
            if target.startswith(("http://", "https://", "mailto:", "file://")):
                continue
            resolved = (doc_path.parent / target).resolve()
            if not resolved.exists():
                errors.append(f"Broken relative link in {doc_name}: {target}")
                stats["broken_links"] += 1

        # Skip historical sections of AEKB index (§§1–9) and superseded section of ADRs (§2)
        active_lines = text.splitlines()
        in_historical_section = False
        for lineno, line in enumerate(active_lines, start=1):
            stripped = line.strip()
            if doc_name == "AEKB_RESEARCH_AND_EVIDENCE_INDEX.md":
                if stripped.startswith("## 10. Revision 3"):
                    in_historical_section = False
                elif stripped.startswith("## 1.") or stripped.startswith("## 8. Primary-document"):
                    in_historical_section = True
            if doc_name == "ARCHITECTURE_DECISION_RECORDS.md" and stripped.startswith("## 2. Superseded"):
                in_historical_section = True
            if in_historical_section:
                continue
            if doc_name == "REVISION_CHANGELOG.md":
                continue
            if EXEMPTION_MARKERS.search(line):
                continue
            for label, pat in FORBIDDEN_INFRA_PATTERNS:
                if re.search(pat, line):
                    errors.append(
                        f"Unexempted forbidden-infra mention '{label}' in {doc_name}:{lineno}: {stripped[:120]}"
                    )
                    stats["stale_infra_hits"] += 1

    return errors, stats


def check_consolidated_docs(repo_root: Path) -> tuple[list[str], dict[str, int]]:
    errors: list[str] = []
    stats = {"doc_count": 0, "broken_links": 0, "mojibake_hits": 0, "stale_infra_hits": 0}
    for doc_name in ("README.md", "PROJECT_MASTER_REPORT.md"):
        doc_path = repo_root / doc_name
        if not doc_path.is_file():
            errors.append(f"Missing consolidated doc: {doc_name}")
            continue
        stats["doc_count"] += 1
        raw = doc_path.read_bytes()
        if raw.startswith(b"\xef\xbb\xbf"):
            errors.append(f"UTF-8 BOM detected in {doc_name}")
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            errors.append(f"Invalid UTF-8 in {doc_name}: {exc}")
            continue
        for marker in MOJIBAKE_MARKERS:
            if marker in text:
                errors.append(f"Mojibake marker {marker!r} found in {doc_name}")
                stats["mojibake_hits"] += 1
        for m in LINK_RE.finditer(text):
            target = m.group(1)
            if target.startswith(("http://", "https://", "mailto:", "file://")):
                continue
            resolved = (doc_path.parent / target).resolve()
            if not resolved.exists():
                errors.append(f"Broken relative link in {doc_name}: {target}")
                stats["broken_links"] += 1
    return errors, stats


def run_verification(repo_root: Path, *, check_git: bool = True) -> dict:
    plan_dir = repo_root / "docs" / "engineering" / "enterprise-scalability-plan"
    errors: list[str] = []
    errors.extend(check_protected_files(repo_root))
    if check_git:
        errors.extend(check_git_state(repo_root))
    if plan_dir.is_dir():
        arch_errors, arch_verified = check_archive(plan_dir)
        errors.extend(arch_errors)
        doc_errors, doc_stats = check_rev3_docs(plan_dir)
        errors.extend(doc_errors)
        mode = "legacy_rev3_tree"
    else:
        arch_verified = 0
        doc_errors, doc_stats = check_consolidated_docs(repo_root)
        errors.extend(doc_errors)
        mode = "consolidated_master_report"
    return {
        "status": "PASS" if not errors else "FAIL",
        "mode": mode,
        "repo_root": str(repo_root),
        "protected_files_checked": len(PROTECTED_FILES),
        "archived_rev2_verified": arch_verified,
        "rev3_docs_checked": doc_stats["doc_count"],
        "broken_links": doc_stats["broken_links"],
        "mojibake_hits": doc_stats["mojibake_hits"],
        "stale_infra_hits": doc_stats["stale_infra_hits"],
        "error_count": len(errors),
        "errors": errors,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify ES-0 governance, archive, and Revision 3 docs.")
    parser.add_argument("--repo-root", default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--json-out", default=None)
    parser.add_argument("--skip-git", action="store_true")
    args = parser.parse_args(argv)
    result = run_verification(Path(args.repo_root).resolve(), check_git=not args.skip_git)
    payload = json.dumps(result, indent=2)
    if args.json_out:
        out = Path(args.json_out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(payload, encoding="utf-8")
    print(payload)
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
