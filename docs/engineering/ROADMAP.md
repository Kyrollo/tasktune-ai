# TaskTune AI Production Readiness Roadmap

This roadmap follows the approved remediation plan. Exact evidence and gate status live in [IMPLEMENTATION_STATE.md](IMPLEMENTATION_STATE.md); actionable open items live in [IMPLEMENTATION_BACKLOG.md](IMPLEMENTATION_BACKLOG.md). Implemented foundations are verified before they are marked complete here.

| Wave | Goal | Exit evidence | Current state |
|---|---|---|---|
| W0 | Reconcile repository state and preserve local data | Current branch/SHA, authoritative status, clean isolated worktree | In progress |
| W1 | Close P0 CI, branch governance, migration integrity and data preservation | Clean Python 3.12/CI, branch rules, SQL install/upgrade/rerun/restore report | Partially verified |
| W2 | Complete authorization, tenant and secret boundaries | Current route/data-flow matrix, adversarial SQL tests, key recovery and rotation evidence | Partially verified |
| W3 | Complete billing, communication and AI metering integrations | Provider-neutral billing lifecycle; outbox staging; quota settlement and all five agent checks | Foundation present; external verification open |
| W4 | Verify MFA, ThreatGuard, proxies, HR/payroll, file/RAG and browser flows | Privileged MFA policy, shared rate limits, HR checks, clean browser E2E and storage/RAG tests | Partially verified |
| W5 | Prove production operations | Approved staging topology, alerts/on-call, combined restore, load/ZAP, rollback and independent security review | Not verified |
| W6 | Release sign-off | Complete evidence package and named approvals; no critical unresolved P0 gate | Blocked by open gates and external decisions |

No production deployment, customer-data use, payment activity, email delivery, credential rotation, GitHub ruleset write, or non-disposable database migration is authorized by this roadmap.
