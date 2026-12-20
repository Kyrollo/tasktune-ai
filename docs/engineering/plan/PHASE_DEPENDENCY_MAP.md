# PHASE_DEPENDENCY_MAP.md (DRAFT — awaiting approval)

```mermaid
flowchart TD
  P0["Phase 0: Preserve local work (needs user OK)"] --> P1["P1 CI License Workflow"]
  P1 --> P2["P2 Docker Production Networking"]
  P2 --> P3["P3 Infrastructure Security"]
  P2 --> P5["P5 Frontend Security"]
  P3 --> P4["P4 Email System"]
  P2 --> P4
  P3 --> P6["P6 Billing"]
  P5 --> P6
  P4 -. optional receipts/dunning mail .-> P6
  P4 --> P7["P7 Final Integration"]
  P5 --> P7
  P6 --> P7
  P3 --> P7
```

## Recommended order: P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7
Rationale: CI first so every later change is validated reproducibly; networking before security hardening (hardening is applied to the final topology); email before billing (billing receipts/dunning use outbox); frontend security before billing (checkout CSP/cookies set the final auth contract); billing last of features because it is provider-gated and longest. **P4 and P5 may run in parallel** by two engineers (different files: backend email/outbox vs frontend+AuthController) once P3 is done — only if AuthController/AccountSecurityWorkflowService edits are coordinated (both touch auth area).

| Phase | Entry conditions | Inputs consumed | Independent? | Outputs | Exit conditions |
|---|---|---|---|---|---|
| P0 | User approves plan + commit | current 74 local changes | Yes | clean candidate commit(s), backup patch hash | `git status` clean; backup verified |
| P1 | P0 | repo, workflows, scripts | Yes | `packages.lock.json`, green CI, licence policy JSON, Dependabot | CI green, drift test fails as expected, suites unchanged |
| P2 | P1 (locked Docker restore) | Dockerfiles, compose, Caddyfile | Yes (infra only) | networks, caddy+frontend image, healthchecks, trusted-proxy IP | compose assertions + cold-start healthy |
| P3 | P2 | network names, service names | After P2 | Redis/Qdrant auth, secrets pattern, volumes, backup scripts | negative-access tests deny; restore drill matches |
| P4 | P2 (SMTP egress), P3 (secrets) | secrets pattern, outbox | Largely (flag-guarded) | outbox-backed mail service, Mailpit profile, migration 023 | all flows via outbox; no real SMTP in tests |
| P5 | P2 (Caddy/single origin) | Caddy config, API origin | Largely (flag-guarded) | CSP, cookie-auth contract, memory token | auth/session regression green; CSP no violations |
| P6 | P3, P5 (+P4 optional); **D6 approved** | secrets, CSP, webhook ingress route, outbox | After deps | gateway adapter, normalised events, migration 024 | sandbox scenarios pass; no PAN/CVV anywhere |
| P7 | P1–P6 gates | everything | No | evidence pack, go/no-go | zero Critical/High; sign-offs |

## Unavoidable cross-phase prerequisites (documented, not merged)
- P3 task 2 touches backend code (`KnowledgeVectorStore` API key) — minimal, isolated commit in P3.
- P5 and P4 both change `AccountSecurityWorkflowService`/`AuthController` neighbourhood → merge P4 before P5 or rebase carefully.
- P6 requires P5's CSP allow-list entries for the gateway (added within P6 as a one-line Caddy change, reviewed under P5's header tests).
- Migrations are numbered sequentially: `023` (P4), `024` (P6); numbers reserved, must be added to `MIGRATION_REGISTRY.md` with checksums.
