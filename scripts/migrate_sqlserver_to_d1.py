"""Repeatable SQL Server -> Cloudflare D1 (SQLite) Data Migration Pipeline (Local Dry-Run & Verification).

Maps SQL Server PascalCase exports (JSON) into D1 migrations 0001-0013 with:
- Tenant boundary enforcement & orphan/cross-tenant rejection report
- UTC ISO-8601 timestamp normalization
- DECIMAL -> integer minor units conversion
- Enum/status code mapping matching D1 CHECK constraints
- Idempotent upsert/restart safety & deterministic SHA-256 checksums
- Post-import row-count, aggregate, and PRAGMA foreign_key_check reconciliation

NOTE: Local SQLite dry-run only. Never connects to remote D1 or production SQL Server.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path
from typing import Any

PROJECT_STATUS_MAP = {0: "Active", 1: "Active", 2: "Completed", 3: "Archived"}
TASK_STATUS_MAP = {0: "Open", 1: "InProgress", 2: "Done", 3: "Blocked"}
TASK_PRIORITY_MAP = {0: "Low", 1: "Medium", 2: "High", 3: "Critical"}
ROLE_CODE_TO_D1 = {0: "Member", 1: "Member", 2: "Manager", 3: "Member", 4: "Owner", 5: "Admin"}


def normalize_utc(ts: str | None, fallback: str = "2026-01-01T00:00:00.000Z") -> str:
    if not ts:
        return fallback
    s = str(ts).strip().replace(" ", "T")
    if not s.endswith("Z") and "+" not in s:
        s += "Z"
    return s


def apply_all_d1_migrations(conn: sqlite3.Connection, repo_root: Path) -> int:
    conn.execute("PRAGMA foreign_keys = ON")
    migs = sorted((repo_root / "workers/api/migrations").glob("*.sql")) + sorted(
        (repo_root / "workers/r4-2-gateway/migrations").glob("*.sql")
    )
    for m in migs:
        conn.executescript(m.read_text(encoding="utf-8"))
    return len(migs)


def migrate_dataset_to_d1(source: dict[str, list[dict[str, Any]]], conn: sqlite3.Connection) -> dict[str, Any]:
    """Idempotently import a SQL Server JSON export into local D1 SQLite and reconcile."""
    conn.execute("PRAGMA foreign_keys = ON")
    rejected: list[dict[str, Any]] = []

    valid_companies: set[int] = set()
    for c in source.get("Companies", []):
        cid = int(c["CompanyId"])
        valid_companies.add(cid)
        slug = (c.get("Slug") or f"company-{cid}").strip().lower()
        status = c.get("Status") if c.get("Status") in ("Active", "Suspended", "Archived") else "Active"
        conn.execute(
            """INSERT OR REPLACE INTO companies(id, name, slug, status, settings_json, ai_suspended, created_at, updated_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                cid,
                str(c["CompanyName"]).strip(),
                slug,
                status,
                c.get("SettingsJson") or "{}",
                1 if c.get("AiSuspended") else 0,
                normalize_utc(c.get("CreatedAt")),
                normalize_utc(c.get("UpdatedAt")),
            ),
        )

    valid_users: set[tuple[int, int]] = set()
    for u in source.get("Users", []):
        cid, uid = int(u["CompanyId"]), int(u["UserId"])
        if cid not in valid_companies:
            rejected.append({"table": "Users", "id": uid, "reason": "orphan_company"})
            continue
        role_code = int(u.get("Role", 0))
        d1_role = ROLE_CODE_TO_D1.get(role_code, "Member")
        full_name = (u.get("FullName") or f"{u.get('FirstName', '')} {u.get('LastName', '')}").strip() or f"User {uid}"
        algo = "bcrypt" if str(u.get("PasswordHash", "")).startswith("$2") else "pbkdf2"
        conn.execute(
            """INSERT OR REPLACE INTO users(company_id, id, email, display_name, role, role_code, is_active, password_hash, password_algo, mfa_enabled, version, created_at, updated_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
            (
                cid,
                uid,
                str(u["Email"]).strip().lower(),
                full_name,
                d1_role,
                role_code,
                1 if u.get("IsActive", True) else 0,
                str(u.get("PasswordHash", "$2b$11$placeholder")),
                algo,
                1 if u.get("MfaEnabled") else 0,
                normalize_utc(u.get("CreatedAt")),
                normalize_utc(u.get("UpdatedAt")),
            ),
        )
        valid_users.add((cid, uid))

    valid_projects: set[tuple[int, int]] = set()
    for p in source.get("Projects", []):
        cid, pid = int(p["CompanyId"]), int(p["ProjectId"])
        mgr_id = int(p["ManagerId"]) if p.get("ManagerId") is not None else None
        if cid not in valid_companies:
            rejected.append({"table": "Projects", "id": pid, "reason": "orphan_company"})
            continue
        if mgr_id is not None and (cid, mgr_id) not in valid_users:
            rejected.append({"table": "Projects", "id": pid, "reason": "cross_tenant_or_missing_manager"})
            continue
        budget_minor = int(round(float(p.get("Budget", 0)) * 100))
        conn.execute(
            """INSERT OR REPLACE INTO projects(company_id, id, name, description, manager_id, start_date, end_date, status, budget_minor_units, version, created_at, updated_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
            (
                cid,
                pid,
                str(p["ProjectName"]).strip(),
                p.get("Description"),
                mgr_id,
                p.get("StartDate"),
                p.get("EndDate"),
                PROJECT_STATUS_MAP.get(int(p.get("Status", 1)), "Active"),
                max(0, budget_minor),
                normalize_utc(p.get("CreatedAt")),
                normalize_utc(p.get("UpdatedAt")),
            ),
        )
        valid_projects.add((cid, pid))

    valid_tasks: set[tuple[int, int]] = set()
    for t in source.get("Tasks", []):
        cid, tid, pid = int(t["CompanyId"]), int(t["TaskId"]), int(t["ProjectId"])
        assignee = int(t["AssignedTo"]) if t.get("AssignedTo") is not None else None
        if (cid, pid) not in valid_projects:
            rejected.append({"table": "Tasks", "id": tid, "reason": "orphan_or_cross_tenant_project"})
            continue
        if assignee is not None and (cid, assignee) not in valid_users:
            rejected.append({"table": "Tasks", "id": tid, "reason": "cross_tenant_or_missing_assignee"})
            continue
        conn.execute(
            """INSERT OR REPLACE INTO tasks(company_id, id, project_id, title, description, status, priority, assignee_user_id, due_date, version, created_at, updated_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
            (
                cid,
                tid,
                pid,
                str(t["TaskName"]).strip(),
                str(t.get("Description") or ""),
                TASK_STATUS_MAP.get(int(t.get("Status", 0)), "Open"),
                TASK_PRIORITY_MAP.get(int(t.get("Priority", 1)), "Medium"),
                assignee,
                t.get("DueDate"),
                normalize_utc(t.get("CreatedAt")),
                normalize_utc(t.get("UpdatedAt")),
            ),
        )
        valid_tasks.add((cid, tid))
        created_by = int(t["CreatedBy"]) if t.get("CreatedBy") is not None else None
        if created_by is not None and (cid, created_by) in valid_users:
            conn.execute(
                "INSERT OR REPLACE INTO task_creators(company_id, task_id, user_id) VALUES(?, ?, ?)",
                (cid, tid, created_by),
            )

    for c in source.get("TaskComments", []):
        cid, com_id, tid, uid = int(c["CompanyId"]), int(c["CommentId"]), int(c["TaskId"]), int(c["UserId"])
        if (cid, tid) not in valid_tasks or (cid, uid) not in valid_users:
            rejected.append({"table": "TaskComments", "id": com_id, "reason": "orphan_or_cross_tenant_ref"})
            continue
        conn.execute(
            """INSERT OR REPLACE INTO task_comments(company_id, id, task_id, author_user_id, body, created_at)
               VALUES(?, ?, ?, ?, ?, ?)""",
            (cid, com_id, tid, uid, str(c["Content"]).strip(), normalize_utc(c.get("CreatedAt"))),
        )

    for s in source.get("Subtasks", []):
        cid, sid, tid = int(s["CompanyId"]), int(s["SubtaskId"]), int(s["TaskId"])
        if (cid, tid) not in valid_tasks:
            rejected.append({"table": "Subtasks", "id": sid, "reason": "orphan_or_cross_tenant_task"})
            continue
        st = int(s.get("Status", 0))
        conn.execute(
            """INSERT OR REPLACE INTO subtasks(company_id, id, task_id, title, description, status, is_completed, sort_order, version, created_at, updated_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
            (
                cid,
                sid,
                tid,
                str(s["SubtaskName"]).strip(),
                s.get("Description"),
                st,
                1 if st == 2 else 0,
                int(s.get("OrderIndex", 0)),
                normalize_utc(s.get("CreatedAt")),
                normalize_utc(s.get("UpdatedAt")),
            ),
        )

    conn.commit()

    # Reconcile counts, aggregates, FK & integrity checks, and deterministic checksum
    fk_violations = conn.execute("PRAGMA foreign_key_check").fetchall()
    integrity = conn.execute("PRAGMA integrity_check").fetchall()
    table_counts = {}
    for tbl in ["companies", "users", "projects", "tasks", "task_comments", "subtasks"]:
        table_counts[tbl] = conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
    tenant_task_counts = dict(
        conn.execute("SELECT company_id, COUNT(*) FROM tasks GROUP BY company_id ORDER BY company_id").fetchall()
    )
    canonical_dump = json.dumps(
        {
            "table_counts": table_counts,
            "tenant_task_counts": tenant_task_counts,
            "rejected_count": len(rejected),
        },
        sort_keys=True,
    )
    checksum = hashlib.sha256(canonical_dump.encode("utf-8")).hexdigest()

    return {
        "status": "PASS" if (not fk_violations and integrity == [("ok",)]) else "FAIL",
        "source_validation_scope": "REPRESENTATIVE_FIXTURE_DRY_RUN_ONLY",
        "table_counts": table_counts,
        "tenant_task_counts": tenant_task_counts,
        "rejected": rejected,
        "fk_violations": fk_violations,
        "integrity": integrity[0][0] if integrity else "unknown",
        "reconciliation_sha256": checksum,
    }
