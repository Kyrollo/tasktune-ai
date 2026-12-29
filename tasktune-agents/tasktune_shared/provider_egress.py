"""DNS-rebinding-resistant egress for user-configured LLM endpoints.

The validated IP is passed to the socket backend directly. TLS still receives
the original URL hostname from httpcore, preserving certificate and SNI checks.
Private destinations require an operator-managed exact host-to-IP allowlist.
"""

from __future__ import annotations

import asyncio
import ipaddress
import os
import socket
import sys
from collections.abc import Callable, Iterable
from functools import lru_cache
from typing import Any
from urllib.parse import urlsplit

import httpcore
import httpx


Resolver = Callable[..., Iterable[tuple[Any, ...]]]
WELL_KNOWN_NAT64_PREFIX = ipaddress.IPv6Network("64:ff9b::/96")
CGNAT_PREFIX = ipaddress.IPv4Network("100.64.0.0/10")
BLOCKED_HOST_SUFFIXES = (".localhost", ".local", ".internal", ".home.arpa")


def is_workers_runtime() -> bool:
    """Detect Cloudflare Python Workers / Pyodide Emscripten runtime."""
    return (
        sys.platform == "emscripten"
        or os.getenv("TASKTUNE_WORKERS_RUNTIME", "").strip().lower() in ("1", "true", "yes")
    )


def validate_workers_egress_url(url: str, *, allow_private: bool = False) -> str:
    """Thread-free, socket-free SSRF guard for Cloudflare Python Workers.

    Cloudflare's edge cannot reach customer localhost/RFC1918 networks (e.g., private LAN Ollama).
    Raises OSError with an explicit message for blocked schemes, credentials, or private destinations.
    """
    raw = str(url or "").strip()
    if not raw:
        raise OSError("Provider URL is required.")
    parsed = urlsplit(raw)
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise OSError("Provider URL is missing a valid hostname.")
    if parsed.username or parsed.password:
        raise OSError("Provider URL must not contain embedded credentials.")
    if scheme not in ("https", "http"):
        raise OSError(f"Provider URL scheme '{scheme}' is not allowed.")

    approved_private = _allowed_private_destinations().get(host, set())

    # Check literal IPv4 / IPv6 addresses directly without DNS or sockets
    try:
        ip = ipaddress.ip_address(host.split("%", 1)[0])
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        is_cgnat = ip.version == 4 and ip in CGNAT_PREFIX
        is_unsafe_nat64 = ip.version == 6 and ip in WELL_KNOWN_NAT64_PREFIX
        if (not ip.is_global or is_cgnat or is_unsafe_nat64) and str(ip) not in approved_private and not allow_private:
            raise OSError(
                "Provider connection blocked on Cloudflare Workers: private, loopback, link-local, or reserved IP "
                "destinations (including local Ollama http://localhost:11434/v1) are unreachable from Cloudflare's edge. "
                "Expose self-hosted endpoints via a tenant-operated public HTTPS tunnel."
            )
    except ValueError:
        # Hostname checks (no socket.getaddrinfo in Workers/Pyodide)
        if not allow_private and not approved_private:
            if host == "localhost" or "." not in host or any(host.endswith(s) for s in BLOCKED_HOST_SUFFIXES):
                raise OSError(
                    f"Provider connection blocked on Cloudflare Workers: hostname '{host}' is private/internal "
                    "and unreachable from Cloudflare's edge (for Ollama, use a public HTTPS endpoint)."
                )

    if scheme == "http" and not allow_private and not approved_private:
        raise OSError("Provider connection blocked on Cloudflare Workers: HTTPS is required for external endpoints.")
    return raw


class WorkersSafeAsyncTransport(httpx.AsyncBaseTransport):
    """Thread-free, cookie-free async transport enforcing Workers URL/IP SSRF rules without raw sockets."""

    def __init__(self, delegate: httpx.AsyncBaseTransport | None = None, *, allow_private: bool = False) -> None:
        self.delegate = delegate or httpx.AsyncHTTPTransport(trust_env=False)
        self.allow_private = allow_private

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        validate_workers_egress_url(str(request.url), allow_private=self.allow_private)
        request.headers.pop("cookie", None)
        response = await self.delegate.handle_async_request(request)
        response.headers.pop("set-cookie", None)
        return response

    async def aclose(self) -> None:
        await self.delegate.aclose()


def build_workers_safe_async_httpx_client(*, timeout: float = 90.0, allow_private: bool = False) -> httpx.AsyncClient:
    """Build a Workers-compatible async HTTPX client (zero threads, zero raw TCP socket patching)."""
    return httpx.AsyncClient(
        transport=WorkersSafeAsyncTransport(allow_private=allow_private),
        trust_env=False,
        follow_redirects=False,
        timeout=timeout,
    )


def _allowed_private_destinations() -> dict[str, set[str]]:
    """Read `host=ip,ip;host2=ip` operator allowlist entries."""
    result: dict[str, set[str]] = {}
    raw = os.getenv("TASKTUNE_AGENT_ALLOWED_PRIVATE_PROVIDER_DESTINATIONS", "")
    for entry in raw.split(";"):
        if "=" not in entry:
            continue
        host, addresses = entry.split("=", 1)
        normalized_host = host.strip().lower().rstrip(".")
        if not normalized_host:
            continue
        parsed: set[str] = set()
        for candidate in addresses.split(","):
            try:
                parsed.add(str(ipaddress.ip_address(candidate.strip().split("%", 1)[0])))
            except ValueError:
                continue
        if parsed:
            result[normalized_host] = parsed
    return result


