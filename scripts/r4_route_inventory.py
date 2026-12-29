"""Compare reflected .NET actions with the frozen manifest and reviewed R4 dispatch cases."""
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Each entry is a dispatch match, not a claim of end-to-end parity.
ROUTES = {
    "bugs": "GET POST", "bugs/#": "PUT DELETE", "settings": "GET PUT",
    "departments": "GET POST", "departments/#": "GET PUT DELETE",
    "positions": "GET POST", "positions/#": "GET PUT DELETE",
    "companies/current": "GET PUT",
    "projects": "GET POST", "projects/#": "GET PUT DELETE",
    "tasks": "GET POST", "tasks/#": "GET PUT DELETE",
    "tasks/#/comments": "GET POST", "tasks/#/comments/#": "DELETE",
    "tasks/#/subtasks": "GET POST", "tasks/#/subtasks/#": "PUT DELETE",
    "tasks/#/subtasks/#/toggle": "PATCH",
    "ai/models": "GET", "ai/config": "GET PUT", "ai/usage-by-key": "GET",
    "audit-logs": "GET", "users": "GET", "tenant/usage": "GET",
    "health/live": "GET", "health/ready": "GET",
    "notifications": "GET", "notifications/#/mark-read": "PUT",
    "notifications/mark-all-read": "POST", "notifications/#": "DELETE",
}


def classify(method, path):
    route = re.sub(r"\{\w+:int\}", "#", path.removeprefix("api/"))
    if method in ROUTES.get(route, "").split():
        return "ROUTE_PRESENT"
    if route in ("auth/forgot-password", "auth/reset-password", "tasks/#/attachments", "tasks/#/attachments/#"):
        return "DEFERRED_501"
    if route.startswith("auth/"):
        return "AUTH_BLOCKED"
    return "NO_MATCH"


def main():
    with (ROOT / "docs/security/endpoint-authorization-matrix.csv").open(encoding="utf-8-sig") as f:
        rows = list(csv.reader(f))[1:]
    reflected = [line.strip().split("|")[1:] for line in sys.stdin if "AUTHZ_MATRIX|" in line][1:]
    if sorted(rows) != sorted(reflected):
        raise SystemExit("Reflection differs from frozen inventory. Review before updating coverage.")
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["controller", "action", "method", "path", "status"])
    for controller, action, method, prefix, suffix, *_ in rows:
        path = (prefix + "/" + suffix).rstrip("/").replace("[controller]", controller.removesuffix("Controller")).lower()
        writer.writerow([controller, action, method, path, classify(method, path)])


if __name__ == "__main__":
    main()
