"""FastAPI server for Agent 5 email recommendations."""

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

from agent5_email.graph import run_email_recommendation
from agent5_email.models import EmailRecommendationRequest, EmailRecommendationResponse
from agent_security import add_agent_security
from tasktune_shared import AgentConfigurationError
from usage_metadata import sanitize_upstream_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="TaskTune AI — Email Recommendation Agent",
    description="Drafts internal communication recommendations.",
    version="1.0.0",
)

add_agent_security(app)


@app.post("/api/email/recommendation", response_model=EmailRecommendationResponse, tags=["Email"])
async def recommend_email(request: EmailRecommendationRequest):
    try:
        result = run_email_recommendation(request)
        return EmailRecommendationResponse(**result)
    except AgentConfigurationError as exc:
        logger.error("Email recommendation configuration error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Email recommendation generation failed")
        raise HTTPException(
            status_code=502,
            detail=f"AI email service failed: {sanitize_upstream_error(exc)}",
        ) from exc


@app.get("/health", tags=["Health"])
@app.get("/api/health", tags=["Health"])
async def health():
    return {"status": "ok", "agent": "email_recommendation"}


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("AGENT_BIND_HOST", "127.0.0.1")
    port = int(os.environ.get("AGENT_PORT", 8005))
    uvicorn.run(app, host=host, port=port)
