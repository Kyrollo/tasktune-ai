from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "scripts/data"
EXCLUDED_PREFIXES = ("docs/", "scripts/data/", ".git/", "node_modules/", ".venv-remediation/", "backups/")


def source_fingerprint() -> tuple[str, int]:
    paths = subprocess.check_output(
        ["git", "ls-files", "-co", "--exclude-standard"], cwd=ROOT, text=True
    ).splitlines()
    digest = hashlib.sha256()
    included = 0
    for raw in sorted(paths):
        normalized = raw.replace("\\", "/")
        path = ROOT / raw
        if normalized.startswith(EXCLUDED_PREFIXES) or not path.is_file():
            continue
        digest.update(normalized.encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(path.read_bytes()).digest())
        included += 1
    return digest.hexdigest(), included


def source_manifest() -> dict:
    paths = subprocess.check_output(
        ["git", "ls-files", "-co", "--exclude-standard"], cwd=ROOT, text=True
    ).splitlines()
    files = []
    digest = hashlib.sha256()
    for raw in sorted(paths):
        normalized = raw.replace("\\", "/")
        path = ROOT / raw
        if normalized.startswith(EXCLUDED_PREFIXES) or not path.is_file():
            continue
        content_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        digest.update(normalized.encode("utf-8") + b"\0")
        digest.update(bytes.fromhex(content_hash))
        files.append({"path": normalized, "sha256": content_hash})
    result = {
        "algorithm": "sha256(sorted(path UTF-8 + NUL + raw file SHA-256 digest))",
        "source_snapshot_sha256": digest.hexdigest(),
        "source_file_count": len(files),
        "excluded_prefixes": list(EXCLUDED_PREFIXES),
        "files": files,
    }
    (OUTPUT / "candidate-source-manifest.json").write_text(
        json.dumps(result, indent=2) + "\n", encoding="utf-8"
    )
    return result


def component(name: str, version: str, purl_type: str) -> dict[str, str]:
    name_part = quote(name, safe="/-._")
    version_part = quote(str(version), safe=".-_+")
    purl = f"pkg:{purl_type}/{name_part}@{version_part}"
    return {"type": "library", "name": name, "version": str(version), "purl": purl, "bom-ref": purl}


def write_bom(filename: str, name: str, version: str, source: str, components: list[dict], fingerprint: str) -> int:
    bom = {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{uuid.uuid4()}",
        "version": 1,
        "metadata": {
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "tools": {"components": [{"type": "application", "name": "TaskTune local SBOM generator", "version": "1"}]},
            "component": {"type": "application", "name": name, "version": version},
            "properties": [
                {"name": "tasktune:source", "value": source},
                {"name": "tasktune:candidate-source-snapshot-sha256", "value": fingerprint},
            ],
        },
        "components": sorted(components, key=lambda item: (item["name"].lower(), item["version"])),
    }
    (OUTPUT / filename).write_text(json.dumps(bom, indent=2) + "\n", encoding="utf-8")
    return len(components)


def main() -> None:
    manifest = source_manifest()
    fingerprint, source_files = manifest["source_snapshot_sha256"], manifest["source_file_count"]

    lock = json.loads((ROOT / "tasktune-frontend/package-lock.json").read_text(encoding="utf-8-sig"))
    frontend = []
    for path, package in lock.get("packages", {}).items():
        if path and package.get("version"):
            package_name = package.get("name") or path.split("node_modules/")[-1]
            frontend.append(component(package_name, package["version"], "npm"))
    frontend_count = write_bom("sbom-frontend.cdx.json", "tasktune-frontend", lock.get("version", "0.0.0"),
                               "tasktune-frontend/package-lock.json", frontend, fingerprint)

    dotnet = {}
    for assets in (ROOT / "tasktune-backend/TaskTuneAPI").glob("*/obj/project.assets.json"):
        data = json.loads(assets.read_text(encoding="utf-8-sig"))
        for key in data.get("libraries", {}):
            package_name, separator, package_version = key.rpartition("/")
            if separator and package_name and package_version and not package_name.startswith("project:"):
                item = component(package_name, package_version, "nuget")
                dotnet[(package_name.lower(), package_version)] = item
    dotnet_count = write_bom("sbom-dotnet.cdx.json", "TaskTune Backend Solution", "local",
                             "TaskTune.slnx project.assets.json files", list(dotnet.values()), fingerprint)

    # Use the interpreter running this generator. This works in Windows venvs,
    # POSIX venvs, and hosted CI without assuming a platform-specific venv path.
    packages = json.loads(subprocess.check_output(
        [sys.executable, "-m", "pip", "list", "--format=json"], cwd=ROOT, text=True
    ))
    python_components = [component(item["name"], item["version"], "pypi")
                         for item in packages if item["name"].lower() != "pip"]
    python_count = write_bom("sbom-python.cdx.json", "TaskTune AI Agents", "local",
                             "current Python environment pip inventory", python_components, fingerprint)
    print(f"source_snapshot_sha256={fingerprint} source_files={source_files}")
    print(f"dotnet={dotnet_count} frontend={frontend_count} python={python_count}")


if __name__ == "__main__":
    main()
