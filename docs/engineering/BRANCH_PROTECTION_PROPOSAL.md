# Proposed `main` Branch Protections

**Status:** Prepared for repository-owner review; no GitHub settings were changed. The connected GitHub tools do not expose branch-rule inspection or ruleset mutation.

Apply a ruleset to `main` with these settings:

- Require pull requests; disallow direct updates, force pushes, and branch deletion.
- Require at least one approval from a maintainer who did not author the pull request; dismiss stale approvals when the reviewed diff changes.
- Require all three repository CI quality-gate jobs to pass on the latest commit before merge. Confirm exact check names from a remediation pull request before saving the ruleset.
- Require conversation resolution and a linear history if repository release policy supports it.
- Require CODEOWNERS review for security, authentication, tenant authorization, billing, database migrations, and deployment workflow changes once ownership entries are verified.
- Do not enable administrator bypass by default; document any emergency bypass and require an auditable reason.

## Owner verification checklist

1. Inspect existing repository rulesets and legacy branch protection for `main`.
2. Confirm the exact required-check names produced by current CI and whether merge queues are used.
3. Confirm the maintainer/reviewer group and CODEOWNERS ownership coverage.
4. Compare existing settings with this proposal; preserve stricter existing protections.
5. Apply changes only after owner approval, then verify effective rules with a read-only repository check.

This proposal is not evidence that protections are enabled. The release gate remains open until the owner applies and verifies the rules.
