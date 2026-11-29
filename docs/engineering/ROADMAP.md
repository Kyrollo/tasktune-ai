# TaskTune AI SaaS Roadmap

## Baseline & Governance (`M0`)
- Clean `.NET 10` solution (`TaskTune.slnx`), remove obsolete `.NET 4.8` web forms/API code and prototype notebooks/mock scripts.
- Reconcile local `.\SQLEXPRESS` and CI `.NET 10` build/test workflows.

## Security, Tenant Isolation & Schema Parity (`M1`)
- Remove `TestDataController`, SSRF-capable `BaseUrl` tenant overrides, AES static fallback key reliance without key-ring metadata (`enc:v2:`), and secret-leaking logs.
- Reconcile EF Core models with live SQL Server (`009` & `010` migrations), atomic AI quota reservation, and `PlatformAuditLogs`.

## Core Work Operations Reliability (`M2`)
- Full CRUD + cycle/dependency guards (`TaskDependencies`, `Departments`, `Positions`, `Attachments` `DELETE`).
- Complete manager/supervisor/HR/CEO scoping across projects, tasks, bugs, evaluations, reports, and dashboards.

## AI Microservices & Grounding Hardening (`M3`)
- Fail closed (`HTTP 502`) on agent/provider failure instead of hardcoded fake `200` replies.
- Add prompt-injection boundary wrappers, `token_usage` telemetry, deterministic empty-scope report handling, and FastAPI `TestClient` tests.

## Commercial SaaS & Self-Service (`M4`)
- Self-service workspace onboarding (`/api/onboarding`), Stripe-compatible + sandbox billing checkout/webhooks (`/api/billing`), customer portal invoices, cancel/reactivate, and tenant ZIP data export (`/api/tenant-export`).
- Real multi-tenant frontend billing, onboarding, active sessions, and platform workspace management UI with Vitest coverage.
