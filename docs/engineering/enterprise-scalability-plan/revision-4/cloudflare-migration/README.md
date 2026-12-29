# TaskTune AI Cloudflare Migration Pack

Prepared: 2026-12-29

## Included files

1. `ADR-001-cloudflare-native-hosting-artifacts-external-ai.md` — Accepted architecture decisions.
2. `CLOUDFLARE-MIGRATION-EXECUTION-PLAN.md` — Staged migration plan, acceptance criteria, risks, and authorization gates.
3. `ANTIGRAVITY-MASTER-PROMPT.md` — Ready-to-paste instruction for Antigravity, starting at R4-6.5.11.

## How to use

1. Review the ADR and execution plan.
2. Copy this folder into the repository at:
   `docs/engineering/enterprise-scalability-plan/revision-4/cloudflare-migration/`
3. Open `ANTIGRAVITY-MASTER-PROMPT.md` in Antigravity and provide it as the task prompt.
4. Require the agent to start at CF-00 and create the first handoff before code changes.

## Important

This pack approves the architecture direction only. It does not authorize Remote D1, staging resource provisioning/deployment, production deployment, DNS cutover, billing changes, or destructive cloud/repository operations. Each of those has its own approval gate.
