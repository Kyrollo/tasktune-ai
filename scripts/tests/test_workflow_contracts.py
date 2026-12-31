"""Static safety contracts for GitHub Actions release workflows."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
QUALITY = (ROOT / ".github" / "workflows" / "quality.yml").read_text(encoding="utf-8")
RELEASE = (ROOT / ".github" / "workflows" / "ci-release-pipeline.yml").read_text(encoding="utf-8")


def test_sql_server_ci_password_comes_from_a_dedicated_secret():
    assert "MSSQL_SA_PASSWORD: ${{ secrets.CI_SQLSERVER_SA_PASSWORD }}" in QUALITY
    assert "github.run_id" not in QUALITY
    assert "secrets.CI_SQLSERVER_SA_PASSWORD" in QUALITY
    assert "Password=${TASKTUNE_SQLSERVER_TEST_PASSWORD}" in QUALITY
    health_options = QUALITY.split("options: >-", 1)[1].split("\n    steps:", 1)[0]
    assert "secrets.CI_SQLSERVER_SA_PASSWORD" not in health_options
    assert "$MSSQL_SA_PASSWORD" in health_options


def test_staging_deploy_requires_explicit_manual_dispatch_from_development():
    assert "github.event_name == 'workflow_dispatch'" in RELEASE
    assert "inputs.target_env == 'staging'" in RELEASE
    assert "github.ref == 'refs/heads/development'" in RELEASE
    assert "CLOUDFLARE_STAGING_AUTO_DEPLOY" not in RELEASE


def test_staging_mutations_cannot_be_cancelled_by_new_ci_runs():
    assert "staging-deploy" in RELEASE
    assert "cancel-in-progress: ${{ !(" in RELEASE
    assert "target_env == 'staging') }}" in RELEASE
