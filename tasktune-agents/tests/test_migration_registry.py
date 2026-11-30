from __future__ import annotations

import hashlib
import re
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = REPO_ROOT / "tasktune-backend" / "Script Database" / "Migrations"
BASE_SCHEMA = REPO_ROOT / "tasktune-backend" / "Script Database" / "setup_database.sql"
REGISTRY = REPO_ROOT / "docs" / "engineering" / "MIGRATION_REGISTRY.md"


def registry_scripts() -> dict[str, tuple[Path, str]]:
    scripts: dict[str, tuple[Path, str]] = {}
    for line in REGISTRY.read_text(encoding="utf-8").splitlines():
        if not line.startswith("|") or ".sql" not in line:
            continue
        cells = [cell.strip() for cell in line.split("|")]
        if len(cells) < 9:
            continue
        filename = re.search(r"([^`/\\]+\.sql)`", cells[2])
        checksum = re.search(r"`([0-9A-Fa-f]{64})`", cells[7])
        if filename and checksum:
            name = filename.group(1)
            path = BASE_SCHEMA if name == BASE_SCHEMA.name else MIGRATIONS_DIR / name
            scripts[name] = (path, checksum.group(1).upper())
    return scripts


class MigrationRegistryTests(unittest.TestCase):
    def test_registry_lists_every_current_migration_and_base_schema(self) -> None:
        expected = {BASE_SCHEMA.name} | {path.name for path in MIGRATIONS_DIR.glob("*.sql")}
        self.assertEqual(expected, set(registry_scripts()))

    def test_registry_sha256_matches_each_checked_in_sql_file(self) -> None:
        mismatches = []
        for name, (path, recorded_checksum) in registry_scripts().items():
            actual_checksum = hashlib.sha256(path.read_bytes()).hexdigest().upper()
            if actual_checksum != recorded_checksum:
                mismatches.append(name)
        self.assertEqual([], mismatches, f"stale SQL checksums: {mismatches}")


class SecurityMatrixInventoryTests(unittest.TestCase):
    def test_security_audit_mentions_every_concrete_api_controller(self) -> None:
        controller_dir = REPO_ROOT / "tasktune-backend" / "TaskTuneAPI" / "TaskTune.API" / "Controllers"
        controllers = set()
        for source in controller_dir.glob("*Controller.cs"):
            controllers.update(re.findall(r"\bclass\s+(\w+Controller)\b", source.read_text(encoding="utf-8-sig")))
        controllers.discard("BaseApiController")

        audit = (REPO_ROOT / "docs" / "security" / "endpoint-authorization-audit.md").read_text(encoding="utf-8")
        missing = sorted(name for name in controllers if name not in audit)
        self.assertEqual([], missing, f"controllers missing from security audit: {missing}")


if __name__ == "__main__":
    unittest.main()
