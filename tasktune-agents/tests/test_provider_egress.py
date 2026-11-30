from __future__ import annotations

import asyncio
import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

AGENTS_ROOT = Path(__file__).resolve().parents[1]
if str(AGENTS_ROOT) not in sys.path:
    sys.path.insert(0, str(AGENTS_ROOT))

from tasktune_shared.provider_egress import (
    SafeAsyncNetworkBackend,
    CookieFreeAsyncTransport,
    CookieFreeSyncTransport,
    SafeSyncNetworkBackend,
    build_safe_httpx_client,
)


class _SyncStream:
    pass


class _AsyncStream:
    pass


class _SyncDelegate:
    def __init__(self) -> None:
        self.hosts: list[str] = []

    def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        self.hosts.append(host)
        return _SyncStream()


class _AsyncDelegate:
    def __init__(self) -> None:
        self.hosts: list[str] = []

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        self.hosts.append(host)
        return _AsyncStream()


def _answers(*ips: str):
    return [
        (socket.AF_INET6 if ":" in ip else socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443, 0, 0) if ":" in ip else (ip, 443))
        for ip in ips
    ]


class ProviderEgressTests(unittest.TestCase):
    def test_sync_transport_does_not_retain_provider_cookies_between_calls(self) -> None:
        observed_cookie_headers: list[bool] = []

        def respond(request: httpx.Request) -> httpx.Response:
            observed_cookie_headers.append("cookie" in request.headers)
            return httpx.Response(200, headers={"set-cookie": "session=provider-response"}, json={"ok": True})

        transport = CookieFreeSyncTransport(httpx.MockTransport(respond))
        with httpx.Client(transport=transport) as client:
            first = client.get("https://provider.example/first")
            second = client.get("https://provider.example/second")

        self.assertEqual(observed_cookie_headers, [False, False])
        self.assertNotIn("set-cookie", first.headers)
        self.assertNotIn("set-cookie", second.headers)

    def test_async_transport_does_not_retain_provider_cookies_between_calls(self) -> None:
        observed_cookie_headers: list[bool] = []

        async def respond(request: httpx.Request) -> httpx.Response:
            observed_cookie_headers.append("cookie" in request.headers)
            return httpx.Response(200, headers={"set-cookie": "session=provider-response"}, json={"ok": True})

        async def exercise() -> None:
            transport = CookieFreeAsyncTransport(httpx.MockTransport(respond))
            async with httpx.AsyncClient(transport=transport) as client:
                await client.get("https://provider.example/first")
                await client.get("https://provider.example/second")

        asyncio.run(exercise())
        self.assertEqual(observed_cookie_headers, [False, False])

    def test_sync_backend_rejects_dns_rebinding_to_loopback(self) -> None:
        delegate = _SyncDelegate()
        backend = SafeSyncNetworkBackend(delegate=delegate, resolver=lambda *_args, **_kwargs: _answers("127.0.0.1"))

        with self.assertRaisesRegex(OSError, "Provider connection blocked"):
            backend.connect_tcp("provider.example", 443)

        self.assertEqual(delegate.hosts, [])

    def test_sync_backend_pins_public_dns_result_instead_of_re_resolving_hostname(self) -> None:
        delegate = _SyncDelegate()
        backend = SafeSyncNetworkBackend(delegate=delegate, resolver=lambda *_args, **_kwargs: _answers("8.8.8.8"))

        backend.connect_tcp("provider.example", 443)

        self.assertEqual(delegate.hosts, ["8.8.8.8"])

    def test_sync_backend_rejects_mixed_public_and_private_dns_answers(self) -> None:
        delegate = _SyncDelegate()
        backend = SafeSyncNetworkBackend(
            delegate=delegate,
            resolver=lambda *_args, **_kwargs: _answers("8.8.8.8", "10.0.0.7"),
        )

        with self.assertRaisesRegex(OSError, "Provider connection blocked"):
            backend.connect_tcp("provider.example", 443)

        self.assertEqual(delegate.hosts, [])

    def test_sync_backend_rejects_nat64_address_that_embeds_link_local_ipv4(self) -> None:
        delegate = _SyncDelegate()
        backend = SafeSyncNetworkBackend(
            delegate=delegate,
            resolver=lambda *_args, **_kwargs: _answers("64:ff9b::a9fe:a9fe"),
        )

        with self.assertRaisesRegex(OSError, "Provider connection blocked"):
            backend.connect_tcp("provider.example", 443)

        self.assertEqual(delegate.hosts, [])

    def test_async_backend_pins_public_dns_result(self) -> None:
        delegate = _AsyncDelegate()
        backend = SafeAsyncNetworkBackend(delegate=delegate, resolver=lambda *_args, **_kwargs: _answers("8.8.4.4"))

        asyncio.run(backend.connect_tcp("provider.example", 443))

        self.assertEqual(delegate.hosts, ["8.8.4.4"])

    def test_async_backend_rejects_dns_rebinding_to_link_local(self) -> None:
        delegate = _AsyncDelegate()
        backend = SafeAsyncNetworkBackend(delegate=delegate, resolver=lambda *_args, **_kwargs: _answers("169.254.169.254"))

        with self.assertRaisesRegex(OSError, "Provider connection blocked"):
            asyncio.run(backend.connect_tcp("provider.example", 443))

        self.assertEqual(delegate.hosts, [])

    def test_httpx_clients_use_safe_transport_and_do_not_follow_redirects_or_proxy_env(self) -> None:
        sync_client = build_safe_httpx_client()
        async_client = build_safe_httpx_client(asynchronous=True)
        try:
            self.assertFalse(sync_client.follow_redirects)
            self.assertFalse(sync_client._trust_env)
            self.assertIsInstance(sync_client._transport.delegate._pool._network_backend, SafeSyncNetworkBackend)
            self.assertFalse(async_client.follow_redirects)
            self.assertFalse(async_client._trust_env)
            self.assertIsInstance(async_client._transport.delegate._pool._network_backend, SafeAsyncNetworkBackend)
        finally:
            sync_client.close()
            asyncio.run(async_client.aclose())

    def test_exact_operator_allowlist_allows_configured_private_ip_only(self) -> None:
        delegate = _SyncDelegate()
        backend = SafeSyncNetworkBackend(delegate=delegate, resolver=lambda *_args, **_kwargs: _answers("10.20.0.12"))
        with patch.dict("os.environ", {"TASKTUNE_AGENT_ALLOWED_PRIVATE_PROVIDER_DESTINATIONS": "provider.internal=10.20.0.12"}):
            backend.connect_tcp("provider.internal", 443)
        self.assertEqual(delegate.hosts, ["10.20.0.12"])

    def test_private_destination_allowlist_is_bound_to_exact_hostname(self) -> None:
        delegate = _SyncDelegate()
        backend = SafeSyncNetworkBackend(delegate=delegate, resolver=lambda *_args, **_kwargs: _answers("10.20.0.12"))
        with patch.dict("os.environ", {"TASKTUNE_AGENT_ALLOWED_PRIVATE_PROVIDER_DESTINATIONS": "other.internal=10.20.0.12"}):
            with self.assertRaisesRegex(OSError, "Provider connection blocked"):
                backend.connect_tcp("provider.internal", 443)
        self.assertEqual(delegate.hosts, [])


if __name__ == "__main__":
    unittest.main()
