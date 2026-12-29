"""Disposable local SQLite validation for TaskTune Migration 0006 (R4-6.5.9).

Loads exact migrations 0001-0005 verbatim from the repository (read-only),
applies the exact integrated Migration 0006 DDL from R4-6.5.8 to a brand-new
temporary SQLite database in an isolated temp directory, runs all positive,
negative, FK, DELETE, and security-chain CAS/concurrency tests, inspects
PRAGMAs, closes all connections, and deletes the temporary database directory.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import sqlite3
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATION_FILES = [
    ROOT / "workers/api/migrations/0001_initial_d1_schema.sql",
    ROOT / "workers/api/migrations/0002_schema_migrations_and_tracking.sql",
    ROOT / "workers/api/migrations/0003_subtasks_and_conversations.sql",
    ROOT / "workers/api/migrations/0004_knowledge_rag_and_quotas.sql",
    ROOT / "workers/r4-2-gateway/migrations/0005_p1_schema_parity.sql",
]

MIGRATION_0006_DDL = (ROOT / "workers/r4-2-gateway/migrations/0006_wave2_schema_foundation.sql").read_text(encoding="utf-8")

NOW = "2026-12-21T21:00:00.000Z"
GENESIS = "0" * 64


def compute_hash(
    prev_hash: str,
    chain_key: str,
    chain_seq: int,
    company_id: int | None,
    user_id: int | None,
    actor_ref: str | None,
    event_type: str,
    severity: str,
    ip: str | None,
    path: str | None,
    action: str,
    details: str,
    created_at: str,
) -> str:
    canonical = "|".join([
        prev_hash,
        chain_key,
        str(chain_seq),
        "null" if company_id is None else str(company_id),
        "null" if user_id is None else str(user_id),
        actor_ref or "",
        event_type,
        severity,
        ip or "",
        path or "",
        action,
        details,
        created_at,
    ])
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def run() -> None:
    tmp_dir = tempfile.mkdtemp(prefix="tt_r4659_")
    db_path = os.path.join(tmp_dir, "disposable.sqlite")
    results: list[tuple[str, str, str]] = []

    def record(name: str, ok: bool, detail: str = "") -> None:
        status = "LOCAL_SQLITE_PASS" if ok else "LOCAL_SQLITE_FAIL"
        results.append((name, status, detail))

    def expect_ok(conn: sqlite3.Connection, name: str, sql: str, params: tuple = ()) -> None:
        try:
            conn.execute(sql, params)
            conn.commit()
            record(name, True)
        except Exception as exc:
            conn.rollback()
            record(name, False, f"{type(exc).__name__}: {exc}")

    def expect_fail(conn: sqlite3.Connection, name: str, sql: str, params: tuple = (), substr: str = "") -> None:
        try:
            conn.execute(sql, params)
            conn.commit()
            record(name, False, "UNEXPECTED SUCCESS")
        except sqlite3.IntegrityError as exc:
            conn.rollback()
            msg = str(exc)
            if substr and substr.lower() not in msg.lower():
                record(name, False, f"Wrong IntegrityError: {msg} (expected '{substr}')")
            else:
                record(name, True, msg)
        except Exception as exc:
            conn.rollback()
            record(name, False, f"Unexpected {type(exc).__name__}: {exc}")

    conn = None
    try:
        print(f"SQLITE_VERSION={sqlite3.sqlite_version}")
        print(f"DISPOSABLE_DB={db_path}")
        print(f"PRE_EXISTING={os.path.exists(db_path)}")

        conn = sqlite3.connect(db_path, timeout=15.0)
        conn.execute("PRAGMA foreign_keys = ON;")

        # 1. Verify empty
        empty_tables = conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        print(f"INITIAL_TABLES={len(empty_tables)}")

        # 2. Load exact migrations 0001-0005 verbatim
        for mf in MIGRATION_FILES:
            raw = Path(mf).read_text(encoding="utf-8")
            sha = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]
            conn.executescript(raw)
            conn.execute("PRAGMA foreign_keys = ON;")
            print(f"APPLIED_PARENT={Path(mf).name} sha12={sha}")

        # 3. Apply exact R4-6.5.8 Migration 0006 DDL
        try:
            conn.executescript(MIGRATION_0006_DDL)
            conn.execute("PRAGMA foreign_keys = ON;")
            record("DDL_APPLY_0006", True, "All ALTER/CREATE/INDEX statements succeeded")
        except Exception as exc:
            record("DDL_APPLY_0006", False, f"{type(exc).__name__}: {exc}")
            return

        # Seed two isolated synthetic tenants
        conn.executescript(f"""
        INSERT INTO companies (id, name, slug, status, created_at, updated_at) VALUES
          (1, 'Tenant One', 't1', 'Active', '{NOW}', '{NOW}'),
          (2, 'Tenant Two', 't2', 'Active', '{NOW}', '{NOW}');
        INSERT INTO users (company_id, id, email, display_name, role, password_hash, created_at, updated_at) VALUES
          (1, 10, 'mgr@t1.test', 'Mgr 1', 'Manager', 'x', '{NOW}', '{NOW}'),
          (1, 11, 'adm@t1.test', 'Adm 1', 'Admin', 'x', '{NOW}', '{NOW}'),
          (1, 12, 'own@t1.test', 'Own 1', 'Owner', 'x', '{NOW}', '{NOW}'),
          (1, 13, 'mem@t1.test', 'Mem 1', 'Member', 'x', '{NOW}', '{NOW}'),
          (1, 14, 'view@t1.test', 'View 1', 'Viewer', 'x', '{NOW}', '{NOW}'),
          (2, 20, 'adm@t2.test', 'Adm 2', 'Admin', 'x', '{NOW}', '{NOW}');
        INSERT INTO projects (company_id, id, name, created_at, updated_at) VALUES
          (1, 100, 'P1', '{NOW}', '{NOW}'),
          (2, 200, 'P2', '{NOW}', '{NOW}');
        INSERT INTO tasks (company_id, id, project_id, title, created_at, updated_at) VALUES
          (1, 1000, 100, 'T1', '{NOW}', '{NOW}'),
          (1, 1001, 100, 'T1b', '{NOW}', '{NOW}'),
          (2, 2000, 200, 'T2', '{NOW}', '{NOW}');
        INSERT INTO knowledge_collections (company_id, id, name, created_at, updated_at) VALUES
          (1, 50, 'KC1', '{NOW}', '{NOW}'),
          (2, 60, 'KC2', '{NOW}', '{NOW}');
        """)
        conn.commit()

        # Option R1 backfill check (exact matches only)
        conn.execute("UPDATE users SET role_code = 2 WHERE role = 'Manager';")
        conn.execute("UPDATE users SET role_code = 5 WHERE role = 'Admin';")
        conn.commit()
        null_roles = conn.execute(
            "SELECT role, role_code FROM users WHERE company_id = 1 ORDER BY id"
        ).fetchall()
        record(
            "R1_BACKFILL_EXACT_ONLY",
            null_roles == [("Manager", 2), ("Admin", 5), ("Owner", None), ("Member", None), ("Viewer", None)],
            str(null_roles),
        )
        expect_fail(conn, "R1_ROLE_CODE_OUT_OF_RANGE", "UPDATE users SET role_code = 6 WHERE company_id = 1 AND id = 12", (), "CHECK")

        # Departments & Positions
        expect_ok(conn, "DEPT_VALID_CREATE_T1", "INSERT INTO departments (company_id,id,department_name,created_at,updated_at) VALUES (1,1,'Eng',?,?)", (NOW, NOW))
        expect_ok(conn, "DEPT_SAME_NAME_T2_ALLOWED", "INSERT INTO departments (company_id,id,department_name,created_at,updated_at) VALUES (2,1,'Eng',?,?)", (NOW, NOW))
        expect_fail(conn, "DEPT_DUP_NAME_T1_FAIL", "INSERT INTO departments (company_id,id,department_name,created_at,updated_at) VALUES (1,2,'Eng',?,?)", (NOW, NOW), "UNIQUE")
        expect_fail(conn, "DEPT_SELF_PARENT_FAIL", "INSERT INTO departments (company_id,id,department_name,parent_department_id,created_at,updated_at) VALUES (1,3,'Self',3,?,?)", (NOW, NOW), "CHECK")
        expect_ok(conn, "DEPT_CHILD_VALID", "INSERT INTO departments (company_id,id,department_name,parent_department_id,created_at,updated_at) VALUES (1,2,'Backend',1,?,?)", (NOW, NOW))
        expect_fail(conn, "DEPT_DELETE_PARENT_RESTRICT", "DELETE FROM departments WHERE company_id=1 AND id=1", (), "FOREIGN KEY")

        expect_ok(conn, "POS_VALID_T1", "INSERT INTO positions (company_id,id,department_id,position_title,hierarchy_level,created_at,updated_at) VALUES (1,1,1,'CTO',1,?,?)", (NOW, NOW))
        expect_ok(conn, "POS_VALID_T2", "INSERT INTO positions (company_id,id,department_id,position_title,hierarchy_level,created_at,updated_at) VALUES (2,1,1,'CTO',1,?,?)", (NOW, NOW))
        expect_fail(conn, "POS_SELF_REPORT_FAIL", "INSERT INTO positions (company_id,id,position_title,hierarchy_level,reports_to_position_id,created_at,updated_at) VALUES (1,2,'Loop',2,2,?,?)", (NOW, NOW), "CHECK")
        expect_fail(conn, "POS_LEVEL_OUT_OF_RANGE", "INSERT INTO positions (company_id,id,position_title,hierarchy_level,created_at,updated_at) VALUES (1,3,'Bad',21,?,?)", (NOW, NOW), "CHECK")
        expect_fail(conn, "POS_CROSS_TENANT_DEPT_FAIL", "INSERT INTO positions (company_id,id,department_id,position_title,hierarchy_level,created_at,updated_at) VALUES (1,4,999,'X',2,?,?)", (NOW, NOW), "FOREIGN KEY")

        # User Org Assignments (Option U1)
        expect_ok(conn, "UOA_VALID_T1", "INSERT INTO user_org_assignments (company_id,user_id,department_id,position_id,updated_at) VALUES (1,10,1,1,?)", (NOW,))
        expect_fail(conn, "UOA_CROSS_TENANT_USER_FAIL", "INSERT INTO user_org_assignments (company_id,user_id,department_id,position_id,updated_at) VALUES (1,20,1,1,?)", (NOW,), "FOREIGN KEY")
        expect_fail(conn, "UOA_CROSS_TENANT_DEPT_FAIL", "INSERT INTO user_org_assignments (company_id,user_id,department_id,position_id,updated_at) VALUES (1,11,99,1,?)", (NOW,), "FOREIGN KEY")
        expect_fail(conn, "UOA_DUP_USER_FAIL", "INSERT INTO user_org_assignments (company_id,user_id,department_id,position_id,updated_at) VALUES (1,10,1,1,?)", (NOW,), "UNIQUE")

        # Knowledge Access Grants
        expect_ok(conn, "KAG_USER_OK", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,user_id,permission,granted_by,created_at) VALUES (1,1,50,10,'read',11,?)", (NOW,))
        expect_ok(conn, "KAG_ROLE_OK", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,role_id,permission,granted_by,created_at) VALUES (1,2,50,2,'read',11,?)", (NOW,))
        expect_ok(conn, "KAG_DEPT_OK", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,department_id,permission,granted_by,created_at) VALUES (1,3,50,1,'manage',11,?)", (NOW,))
        expect_ok(conn, "KAG_POS_OK", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,position_id,permission,granted_by,created_at) VALUES (1,4,50,1,'read',11,?)", (NOW,))
        expect_fail(conn, "KAG_ZERO_GRANTEE_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,permission,granted_by,created_at) VALUES (1,5,50,'read',11,?)", (NOW,), "CHECK")
        expect_fail(conn, "KAG_MULTI_GRANTEE_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,user_id,role_id,permission,granted_by,created_at) VALUES (1,6,50,10,2,'read',11,?)", (NOW,), "CHECK")
        expect_fail(conn, "KAG_INVALID_ROLE_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,role_id,permission,granted_by,created_at) VALUES (1,7,50,6,'read',11,?)", (NOW,), "CHECK")
        expect_fail(conn, "KAG_CROSS_TENANT_USER_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,user_id,permission,granted_by,created_at) VALUES (1,8,50,20,'read',11,?)", (NOW,), "FOREIGN KEY")
        expect_fail(conn, "KAG_CROSS_TENANT_COLL_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,user_id,permission,granted_by,created_at) VALUES (1,9,60,10,'read',11,?)", (NOW,), "FOREIGN KEY")
        expect_fail(conn, "KAG_DUP_USER_GRANT_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,user_id,permission,granted_by,created_at) VALUES (1,10,50,10,'manage',11,?)", (NOW,), "UNIQUE")
        expect_fail(conn, "KAG_DUP_ROLE_GRANT_FAIL", "INSERT INTO knowledge_access_grants (company_id,id,collection_id,role_id,permission,granted_by,created_at) VALUES (1,11,50,2,'manage',11,?)", (NOW,), "UNIQUE")

        # Bugs
        expect_ok(conn, "BUG_OPEN_OK", "INSERT INTO bugs (company_id,id,task_id,reported_by,bug_description,risk_level,status,created_at,resolved_at) VALUES (1,1,1000,10,'Desc',3,0,?,NULL)", (NOW,))
        expect_ok(conn, "BUG_RESOLVED_OK", "INSERT INTO bugs (company_id,id,task_id,reported_by,bug_description,risk_level,status,created_at,resolved_at) VALUES (1,2,1000,10,'Fixed',2,2,?,?)", (NOW, NOW))
        expect_fail(conn, "BUG_RESOLVED_WITHOUT_TS_FAIL", "INSERT INTO bugs (company_id,id,task_id,reported_by,bug_description,risk_level,status,created_at,resolved_at) VALUES (1,3,1000,10,'Bad',2,2,?,NULL)", (NOW,), "CHECK")
        expect_fail(conn, "BUG_OPEN_WITH_TS_FAIL", "INSERT INTO bugs (company_id,id,task_id,reported_by,bug_description,risk_level,status,created_at,resolved_at) VALUES (1,4,1000,10,'Bad',2,0,?,?)", (NOW, NOW), "CHECK")
        expect_fail(conn, "BUG_CROSS_TENANT_TASK_FAIL", "INSERT INTO bugs (company_id,id,task_id,reported_by,bug_description,risk_level,status,created_at,resolved_at) VALUES (1,5,2000,10,'X',1,0,?,NULL)", (NOW,), "FOREIGN KEY")

        # Reports
        expect_ok(conn, "REPORT_VALID_OK", "INSERT INTO reports (company_id,id,report_type,period_start,period_end,generated_by,created_at) VALUES (1,1,1,'2026-01-01','2026-01-31',11,?)", (NOW,))
        expect_fail(conn, "REPORT_BAD_RANGE_FAIL", "INSERT INTO reports (company_id,id,report_type,period_start,period_end,generated_by,created_at) VALUES (1,2,1,'2026-02-01','2026-01-01',11,?)", (NOW,), "CHECK")

        # User Invitations
        expect_ok(conn, "INVITE_VALID_OK", "INSERT INTO user_invitations (company_id,id,email,invited_role,token_hash,department_id,position_id,invited_by_user_id,expires_at,created_at) VALUES (1,1,'new@t1.test',0,'hash1',1,1,11,'2026-12-23T21:00:00.000Z',?)", (NOW,))
        expect_fail(conn, "INVITE_EXPIRED_FAIL", "INSERT INTO user_invitations (company_id,id,email,invited_role,token_hash,invited_by_user_id,expires_at,created_at) VALUES (1,2,'bad@t1.test',0,'hash2',11,'2026-12-20T21:00:00.000Z',?)", (NOW,), "CHECK")
        expect_fail(conn, "INVITE_DUP_TOKEN_GLOBAL_FAIL", "INSERT INTO user_invitations (company_id,id,email,invited_role,token_hash,invited_by_user_id,expires_at,created_at) VALUES (2,1,'x@t2.test',0,'hash1',20,'2026-12-23T21:00:00.000Z',?)", (NOW,), "UNIQUE")

        # Communications & XOR Recipients & Approvals
        expect_ok(conn, "COMM_INDIVIDUAL_OK", "INSERT INTO communications (company_id,id,idempotency_key,sent_by,recipient_type,recipient_label,subject,body,sent_at) VALUES (1,1,'idem-1',11,'Individual','Mgr 1','Subj','Body',?)", (NOW,))
        expect_ok(conn, "COMM_DEPT_OK", "INSERT INTO communications (company_id,id,idempotency_key,sent_by,recipient_type,recipient_department_id,subject,body,sent_at) VALUES (1,2,'idem-2',11,'Department',1,'Subj','Body',?)", (NOW,))
        expect_fail(conn, "COMM_DEPT_MISSING_ID_FAIL", "INSERT INTO communications (company_id,id,idempotency_key,sent_by,recipient_type,recipient_department_id,subject,body,sent_at) VALUES (1,3,'idem-3',11,'Department',NULL,'Subj','Body',?)", (NOW,), "CHECK")
        expect_fail(conn, "COMM_INDIV_WITH_DEPT_FAIL", "INSERT INTO communications (company_id,id,idempotency_key,sent_by,recipient_type,recipient_department_id,subject,body,sent_at) VALUES (1,4,'idem-4',11,'Individual',1,'Subj','Body',?)", (NOW,), "CHECK")

        expect_ok(conn, "COMM_REC_USER_ONLY_OK", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,1,1,10,NULL)")
        expect_ok(conn, "COMM_REC_EMAIL_ONLY_OK", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,2,1,NULL,'Ext@Example.com')")
        expect_fail(conn, "COMM_REC_BOTH_FAIL", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,3,1,11,'both@x.com')", (), "CHECK")
        expect_fail(conn, "COMM_REC_NEITHER_FAIL", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,4,1,NULL,NULL)", (), "CHECK")
        expect_fail(conn, "COMM_REC_EMPTY_EMAIL_FAIL", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,5,1,NULL,'   ')", (), "CHECK")
        expect_fail(conn, "COMM_REC_DUP_USER_FAIL", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,6,1,10,NULL)", (), "UNIQUE")
        expect_fail(conn, "COMM_REC_DUP_EMAIL_CASE_WS_FAIL", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,7,1,NULL,'  ext@example.COM ')", (), "UNIQUE")
        expect_fail(conn, "COMM_REC_CROSS_TENANT_USER_FAIL", "INSERT INTO communication_recipients (company_id,id,communication_id,recipient_user_id,recipient_email) VALUES (1,8,1,20,NULL)", (), "FOREIGN KEY")

        expect_ok(conn, "COMM_APP_PENDING_OK", "INSERT INTO communication_approvals (company_id,id,communication_id,requested_by,decision,requested_at) VALUES (1,1,1,11,'Pending',?)", (NOW,))
        expect_ok(conn, "COMM_APP_APPROVED_OK", "INSERT INTO communication_approvals (company_id,id,communication_id,requested_by,decided_by,decision,requested_at,decided_at) VALUES (1,2,1,11,11,'Approved',?,?)", (NOW, NOW))
        expect_fail(conn, "COMM_APP_PENDING_WITH_TS_FAIL", "INSERT INTO communication_approvals (company_id,id,communication_id,requested_by,decision,requested_at,decided_at) VALUES (1,3,1,11,'Pending',?,?)", (NOW, NOW), "CHECK")
        expect_fail(conn, "COMM_APP_APPROVED_NO_ACTOR_FAIL", "INSERT INTO communication_approvals (company_id,id,communication_id,requested_by,decision,requested_at,decided_at) VALUES (1,4,1,11,'Approved',?,?)", (NOW, NOW), "CHECK")

        # Security Blocks
        expect_ok(conn, "SECBLK_TENANT_UNBLOCK_OK", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at,unblocked_at,unblocked_by_scope,unblocked_by_company_id,unblocked_by_user_id) VALUES ('tenant',1,'IP','1.2.3.4','r','manual',?,?,?,'tenant',1,11)", (NOW, NOW, NOW))
        expect_fail(conn, "SECBLK_TENANT_CROSS_UNBLOCK_FAIL", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at,unblocked_at,unblocked_by_scope,unblocked_by_company_id,unblocked_by_user_id) VALUES ('tenant',1,'IP','1.2.3.5','r','manual',?,?,?,'tenant',2,20)", (NOW, NOW, NOW), "CHECK")
        expect_fail(conn, "SECBLK_TENANT_NULL_CID_FAIL", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at) VALUES ('tenant',NULL,'IP','1.2.3.6','r','manual',?,?)", (NOW, NOW), "CHECK")
        expect_fail(conn, "SECBLK_PLATFORM_WITH_CID_FAIL", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at) VALUES ('platform',1,'IP','1.2.3.7','r','manual',?,?)", (NOW, NOW), "CHECK")
        expect_fail(conn, "SECBLK_UNBLOCK_NO_ACTOR_FAIL", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at,unblocked_at) VALUES ('tenant',1,'IP','1.2.3.8','r','manual',?,?,?)", (NOW, NOW, NOW), "CHECK")
        expect_ok(conn, "SECBLK_PLATFORM_UNBLOCK_SQL_OK", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at,unblocked_at,unblocked_by_scope,unblocked_by_company_id,unblocked_by_user_id) VALUES ('platform',NULL,'IP','9.9.9.9','r','manual',?,?,?,'platform',1,11)", (NOW, NOW, NOW))
        expect_fail(conn, "SECBLK_PLATFORM_BY_TENANT_SCOPE_FAIL", "INSERT INTO security_blocks (scope,company_id,target_type,target_value,reason,source,blocked_at,expires_at,unblocked_at,unblocked_by_scope,unblocked_by_company_id,unblocked_by_user_id) VALUES ('platform',NULL,'IP','9.9.9.8','r','manual',?,?,?,'tenant',1,11)", (NOW, NOW, NOW), "CHECK")
        expect_fail(conn, "SECBLK_DELETE_COMPANY_RESTRICT", "DELETE FROM companies WHERE id=1", (), "FOREIGN KEY")

        # Notifications & Task Dependencies & User Permissions
        expect_ok(conn, "NOTIF_VALID_OK", "INSERT INTO notifications (company_id,id,user_id,notification_type,title,message,related_task_id,related_project_id,sent_at) VALUES (1,1,10,'Task','T','M',1000,100,?)", (NOW,))
        expect_fail(conn, "NOTIF_CROSS_TENANT_TASK_FAIL", "INSERT INTO notifications (company_id,id,user_id,notification_type,title,message,related_task_id,sent_at) VALUES (1,2,10,'Task','T','M',2000,?)", (NOW,), "FOREIGN KEY")
        expect_fail(conn, "TDEP_SELF_EDGE_FAIL", "INSERT INTO task_dependencies (company_id,task_id,depends_on_task_id,created_by,created_at) VALUES (1,1000,1000,11,?)", (NOW,), "CHECK")
        expect_ok(conn, "TDEP_VALID_OK", "INSERT INTO task_dependencies (company_id,task_id,depends_on_task_id,created_by,created_at) VALUES (1,1001,1000,11,?)", (NOW,))
        expect_fail(conn, "TDEP_CROSS_TENANT_FAIL", "INSERT INTO task_dependencies (company_id,task_id,depends_on_task_id,created_by,created_at) VALUES (1,1000,2000,11,?)", (NOW,), "FOREIGN KEY")

        # Security Chain Heads & Events
        conn.execute("INSERT OR IGNORE INTO security_chain_heads (chain_key,last_seq,last_hash_hex,updated_at) VALUES ('tenant:1',0,?,?)", (GENESIS, NOW))
        conn.execute("INSERT OR IGNORE INTO security_chain_heads (chain_key,last_seq,last_hash_hex,updated_at) VALUES ('tenant:2',0,?,?)", (GENESIS, NOW))
        conn.execute("INSERT OR IGNORE INTO security_chain_heads (chain_key,last_seq,last_hash_hex,updated_at) VALUES ('platform',0,?,?)", (GENESIS, NOW))
        conn.commit()

        # Cross-chain / platform actor bypass tests
        expect_fail(conn, "SECEV_T1_ON_T2_CHAIN_FAIL", "INSERT INTO security_events (chain_key,chain_seq,scope,company_id,user_id,event_type,severity,action_taken,prev_hash_hex,event_hash_hex,created_at) VALUES ('tenant:2',1,'tenant',1,11,'E','Info','A',?,?,?)", (GENESIS, "a" * 64, NOW), "CHECK")
        expect_fail(conn, "SECEV_T1_ON_PLATFORM_CHAIN_FAIL", "INSERT INTO security_events (chain_key,chain_seq,scope,company_id,user_id,event_type,severity,action_taken,prev_hash_hex,event_hash_hex,created_at) VALUES ('platform',1,'tenant',1,11,'E','Info','A',?,?,?)", (GENESIS, "a" * 64, NOW), "CHECK")
        expect_fail(conn, "SECEV_PLATFORM_ON_T1_CHAIN_FAIL", "INSERT INTO security_events (chain_key,chain_seq,scope,company_id,actor_ref,event_type,severity,action_taken,prev_hash_hex,event_hash_hex,created_at) VALUES ('tenant:1',1,'platform',NULL,'system:test','E','Info','A',?,?,?)", (GENESIS, "a" * 64, NOW), "CHECK")
        expect_fail(conn, "SECEV_PLATFORM_NONNULL_USER_FAIL", "INSERT INTO security_events (chain_key,chain_seq,scope,company_id,user_id,actor_ref,event_type,severity,action_taken,prev_hash_hex,event_hash_hex,created_at) VALUES ('platform',1,'platform',NULL,999,'system:test','E','Info','A',?,?,?)", (GENESIS, "a" * 64, NOW), "CHECK")

        # CAS helper
        def cas_append(c: sqlite3.Connection, ck: str, scope: str, cid: int | None, uid: int | None, actor_ref: str | None, evt: str) -> bool:
            c.execute("BEGIN IMMEDIATE")
            seq, prev = c.execute("SELECT last_seq, last_hash_hex FROM security_chain_heads WHERE chain_key = ?", (ck,)).fetchone()
            new_seq = seq + 1
            new_hash = compute_hash(prev, ck, new_seq, cid, uid, actor_ref, evt, "Info", "127.0.0.1", "/test", "Logged", "{}", NOW)
            cur1 = c.execute(
                "UPDATE security_chain_heads SET last_seq=?, last_hash_hex=?, updated_at=? WHERE chain_key=? AND last_seq=? AND last_hash_hex=?",
                (new_seq, new_hash, NOW, ck, seq, prev),
            )
            cur2 = c.execute(
                """INSERT INTO security_events
                   (chain_key,chain_seq,scope,company_id,user_id,actor_ref,event_type,severity,ip_address,request_path,action_taken,details_json,prev_hash_hex,event_hash_hex,created_at)
                   SELECT ?,?,?,?,?,?,?,'Info','127.0.0.1','/test','Logged','{}',?,?,?
                   FROM security_chain_heads WHERE chain_key=? AND last_seq=? AND last_hash_hex=?""",
                (ck, new_seq, scope, cid, uid, actor_ref, evt, prev, new_hash, NOW, ck, new_seq, new_hash),
            )
            if cur1.rowcount == 1 and cur2.rowcount == 1:
                c.commit()
                return True
            c.rollback()
            return False

        # Successful genesis + increment
        ok1 = cas_append(conn, "tenant:1", "tenant", 1, 11, None, "E1")
        ok2 = cas_append(conn, "tenant:1", "tenant", 1, 11, None, "E2")
        record("CHAIN_CAS_GENESIS_AND_INC", ok1 and ok2, f"ok1={ok1}, ok2={ok2}")

        # Failed CAS inserts ZERO events
        bad_cur1 = conn.execute(
            "UPDATE security_chain_heads SET last_seq=99, last_hash_hex='bad' WHERE chain_key='tenant:1' AND last_seq=0 AND last_hash_hex=?",
            ("deadbeef" * 8,),
        )
        bad_cur2 = conn.execute(
            """INSERT INTO security_events
               (chain_key,chain_seq,scope,company_id,user_id,event_type,severity,action_taken,prev_hash_hex,event_hash_hex,created_at)
               SELECT 'tenant:1',99,'tenant',1,11,'BAD','Info','A','deadbeef','bad',?
               FROM security_chain_heads WHERE chain_key='tenant:1' AND last_seq=99 AND last_hash_hex='bad'""",
            (NOW,),
        )
        conn.commit()
        record("CHAIN_FAILED_CAS_NO_INSERT", bad_cur1.rowcount == 0 and bad_cur2.rowcount == 0, f"upd={bad_cur1.rowcount}, ins={bad_cur2.rowcount}")

        # Platform event with actor_ref
        okp = cas_append(conn, "platform", "platform", None, None, "platform_admin:1:11", "PlatformAction")
        record("CHAIN_PLATFORM_ACTOR_REF_OK", okp)

        # Restrict delete on user/company referenced by security_events
        expect_fail(conn, "SECEV_DELETE_USER_RESTRICT", "DELETE FROM users WHERE company_id=1 AND id=11", (), "FOREIGN KEY")

        # Concurrent writer test (8 threads on tenant:1 with bounded retry)
        barrier = threading.Barrier(8)
        thread_errors: list[str] = []
        appended = [0]
        lock = threading.Lock()

        def worker(i: int) -> None:
            wc = sqlite3.connect(db_path, timeout=15.0)
            wc.execute("PRAGMA foreign_keys = ON;")
            try:
                barrier.wait()
                for _ in range(15):
                    try:
                        if cas_append(wc, "tenant:1", "tenant", 1, 11, None, f"T{i}"):
                            with lock:
                                appended[0] += 1
                            return
                    except sqlite3.OperationalError:
                        time.sleep(0.01)
                thread_errors.append(f"worker {i} exhausted retries")
            except Exception as exc:
                thread_errors.append(f"worker {i}: {exc}")
            finally:
                wc.close()

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        rows = conn.execute(
            "SELECT chain_seq, prev_hash_hex, event_hash_hex, scope, company_id, user_id, actor_ref, event_type FROM security_events WHERE chain_key='tenant:1' ORDER BY chain_seq ASC"
        ).fetchall()
        expected_prev = GENESIS
        chain_valid = len(rows) == 10 and [r[0] for r in rows] == list(range(1, 11))
        for seq, prev, h, sc, cid, uid, aref, evt in rows:
            recomp = compute_hash(prev, "tenant:1", seq, cid, uid, aref, evt, "Info", "127.0.0.1", "/test", "Logged", "{}", NOW)
            if prev != expected_prev or h != recomp:
                chain_valid = False
                break
            expected_prev = h
        record(
            "CHAIN_8_CONCURRENT_WRITERS",
            chain_valid and not thread_errors and appended[0] == 8,
            f"rows={len(rows)}, appended={appended[0]}, errors={thread_errors}",
        )

        # Final PRAGMA checks
        fk_check = conn.execute("PRAGMA foreign_key_check").fetchall()
        integrity = conn.execute("PRAGMA integrity_check").fetchall()
        tables = sorted(r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall())
        indexes = conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND sql IS NOT NULL").fetchone()[0]
        record("PRAGMA_FOREIGN_KEY_CHECK", fk_check == [], f"violations={fk_check}")
        record("PRAGMA_INTEGRITY_CHECK", integrity == [("ok",)], str(integrity))

        print(f"TABLE_COUNT={len(tables)}")
        print(f"EXPLICIT_INDEX_COUNT={indexes}")
        print(f"TABLES={','.join(tables)}")

        passed = sum(1 for _, s, _ in results if s == "LOCAL_SQLITE_PASS")
        failed = sum(1 for _, s, _ in results if s == "LOCAL_SQLITE_FAIL")
        print(f"SUMMARY total={len(results)} pass={passed} fail={failed}")
        for name, status, detail in results:
            print(f"{status} | {name} | {detail}")
        if failed or passed != 79:
            raise SystemExit("Expected 79 successful SQLite checks")
    finally:
        if conn is not None:
            conn.close()
        shutil.rmtree(tmp_dir, ignore_errors=True)
        print(f"CLEANUP_REMOVED={not os.path.exists(tmp_dir)} path={tmp_dir}")


if __name__ == "__main__":
    run()
