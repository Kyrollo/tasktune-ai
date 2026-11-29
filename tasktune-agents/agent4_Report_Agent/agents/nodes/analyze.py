from __future__ import annotations

from datetime import date
import json

from langchain_core.messages import HumanMessage, SystemMessage

from agent4_Report_Agent.config import get_settings
from agent4_Report_Agent.models.schemas import AIAnalysis, EmployeeSummary
from agent4_Report_Agent.models.state import ProgressReportState
from tasktune_shared import UNTRUSTED_DATA_POLICY, build_chat_llm, wrap_untrusted
from usage_metadata import extract_json_object, extract_token_usage


def _build_employee_summaries(state: ProgressReportState) -> list[EmployeeSummary]:
    tasks = state["tasks_data"]
    today = date.today()

    employees: dict[str, list] = {}
    for task in tasks:
        employees.setdefault(task.employee_id, []).append(task)

    summaries = []
    for emp_id, emp_tasks in employees.items():
        avg_completion = sum(t.completion_percentage for t in emp_tasks) / len(emp_tasks)
        late_tasks = sum(1 for t in emp_tasks if t.due_date < today and t.status != "completed")
        on_time_tasks = len(emp_tasks) - late_tasks
        at_risk = avg_completion < 50 or late_tasks > 0

        summaries.append(EmployeeSummary(
            employee_id=emp_id,
            employee_name=emp_tasks[0].employee_name,
            total_tasks=len(emp_tasks),
            avg_completion=round(avg_completion, 1),
            on_time_tasks=on_time_tasks,
            late_tasks=late_tasks,
            at_risk=at_risk,
        ))

    return summaries


def _build_prompt(state: ProgressReportState, summaries: list[EmployeeSummary]) -> str:
    today = date.today()
    tasks = state["tasks_data"]

    tasks_text = ""
    for t in tasks:
        overdue = (
            "COMPLETED"
            if t.status == "completed"
            else f"OVERDUE by {(today - t.due_date).days} days"
            if t.due_date < today
            else f"due in {(t.due_date - today).days} days"
        )
        blocker = f"| Blocker: {t.blockers}" if t.blockers else ""
        tasks_text += f"- [{t.completion_percentage}%] {t.employee_name} | {t.task_name} | {overdue} {blocker}\n"

    summary_rows = [
        {
            "employee_name": s.employee_name,
            "avg_completion": s.avg_completion,
            "late_tasks": s.late_tasks,
            "at_risk": s.at_risk,
        }
        for s in summaries
    ]

    return (
        f"Today: {today}\n"
        f"Report date: {state['run_date']}\n\n"
        f"{wrap_untrusted('employee_summaries', summary_rows)}\n\n"
        f"{wrap_untrusted('task_details', tasks_text)}\n\n"
        "Your job:\n"
        "1. Write a clear executive summary grounded strictly in the provided tasks (2-3 sentences)\n"
        "2. List only employees who are actually at risk from the summaries\n"
        "3. Predict expected completion notes for at-risk employees\n"
        "4. Give 3 actionable manager recommendations\n\n"
        "Respond ONLY with a valid JSON object matching:\n"
        '{\n'
        '  "summary": "...",\n'
        '  "at_risk_employees": ["name"],\n'
        '  "predictions": {"employee name": "expected completion date or note"},\n'
        '  "recommendations": ["action 1", "action 2", "action 3"],\n'
        '  "overall_health": "good" | "warning" | "critical"\n'
        '}'
    )


async def analyze_with_ai(state: ProgressReportState) -> ProgressReportState:
    settings = get_settings()
    summaries = _build_employee_summaries(state)
    prompt = _build_prompt(state, summaries)
    llm = build_chat_llm(
        state.get("agent_config"),
        default_model=settings.ai_model,
        default_temperature=0.2,
        default_max_tokens=settings.max_tokens,
    )

    messages = [
        SystemMessage(
            content=(
                "You are TaskTune Report Analyst. Respond strictly with valid JSON matching the schema. "
                + UNTRUSTED_DATA_POLICY
            )
        ),
        HumanMessage(content=prompt),
    ]

    response = await llm.ainvoke(messages)
    token_usage = extract_token_usage(response)
    data = extract_json_object(str(response.content))
    analysis = AIAnalysis(
        summary=data["summary"],
        at_risk_employees=data.get("at_risk_employees", []),
        predictions=data.get("predictions", {}),
        recommendations=data.get("recommendations", []),
        overall_health=data.get("overall_health", "warning"),
    )

    return {**state, "analysis": analysis, "token_usage": token_usage, "error": None}
