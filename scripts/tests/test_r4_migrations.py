"""Local-only rehearsal. Never accept a connection, file path or remote binding."""
import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "scripts/data/baseline.json"
BASELINE = json.loads(MANIFEST.read_text())
FROZEN_ADDITIONS = json.loads(MANIFEST.with_name("additions.json").read_text())
# Explicit approved CF-03 additive migration (does not mutate frozen 0001-0009 manifests).
CF03_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0010_core_domain_parity.sql":
        "d8c27f7dacb5a1fb050f168b712659a3f1aadb9b1c43261c8b2f63d369f8bc2d",
}
# Explicit approved CF-04 P0 additive migration (does not mutate frozen 0001-0009 or CF-03 0010).
CF04_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0011_task_progress_and_guidance.sql":
        "2532b3ebbfd9d4109ccfc78ce01fd1c0d96914996e33c12ea6a0082d542a720e",
}
# Explicit approved CF-05 additive migration (persistent auth sessions, MFA, security tokens, lockout).
CF05_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0012_cf05_auth_sessions_mfa_tokens.sql":
        "0967689adb5a14a9fb7df4c062a7ae35d2df3804113e6cec3bd3c3572f3f8c0b",
}
# Explicit approved CF-06 additive migration (billing, subscriptions, AI quota, attachments/quarantine, jobs, email).
CF06_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0013_cf06_billing_quota_files_jobs.sql":
        "96ad53c33bf604c8cd3fe6a401d1274bb6fbe5092ed761279d1b005ef15fdf44",
}
# Explicit approved SaaS v1 additive migrations (0014 Track X1/Phase C, 0015 Phase D billing & meters).
SAAS_V1_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0014_saas_identity_control_plane.sql":
        "859bd549b15a486ce050e1bde6a6db420525bc9780c4d778e0e6b6990f029c65",
    "workers/r4-2-gateway/migrations/0015_billing_webhooks_and_entitlement_meters.sql":
        "c6627f666c41debb5a9664b0de8a9649d93bd83cf8fe0bc45fb5bb3fc38655ae",
}
# Explicit approved Revision 4 additive migrations (R1 0016-0017, R2 0018, R4 0019).
REV4_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0016_ai_provider_registry_and_byok_vault.sql":
        "b882283b23343933d5e12153d3a32404fdd6d4409cb3a50af462ac4dca44b75c",
    "workers/r4-2-gateway/migrations/0017_ai_usage_attribution_and_egress_audit.sql":
        "64a8c6b109321368b43a9143c885c18d4480f014eb7952015bacb8b3ab5d0944",
    "workers/r4-2-gateway/migrations/0018_rag_embedding_profiles_and_fts5.sql":
        "cb3e32c2661fb29ddd3d7050901b959f08089540ab425f39ce2ffa4bd3c7657d",
    "workers/r4-2-gateway/migrations/0019_tenant_regions_quotas_and_gdpr.sql":
        "401bf18912f5b18ef34ef0b64fe73e7465e1e79511d0a22e91cd544f6a7f8b9f",
}
# Explicit approved Phase 1 additive migration (platform admin credentials, MFA columns, durable sessions).
PHASE1_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0020_phase1_identity_platform_mfa.sql":
        "6836657cc67f4c61b40171ef66894f11827ef06c00633e8cdb71f591c4ee2add",
}
# Explicit approved Phase 2 additive migration (transactional email outbox, sender/domain settings, quotas, contact inquiries).
PHASE2_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0021_phase2_email_outbox_settings.sql":
        "2cd4c2300a745954bfff5610d769c0f933b0a3ecdc2665063848a428f00c1f71",
}
# Explicit approved Phase 4 additive migration (task reviews, evaluations, task metadata parity).
PHASE4_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0022_phase4_work_reviews_and_parity.sql":
        "4a601fb912cb653bae32f05b808fe1a73a01de7b0684d45e8d3ddf59263a902e",
}
# Explicit approved Phase 5 additive migration (editable commercial plans, Paddle price IDs, lifecycle notifications, reconciliation, idempotency).
PHASE5_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0023_phase5_paddle_plans_and_lifecycle.sql":
        "68041c90d3e8f6c717f67d447b280d18a1f3496d9afed4e2c2e19490e15534f0",
}
# Explicit approved Phase 6 additive migration (HR modules: attendance & shifts, corrections, leave, employee reviews, workforce).
PHASE6_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0024_phase6_hr_modules.sql":
        "234b85b6fa06d003349ca35903dc961b76c8b4e41d9a0fe01c6f2b9c91e53397",
}
# Explicit approved Phase 7 additive migration (payroll components, periods, payslips, idempotency).
PHASE7_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0025_phase7_payroll.sql":
        "bc8d3c8ca612ef1f2e6362956be6767fe4587ad8d5831924117336dc57a13eb0",
}
# Explicit approved Phase 8 additive migration (guarded AI agents runtime, controls, runs, editable drafts).
PHASE8_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0026_phase8_ai_agents_runtime.sql":
        "091293188a8bbed9df2e7fe4a4072edc762951b3f74b1c145db65113e3cc31ff",
}
# Explicit approved Enterprise Phase 3 additive migration (composite tenant indexes + HR/Payroll company_id FK triggers).
ENTERPRISE_0027_ADDITIONS = {
    "workers/r4-2-gateway/migrations/0027_enterprise_indexes_and_integrity.sql":
        "1cebe8ab79eecae04aa529608c5720de081aa93222c66de091b6c5952999a4ed",
}
HASHES = BASELINE | FROZEN_ADDITIONS | CF03_ADDITIONS | CF04_ADDITIONS | CF05_ADDITIONS | CF06_ADDITIONS | SAAS_V1_ADDITIONS | REV4_ADDITIONS | PHASE1_ADDITIONS | PHASE2_ADDITIONS | PHASE4_ADDITIONS | PHASE5_ADDITIONS | PHASE6_ADDITIONS | PHASE7_ADDITIONS | PHASE8_ADDITIONS | ENTERPRISE_0027_ADDITIONS
FILES = sorted((ROOT / p for p in HASHES if p.endswith(".sql")), key=lambda p: p.name)


