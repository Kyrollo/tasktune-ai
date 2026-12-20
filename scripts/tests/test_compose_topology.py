"""Tests for Phase 2 production Docker Compose topology, isolation, healthchecks, and ingress."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
COMPOSE_FILE = REPO_ROOT / "docker-compose.prod.yml"


def render_compose() -> dict:
    env = os.environ.copy()
    env.update(
        {
            "TASKTUNE_SQL_CONNECTION": "Server=sql.internal,1433;Database=TaskTuneAI;User Id=app;Password=placeholder;",
            "JWT_SECRET_KEY": "0123456789abcdef0123456789abcdef",
            "AI_ENCRYPTION_KEY": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
            "TASKTUNE_SERVICE_API_KEY": "0123456789abcdef0123456789abcdef",
            "REDIS_PASSWORD": "test_redis_password_32_chars_minimum",
            "QDRANT_API_KEY": "test_qdrant_api_key_32_chars_minimum",
        }
    )
    proc = subprocess.run(
        ["docker", "compose", "-f", str(COMPOSE_FILE), "config", "--format", "json"],
        cwd=str(REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def test_networks_separate_edge_internal_and_egress():
    cfg = render_compose()
    nets = cfg["networks"]
    assert {"edge", "internal", "egress"}.issubset(nets.keys())
    assert nets["internal"].get("internal") is True
    assert not nets["edge"].get("internal")
    assert not nets["egress"].get("internal")


def test_only_caddy_publishes_host_ports_and_has_fixed_edge_ip():
    cfg = render_compose()
    services = cfg["services"]
    assert "caddy" in services
    for name, svc in services.items():
        ports = svc.get("ports") or []
        if name == "caddy":
            published = {int(p["published"]) for p in ports}
            assert {80, 443}.issubset(published)
        else:
            assert ports == [], f"Service '{name}' must not publish host ports: {ports}"

    caddy_edge = services["caddy"]["networks"]["edge"]
    assert caddy_edge["ipv4_address"] == "172.28.10.10"
    api_env = services["api"]["environment"]
    assert api_env.get("Security__TrustedProxies__0") == "172.28.10.10"


def test_agents_and_clamav_have_egress_while_datastores_remain_internal_only():
    cfg = render_compose()
    services = cfg["services"]
    agent_names = ["agent-chatbot", "agent-guidance", "agent-progress", "agent-report", "agent-email"]
    for name in agent_names:
        svc = services[name]
        svc_nets = set(svc["networks"].keys())
        assert svc_nets == {"internal", "egress"}, f"{name} networks={svc_nets}"
        assert svc.get("read_only") is True
        assert "/tmp" in (svc.get("tmpfs") or [])
        assert svc.get("healthcheck"), f"{name} missing healthcheck"
        assert svc["environment"].get("LANGSMITH_TRACING") == "false"
        assert svc["environment"].get("LANGCHAIN_TRACING_V2") == "false"

    assert set(services["clamav"]["networks"].keys()) == {"internal", "egress"}
    assert set(services["redis"]["networks"].keys()) == {"internal"}
    assert set(services["qdrant"]["networks"].keys()) == {"internal"}


def test_healthchecks_and_startup_dependencies_present():
    cfg = render_compose()
    services = cfg["services"]
    for name in ("caddy", "api", "redis", "qdrant", "clamav"):
        assert services[name].get("healthcheck"), f"{name} missing healthcheck"

    api_deps = services["api"].get("depends_on") or {}
    for dep in ("redis", "qdrant", "clamav", "agent-chatbot", "agent-guidance", "agent-progress", "agent-report", "agent-email"):
        assert dep in api_deps, f"api missing depends_on for {dep}"
        assert api_deps[dep].get("condition") == "service_healthy"

    caddy_deps = services["caddy"].get("depends_on") or {}
    assert caddy_deps.get("api", {}).get("condition") == "service_healthy"
