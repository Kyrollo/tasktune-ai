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
HASHES = BASELINE | FROZEN_ADDITIONS | CF03_ADDITIONS | CF04_ADDITIONS | CF05_ADDITIONS | CF06_ADDITIONS | SAAS_V1_ADDITIONS | REV4_ADDITIONS
FILES = sorted((ROOT / p for p in HASHES if p.endswith(".sql")), key=lambda p: p.name)


def test_frozen_assets():
    # A. Frozen historical assets (13 baseline + R4 0007-0009)
    assert len(BASELINE) == 13
    assert len(FROZEN_ADDITIONS) == 3
    # B. Approved additive migrations (CF-03 0010, CF-04 0011, CF-05 0012, CF-06 0013, SaaS v1 0014-0015, Rev 4 0016-0019)
    assert len(CF03_ADDITIONS) == 1
    assert len(CF04_ADDITIONS) == 1
    assert len(CF05_ADDITIONS) == 1
    assert len(CF06_ADDITIONS) == 1
    assert len(SAAS_V1_ADDITIONS) == 2
    assert len(REV4_ADDITIONS) == 4
    assert [p.name[:4] for p in FILES] == [f"{i:04}" for i in range(1, 20)]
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


def test_untracked_partial_upgrade_fails_closed(db):
    upgrade(db, 5)
    db.execute("ALTER TABLE users ADD COLUMN is_active INTEGER")
    before = list(db.iterdump())
    with pytest.raises(sqlite3.OperationalError, match="duplicate column"):
        upgrade(db, 9)
    assert list(db.iterdump()) == before