def test_frozen_assets():
    # A. Frozen historical assets (13 baseline + R4 0007-0009)
    assert len(BASELINE) == 13
    assert len(FROZEN_ADDITIONS) == 3
    # B. Approved additive migrations (CF-03 0010, CF-04 0011, CF-05 0012, CF-06 0013, SaaS v1 0014-0015, Rev 4 0016-0019, Phase 1 0020, Phase 2 0021, Phase 4 0022, Phase 5 0023)
    assert len(CF03_ADDITIONS) == 1
    assert len(CF04_ADDITIONS) == 1
    assert len(CF05_ADDITIONS) == 1
    assert len(CF06_ADDITIONS) == 1
    assert len(SAAS_V1_ADDITIONS) == 2
    assert len(REV4_ADDITIONS) == 4
    assert len(PHASE1_ADDITIONS) == 1
    assert len(PHASE2_ADDITIONS) == 1
    assert len(PHASE4_ADDITIONS) == 1
    assert len(PHASE5_ADDITIONS) == 1
    assert len(PHASE6_ADDITIONS) == 1
    assert len(PHASE7_ADDITIONS) == 1
    assert len(PHASE8_ADDITIONS) == 1
    assert len(ENTERPRISE_0027_ADDITIONS) == 1
    assert [p.name[:4] for p in FILES] == [f"{i:04}" for i in range(1, 28)]
    assert set(FILES) == set((ROOT / "workers").glob("*/migrations/*.sql"))
    for path, expected in HASHES.items():
        assert hashlib.sha256((ROOT / path).read_bytes()).hexdigest() == expected, path


