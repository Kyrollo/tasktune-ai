# TaskTune AI — Production Ingress, TLS & WAF Architecture

**Scope:** W9-C (P2) — Reverse proxy, TLS termination, certificate automation, and forwarded-header trust.

## 1. Topology
`Client (HTTPS)` → `Cloudflare / Edge WAF` → `Reverse Proxy (Caddy / Nginx TLS 1.2+)` → `TaskTune.API (:8080)` → `SQL Server / Redis / Qdrant / Agents (internal network)`

## 2. Configuration Checklist
- **Automatic TLS:** [deploy/Caddyfile](../../deploy/Caddyfile) provisions Let's Encrypt certificates and enforces HSTS (`max-age=31536000; includeSubDomains; preload`).
- **Trusted Proxies:** Set `Security:TrustedProxies` in production configuration to the exact IP(s) of the reverse proxy container/load balancer so `ForwardedHeadersOptions.KnownProxies` accepts `X-Forwarded-For` **only** from trusted proxies.
- **CORS & Base URL:** Set `Cors:AllowedOrigins` to the exact HTTPS frontend origin (`https://app.tasktune.ai`) and `Web:BaseUrl` to `https://app.tasktune.ai`.
- **Internal Network Isolation:** `qdrant`, `redis`, and `agent1`–`agent5` remain strictly on the `internal` Docker network with no public ports exposed.
