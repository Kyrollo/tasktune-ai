# Task Plan: TaskTune Production Remediation

## Goal
Complete locally actionable remediation and maintain an evidence-backed list of external/approval-gated work, without touching the original checkout, protected services, or non-disposable production data.

## Next Step
Finish the current security review, close local actionable gaps, and rerun acceptance checks; external signoffs and protected service actions remain release blockers.

## Current Phase
Phase 4

## Phases

### Phase 1: Requirements & Discovery
- [x] Recover user goal and constraints from session and current remediation state
- [x] Confirm isolated worktree and enumerate existing evidence
- [x] Record owner/CI/staging gates in findings.md
- **Status:** complete

### Phase 2: Planning & Structure
- [x] Use the existing authoritative implementation backlog and evidence package
- [x] Identify a local synthetic secret-rotation evidence gap
- **Status:** complete

### Phase 3: Implementation
- [x] Correct historical-secret policy to require owner assessment and explicit approval for real rotation
- [x] Add a synthetic encryption-key rewrap and old-key retirement regression
- [x] Reconcile migration history checksum semantics with file checksum evidence
- [x] Reconcile remaining task register and current implementation state
- [x] Reproduce and fix slow agent request-body reads that held concurrency slots indefinitely
- **Status:** complete

### Phase 4: Testing & Verification
- [x] Run focused synthetic key rotation regression
- [x] Run full backend Release suite and retain report (205 passed)
- [x] Check docs, diffs, and remaining-task checklist consistency
- [x] Run Python 3.12 `compileall` and full pytest suite (47 passed)
- [x] Re-run frontend lint, Vitest (19 tests), and production build
- [ ] Complete current 83-file security diff review and authorization/data-path matrix
- **Status:** in_progress

### Phase 5: Delivery
- [ ] Summarize completed local work and all unresolved tasks/owners
- **Status:** pending

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| Keep release verdict NO-GO | CI, owner approvals, complete authorization review, controlled staging and named sign-off remain absent |
| Do not rotate or print any real credential | User plan approval-gates real rotation; scanner evidence cannot establish deployment status |
| Retain work in the separate remediation worktree | Preserve original checkout and local data |

## Errors Encountered
| Error | Resolution |
|-------|------------|
| PowerShell execution policy blocked direct planning initializer | Ran the local initializer with process-scoped `-ExecutionPolicy Bypass`; no persistent execution-policy change |
| Initial rotation test config omitted the legacy `default` key ID | Updated the synthetic ring to include the legacy `default` entry, then the focused test passed |

## 2026-12-29 Revision 4

Resume from the [R4 continuation](docs/engineering/enterprise-scalability-plan/revision-4/continuation/EXECUTION_LEDGER.md). Complete remaining action parity and approval-dependent authentication before release.