@pytest.fixture
def db():
    with closing(sqlite3.connect(":memory:", isolation_level=None)) as conn:
        assert conn.execute("PRAGMA database_list").fetchall() == [(0, "main", "")]
        conn.execute("PRAGMA foreign_keys=ON")
        yield conn


def upgrade(db, stop=6, interrupt=False):
    # The original four SQL scripts register legacy labels, not file hashes.
    for number, path in enumerate(FILES[:stop], 1):
        version = path.name[:4]
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != HASHES[path.relative_to(ROOT).as_posix()]:
            raise ValueError("Migration file drift")
        tracked = db.execute("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'").fetchone()
        if tracked:
            row = db.execute("SELECT name, checksum FROM schema_migrations WHERE version=?", (version,)).fetchone()
            if row:
                if row[0] != path.name or (number > 4 and row[1] != digest):
                    raise ValueError("Conflicting migration record")
                continue
            if number <= 2:
                raise ValueError("Missing initial migration record")
        try:
            db.executescript("BEGIN IMMEDIATE;\n" + path.read_text(encoding="utf8"))
            if number > 4:
                if interrupt and number == stop:
                    raise RuntimeError("Simulated interruption")
                db.execute("INSERT INTO schema_migrations VALUES (?,?,?,CURRENT_TIMESTAMP)",
                           (version, path.name, digest))
            db.commit()
        except Exception:
            db.rollback()
            raise


@pytest.mark.parametrize("start", [0, 4, 5])
def test_upgrade_and_repeat(db, start):
    upgrade(db, start)
    if start:
        db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
        db.execute("""INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at)
                      VALUES(1,1,'test@example.invalid','One','Member','fixture','a','a')""")
    upgrade(db)
    if start:
        assert db.execute("SELECT display_name,is_active,role_code FROM users").fetchall() == [('One', 1, None)]
    before = list(db.iterdump())
    upgrade(db)
    assert list(db.iterdump()) == before
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (6,)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchall() == [('ok',)]
    assert db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchone() == (35,)
    assert db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").fetchone() == (33,)


@pytest.mark.parametrize("stop", [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19])
def test_interrupted_upgrade_and_conflict(db, stop):
    upgrade(db, stop - 1)
    db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
    snapshot = list(db.iterdump())
    with pytest.raises(RuntimeError, match="interruption"):
        upgrade(db, stop, interrupt=True)
    assert list(db.iterdump()) == snapshot
    upgrade(db, stop)
    db.execute("UPDATE schema_migrations SET checksum='drift' WHERE version=?", (f"{stop:04}",))
    with pytest.raises(ValueError, match="Conflicting"):
        upgrade(db, len(FILES))


