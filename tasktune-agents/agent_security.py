"""Shared authentication, concurrency bulkhead, payload guard, and security headers for TaskTune agents."""

from __future__ import annotations

import asyncio
import os

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from service_auth import is_valid_service_key


def add_agent_security(app: FastAPI) -> None:
    """Enforce internal service key auth, payload limits, bounded concurrency, and hardened headers."""

    max_concurrency = max(1, int(os.environ.get("AGENT_MAX_CONCURRENCY", "24")))
    max_body_bytes = max(1024, int(os.environ.get("AGENT_MAX_BODY_BYTES", str(30 * 1024 * 1024))))
    semaphores: dict[int, asyncio.Semaphore] = {}

    @app.middleware("http")
    async def require_internal_service_key(request: Request, call_next):
        if request.method == "GET" and request.url.path in ("/api/health", "/health"):
            response = await call_next(request)
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["Cache-Control"] = "no-store"
            return response

        expected = os.environ.get("TASKTUNE_SERVICE_API_KEY", "")
        if len(expected.encode("utf-8")) < 32:
            return JSONResponse(
                status_code=503,
                content={"detail": "Agent service authentication is not configured."},
            )

        supplied = request.headers.get("X-TaskTune-Service-Key", "")
        if not is_valid_service_key(expected, supplied):
            return JSONResponse(
                status_code=401,
                content={"detail": "Unauthorized agent service request."},
            )

        content_length = request.headers.get("content-length")
        if content_length and content_length.isdigit() and int(content_length) > max_body_bytes:
            return JSONResponse(
                status_code=413,
                content={"detail": f"Request payload exceeds {max_body_bytes} bytes limit."},
            )

        loop_id = id(asyncio.get_running_loop())
        sem = semaphores.get(loop_id)
        if sem is None:
            sem = asyncio.Semaphore(max_concurrency)
            semaphores[loop_id] = sem

        try:
            await asyncio.wait_for(sem.acquire(), timeout=10.0)
        except TimeoutError:
            return JSONResponse(
                status_code=429,
                content={"detail": "Agent worker pool saturated; retry shortly."},
            )

        try:
            response = await call_next(request)
        finally:
            sem.release()

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        return response
