"""Verify direct & transitive NuGet, npm, and Python dependency licenses against the TaskTune license policy.

Policy lives in scripts/license-policy.json. Use --strict in CI so a missing `dotnet restore`
(no obj/project.assets.json) fails instead of silently skipping NuGet.
"""

from __future__ import annotations

import importlib.metadata
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

POLICY_PATH = Path(__file__).with_name("license-policy.json")


def load_policy(path: Path = POLICY_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8-sig"))


_POLICY = load_policy()
DENIED_PATTERN = re.compile(_POLICY["denied_pattern"], re.I)
DUAL_ALLOWED_PATTERN = re.compile(_POLICY["dual_allowed_pattern"], re.I)


def is_violation(license_text: str) -> bool:
    return bool(DENIED_PATTERN.search(license_text)) and not DUAL_ALLOWED_PATTERN.search(license_text)


def check_nuget(repo_root: Path, strict: bool = False) -> tuple[int, list[tuple[str, str]]]:
    nuget_root = Path(os.environ.get("NUGET_PACKAGES") or (Path.home() / ".nuget" / "packages"))
    seen_packages: dict[tuple[str, str], str] = {}
    violations: list[tuple[str, str]] = []

    for proj in _POLICY["nuget_projects"]:
        assets_path = repo_root / "tasktune-backend" / "TaskTuneAPI" / proj / "obj" / "project.assets.json"
        if not assets_path.exists():
            if strict:
                raise SystemExit(f"Missing {assets_path}; run dotnet restore before the license check.")
            continue
        assets = json.loads(assets_path.read_text(encoding="utf-8"))
        for lib_key, lib_info in (assets.get("libraries") or {}).items():
            if lib_info.get("type") != "package" or "/" not in lib_key:
                continue
            pkg_id, pkg_ver = lib_key.split("/", 1)
            key = (pkg_id.lower(), pkg_ver.lower())
            if key in seen_packages:
                continue
            nuspec_path = nuget_root / key[0] / key[1] / f"{key[0]}.nuspec"
            lic_text = "unspecified"
            if nuspec_path.exists():
                try:
                    root = ET.fromstring(nuspec_path.read_text(encoding="utf-8", errors="ignore"))
                    lic_el = root.find(".//{*}license")
                    url_el = root.find(".//{*}licenseUrl")
                    lic_text = (lic_el.text if lic_el is not None and lic_el.text else None) or (
                        url_el.text if url_el is not None and url_el.text else "unspecified"
                    )
                except ET.ParseError:
                    lic_text = "parse-error"
            seen_packages[key] = lic_text
            if is_violation(lic_text):
                violations.append((f"{pkg_id}/{pkg_ver}", lic_text))

    return len(seen_packages), violations


def check_npm(lockfile_path: Path) -> tuple[int, list[tuple[str, str]]]:
    data = json.loads(lockfile_path.read_text(encoding="utf-8"))
    packages = data.get("packages") or {}
    violations: list[tuple[str, str]] = []
    count = 0
    for pkg, info in packages.items():
        if not pkg:
            continue
        count += 1
        raw_lic = info.get("license")
        lic = ",".join(raw_lic) if isinstance(raw_lic, list) else str(raw_lic or "")
        if is_violation(lic):
            violations.append((pkg, lic))
    return count, violations


def check_python() -> tuple[int, list[tuple[str, str]]]:
    dists = list(importlib.metadata.distributions())
    violations: list[tuple[str, str]] = []
    for dist in dists:
        lic = (dist.metadata.get("License-Expression") or dist.metadata.get("License") or "").strip()
        if is_violation(lic):
            violations.append((dist.metadata.get("Name", "unknown"), lic))
    return len(dists), violations


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    strict = "--strict" in sys.argv[1:]
    nuget_count, nuget_bad = check_nuget(repo_root, strict=strict)
    npm_count, npm_bad = check_npm(repo_root / "tasktune-frontend" / "package-lock.json")
    py_count, py_bad = check_python()
    print(
        f"License check: nuget={nuget_count} (violations={len(nuget_bad)}), "
        f"npm={npm_count} (violations={len(npm_bad)}), "
        f"python={py_count} (violations={len(py_bad)})"
    )
    if strict and nuget_count == 0:
        print("Strict mode: no NuGet packages were inspected.", file=sys.stderr)
        return 1
    if nuget_bad or npm_bad or py_bad:
        if nuget_bad:
            print("Denied NuGet licenses:", nuget_bad, file=sys.stderr)
        if npm_bad:
            print("Denied npm licenses:", npm_bad, file=sys.stderr)
        if py_bad:
            print("Denied Python licenses:", py_bad, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
