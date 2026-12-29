# CF-01 • Artifacts import review • PARTIAL

**Stopped at G1 on 2026-12-29.** Local preparation complete. No namespace, remote repository, token, paid resource, staging environment, D1 access, deployment or billing change. No local commit. The current proposal creates a new namespace named `tasktune` and new private repository `tasktune-ai` on the connected account. Use a single history-free main branch. Confirm availability before creation. If the target exists or cannot be verified, stop. Never overwrite it.

## Exact candidate

- [Sanitized manifest](../evidence/CF-01-source-manifest.csv) covers 569 files, 4,063,226 raw bytes. SHA-256 `3963a94d28daba04ef01c79c54a966c382645f30cd076969a1e84bf53efe44a7`.
- Tree `e0cd72b58daec4859f8333bddc35e24795bc6b32`. Local pack 1,014,605 bytes. No LFS objects or remotes. Local ZIP 1,152,484 bytes, SHA-256 `501738f4670dccf9ec7d1cff7a989234c4deae641804c73d77f0a8714e5babb5`. Verified all 569 archived blobs against the manifest. No original history.
- Private evidence root E:/TaskTune/backups/cf00-20261229-165124 holds candidate/, source.zip, source.pack, logs, scanner reports and excluded.json. Keep that directory private. Only the approved Git tree may be sent.
- 565 byte-identical files and four sanitized copies. Replaced D1 names and identifiers in three Wrangler configurations with placeholders. Replaced two occurrences of a CI database password with a secret reference in quality.yml. No secret was created. Configure CI separately before using it. Local code in the remediation checkout was untouched.
- Excluded 302 paths from the 871-path CF-00 snapshot. These comprise 279 historical docs and evidence paths, 11 non-migration SQL scripts, five environment or local configuration files, three private notes, two tunnel files and two old binding templates. Ignored local files were never eligible. The legacy seed snapshots are unavailable in the candidate. Review bootstrap dependencies separately.

## Screening and local tests

The banned-path and symlink checks passed. Gitleaks 8.30.1 directory scan exited 1 on [26 redacted findings](../evidence/CF-01-screening.csv). All matched the generic API key rule in tests, local validation or probe fixtures. Context review identified no confirmed live credential. The scan is not clean. No rule suppression, string masking in product code or live credential testing. Additional pattern checks covered keys, passwords, URL credentials and local binding identifiers. These checks cannot prove the absence of all private data. Review the manifest and findings before approval.

Using the versions in [CF-00](CF-00-HANDOFF.md), the following commands ran with the private evidence root as $private. Python scripts used CFWORK, CFDOCS, OLDDELTA and CFBASE as documented in CF-00. Exit 0 except the scanner. The candidate was tested separately using the existing Python environment. Full .NET and frontend suites ran on the baseline only.

```powershell
python "$private/sanitize.py"
& "$private/scanner/gitleaks.exe" dir "$private/candidate" --redact=100 --no-banner --report-format json --report-path "$private/candidate-scan.json" --log-level error
python "$private/classify.py"
python "$private/pack.py"
python "$private/finalcheck.py"
# Within the isolated candidate
git fsck --full --no-reflogs
git lfs ls-files
node --test "workers/*/tests/*.test.mjs"
& $python -B -m pytest -p no:cacheprovider scripts/tests/test_r4_migrations.py -q
python -B scripts/verify_r4_wave2.py
```

Git fsck reported no default references, expected for an uncommitted index. All 13 frozen hashes plus 0007–0009 verified in both trees. YAML parsed and the Worker job exists. Worker tests 34/34, migration checks 11/11, SQLite 79/79. No external services or remote database tests. Repository changes in this stage consist of the linked reports, this handoff and the ledger update. No deletions. No changes to tenant, authentication or integration logic.

## Account, costs and decision

Cloudflare namespace listing succeeded and returned no namespaces. Workers settings reported standard usage. The subscription API returned HTTP 403, leaving plan and remaining entitlement unverified. A globally unique namespace is not guaranteed by an empty account list.

[Official limits](https://developers.cloudflare.com/artifacts/platform/limits/) and [pricing](https://developers.cloudflare.com/artifacts/platform/pricing/) checked 2026-12-29. Workers Free includes 32 MB per repository, 100 MB per account, 1,000 operations per day and a 64 MiB push limit. Workers Paid includes 1 GB-month and 10,000 operations per month, followed by $0.50 per additional GB-month and $0.15 per additional 1,000 operations. The proposed source is below Free limits even using the raw byte count. Actual metered storage depends on server accounting.

Estimated incremental cost $0 within available allowance. Budget four repository operations for creation, initial push, verification clone and fetch. Two token operations if needed add 0.4 billed operations. Reserve up to ten operations including retries. No paid fallback. Actual resource spend authorized or initiated during this stage was zero. Account-wide billing was not verified.

G1 requires explicit approval of this exact tree, target and zero additional spend. After approval verify entitlement and name availability, then create only a fresh private target. Compare the new commit and tree with an independent clone and preserve the offline recovery copy. Record the result before marking CF-01 PASS. If any prerequisite fails, pause import. No staging, remote D1 or go-live permission is implied.
