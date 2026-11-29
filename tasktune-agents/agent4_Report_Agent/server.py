"""FastAPI server for the Report Agent (Agent 4)."""

from __future__ import annotations

import asyncio
import concurrent.futures
import logging
import os
import sys
from datetime import date
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

_agents_dir = Path(__file__).resolve().parent.parent
load_dotenv(_agents_dir / ".env")

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(_agents_dir))

from agent4_Report_Agent.agents.progress_agent import build_progress_agent
from agent4_Report_Agent.models.schemas import TaskProgress
from agent_security import add_agent_security
from usage_metadata import sanitize_upstream_error
from tasktune_shared import AgentConfigurationError

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)


class TaskItem(BaseModel):
    task_id: str
    task_name: str = ""
    project_id: str = ""
    project_name: str = ""
    employee_id: str = ""
    employee_name: str = "Unassigned"
    completion_percentage: int = 0
    due_date: str = ""
    status: str = "not-started"
    blockers: Optional[str] = None


class ReportRequest(BaseModel):
    report_type: str = "performance"
    start_date: str = ""
    end_date: str = ""
    department: str = "All Departments"
    company_id: str = "1"
    manager_id: str = ""
    manager_name: str = ""
    manager_email: str = ""
    run_date: str = ""
    tasks: list[TaskItem] = Field(default_factory=list)
    total_tasks: int = 0
    total_employees: int = 0
    agent_config: dict = Field(default_factory=dict)


class EmployeeSummaryResponse(BaseModel):
    employee_id: str
    employee_name: str
    total_tasks: int
    avg_completion: float
    on_time_tasks: int
    late_tasks: int
    at_risk: bool


class AIAnalysisResponse(BaseModel):
    summary: str
    at_risk_employees: list[str] = Field(default_factory=list)
    predictions: dict = Field(default_factory=dict)
    recommendations: list[str] = Field(default_factory=list)
    overall_health: str = "good"


class ReportResponse(BaseModel):
    title: str = ""
    generated_at: str = ""
    run_date: str = ""
    report_type: str = "performance"
    total_tasks: int = 0
    total_employees: int = 0
    avg_completion: float = 0
    employees_summary: list[EmployeeSummaryResponse] = Field(default_factory=list)
    ai_analysis: AIAnalysisResponse | None = None
    email_sent: bool = False
    chart_data: list[dict] = Field(default_factory=list)
    token_usage: dict[str, int] | None = None


app = FastAPI(
    title="TaskTune AI — Report Agent",
    description="Generates grounded AI-powered progress reports from tenant task telemetry.",
    version="1.0.0",
)

add_agent_security(app)


def _run_agent_sync(initial_state: dict) -> dict:
    agent = build_progress_agent()
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(agent.ainvoke(initial_state))
    finally:
        loop.close()


@app.post(
    "/api/report/generate",
    response_model=ReportResponse,
    summary="Generate AI-powered report",
    tags=["Report Agent"],
)
async def generate_report(request: ReportRequest):
    run_dt = request.run_date or str(date.today())

    # Deterministic empty-scope response when the requested period/department has zero tasks.
    if not request.tasks:
        return ReportResponse(
            title=f"{(request.report_type or 'Performance').title()} Report — {request.department}",
            generated_at=str(date.today()),
            run_date=run_dt,
            report_type=request.report_type or "performance",
            total_tasks=0,
            total_employees=0,
            avg_completion=0.0,
            employees_summary=[],
            ai_analysis=AIAnalysisResponse(
                summary=f"No tasks matched the selected period ({request.start_date or 'N/A'} to {request.end_date or 'N/A'}) and department ({request.department}).",
                at_risk_employees=[],
                predictions={},
                recommendations=["Expand the date range or assign tasks before generating executive analytics."],
                overall_health="good",
            ),
            email_sent=False,
            chart_data=[],
            token_usage=None,
        )

    try:
        tasks_data = []
        for t in request.tasks:
            tasks_data.append(TaskProgress(
                task_id=t.task_id,
                task_name=t.task_name,
                project_id=t.project_id,
                project_name=t.project_name,
                employee_id=t.employee_id,
                employee_name=t.employee_name or "Unassigned",
                completion_percentage=max(0, min(100, t.completion_percentage)),
                due_date=t.due_date or str(date.today()),
                status=t.status,
                blockers=t.blockers,
            ))

        initial_state = {
            "company_id": request.company_id,
            "manager_id": request.manager_id or "1",
            "manager_email": request.manager_email,
            "manager_name": request.manager_name,
            "run_date": run_dt,
            "agent_config": request.agent_config,
            "tasks_data": tasks_data,
            "is_valid": False,
            "analysis": None,
            "report": None,
            "token_usage": None,
            "error": None,
        }

        loop = asyncio.get_running_loop()
        with concurrent.futures.ThreadPoolExecutor() as pool:
            result = await loop.run_in_executor(pool, _run_agent_sync, initial_state)

        if result.get("error") or not result.get("report"):
            raise HTTPException(status_code=502, detail=result.get("error") or "Report pipeline failed.")

        report = result["report"]
        analysis = result.get("analysis")

        chart_data = [
            {
                "dept": emp.employee_name,
                "score": emp.avg_completion,
                "tasks": emp.total_tasks,
                "late": emp.late_tasks,
            }
            for emp in (report.employees_summary or [])
        ]

        employees_resp = [
            EmployeeSummaryResponse(
                employee_id=emp.employee_id,
                employee_name=emp.employee_name,
                total_tasks=emp.total_tasks,
                avg_completion=emp.avg_completion,
                on_time_tasks=emp.on_time_tasks,
                late_tasks=emp.late_tasks,
                at_risk=emp.at_risk,
            )
            for emp in (report.employees_summary or [])
        ]

        ai_resp = None
        if analysis:
            ai_resp = AIAnalysisResponse(
                summary=analysis.summary,
                at_risk_employees=analysis.at_risk_employees,
                predictions=analysis.predictions,
                recommendations=analysis.recommendations,
                overall_health=analysis.overall_health,
            )

        return ReportResponse(
            title=report.title,
            generated_at=report.generated_at,
            run_date=report.run_date,
            report_type=request.report_type,
            total_tasks=report.total_tasks,
            total_employees=report.total_employees,
            avg_completion=report.avg_completion,
            employees_summary=employees_resp,
            ai_analysis=ai_resp,
            email_sent=False,
            chart_data=chart_data,
            token_usage=result.get("token_usage"),
        )
    except HTTPException:
        raise
    except AgentConfigurationError as exc:
        logger.error("Report agent configuration error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Report generation failed")
        raise HTTPException(
            status_code=502,
            detail=f"AI report service failed: {sanitize_upstream_error(exc)}",
        ) from exc


@app.get("/health", tags=["Health"])
@app.get("/api/health", tags=["Health"])
async def health():
    return {"status": "ok", "agent": "report_agent"}


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("AGENT_BIND_HOST", "127.0.0.1")
    port = int(os.environ.get("AGENT_PORT", 8004))
    uvicorn.run(app, host=host, port=port)
