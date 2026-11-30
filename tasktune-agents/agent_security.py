"""Shared authentication, concurrency bulkhead, payload guard, and security headers for TaskTune agents."""

from __future__ import annotations

import asyncio
import os
from collections import deque
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from service_auth import is_valid_service_key


class AgentSecurityMiddleware:
    """Pure ASGI middleware so request bytes can be counted before body parsing."""

    def __init__(
        self,
        app: Callable[..., Awaitable[None]],
        max_concurrency: int,
        max_body_bytes: int,
        max_body_read_seconds: float,
    ) -> None:
        self.app = app
        self.max_concurrency = max_concurrency
        self.max_body_bytes = max_body_bytes
        self.max_body_read_seconds = max_body_read_seconds
        self.semaphores: dict[int, asyncio.Semaphore] = {}

    async def __call__(self, scope: dict[str, Any], receive: Callable[..., Awaitable[dict[str, Any]]], send: Callable[..., Awaitable[None]]) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        method = scope["method"].upper()
        path = scope.get("path", "")

        is_public_health = method == "GET" and path in ("/api/health", "/health")
        if not is_public_health:
            expected = os.environ.get("TASKTUNE_SERVICE_API_KEY", "")
            if len(expected.encode("utf-8")) < 32:
                await self._send_json(scope, receive, send, 503, "Agent service authentication is not configured.")
                return

            supplied = headers.get(b"x-tasktune-service-key", b"").decode("latin-1")
            if not is_valid_service_key(expected, supplied):
                await self._send_json(scope, receive, send, 401, "Unauthorized agent service request.")
                return

        content_length = headers.get(b"content-length", b"").decode("ascii", errors="ignore")
        if content_length.isdigit() and int(content_length) > self.max_body_bytes:
            await self._send_json(
                scope, receive, send, 413,
                f"Request payload exceeds {self.max_body_bytes} bytes limit.",
            )
            return

        loop_id = id(asyncio.get_running_loop())
        sem = self.semaphores.get(loop_id)
        if sem is None:
            sem = asyncio.Semaphore(self.max_concurrency)
            self.semaphores[loop_id] = sem

        try:
            await asyncio.wait_for(sem.acquire(), timeout=10.0)
        except TimeoutError:
            await self._send_json(scope, receive, send, 429, "Agent worker pool saturated; retry shortly.")
            return

        # Read the bounded body before calling the application. This ensures an
        # early response cannot start with 200 and only later discover that a
        # chunked body exceeded the limit. Buffering is capped at the configured
        # limit and concurrency is held while the body is read.
        buffered_messages: deque[dict[str, Any]] = deque()
        received_bytes = 0
        try:
            deadline = asyncio.get_running_loop().time() + self.max_body_read_seconds
            try:
                while True:
                    remaining = deadline - asyncio.get_running_loop().time()
                    if remaining <= 0:
                        raise TimeoutError
                    message = await asyncio.wait_for(receive(), timeout=remaining)
                    if message["type"] == "http.request":
                        received_bytes += len(message.get("body", b""))
                        if received_bytes > self.max_body_bytes:
                            await self._send_json(
                                scope, receive, send, 413,
                                f"Request payload exceeds {self.max_body_bytes} bytes limit.",
                            )
                            return
                        buffered_messages.append(message)
                        if not message.get("more_body", False):
                            break
                    else:
                        buffered_messages.append(message)
                        break
            except TimeoutError:
                await self._send_json(
                    scope, receive, send, 408,
                    "Request body was not received before the read deadline.",
                )
                return

            async def replay_receive() -> dict[str, Any]:
                if buffered_messages:
                    return buffered_messages.popleft()
                return await receive()

            hardened_send = self._hardened_send(send)
            await self.app(scope, replay_receive, hardened_send)
        finally:
            sem.release()

    @staticmethod
    def _hardened_send(send: Callable[..., Awaitable[None]]) -> Callable[..., Awaitable[None]]:
        async def send_with_security_headers(message: dict[str, Any]) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {key.lower() for key, _ in headers}
                if b"x-content-type-options" not in present:
                    headers.append((b"x-content-type-options", b"nosniff"))
                if b"cache-control" not in present:
                    headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)

        return send_with_security_headers

    async def _send_json(
        self,
        scope: dict[str, Any],
        receive: Callable[..., Awaitable[dict[str, Any]]],
        send: Callable[..., Awaitable[None]],
        status_code: int,
        detail: str,
    ) -> None:
        response = JSONResponse(status_code=status_code, content={"detail": detail})
        await response(scope, receive, self._hardened_send(send))


def add_agent_security(app: FastAPI) -> None:
    """Enforce internal service key auth, payload limits, bounded concurrency, and hardened headers."""

    max_concurrency = max(1, int(os.environ.get("AGENT_MAX_CONCURRENCY", "24")))
    max_body_bytes = max(1024, int(os.environ.get("AGENT_MAX_BODY_BYTES", str(30 * 1024 * 1024))))
    max_body_read_seconds = min(600.0, max(0.05, float(os.environ.get("AGENT_BODY_READ_TIMEOUT_SECONDS", "60"))))
    app.add_middleware(
        AgentSecurityMiddleware,
        max_concurrency=max_concurrency,
        max_body_bytes=max_body_bytes,
        max_body_read_seconds=max_body_read_seconds,
    )
