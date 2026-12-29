"""Tests for SQL Server -> D1 dry-run data migration pipeline."""
from __future__ import annotations

import sqlite3
from pathlib import Path

from scripts.migrate_sqlserver_to_d1 import apply_all_d1_migrations, migrate_dataset_to_d1

ROOT = Path(__file__).resolve().parents[2]


def test_sqlserver_to_d1_representative_dry_run_idempotent_and_rejects_orphans():
    source = {
        "Companies": [
            {"CompanyId": 1, "CompanyName": "Acme Corp", "Slug": "acme", "Status": "Active", "CreatedAt": "2026-01-01 10:00:00", "UpdatedAt": "2026-01-02 10:00:00"},
            {"CompanyId": 2, "CompanyName": "Beta LLC", "Slug": "beta", "Status": "Active", "CreatedAt": "2026-01-01 10:00:00", "UpdatedAt": "2026-01-02 10:00:00"},
        ],
        "Users": [
            {"CompanyId": 1, "UserId": 10, "Email": "adm@acme.test", "FirstName": "Ada", "LastName": "Admin", "Role": 5, "IsActive": True, "PasswordHash": "$2b$11$legacyhash"},
            {"CompanyId": 2, "UserId": 20, "Email": "adm@beta.test", "FirstName": "Bob", "LastName": "Beta", "Role": 5, "IsActive": True, "PasswordHash": "$2b$11$legacyhash"},
            {"CompanyId": 999, "UserId": 99, "Email": "orphan@bad.test", "FirstName": "Orph", "LastName": "An", "Role": 0},
        ],
        "Projects": [
            {"CompanyId": 1, "ProjectId": 1, "ProjectName": "Alpha", "ManagerId": 10, "Budget": 1250.50, "Status": 1},
            {"CompanyId": 1, "ProjectId": 2, "ProjectName": "CrossTenantMgr", "ManagerId": 20, "Budget": 100.00, "Status": 1},
            {"CompanyId": 2, "ProjectId": 1, "ProjectName": "BetaProj", "ManagerId": 20, "Budget": 500.00, "Status": 2},
        ],
        "Tasks": [
            {"CompanyId": 1, "TaskId": 101, "ProjectId": 1, "TaskName": "Ship D1", "Priority": 3, "Status": 1, "AssignedTo": 10, "CreatedBy": 10},
            {"CompanyId": 1, "TaskId": 102, "ProjectId": 1, "TaskName": "CrossTenantAssignee", "Priority": 1, "Status": 0, "AssignedTo": 20},
            {"CompanyId": 2, "TaskId": 201, "ProjectId": 1, "TaskName": "Beta Task", "Priority": 0, "Status": 2, "AssignedTo": 20, "CreatedBy": 20},
        ],
        "TaskComments": [
            {"CompanyId": 1, "CommentId": 1, "TaskId": 101, "UserId": 10, "Content": "Looks good"},
            {"CompanyId": 1, "CommentId": 2, "TaskId": 101, "UserId": 20, "Content": "Cross-tenant comment"},
        ],
        "Subtasks": [
            {"CompanyId": 1, "SubtaskId": 1, "TaskId": 101, "SubtaskName": "Step 1", "Status": 2, "OrderIndex": 0},
        ],
    }

    conn = sqlite3.connect(":memory:")
    try:
        mig_count = apply_all_d1_migrations(conn, ROOT)
        expected_migrations = len(list((ROOT / "workers").glob("*/migrations/*.sql")))
        assert mig_count == expected_migrations and mig_count >= 14

        res1 = migrate_dataset_to_d1(source, conn)
        assert res1["status"] == "PASS"
        assert res1["fk_violations"] == []
        assert res1["integrity"] == "ok"
        assert res1["table_counts"] == {
            "companies": 2,
            "users": 2,
            "projects": 2,
            "tasks": 2,
            "task_comments": 1,
            "subtasks": 1,
        }
        assert res1["tenant_task_counts"] == {1: 1, 2: 1}
        assert len(res1["rejected"]) == 4  # orphan user + cross-tenant mgr + cross-tenant assignee + cross-tenant comment

        # Verify decimal -> minor units & enum mappings
        budget = conn.execute("SELECT budget_minor_units FROM projects WHERE company_id=1 AND id=1").fetchone()[0]
        assert budget == 125050

        # Idempotent re-run produces identical checksum & counts
        res2 = migrate_dataset_to_d1(source, conn)
        assert res2["reconciliation_sha256"] == res1["reconciliation_sha256"]
        assert res2["table_counts"] == res1["table_counts"]
    finally:
        conn.close()
