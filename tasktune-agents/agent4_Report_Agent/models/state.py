from typing import TypedDict, Optional, Any
from .schemas import TaskProgress, AIAnalysis, ReportOutput


class ProgressReportState(TypedDict, total=False):
    company_id: str
    manager_id: str
    manager_email: str
    manager_name: str
    run_date: str
    agent_config: dict
    tasks_data: list[TaskProgress]
    is_valid: bool
    analysis: Optional[AIAnalysis]
    report: Optional[ReportOutput]
    token_usage: Optional[dict[str, int]]
    error: Optional[str]