def test_wave_two_upgrade(db):
    upgrade(db, 6)
    db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
    db.execute("INSERT INTO departments(company_id,id,department_name,created_at,updated_at) VALUES(1,1,'Ops','a','a')")
    upgrade(db, 9)
    snapshot = list(db.iterdump())
    upgrade(db, 9)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT department_name FROM departments").fetchall() == [('Ops',)]
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (9,)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_cf03_additive_0010_upgrade(db):
    upgrade(db, 9)
    db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
    db.execute("INSERT INTO departments(company_id,id,department_name,created_at,updated_at) VALUES(1,1,'Ops','a','a')")
    upgrade(db, 10)
    snapshot = list(db.iterdump())
    upgrade(db, 10)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT department_name FROM departments").fetchall() == [('Ops',)]
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (10,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"employee_reporting_lines", "task_dependency_ids"}.issubset(tables)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_cf04_additive_0011_upgrade(db):
    upgrade(db, 10)
    db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
    db.execute("INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at) VALUES(1,1,'u@t','U','Member','fixture','a','a')")
    db.execute("INSERT INTO projects(company_id,id,name,status,created_at,updated_at) VALUES(1,1,'P','Active','a','a')")
    db.execute("INSERT INTO tasks(company_id,id,project_id,title,status,version,created_at,updated_at) VALUES(1,1,1,'T','Open',1,'a','a')")
    upgrade(db, 11)
    snapshot = list(db.iterdump())
    upgrade(db, 11)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (11,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"task_progress_updates", "task_ai_artifacts"}.issubset(tables)
    # CHECK constraint: completion_percentage > 100 rejected
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO task_progress_updates(company_id,id,task_id,user_id,completion_percentage,notes,blockers,created_at) VALUES(1,1,1,1,101,'','',CURRENT_TIMESTAMP)")
    # CHECK constraint: artifact_type must be 1 or 2
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO task_ai_artifacts(company_id,id,task_id,artifact_type,payload_json,model_version,created_at) VALUES(1,1,1,9,'{}','test',CURRENT_TIMESTAMP)")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_saas_v1_additive_0014_upgrade(db):
    upgrade(db, 13)
    db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
    db.execute("INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at) VALUES(1,1,'u@t','U','Admin','fixture','a','a')")
    upgrade(db, 14)
    snapshot = list(db.iterdump())
    upgrade(db, 14)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (14,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {
        "identities", "tenant_memberships", "tenant_lifecycle", "onboarding_states",
        "plan_features", "tenant_entitlement_overrides", "tenant_exports",
        "platform_admins", "platform_audit_logs", "subscription_events",
        "workspace_provisioning_idempotency",
    }.issubset(tables)
    assert db.execute("SELECT state, ai_enabled FROM tenant_lifecycle WHERE company_id=1").fetchone() == ("active", 1)
    assert {r[0] for r in db.execute("SELECT code FROM subscription_plans").fetchall()} >= {"minimal", "default", "max"}
    assert db.execute("SELECT COUNT(*) FROM plan_features").fetchone()[0] == 33
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]


