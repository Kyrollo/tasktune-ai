"""FastAPI server for the Task Guidance Agent."""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

_agents_dir = Path(__file__).resolve().parent.parent
load_dotenv(_agents_dir / ".env")

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(_agents_dir))

from agent2_task_guidance.graph import run_task_guidance
from agent_security import add_agent_security
from tasktune_shared import AgentConfigurationError
from usage_metadata import sanitize_upstream_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)


class GuidanceRequest(BaseModel):
    task_name: str
    description: str = ""
    subtasks: list[dict] = Field(default_factory=list)
    definition_of_done: str = ""
    due_date: str = "N/A"
    dependencies: list[str] = Field(default_factory=list)
    industry: str = "General"
    user_role: str = ""
    completion_percentage: int = 0
    agent_config: dict = Field(default_factory=dict)


class GuidanceResponse(BaseModel):
    guidance_text: str = ""
    suggested_subtasks: list[str] = Field(default_factory=list)
    task_breakdown: list[dict] = Field(default_factory=list)
    estimated_time: str = ""
    resources: list[str] = Field(default_factory=list)
    risk_factors: list[str] = Field(default_factory=list)
    success_criteria: dict = Field(default_factory=dict)
    token_usage: dict[str, int] | None = None


app = FastAPI(
    title="TaskTune AI — Task Guidance Agent",
    description="Analyzes tasks and returns AI-powered guidance.",
    version="1.0.0",
)

add_agent_security(app)


@app.post("/api/guidance", response_model=GuidanceResponse, summary="Generate task guidance")
async def generate_guidance(request: GuidanceRequest):
    try:
        result = run_task_guidance(request.model_dump())
        return GuidanceResponse(**result)
    except AgentConfigurationError as exc:
        logger.error("Task guidance configuration error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Task guidance generation failed")
        raise HTTPException(
            status_code=502,
            detail=f"AI task guidance service failed: {sanitize_upstream_error(exc)}",
        ) from exc


@app.get("/health")
@app.get("/api/health")
async def health():
    return {"status": "ok", "agent": "task_guidance"}


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("AGENT_BIND_HOST", "127.0.0.1")
    port = int(os.environ.get("AGENT_PORT", 5050))
    uvicorn.run(app, host=host, port=port)
