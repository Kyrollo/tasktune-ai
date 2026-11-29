# ADR-001: Canonical Branch & Idempotent SQL Migration Governance

- **Status**: Accepted
- **Date**: 2026-11-28

## Context
Repository audit identified two incompatible branches (`main-reindex` targeting `.NET 10` + 23 tables + SQL migrations `002..008`, and `implementation/secure-saas-foundation` with divergent `.NET 9` / EF migration layout and deleted baseline tables) plus legacy `.NET 4.8` files left inside `tasktune-backend/TaskTuneAPI/`.

## Decision
1. Treat `main-reindex` (branched cleanly to `feat/full-saas-implementation` for PR review) as the sole canonical codebase on `.NET 10`.
2. Remove all legacy `.NET 4.8`, prototype Python scripts, mock frontend datasets, and obsolete solution backups rather than keeping parallel codebases.
3. Track schema evolution exclusively via ordered idempotent SQL scripts in `tasktune-backend/Script Database/Migrations/` recorded in `dbo.SchemaMigrations` and mirrored manually in `TaskTuneDbContext` entities and Fluent configurations.

## Consequences
- No wholesale merge of PR `#1` (`implementation/secure-saas-foundation`).
- Live SQL Server databases (`TaskTuneAIDatabase`) upgrade in place without `DROP DATABASE`.
- Future HR modules will be ported selectively into `.NET 10` controllers + numbered migrations after SaaS stabilization.