def _resolve_allowed_addresses(host: str, port: int, resolver: Resolver) -> list[tuple[int, str]]:
    normalized_host = host.strip().lower().rstrip(".")
    try:
        literal = ipaddress.ip_address(normalized_host.split("%", 1)[0])
        answers = [(socket.AF_INET6 if literal.version == 6 else socket.AF_INET, str(literal))]
    except ValueError:
        try:
            records = resolver(normalized_host, port, type=socket.SOCK_STREAM)
        except OSError as exc:
            raise OSError("Provider hostname could not be resolved safely.") from exc
        answers = []
        for family, _socktype, _protocol, _canonname, sockaddr in records:
            try:
                address = str(ipaddress.ip_address(str(sockaddr[0]).split("%", 1)[0]))
            except (IndexError, ValueError, TypeError) as exc:
                raise OSError("Provider hostname returned an invalid network address.") from exc
            answers.append((family, address))

    if not answers:
        raise OSError("Provider hostname returned no usable addresses.")

    approved_private = _allowed_private_destinations().get(normalized_host, set())
    for _family, address in answers:
        ip = ipaddress.ip_address(address)
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
            address = str(ip)
        is_unsafe_nat64 = ip.version == 6 and ip in WELL_KNOWN_NAT64_PREFIX
        if (not ip.is_global or is_unsafe_nat64) and address not in approved_private:
            raise OSError("Provider connection blocked: DNS resolved to a private or reserved destination.")
    return answers


class SafeSyncNetworkBackend(httpcore.NetworkBackend):
    def __init__(self, delegate: httpcore.NetworkBackend | None = None, resolver: Resolver = socket.getaddrinfo) -> None:
        self._delegate = delegate or httpcore.SyncBackend()
        self._resolver = resolver

    def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        answers = _resolve_allowed_addresses(host, port, self._resolver)
        last_error: OSError | None = None
        for _family, address in answers:
            try:
                return self._delegate.connect_tcp(address, port, timeout, local_address, socket_options)
            except OSError as exc:
                last_error = exc
        raise last_error or OSError("Provider connection failed for all resolved addresses.")

    def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise OSError("Unix socket provider connections are not allowed.")


class SafeAsyncNetworkBackend(httpcore.AsyncNetworkBackend):
    def __init__(self, delegate: httpcore.AsyncNetworkBackend | None = None, resolver: Resolver = socket.getaddrinfo) -> None:
        self._delegate = delegate or httpcore.AnyIOBackend()
        self._resolver = resolver

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        loop = asyncio.get_running_loop()
        answers = await loop.run_in_executor(
            None,
            lambda: _resolve_allowed_addresses(host, port, self._resolver),
        )
        last_error: OSError | None = None
        for _family, address in answers:
            try:
                return await self._delegate.connect_tcp(address, port, timeout, local_address, socket_options)
            except OSError as exc:
                last_error = exc
        raise last_error or OSError("Provider connection failed for all resolved addresses.")

    async def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise OSError("Unix socket provider connections are not allowed.")

    async def sleep(self, seconds: float) -> None:
        await asyncio.sleep(seconds)


class CookieFreeSyncTransport(httpx.BaseTransport):
    """Prevent provider response cookies from crossing tenant requests."""

    def __init__(self, delegate: httpx.BaseTransport) -> None:
        self.delegate = delegate

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        request.headers.pop("cookie", None)
        response = self.delegate.handle_request(request)
        response.headers.pop("set-cookie", None)
        return response

    def close(self) -> None:
        self.delegate.close()


class CookieFreeAsyncTransport(httpx.AsyncBaseTransport):
    """Async counterpart that prevents provider response cookies persisting."""

    def __init__(self, delegate: httpx.AsyncBaseTransport) -> None:
        self.delegate = delegate

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        request.headers.pop("cookie", None)
        response = await self.delegate.handle_async_request(request)
        response.headers.pop("set-cookie", None)
        return response

    async def aclose(self) -> None:
        await self.delegate.aclose()


def build_safe_httpx_client(*, asynchronous: bool = False):
    """Build a direct HTTPX client whose TCP socket target is DNS-pinned.

    HTTP proxy environment variables are deliberately disabled: otherwise an
    ambient proxy could route around the destination checks.
    """
    import httpx

    if asynchronous:
        transport = httpx.AsyncHTTPTransport(trust_env=False)
        previous = transport._pool
        transport._pool = httpcore.AsyncConnectionPool(
            ssl_context=previous._ssl_context,
            max_connections=previous._max_connections,
            max_keepalive_connections=previous._max_keepalive_connections,
            keepalive_expiry=previous._keepalive_expiry,
            http1=previous._http1,
            http2=previous._http2,
            retries=previous._retries,
            local_address=previous._local_address,
            uds=previous._uds,
            network_backend=SafeAsyncNetworkBackend(),
            socket_options=previous._socket_options,
        )
        return httpx.AsyncClient(transport=CookieFreeAsyncTransport(transport), trust_env=False, follow_redirects=False, timeout=90.0)

    transport = httpx.HTTPTransport(trust_env=False)
    previous = transport._pool
    transport._pool = httpcore.ConnectionPool(
        ssl_context=previous._ssl_context,
        max_connections=previous._max_connections,
        max_keepalive_connections=previous._max_keepalive_connections,
        keepalive_expiry=previous._keepalive_expiry,
        http1=previous._http1,
        http2=previous._http2,
        retries=previous._retries,
        local_address=previous._local_address,
        uds=previous._uds,
        network_backend=SafeSyncNetworkBackend(),
        socket_options=previous._socket_options,
    )
    return httpx.Client(transport=CookieFreeSyncTransport(transport), trust_env=False, follow_redirects=False, timeout=90.0)


@lru_cache(maxsize=2)
def get_shared_safe_httpx_client(*, asynchronous: bool = False):
    """Reuse one bounded connection pool per sync/async mode across agent calls."""
    return build_safe_httpx_client(asynchronous=asynchronous)
