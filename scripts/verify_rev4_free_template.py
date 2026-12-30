#!/usr/bin/env python3
"""Phase R8 Offline Validator for Zero-Budget EU Cloudflare Free Staging Template.

Verifies `workers/r4-2-gateway/wrangler.saas.template.toml` and `tasktune-frontend/public/_headers`
strictly offline (zero Cloudflare authentication, zero network calls, zero remote mutations).
"""

from __future__ import annotations

import json
import pathlib
import sys
import tomllib

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
TEMPLATE_PATH = REPO_ROOT / "workers" / "r4-2-gateway" / "wrangler.saas.template.toml"
HEADERS_PATH = REPO_ROOT / "tasktune-frontend" / "public" / "_headers"

FORBIDDEN_TOP_KEYS = ("r2_buckets", "queues", "vectorize", "workflows", "containers", "hyperdrive", "ai")


def validate_template() -> dict:
    errors: list[str] = []
    raw_text = TEMPLATE_PATH.read_text(encoding="utf-8")
    data = tomllib.loads(raw_text)

    if data.get("workers_dev") is not False:
        errors.append("Top-level default workers_dev must be false (strictly local default).")

    envs = data.get("env", {})
    for env_name in ("local", "staging", "production"):
        if env_name not in envs:
            errors.append(f"Missing required environment section [env.{env_name}].")

    staging = envs.get("staging", {})
    svars = staging.get("vars", {})

    # 1. Zero-budget excluded Cloudflare bindings
    for key in FORBIDDEN_TOP_KEYS:
        if key in data:
            errors.append(f"Forbidden paid/excluded top-level binding present: {key}")
        if key in staging:
            errors.append(f"Forbidden paid/excluded staging binding present: [env.staging.{key}]")

    # 2. Required zero-budget EU-27 staging vars
    expected_staging_vars = {
        "ENVIRONMENT": "staging",
        "DATA_REGION": "eu",
        "D1_JURISDICTION": "eu",
        "ENABLE_ATTACHMENTS": "false",
        "BILLING_PROVIDER": "disabled",
        "EMAIL_PROVIDER": "disabled",
        "TURNSTILE_MODE": "enforce",
        "PLATFORM_AI_KEYS_ENABLED": "false",
        "SEMANTIC_VECTOR_SEARCH_ENABLED": "false",
        "ALLOW_CUSTOM_AI_BASE_URL": "false",
        "ALLOW_SANDBOX_CHECKOUT": "false",
        "PLATFORM_READ_ONLY": "false",
    }
    for k, expected in expected_staging_vars.items():
        actual = svars.get(k)
        if actual != expected:
            errors.append(f"staging.vars.{k} expected {expected!r}, got {actual!r}")

    # 3. Account placeholder & workers.dev
    acct = str(staging.get("account_id", ""))
    if "776f0b633de4beac53f0148f457c14ec" not in acct or not acct.startswith("REPLACE_WITH_"):
        errors.append("staging.account_id must be placeholder referencing canonical account 776f0b633de4beac53f0148f457c14ec.")
    if "3aad91176119269f60c7bde41c66045d" in raw_text:
        errors.append("Non-selected Cloudflare account 3aad91176119269f60c7bde41c66045d MUST NOT appear in template.")
    if staging.get("workers_dev") is not True:
        errors.append("staging.workers_dev must be true until O1 resolves custom domain ownership.")

    # 4. EU D1 binding (placeholder ID only — no real remote IDs committed)
    d1s = staging.get("d1_databases", [])
    if len(d1s) != 1 or d1s[0].get("binding") != "DB" or "eu" not in str(d1s[0].get("database_name", "")).lower():
        errors.append("staging must define exactly one EU D1 binding named DB.")
    elif not str(d1s[0].get("database_id", "")).startswith("REPLACE_WITH_"):
        errors.append("staging D1 database_id must remain a REPLACE_WITH_* placeholder prior to R9.")

    # 5. Free SQLite Durable Object migration for AbuseLimiterDO
    do_bindings = staging.get("durable_objects", {}).get("bindings", [])
    if not any(b.get("name") == "ABUSE_LIMITER_DO" and b.get("class_name") == "AbuseLimiterDO" for b in do_bindings):
        errors.append("staging must bind ABUSE_LIMITER_DO -> AbuseLimiterDO.")
    migs = staging.get("migrations", [])
    if not any("AbuseLimiterDO" in m.get("new_sqlite_classes", []) for m in migs):
        errors.append("staging must declare AbuseLimiterDO in new_sqlite_classes (Cloudflare Free SQLite DO requirement).")

    # 6. Bounded cron (<= 5 free crons) & sampled redacted logs
    crons = staging.get("triggers", {}).get("crons", [])
    if not (1 <= len(crons) <= 5):
        errors.append(f"staging triggers.crons must have 1..5 schedules (found {len(crons)}).")
    logs = staging.get("observability", {}).get("logs", {})
    if float(logs.get("head_sampling_rate", 1.0)) > 0.1 or logs.get("redact_query_string") is not True:
        errors.append("staging observability.logs must enforce head_sampling_rate <= 0.1 and redact_query_string = true.")

    # 7. No secret values embedded in template
    for secret_key in ("JWT_SECRET", "BYOK_MASTER_KEY", "MFA_ENC_KEY", "TURNSTILE_SECRET_KEY", "HMAC_KEYRING_JSON"):
        if secret_key in svars:
            errors.append(f"Secret {secret_key} MUST NEVER be placed in [env.staging.vars]; use wrangler secret put.")

    # 8. SPA _headers Turnstile CSP check
    if not HEADERS_PATH.exists():
        errors.append("Missing tasktune-frontend/public/_headers SPA security/Turnstile CSP file.")
    else:
        hdrs = HEADERS_PATH.read_text(encoding="utf-8")
        if "https://challenges.cloudflare.com" not in hdrs:
            errors.append("_headers must allow https://challenges.cloudflare.com for Turnstile Managed mode.")
        if "X-Content-Type-Options: nosniff" not in hdrs or "X-Frame-Options: DENY" not in hdrs:
            errors.append("_headers must preserve nosniff and DENY frame headers.")

    return {
        "status": "PASS" if not errors else "FAIL",
        "templatePath": str(TEMPLATE_PATH.relative_to(REPO_ROOT)),
        "headersPath": str(HEADERS_PATH.relative_to(REPO_ROOT)),
        "excludedBindingsVerifiedAbsent": list(FORBIDDEN_TOP_KEYS),
        "stagingCronCount": len(crons),
        "errorCount": len(errors),
        "errors": errors,
    }


def main() -> int:
    result = validate_template()
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
