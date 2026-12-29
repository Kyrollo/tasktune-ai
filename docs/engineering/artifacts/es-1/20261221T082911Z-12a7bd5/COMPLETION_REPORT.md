# ES-1 Completion Report — Machine-Verified Architecture & Dependency Inventory

**Date:** `2026-12-21` · **Branch:** `feat/production-remediation` · **HEAD:** `12a7bd59d23bb4cd0776c7b1bc08ade47f60fd53`
**Artifact Dir:** `docs/engineering/artifacts/es-1/20261221T082911Z-12a7bd5/`
**Gate Verdict:** **`PASS`**

## Verified Deterministic Inventories

| Artifact | SHA-256 | Verified Counts |
|---|---|---|
| `controllers-235-inventory.json` | `432DF0213FC5591FEFA4D751195B29CAF33EC10EFF54612C3D00C725F9FAF211` | **45** `*Controller.cs` files (**44** route-bearing + `BaseApiController`), **235** actions reconciled against protected CSV |
| `d1-schema-43-entities-inventory.json` | `C29511517186A0A383EE4189F4FBF366635336C4A0A69459912CFA6376CB07AB` | **43** `DbSet`s, **22** SQL migrations, **0** stored procs/triggers/views/JSON funcs, **1** `SEQUENCE` (`BillingInvoiceNumberSeq`), **4** raw-SQL transactional services |
| `python-agents-and-11-providers-inventory.json` | `133EFA14F58224C2C4862D3A21F013D5E489B73C865C1C33A7FCEB005A77205E` | **5** agents, **11** supported external LLM providers, `enc:v1:`/`enc:v2:` AES-GCM keyring confirmed, **23** native `.pyd` extensions in `.venv-remediation` |

- `scripts/tests` pytest: **30 passed, 0 failed** (exit 0), confirming double-run SHA-256 determinism.
- Governance check prior to ES-1: **`PASS`** (2/2 protected files unchanged, 13/13 archive matches, 0 broken links).
