"""Tests for ES-1 deterministic Cloudflare migration inventory generator."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import build_cloudflare_migration_inventory as inv

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_inventory_exact_counts_and_double_run_determinism(tmp_path: Path) -> None:
    out1 = tmp_path / "run1"
    out2 = tmp_path / "run2"
    s1 = inv.generate_all(REPO_ROOT, out1)
    s2 = inv.generate_all(REPO_ROOT, out2)

    assert s1["controller_cs_files_total"] == 45
    assert s1["route_bearing_controllers"] == 44
    assert s1["total_actions"] == 235
    assert s1["dbset_count"] == 43
    assert s1["migration_count"] == 22
    assert s1["agent_count"] == 5
    assert s1["provider_count"] == 11
    assert s1["artifact_sha256"] == s2["artifact_sha256"]

    # Confirm all 11 required external LLM providers are present
    py_data = json.loads((out1 / "python-agents-and-11-providers-inventory.json").read_text(encoding="utf-8"))
    expected_providers = {
        "anthropic", "azure_openai", "custom", "deepseek", "gemini",
        "groq", "mistral", "ollama", "openai", "openrouter", "together",
    }
    assert set(py_data["supported_providers"]) == expected_providers
    assert py_data["byok_encryption"]["has_legacy_v1_prefix"] is True
    assert py_data["byok_encryption"]["has_v2_prefix"] is True

    # Confirm zero stored procs, triggers, views, or JSON functions in SQL migrations
    d1_data = json.loads((out1 / "d1-schema-43-entities-inventory.json").read_text(encoding="utf-8"))
    assert d1_data["construct_totals"].get("STORED_PROCEDURE", 0) == 0
    assert d1_data["construct_totals"].get("TRIGGER", 0) == 0
    assert d1_data["construct_totals"].get("VIEW_OR_FUNCTION", 0) == 0
    assert d1_data["construct_totals"].get("JSON_FUNCTION", 0) == 0
    assert len(d1_data["sequences"]) == 1
    assert len(d1_data["raw_sql_transactional_services"]) == 4
