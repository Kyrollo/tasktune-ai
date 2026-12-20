"""Phase 3 tests for Redis/Qdrant auth, persistent App_Data volume, and container hardening."""

from __future__ import annotations

from test_compose_topology import render_compose


def test_redis_enforces_password_noeviction_and_disables_dangerous_commands():
    cfg = render_compose()
    redis = cfg["services"]["redis"]
    cmd = " ".join(redis["command"]) if isinstance(redis["command"], list) else str(redis["command"])
    assert "--requirepass" in cmd
    assert "--maxmemory-policy noeviction" in cmd
    for dangerous in ("FLUSHALL", "FLUSHDB", "CONFIG", "DEBUG", "KEYS"):
        assert f"--rename-command {dangerous}" in cmd

    api_redis = cfg["services"]["api"]["environment"]["Redis__ConnectionString"]
    assert "password=" in api_redis


def test_qdrant_enforces_api_key_in_service_and_api():
    cfg = render_compose()
    qdrant_env = cfg["services"]["qdrant"]["environment"]
    api_env = cfg["services"]["api"]["environment"]
    assert qdrant_env.get("QDRANT__SERVICE__API_KEY")
    assert api_env.get("VectorStore__QdrantApiKey") == qdrant_env.get("QDRANT__SERVICE__API_KEY")


def test_api_appdata_uses_persistent_volume_not_tmpfs():
    cfg = render_compose()
    api = cfg["services"]["api"]
    tmpfs = api.get("tmpfs") or []
    assert "/app/App_Data" not in tmpfs, "/app/App_Data must not be ephemeral tmpfs across replicas"
    mounts = [v.get("target") for v in (api.get("volumes") or []) if isinstance(v, dict)]
    assert "/app/App_Data" in mounts
    assert "api_appdata" in (cfg.get("volumes") or {})


def test_least_privilege_and_pids_limits_across_services():
    cfg = render_compose()
    for name, svc in cfg["services"].items():
        sec = svc.get("security_opt") or []
        assert "no-new-privileges:true" in sec, f"{name} missing no-new-privileges:true"
        deploy_pids = ((svc.get("deploy") or {}).get("resources") or {}).get("limits", {}).get("pids")
        assert svc.get("pids_limit") or deploy_pids, f"{name} missing pids limit"
        if name not in ("clamav", "caddy"):
            assert "ALL" in (svc.get("cap_drop") or []), f"{name} missing cap_drop: [ALL]"
