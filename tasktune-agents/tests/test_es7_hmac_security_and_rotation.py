"""ES-7 security tests: HMAC key rotation, 413 size limit, and Node WebCrypto <-> Python interop."""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import time

from fastapi.testclient import TestClient

AGENTS_ROOT = pathlib.Path(__file__).resolve().parents[1]
REPO_ROOT = AGENTS_ROOT.parent
if str(AGENTS_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENTS_ROOT))

from internal_service.app import (  # noqa: E402
    MAX_BODY_BYTES,
    compute_envelope_signature,
    create_internal_app,
    verify_internal_envelope,
)

KEYRING = {
    "k1": "k1-old-rotation-secret-at-least-32-bytes",
    "k2": "k2-new-active-secret-at-least-32-bytes-ok",
}


def test_hmac_key_rotation_and_unknown_key_rejected():
    async def ok_runner(p):
        return {"ok": True, "echo": p["input"]}

    client = TestClient(
        create_internal_app(
            hmac_keyring=KEYRING,
            runner_map={"agent1_chatbot": ok_runner},
        )
    )
    body = json.dumps({"company_id": 7, "input": {"message": "hello"}}).encode("utf-8")
    ts = str(int(time.time()))

    # Both k1 (old) and k2 (new) succeed during rotation window
    for kid in ("k1", "k2"):
        sig = compute_envelope_signature(KEYRING[kid], "7", ts, body)
        resp = client.post(
            "/internal/agents/agent1_chatbot/run",
            content=body,
            headers={
                "content-type": "application/json",
                "x-tasktune-tenant-id": "7",
                "x-tasktune-timestamp": ts,
                "x-tasktune-key-id": kid,
                "x-tasktune-signature": sig,
            },
        )
        assert resp.status_code == 200, resp.text

    # Unknown keyId -> 403 fail closed
    resp_bad = client.post(
        "/internal/agents/agent1_chatbot/run",
        content=body,
        headers={
            "content-type": "application/json",
            "x-tasktune-tenant-id": "7",
            "x-tasktune-timestamp": ts,
            "x-tasktune-key-id": "k999",
            "x-tasktune-signature": "00",
        },
    )
    assert resp_bad.status_code == 403


def test_oversized_payload_rejected_413():
    async def ok_runner(_p):
        return {"ok": True}

    client = TestClient(
        create_internal_app(hmac_keyring=KEYRING, runner_map={"agent1_chatbot": ok_runner})
    )
    huge = b"a" * (MAX_BODY_BYTES + 128)
    ts = str(int(time.time()))
    resp = client.post(
        "/internal/agents/agent1_chatbot/run",
        content=huge,
        headers={
            "content-type": "application/json",
            "x-tasktune-tenant-id": "7",
            "x-tasktune-timestamp": ts,
            "x-tasktune-key-id": "k2",
            "x-tasktune-signature": "irrelevant",
        },
    )
    assert resp.status_code == 413


def test_cross_runtime_node_webcrypto_hmac_matches_python():
    client_mjs = (REPO_ROOT / "workers" / "api" / "src" / "services" / "agent_gateway_client.mjs").as_uri()
    body = json.dumps({"company_id": 42, "input": {"message": "مرحبا Hello"}}, ensure_ascii=False).encode("utf-8")
    ts = int(time.time())
    body_hex = body.hex()

    script = f"""
import {{ signAgentEnvelope }} from "{client_mjs}";
const raw = Uint8Array.from(Buffer.from("{body_hex}", "hex"));
const sig = await signAgentEnvelope({{
  secret: "{KEYRING['k2']}",
  tenantId: 42,
  timestampSec: {ts},
  rawBodyBytes: raw,
}});
console.log(sig);
"""
    proc = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
    node_sig = proc.stdout.strip()
    verified_tenant = verify_internal_envelope(
        "",
        "42",
        str(ts),
        node_sig,
        body,
        keyring=KEYRING,
        key_id="k2",
        now_sec=ts,
    )
    assert verified_tenant == 42