def test_saas_v1_additive_0015_upgrade(db):
    upgrade(db, 14)
    db.execute("INSERT INTO companies(id,name,slug,created_at,updated_at) VALUES(1,'One','one','a','a')")
    upgrade(db, 15)
    snapshot = list(db.iterdump())
    upgrade(db, 15)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (15,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {
        "billing_customers", "billing_checkout_sessions", "billing_webhook_events",
        "billing_refunds", "billing_invoice_extras", "tenant_subscription_billing_meta",
        "tenant_usage_counters",
    }.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO tenant_usage_counters VALUES(1,'ai.requests_monthly','2026-12',-1,0,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_rev4_additive_0016_to_0019_upgrade_and_fts5_rebuild(db):
    upgrade(db, 15)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    db.execute("INSERT INTO users(company_id,id,email,display_name,role,password_hash,created_at,updated_at) VALUES(1,1,'u@t','U','Admin','fixture','a','a')")
    db.execute("INSERT INTO knowledge_collections(company_id,id,name,description,max_chunks,created_at,updated_at) VALUES(1,1,'Docs','d',100,'a','a')")
    db.execute("INSERT INTO knowledge_chunks(company_id,id,collection_id,source_title,language,content,vector_synced,created_at) VALUES(1,1,1,'EU Policy','en','GDPR encryption policy for Europe',0,'a')")
    upgrade(db, 19)
    snapshot = list(db.iterdump())
    upgrade(db, 19)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (19,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {
        "ai_provider_catalog", "ai_model_catalog", "ai_tenant_policy",
        "ai_provider_connections", "ai_user_preferences", "ai_capability_bindings",
        "ai_capability_probe_results", "ai_request_audit_metadata", "ai_egress_audit_events",
        "knowledge_collection_profiles", "knowledge_chunks_fts",
        "tenant_region_config", "tenant_daily_d1_usage", "gdpr_user_requests",
    }.issubset(tables)
    # Seeded providers & models present
    assert db.execute("SELECT COUNT(*) FROM ai_provider_catalog").fetchone()[0] >= 12
    assert db.execute("SELECT COUNT(*) FROM ai_model_catalog").fetchone()[0] >= 25
    # Backfilled EU region config and lexical collection profile
    assert db.execute("SELECT data_region, residency_mode FROM tenant_region_config WHERE company_id=1").fetchone() == ("eu", "eu_data_at_rest")
    assert db.execute("SELECT search_mode, vector_store FROM knowledge_collection_profiles WHERE company_id=1 AND collection_id=1").fetchone() == ("d1_fts5_lexical", "disabled")
    # FTS5 lexical match + rebuild works on existing & newly inserted chunks
    assert db.execute("SELECT id FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'GDPR'").fetchall() == [(1,)]
    db.execute("INSERT INTO knowledge_chunks(company_id,id,collection_id,source_title,language,content,vector_synced,created_at) VALUES(1,2,1,'دليل الخصوصية','ar','سياسة حماية البيانات الأوروبية والمصرية',0,'a')")
    assert db.execute("SELECT id FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'البيانات'").fetchall() == [(2,)]
    db.execute("INSERT INTO knowledge_chunks_fts(knowledge_chunks_fts) VALUES('rebuild')")
    assert len(db.execute("SELECT id FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'GDPR OR البيانات'").fetchall()) == 2
    # CHECK constraint: workspace connection must NOT have owner_user_id; personal MUST have owner_user_id
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_provider_connections(company_id,id,owner_type,owner_user_id,provider_id,display_label,encrypted_api_key,key_fingerprint,created_by_user_id,created_at,updated_at) VALUES(1,1,'workspace',1,'mistral','bad','enc','fp',1,'a','a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_provider_connections(company_id,id,owner_type,owner_user_id,provider_id,display_label,encrypted_api_key,key_fingerprint,created_by_user_id,created_at,updated_at) VALUES(1,2,'user',NULL,'mistral','bad','enc','fp',1,'a','a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_untracked_partial_upgrade_fails_closed(db):
    upgrade(db, 5)
    db.execute("ALTER TABLE users ADD COLUMN is_active INTEGER")
    before = list(db.iterdump())
    with pytest.raises(sqlite3.OperationalError, match="duplicate column"):
        upgrade(db, 9)
    assert list(db.iterdump()) == before


def test_phase2_additive_0021_upgrade(db):
    upgrade(db, 20)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 21)
    snapshot = list(db.iterdump())
    upgrade(db, 21)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (21,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {
        "platform_email_settings", "tenant_email_settings", "transactional_email_outbox",
        "email_quota_counters", "contact_inquiries",
    }.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO platform_email_settings(id,updated_at) VALUES(2,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO email_quota_counters(period_key,sent_count,updated_at) VALUES('day:2026-12-30',-1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            "INSERT INTO tenant_email_settings(company_id,verification_status,created_at,updated_at) VALUES(1,'bogus','a','a')"
        )
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase4_additive_0022_upgrade(db):
    upgrade(db, 21)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    db.execute("INSERT INTO users(company_id,id,email,display_name,role,password_hash,password_algo,mfa_enabled,version,created_at,updated_at) VALUES(1,1,'emp@one.test','Emp','Member','h','pbkdf2p1',0,1,'a','a')")
    db.execute("INSERT INTO projects(company_id,id,name,status,budget_minor_units,version,created_at,updated_at) VALUES(1,1,'P1','Active',0,1,'a','a')")
    db.execute("INSERT INTO tasks(company_id,id,project_id,title,description,status,priority,assignee_user_id,version,created_at,updated_at) VALUES(1,1,1,'T1','','Open','Medium',1,1,'a','a')")
    upgrade(db, 22)
    snapshot = list(db.iterdump())
    upgrade(db, 22)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (22,)
    cols = {r[1] for r in db.execute("PRAGMA table_info(tasks)").fetchall()}
    assert {"review_status", "start_date", "submit_method", "definition_of_done"}.issubset(cols)
    assert db.execute("SELECT review_status FROM tasks WHERE company_id=1 AND id=1").fetchone() == ("None",)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert "task_evaluations" in tables
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            "INSERT INTO task_evaluations(company_id,id,task_id,evaluated_user_id,evaluator_id,overall_score,quality_score,timeliness_score,collaboration_score,risk_level,decision,submitted_at,created_at,updated_at) VALUES(1,1,1,1,1,120,80,80,80,0,'Approved','a','a','a')"
        )
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase5_additive_0023_upgrade(db):
    upgrade(db, 22)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 23)
    snapshot = list(db.iterdump())
    upgrade(db, 23)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (23,)
    cols = {r[1] for r in db.execute("PRAGMA table_info(subscription_plans)").fetchall()}
    assert {
        "trial_days", "annual_price_cents", "currency",
        "paddle_monthly_price_id", "paddle_annual_price_id", "version", "updated_at",
    }.issubset(cols)
    plan_codes = {r[0] for r in db.execute("SELECT code FROM subscription_plans").fetchall()}
    assert {"minimal", "default", "max", "trial", "starter", "business", "scale"}.issubset(plan_codes)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"billing_lifecycle_notifications", "billing_reconciliation_runs", "billing_idempotency_keys"}.issubset(tables)
    assert db.execute("SELECT max_users, trial_days FROM subscription_plans WHERE code='trial'").fetchone() == (10, 14)
    assert db.execute("SELECT max_users FROM subscription_plans WHERE code='starter'").fetchone() == (10,)
    assert db.execute("SELECT max_users FROM subscription_plans WHERE code='business'").fetchone() == (50,)
    assert db.execute("SELECT max_users FROM subscription_plans WHERE code='scale'").fetchone() == (200,)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            "INSERT INTO billing_lifecycle_notifications(company_id,milestone_key,notification_type,scheduled_for,sent_at) VALUES(1,'bad','bogus','a','a')"
        )
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase6_additive_0024_upgrade(db):
    upgrade(db, 23)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 24)
    snapshot = list(db.iterdump())
    upgrade(db, 24)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (24,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {
        "company_work_calendars", "company_holidays", "work_shifts", "employee_shift_assignments",
        "attendance_records", "attendance_corrections", "leave_types", "leave_balances",
        "leave_requests", "leave_request_balance_allocations", "employee_reviews",
        "job_applicants", "onboarding_tasks", "performance_goals", "expense_claims",
        "company_assets", "benefit_plans", "benefit_enrollments",
    }.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            "INSERT INTO expense_claims(company_id,id,user_id,category,amount,currency_code,expense_date,created_at) VALUES(1,1,1,'Travel',-10,'EGP','2026-12-31','a')"
        )
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(
            "INSERT INTO attendance_records(company_id,id,user_id,work_shift_id,work_date,scheduled_start_utc,scheduled_end_utc,status,created_at,updated_at) VALUES(1,1,1,1,'2026-12-31','a','b','bogus','a','a')"
        )
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase7_additive_0025_upgrade(db):
    upgrade(db, 24)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 25)
    snapshot = list(db.iterdump())
    upgrade(db, 25)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (25,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"payroll_components", "payroll_periods", "payslips", "payroll_idempotency_keys"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO payroll_components(company_id,id,code,name,kind,calculation_type,default_value,created_at,updated_at) VALUES(1,1,'bad','Bad','tax','fixed',10,'a','a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_phase8_additive_0026_upgrade(db):
    upgrade(db, 25)
    db.execute("INSERT INTO companies(id,name,slug,status,created_at,updated_at) VALUES(1,'One','one','Active','a','a')")
    upgrade(db, 26)
    snapshot = list(db.iterdump())
    upgrade(db, 26)
    assert list(db.iterdump()) == snapshot
    assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone() == (26,)
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert {"ai_agent_controls", "ai_agent_runs", "ai_agent_drafts"}.issubset(tables)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,is_enabled,updated_at) VALUES(1,'agent6_unauthorized',1,'a')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ai_agent_controls(company_id,agent_key,max_timeout_ms,updated_at) VALUES(1,'agent1_chatbot',50,'a')")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
