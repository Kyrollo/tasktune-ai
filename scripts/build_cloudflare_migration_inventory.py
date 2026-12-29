"""ES-1 machine-verified Cloudflare migration inventory generator.

Read-only over application sources, migrations, protected CSV, and .venv metadata.
Emits deterministic JSON manifests (no timestamps or absolute paths in hashes).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path


SQL_CONSTRUCT_PATTERNS: dict[str, str] = {
    "IDENTITY": r"\bIDENTITY\s*\(",
    "DATETIME2": r"\bDATETIME2\b",
    "SYSUTCDATETIME_OR_GETUTCDATE": r"\b(SYSUTCDATETIME|GETUTCDATE|SYSDATETIMEOFFSET|GETDATE)\s*\(",
    "UNIQUEIDENTIFIER": r"\bUNIQUEIDENTIFIER\b",
    "SEQUENCE": r"\bCREATE\s+SEQUENCE\b",
    "ROWVERSION": r"\bROWVERSION\b",
    "DECIMAL_OR_MONEY": r"\b(DECIMAL\s*\(|MONEY\b)",
    "BIT": r"\bBIT\b",
    "NVARCHAR_MAX": r"\bNVARCHAR\s*\(\s*MAX\s*\)",
    "VARBINARY_MAX": r"\bVARBINARY\s*\(\s*MAX\s*\)",
    "CHECK_CONSTRAINT": r"\bCHECK\s*\(",
    "BEGIN_TRAN": r"\bBEGIN\s+TRAN(SACTION)?\b",
    "STORED_PROCEDURE": r"\bCREATE\s+(OR\s+ALTER\s+)?(PROCEDURE|PROC)\b",
    "TRIGGER": r"\bCREATE\s+TRIGGER\b",
    "VIEW_OR_FUNCTION": r"\bCREATE\s+(OR\s+ALTER\s+)?(VIEW|FUNCTION)\b",
    "JSON_FUNCTION": r"\b(OPENJSON|JSON_VALUE|JSON_QUERY|ISJSON)\b",
    "UPDLOCK_OR_READPAST": r"\b(UPDLOCK|HOLDLOCK|READPAST)\b",
}

DEFERRED_UPLOAD_CONTROLLERS = {"AttachmentsController"}
DEFERRED_BILLING_CONTROLLERS = {"BillingController", "BillingWebhooksController"}
ADMIN_MANAGED_EMAIL_CONTROLLERS = {"CommunicationsController"}
AI_PROXY_CONTROLLERS = {"ChatbotController", "TasksController", "ReportsController", "CommunicationsController", "AIConfigController"}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest().upper()


def canonical_json(obj: object) -> str:
    return json.dumps(obj, indent=2, sort_keys=True) + "\n"


def build_controllers_inventory(repo_root: Path) -> dict:
    ctrl_dir = repo_root / "tasktune-backend/TaskTuneAPI/TaskTune.API/Controllers"
    ctrl_files = sorted(p.name for p in ctrl_dir.glob("*Controller.cs"))
    csv_path = repo_root / "docs/security/endpoint-authorization-matrix.csv"
    rows = list(csv.DictReader(csv_path.read_text(encoding="utf-8-sig").splitlines()))

    actions_by_ctrl: dict[str, list[dict]] = {}
    for row in rows:
        ctrl = row["Controller"]
        actions_by_ctrl.setdefault(ctrl, []).append({
            "action": row["Action"],
            "http_methods": row["HttpMethods"],
            "route": f"{row['ControllerRoute']}/{row['ActionRoute']}".replace("//", "/"),
            "authorize_policy": row["AuthorizePolicy"],
            "authorize_roles": row["AuthorizeRoles"],
            "requires_authentication": row["RequiresAuthentication"],
            "allow_anonymous": row["AllowAnonymous"],
        })

    # Scan IgnoreQueryFilters and raw SQL per controller file
    ignore_qf_counts: dict[str, int] = {}
    raw_sql_counts: dict[str, int] = {}
    for p in sorted(ctrl_dir.glob("*Controller.cs")):
        text = p.read_text(encoding="utf-8", errors="replace")
        ignore_qf_counts[p.stem] = len(re.findall(r"\bIgnoreQueryFilters\s*\(", text))
        raw_sql_counts[p.stem] = len(
            re.findall(r"\b(FromSqlRaw|FromSqlInterpolated|ExecuteSqlRaw|ExecuteSqlInterpolated|SqlCommand)\b", text)
        )

    controllers_out = []
    for cname in sorted(actions_by_ctrl.keys()):
        acts = sorted(actions_by_ctrl[cname], key=lambda x: (x["action"], x["http_methods"]))
        pilot_disposition = "port_to_hono_ts"
        if cname in DEFERRED_UPLOAD_CONTROLLERS:
            pilot_disposition = "deferred_501_no_r2_no_clamav"
        elif cname in DEFERRED_BILLING_CONTROLLERS:
            pilot_disposition = "deferred_501_zero_cost_pilot"
        elif cname == "KnowledgeBaseController":
            pilot_disposition = "port_direct_text_only_vectorize"
        elif cname in ADMIN_MANAGED_EMAIL_CONTROLLERS:
            pilot_disposition = "port_admin_managed_email_restricted"
        controllers_out.append({
            "controller": cname,
            "action_count": len(acts),
            "ignore_query_filters_hits": ignore_qf_counts.get(cname, 0),
            "raw_sql_hits": raw_sql_counts.get(cname, 0),
            "ai_proxy_capable": cname in AI_PROXY_CONTROLLERS,
            "pilot_disposition": pilot_disposition,
            "actions": acts,
        })

    return {
        "controller_cs_files_total": len(ctrl_files),
        "controller_cs_file_names": ctrl_files,
        "route_bearing_controllers": len(controllers_out),
        "total_actions": len(rows),
        "protected_csv_sha256": sha256_bytes(csv_path.read_bytes()),
        "controllers": controllers_out,
    }


def build_d1_schema_inventory(repo_root: Path) -> dict:
    dbctx_path = repo_root / "tasktune-backend/TaskTuneAPI/TaskTune.Infrastructure/Models/TaskTuneDbContext.cs"
    dbctx_text = dbctx_path.read_text(encoding="utf-8", errors="replace")
    dbsets = sorted(
        [{"entity": t.strip(), "dbset": n.strip()} for t, n in re.findall(r"DbSet<([^>]+)>\s+(\w+)", dbctx_text)],
        key=lambda x: x["dbset"],
    )

    mig_dir = repo_root / "tasktune-backend/Script Database/Migrations"
    mig_files = sorted(mig_dir.glob("*.sql"))
    total_counts: Counter[str] = Counter()
    migrations_out = []
    sequences_found: list[dict] = []
    rowversion_files: list[str] = []

    for mf in mig_files:
        text = mf.read_text(encoding="utf-8", errors="replace")
        per_file: dict[str, int] = {}
        for key, pat in SQL_CONSTRUCT_PATTERNS.items():
            hits = len(re.findall(pat, text, flags=re.IGNORECASE))
            if hits:
                per_file[key] = hits
                total_counts[key] += hits
        seqs = re.findall(r"CREATE\s+SEQUENCE\s+([^\s;]+)", text, flags=re.IGNORECASE)
        for s in seqs:
            sequences_found.append({"migration": mf.name, "name": s})
        if per_file.get("ROWVERSION", 0) > 0:
            rowversion_files.append(mf.name)
        migrations_out.append({
            "filename": mf.name,
            "sha256": sha256_bytes(mf.read_bytes()),
            "lines": len(text.splitlines()),
            "construct_hits": per_file,
        })

    transactional_services = [
        "tasktune-backend/TaskTuneAPI/TaskTune.API/Support/TenantAiQuotaReservationService.cs",
        "tasktune-backend/TaskTuneAPI/TaskTune.API/Support/TenantSeatCapacityService.cs",
        "tasktune-backend/TaskTuneAPI/TaskTune.API/Support/TenantStorageCapacityService.cs",
        "tasktune-backend/TaskTuneAPI/TaskTune.API/Support/CommunicationOutboxWorker.cs",
    ]
    tx_out = []
    for rel in transactional_services:
        p = repo_root / rel
        txt = p.read_text(encoding="utf-8", errors="replace")
        tx_out.append({
            "path": rel,
            "begin_transaction_hits": len(re.findall(r"\bBeginTransaction(Async)?\b", txt)),
            "sql_locking_hint_hits": len(re.findall(r"\b(UPDLOCK|HOLDLOCK|READPAST|ROWLOCK)\b", txt)),
            "raw_sql_hits": len(re.findall(r"\b(FromSqlRaw|FromSqlInterpolated|ExecuteSqlRaw|ExecuteSqlInterpolated)\b", txt)),
        })

    return {
        "dbset_count": len(dbsets),
        "dbsets": dbsets,
        "migration_count": len(migrations_out),
        "construct_totals": dict(sorted(total_counts.items())),
        "sequences": sequences_found,
        "rowversion_migrations": rowversion_files,
        "raw_sql_transactional_services": tx_out,
        "migrations": migrations_out,
    }


def build_python_and_providers_inventory(repo_root: Path) -> dict:
    agents_root = repo_root / "tasktune-agents"
    agent_dirs = sorted(
        d.name for d in agents_root.iterdir() if d.is_dir() and d.name.startswith("agent")
    )

    agents_out = []
    for ad in agent_dirs:
        py_files = sorted(p for p in (agents_root / ad).rglob("*.py") if "__pycache__" not in p.parts)
        uses_langgraph = False
        uses_threadpool = False
        uses_pypdf = False
        uses_imap = False
        uses_sync_invoke = False
        for pf in py_files:
            txt = pf.read_text(encoding="utf-8", errors="replace")
            if "StateGraph" in txt or "langgraph" in txt:
                uses_langgraph = True
            if "ThreadPoolExecutor" in txt or "run_in_executor" in txt:
                uses_threadpool = True
            if "pypdf" in txt:
                uses_pypdf = True
            if "imap_tools" in txt:
                uses_imap = True
            if ".invoke(" in txt or "run_chatbot(" in txt or "run_task_guidance(" in txt or "run_progress_tracking(" in txt or "run_email_recommendation(" in txt:
                uses_sync_invoke = True
        agents_out.append({
            "agent": ad,
            "python_file_count": len(py_files),
            "uses_langgraph": uses_langgraph,
            "uses_threadpool_or_executor": uses_threadpool,
            "uses_pypdf": uses_pypdf,
            "uses_imap_tools": uses_imap,
            "has_sync_invoke_path": uses_sync_invoke,
        })

    llm_factory = (agents_root / "tasktune_shared/llm_factory.py").read_text(encoding="utf-8")
    m = re.search(r"SUPPORTED_PROVIDERS[^=]*=\s*\{([^}]+)\}", llm_factory)
    providers = sorted(re.findall(r'"([^"]+)"', m.group(1))) if m else []

    aic_path = repo_root / "tasktune-backend/TaskTuneAPI/TaskTune.API/Support/AIConfigurationStore.cs"
    aic_txt = aic_path.read_text(encoding="utf-8")
    has_v1 = 'LegacyV1Prefix = "enc:v1:"' in aic_txt
    has_v2 = 'V2Prefix = "enc:v2:"' in aic_txt

    # Scan native .pyd extensions inside .venv-remediation if present
    venv_sp = repo_root / ".venv-remediation/Lib/site-packages"
    native_pyds: list[str] = []
    if venv_sp.is_dir():
        native_pyds = sorted(
            str(p.relative_to(venv_sp)).replace("\\", "/") for p in venv_sp.rglob("*.pyd")
        )

    # Check constraints.txt pins
    constraints_path = agents_root / "constraints.txt"
    pinned_packages: dict[str, str] = {}
    for line in constraints_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "==" not in line:
            continue
        pkg, ver = line.split("==", 1)
        pinned_packages[pkg.strip()] = ver.strip()

    key_pkgs = [
        "fastapi", "uvicorn", "pydantic", "pydantic-settings", "langgraph",
        "langchain", "langchain-core", "langchain-openai", "langchain-groq",
        "httpx", "httpcore", "pypdf", "imap-tools", "openai", "groq",
        "orjson", "ormsgpack", "tiktoken", "jiter", "xxhash", "uuid-utils",
        "zstandard", "regex", "charset-normalizer", "PyYAML",
    ]
    key_versions = {k: pinned_packages.get(k, "UNPINNED") for k in key_pkgs}

    return {
        "agent_count": len(agents_out),
        "agents": agents_out,
        "provider_count": len(providers),
        "supported_providers": providers,
        "byok_encryption": {
            "source_file": "tasktune-backend/TaskTuneAPI/TaskTune.API/Support/AIConfigurationStore.cs",
            "has_legacy_v1_prefix": has_v1,
            "has_v2_prefix": has_v2,
            "dotnet_binary_layout": "[12-byte nonce][16-byte tag][ciphertext]",
            "webcrypto_layout_required": "iv=nonce(12B), data=[ciphertext][16-byte tag], tagLength=128",
        },
        "key_package_versions": key_versions,
        "venv_native_pyd_count": len(native_pyds),
        "venv_native_pyd_files": native_pyds,
    }


def generate_all(repo_root: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    ctrls = build_controllers_inventory(repo_root)
    d1 = build_d1_schema_inventory(repo_root)
    py_inv = build_python_and_providers_inventory(repo_root)

    files = {
        "controllers-235-inventory.json": canonical_json(ctrls),
        "d1-schema-43-entities-inventory.json": canonical_json(d1),
        "python-agents-and-11-providers-inventory.json": canonical_json(py_inv),
    }
    hashes: dict[str, str] = {}
    for fname, content in files.items():
        fpath = out_dir / fname
        data = content.encode("utf-8")
        fpath.write_bytes(data)
        hashes[fname] = sha256_bytes(data)

    summary = {
        "controller_cs_files_total": ctrls["controller_cs_files_total"],
        "route_bearing_controllers": ctrls["route_bearing_controllers"],
        "total_actions": ctrls["total_actions"],
        "dbset_count": d1["dbset_count"],
        "migration_count": d1["migration_count"],
        "agent_count": py_inv["agent_count"],
        "provider_count": py_inv["provider_count"],
        "venv_native_pyd_count": py_inv["venv_native_pyd_count"],
        "artifact_sha256": hashes,
    }
    (out_dir / "inventory-summary.json").write_text(canonical_json(summary), encoding="utf-8")
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build deterministic ES-1 Cloudflare migration inventories.")
    parser.add_argument("--repo-root", default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--out-dir", required=True)
    args = parser.parse_args(argv)
    summary = generate_all(Path(args.repo_root).resolve(), Path(args.out_dir).resolve())
    print(canonical_json(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
