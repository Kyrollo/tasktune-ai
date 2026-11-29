"""FastAPI server for the Progress Tracking Agent."""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException

_agents_dir = Path(__file__).resolve().parent.parent
load_dotenv(_agents_dir / ".env")

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(_agents_dir))

from agent3_progress_tracking.graph import run_progress_tracking
from agent3_progress_tracking.models import ProgressTrackingRequest, ProgressTrackingResponse
from agent_security import add_agent_security
from tasktune_shared import AgentConfigurationError
from usage_metadata import sanitize_upstream_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="TaskTune AI — Progress Tracking Agent",
    description="Analyzes task progress data and returns predictive insights.",
    version="1.0.0",
)

add_agent_security(app)


@app.post("/api/ai/progress-tracking", response_model=ProgressTrackingResponse, tags=["Progress Tracking"])
async def progress_tracking(request: ProgressTrackingRequest):
    try:
        result = run_progress_tracking(request.model_dump())
        return ProgressTrackingResponse(**result)
    except AgentConfigurationError as exc:
        logger.error("Progress tracking configuration error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Progress tracking execution failed")
        raise HTTPException(
            status_code=502,
            detail=f"AI progress tracking service failed: {sanitize_upstream_error(exc)}",
        ) from exc


@app.get("/health", tags=["Health"])
@app.get("/api/health", tags=["Health"])
async def health():
    return {"status": "ok", "agent": "progress_tracking"}


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("AGENT_BIND_HOST", "127.0.0.1")
    port = int(os.environ.get("AGENT_PORT", 8003))
    uvicorn.run(app, host=host, port=port)
