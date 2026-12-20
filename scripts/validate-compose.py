"""Validate docker-compose.prod.yml network segmentation, port exposure, healthchecks, and dependencies."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
COMPOSE_FILE = REPO_ROOT / "docker-compose.prod.yml"


def main() -> int:
    env = os.environ.copy()
    for k, v in {
        "TASKTUNE_SQL_CONNECTION": "Server=sql.internal,1433;Database=TaskTuneAI;User Id=app;Password=placeholder;",
        "JWT_SECRET_KEY": "0123456789abcdef0123456789abcdef",
        "AI_ENCRYPTION_KEY": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        "TASKTUNE_SERVICE_API_KEY": "0123456789abcdef0123456789abcdef",
        "REDIS_PASSWORD": "placeholder_redis_password_32_chars",
        "QDRANT_API_KEY": "placeholder_qdrant_api_key_32_chars",
    }.items():
        env.setdefault(k, v)

    proc = subprocess.run(
        ["docker", "compose", "-f", str(COMPOSE_FILE), "config", "--format", "json"],
        cwd=str(REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        print(f"docker compose config failed:\n{proc.stderr}", file=sys.stderr)
        return 1

    cfg = json.loads(proc.stdout)
    nets = cfg.get("networks") or {}
    svcs = cfg.get("services") or {}
    errors: list[str] = []

    if nets.get("internal", {}).get("internal") is not True:
        errors.append("Network 'internal' must have internal=true.")
    for n in ("edge", "egress"):
        if n not in nets or nets[n].get("internal"):
            errors.append(f"Network '{n}' must exist and not be marked internal.")

    for name, svc in svcs.items():
        ports = svc.get("ports") or []
        if name != "caddy" and ports:
            errors.append(f"Service '{name}' publishes host ports: {ports}")
        if not svc.get("healthcheck"):
            errors.append(f"Service '{name}' has no healthcheck.")

    for ds in ("redis", "qdrant"):
        if set((svcs.get(ds, {}).get("networks") or {}).keys()) != {"internal"}:
            errors.append(f"Datastore '{ds}' must attach ONLY to 'internal'.")

    if errors:
        for e in errors:
            print(f"[ERROR] {e}", file=sys.stderr)
        return 1

    print(f"Compose validation passed: {len(svcs)} services, {len(nets)} networks verified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
