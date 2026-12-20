"""Run pip-audit with strict, auto-expiring waiver enforcement.

A waiver in scripts/vulnerability-waivers.json is honored ONLY when:
1. Advisory ID and package name match;
2. Current date <= expires_on;
3. If require_no_upstream_fix is true, pip-audit reports zero fix_versions (fails closed the moment an upstream patch ships).
"""

from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
from pathlib import Path

WAIVERS_PATH = Path(__file__).with_name("vulnerability-waivers.json")


def load_waivers(path: Path = WAIVERS_PATH) -> dict[tuple[str, str], dict]:
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    result: dict[tuple[str, str], dict] = {}
    for entry in raw.get("waivers", []):
        key = (entry["package"].strip().lower(), entry["id"].strip().upper())
        result[key] = entry
    return result


def evaluate_audit_report(
    dependencies: list[dict],
    waivers: dict[tuple[str, str], dict],
    today: dt.date | None = None,
) -> tuple[list[str], list[str]]:
    today = today or dt.date.today()
    blocking: list[str] = []
    waived_notes: list[str] = []

    for dep in dependencies:
        pkg = (dep.get("name") or "").strip().lower()
        ver = dep.get("version") or "?"
        for vuln in dep.get("vulns") or []:
            vid = (vuln.get("id") or "").strip().upper()
            aliases = [a.strip().upper() for a in (vuln.get("aliases") or [])]
            fix_versions = vuln.get("fix_versions") or []

            waiver = waivers.get((pkg, vid))
            if waiver is None:
                for alias in aliases:
                    if (pkg, alias) in waivers:
                        waiver = waivers[(pkg, alias)]
                        break

            if waiver is None:
                blocking.append(f"{pkg}=={ver} {vid} (fixes={fix_versions or 'none'}): unwaived vulnerability")
                continue

            expires = dt.date.fromisoformat(waiver["expires_on"])
            if today > expires:
                blocking.append(f"{pkg}=={ver} {vid}: waiver expired on {expires.isoformat()}")
                continue

            if waiver.get("require_no_upstream_fix", True) and fix_versions:
                blocking.append(
                    f"{pkg}=={ver} {vid}: upstream fix now available ({fix_versions}); upgrade required"
                )
                continue

            waived_notes.append(f"{pkg}=={ver} {vid} (expires {expires.isoformat()}, no upstream fix)")

    return blocking, waived_notes


def main() -> int:
    proc = subprocess.run(
        [sys.executable, "-m", "pip_audit", "-f", "json", "--progress-spinner", "off"],
        capture_output=True,
        text=True,
        check=False,
    )
    stdout = proc.stdout.strip()
    if not stdout:
        print(f"pip-audit produced no JSON output (exit={proc.returncode}): {proc.stderr}", file=sys.stderr)
        return 2

    data = json.loads(stdout)
    dependencies = data.get("dependencies", data if isinstance(data, list) else [])
    waivers = load_waivers()
    blocking, waived = evaluate_audit_report(dependencies, waivers)

    print(f"Python vulnerability check: inspected={len(dependencies)}, waived={len(waived)}, blocking={len(blocking)}")
    for note in waived:
        print(f"  [WAIVED] {note}")
    if blocking:
        for err in blocking:
            print(f"  [BLOCKING] {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
