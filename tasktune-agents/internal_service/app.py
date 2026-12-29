"""Internal-only CPython Agent Service for Option 2 (.NET 10 + CPython + Cloudflare Tunnel).

Binds to 127.0.0.1 ONLY — NEVER exposed directly to the public internet.
All calls from the co-located .NET 10 backend or signed internal gateway MUST present:
  - X-TaskTune-Tenant-Id (positive integer companyId)
  - X-TaskTune-Timestamp (unix seconds, replay window +-300s)
  - X-TaskTune-Signature (hex HMAC-SHA256 of "{tenant_id}:{timestamp}:{raw_body}")
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from typing import Any

from fastapi import FastAPI, HTTPException, Request

REPLAY_WINDOW_SECONDS = 300
MAX_BODY_BYTES = 256 * 1024  # 256 KiB hard request size guard
SUPPORTED_AGENTS = (
    "agent1_chatbot",
    "agent2_task_guidance",
    "agent3_progress_tracking",
    "agent4_Report_Agent",
    "agent5_email",
)


def compute_envelope_signature(secret: str, tenant_id: str, timestamp: str, raw_body: bytes) -> str:
    mac = hmac.new(secret.encode("utf-8"), digestmod=hashlib.sha256)
    mac.update(f"{tenant_id}:{timestamp}:".encode("utf-8"))
    mac.update(raw_body)
    return mac.hexdigest()


def resolve_hmac_secret(secret: str, keyring: dict[str, str] | None, key_id: str | None) -> str:
    if keyring:
        if key_id:
            if key_id not in keyring:
                raise HTTPException(status_code=403, detail=f"Unknown HMAC key id: {key_id}")
            return keyring[key_id]
        # Default to first key only if no key_id header provided and single secret absent
        if secret:
            return secret
        return next(iter(keyring.values()))
    if not secret:
        raise HTTPException(status_code=503, detail="Internal HMAC secret not configured.")
    return secret


def verify_internal_envelope(
    secret: str,
    tenant_id: str | None,
    timestamp: str | None,
    signature: str | None,
    raw_body: bytes,
    *,
    keyring: dict[str, str] | None = None,
    key_id: str | None = None,
    now_sec: float | None = None,
) -> int:
    active_secret = resolve_hmac_secret(secret, keyring, key_id)
    if not tenant_id or not timestamp or not signature:
        raise HTTPException(status_code=401, detail="Missing internal authentication envelope headers.")
    if not tenant_id.isdigit() or int(tenant_id) <= 0:
        raise HTTPException(status_code=403, detail="Invalid tenant id.")
    try:
        ts_val = int(timestamp)
    except ValueError:
        raise HTTPException(status_code=403, detail="Invalid timestamp.") from None
    now = int(now_sec if now_sec is not None else time.time())
    if abs(now - ts_val) > REPLAY_WINDOW_SECONDS:
        raise HTTPException(status_code=403, detail="Envelope timestamp expired or skewed.")
    expected = compute_envelope_signature(active_secret, tenant_id, timestamp, raw_body)
    if not hmac.compare_digest(expected, signature.lower()):
        raise HTTPException(status_code=403, detail="Invalid HMAC signature.")
    return int(tenant_id)


def create_internal_app(
    *,
    hmac_secret: str | None = None,
    hmac_keyring: dict[str, str] | None = None,
    runner_map: dict[str, Any] | None = None,
) -> FastAPI:
    app = FastAPI(title="TaskTune Internal CPython Agent Service (Option 2)")
    secret = hmac_secret if hmac_secret is not None else os.environ.get("TASKTUNE_AGENT_HMAC_SECRET", "")
    raw_ring = os.environ.get("TASKTUNE_AGENT_HMAC_KEYRING_JSON", "")
    keyring = hmac_keyring if hmac_keyring is not None else (json.loads(raw_ring) if raw_ring else None)

    @app.get("/internal/health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "runtime": "cpython-pure-state-runner",
            "public_exposure": "forbidden-loopback-only",
            "max_body_bytes": MAX_BODY_BYTES,
            "agents": list(SUPPORTED_AGENTS),
        }

    @app.post("/internal/agents/{agent_key}/run")
    async def run_agent(agent_key: str, request: Request) -> dict[str, Any]:
        if agent_key not in SUPPORTED_AGENTS:
            raise HTTPException(status_code=404, detail=f"Unknown agent: {agent_key}")
        raw_body = await request.body()
        if len(raw_body) > MAX_BODY_BYTES:
            raise HTTPException(status_code=413, detail=f"Request body exceeds {MAX_BODY_BYTES} bytes.")
        company_id = verify_internal_envelope(
            secret,
            request.headers.get("x-tasktune-tenant-id"),
            request.headers.get("x-tasktune-timestamp"),
            request.headers.get("x-tasktune-signature"),
            raw_body,
            keyring=keyring,
            key_id=request.headers.get("x-tasktune-key-id"),
        )
        payload = await request.json()
        body_company = payload.get("company_id")
        if body_company is not None and int(body_company) != company_id:
            raise HTTPException(status_code=403, detail="Tenant context mismatch between envelope and payload.")

        if runner_map and agent_key in runner_map:
            out = await runner_map[agent_key](payload)
        else:
            # Default lazy dispatch to the real PureAsyncStateRunner entrypoints
            if agent_key == "agent1_chatbot":
                from agent1_chatbot.graph import arun_chatbot_pure
                from agent1_chatbot.models import ChatbotRequest

                out = await arun_chatbot_pure(ChatbotRequest(**payload["input"]))
            elif agent_key == "agent2_task_guidance":
                from agent2_task_guidance.graph import arun_task_guidance_pure

                out = await arun_task_guidance_pure(payload["input"])
            elif agent_key == "agent3_progress_tracking":
                from agent3_progress_tracking.graph import arun_progress_tracking_pure

                out = await arun_progress_tracking_pure(payload["input"])
            elif agent_key == "agent4_Report_Agent":
                from agent4_Report_Agent.agents.progress_agent import arun_progress_agent_pure

                out = await arun_progress_agent_pure(payload["input"])
            else:
                from agent5_email.graph import arun_email_recommendation_pure
                from agent5_email.models import EmailRecommendationRequest

                out = await arun_email_recommendation_pure(EmailRecommendationRequest(**payload["input"]))

        return {
            "ok": True,
            "agent": agent_key,
            "company_id": company_id,
            "runtime": "PureAsyncStateRunner",
            "result": out,
        }

    return app


app = create_internal_app()
