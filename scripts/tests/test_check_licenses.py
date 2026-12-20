import importlib.util
import json
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "check-licenses.py"
spec = importlib.util.spec_from_file_location("check_licenses", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


@pytest.mark.parametrize("lic", ["MIT", "Apache-2.0", "BSD-3-Clause", "unspecified", "", "MS-PL"])
def test_allowed(lic):
    assert not mod.is_violation(lic)


@pytest.mark.parametrize("lic", ["AGPL-3.0", "GPL-3.0", "SSPL-1.0", "GNU General Public License v3"])
def test_denied(lic):
    assert mod.is_violation(lic)


def test_dual_license_with_permissive_option_is_allowed():
    assert not mod.is_violation("GPL-2.0 OR MIT")


def test_npm_lock_violation_detected(tmp_path):
    lock = tmp_path / "package-lock.json"
    lock.write_text(json.dumps({"packages": {"": {}, "node_modules/a": {"license": "MIT"},
                                              "node_modules/b": {"license": "AGPL-3.0"}}}))
    count, bad = mod.check_npm(lock)
    assert count == 2 and bad == [("node_modules/b", "AGPL-3.0")]


def test_strict_nuget_requires_restore(tmp_path):
    with pytest.raises(SystemExit):
        mod.check_nuget(tmp_path, strict=True)


def test_policy_file_loads():
    p = mod.load_policy()
    assert p["nuget_projects"] and p["denied_pattern"]
