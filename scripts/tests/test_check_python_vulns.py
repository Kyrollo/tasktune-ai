import datetime as dt
import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "check-python-vulns.py"
spec = importlib.util.spec_from_file_location("check_python_vulns", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def test_unfixed_waived_vuln_passes_before_expiry():
    waivers = {
        ("orjson", "PYSEC-2026-4403"): {
            "id": "PYSEC-2026-4403",
            "package": "orjson",
            "expires_on": "2027-03-31",
            "require_no_upstream_fix": True,
        }
    }
    deps = [{"name": "orjson", "version": "3.13.0", "vulns": [{"id": "PYSEC-2026-4403", "fix_versions": []}]}]
    blocking, waived = mod.evaluate_audit_report(deps, waivers, today=dt.date(2026, 12, 20))
    assert blocking == []
    assert len(waived) == 1


def test_waiver_fails_immediately_when_upstream_fix_ships():
    waivers = {
        ("orjson", "PYSEC-2026-4403"): {
            "id": "PYSEC-2026-4403",
            "package": "orjson",
            "expires_on": "2027-03-31",
            "require_no_upstream_fix": True,
        }
    }
    deps = [{"name": "orjson", "version": "3.13.0", "vulns": [{"id": "PYSEC-2026-4403", "fix_versions": ["3.13.1"]}]}]
    blocking, _ = mod.evaluate_audit_report(deps, waivers, today=dt.date(2026, 12, 20))
    assert len(blocking) == 1 and "upstream fix now available" in blocking[0]


def test_expired_waiver_or_unknown_vuln_blocks():
    waivers = {
        ("orjson", "PYSEC-2026-4403"): {
            "id": "PYSEC-2026-4403",
            "package": "orjson",
            "expires_on": "2026-12-01",
            "require_no_upstream_fix": True,
        }
    }
    deps = [
        {"name": "orjson", "version": "3.13.0", "vulns": [{"id": "PYSEC-2026-4403", "fix_versions": []}]},
        {"name": "httpx", "version": "0.27.0", "vulns": [{"id": "PYSEC-9999-0001", "fix_versions": ["0.28.0"]}]},
    ]
    blocking, _ = mod.evaluate_audit_report(deps, waivers, today=dt.date(2026, 12, 20))
    assert len(blocking) == 2
