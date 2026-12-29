"""ES-7 internal service auth/isolation + 5-agent EN/AR evaluation harness tests."""
from __future__ import annotations

import json
import pathlib
import sys
import time

from fastapi.testclient import TestClient

AGENTS_ROOT = pathlib.Path(__file__).resolve().parents[1]
if str(AGENTS_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENTS_ROOT))

from internal_service.app import compute_envelope_signature, create_internal_app  # noqa: E402

SECRET = "es7-internal-hmac-secret-at-least-32-bytes"
EVAL_DATASET = json.loads(
    (AGENTS_ROOT / "eval" / "eval_dataset_5agents.json").read_text(encoding="utf-8")
)


def _signed_headers(tenant_id: int, raw_body: bytes, *, ts: int | None = None, sig_override: str | None = None) -> dict[str, str]:
    stamp = str(ts if ts is not None else int(time.time()))
    sig = sig_override if sig_override is not None else compute_envelope_signature(SECRET, str(tenant_id), stamp, raw_body)
    return {
        "content-type": "application/json",
        "x-tasktune-tenant-id": str(tenant_id),
        "x-tasktune-timestamp": stamp,
        "x-tasktune-signature": sig,
    }


def _make_stub_app() -> TestClient:
    async def stub_a1(p):
        return {"reply": f"grounded:{p['input']['message']}"}

    async def stub_a2(p):
        return {"guidance_text": p["input"]["task_name"], "risk_factors": ["low"], "estimated_time": "1h"}

    async def stub_a3(p):
        done = p["input"]["completed_tasks"]
        total = p["input"]["total_tasks"]
        return {"progress_summary": f"{done}/{total}", "risk_level": "low" if done / total >= 0.5 else "high"}

    async def stub_a4(p):
        return {"branch": "analyze_with_ai" if p["input"].get("valid") else "log_error"}

    async def stub_a5(p):
        return {"subject": p["input"]["current_subject"], "body": p["input"]["prompt"]}

    return TestClient(
        create_internal_app(
            hmac_secret=SECRET,
            runner_map={
                "agent1_chatbot": stub_a1,
                "agent2_task_guidance": stub_a2,
                "agent3_progress_tracking": stub_a3,
                "agent4_Report_Agent": stub_a4,
                "agent5_email": stub_a5,
            },
        )
    )


def test_internal_service_rejects_unauthenticated_tampered_replayed_and_mismatched_tenant():
    client = _make_stub_app()
    assert client.get("/internal/health").status_code == 200

    body = json.dumps({"company_id": 101, "input": {"message": "hi"}}).encode("utf-8")
    # Missing envelope headers -> 401
    assert client.post("/internal/agents/agent1_chatbot/run", content=body).status_code == 401
    # Bad signature -> 403
    assert client.post(
        "/internal/agents/agent1_chatbot/run",
        content=body,
        headers=_signed_headers(101, body, sig_override="deadbeef"),
    ).status_code == 403
    # Expired timestamp -> 403
    assert client.post(
        "/internal/agents/agent1_chatbot/run",
        content=body,
        headers=_signed_headers(101, body, ts=int(time.time()) - 900),
    ).status_code == 403
    # Tenant mismatch between HMAC envelope (202) and payload (101) -> 403
    assert client.post(
        "/internal/agents/agent1_chatbot/run",
        content=body,
        headers=_signed_headers(202, body),
    ).status_code == 403


def test_eval_dataset_all_5_agents_en_ar_structure_and_routing_parity():
    client = _make_stub_app()
    per_agent_pass: dict[str, int] = {}
    for case in EVAL_DATASET["cases"]:
        payload = {"company_id": 101, "input": case["input"]}
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        resp = client.post(
            f"/internal/agents/{case['agent']}/run",
            content=raw,
            headers=_signed_headers(101, raw),
        )
        assert resp.status_code == 200, f"Case {case['id']} failed: {resp.text}"
        data = resp.json()
        assert data["ok"] is True
        assert data["company_id"] == 101
        assert data["runtime"] == "PureAsyncStateRunner"
        result = data["result"]
        for k in case.get("expected_keys", []):
            assert k in result and str(result[k]).strip(), f"Case {case['id']} missing key {k}"
        if "expected_branch" in case:
            assert result["branch"] == case["expected_branch"]
        per_agent_pass[case["agent"]] = per_agent_pass.get(case["agent"], 0) + 1

    # Every one of the 5 agents has both EN & AR (or valid/error) cases passing
    assert len(per_agent_pass) == 5
    assert all(v == 2 for v in per_agent_pass.values())
