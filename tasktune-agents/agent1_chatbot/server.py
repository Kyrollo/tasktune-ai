"""FastAPI server for the TaskTune chatbot agent."""

from __future__ import annotations

import base64
import io
import logging
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from pypdf import PdfReader

_agents_dir = Path(__file__).resolve().parent.parent
load_dotenv(_agents_dir / ".env")

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(_agents_dir))

from agent1_chatbot.graph import run_chatbot
from agent1_chatbot.models import ChatbotRequest, ChatbotResponse
from agent_security import add_agent_security
from tasktune_shared import AgentConfigurationError
from usage_metadata import sanitize_upstream_error

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="TaskTune AI — Chatbot Agent",
    description="Role-aware enterprise chatbot.",
    version="1.0.0",
)

add_agent_security(app)


@app.post("/api/chat", response_model=ChatbotResponse, tags=["Chatbot"])
async def chat(request: ChatbotRequest):
    try:
        result = run_chatbot(request)
        return ChatbotResponse(**result)
    except AgentConfigurationError as exc:
        logger.error("Chatbot configuration error: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Chatbot upstream execution failed")
        raise HTTPException(
            status_code=502,
            detail=f"AI chatbot service failed: {sanitize_upstream_error(exc)}",
        ) from exc


class ExtractPdfRequest(BaseModel):
    pdf_base64: str


@app.post("/api/extract-pdf", tags=["Knowledge"])
async def extract_pdf(request: ExtractPdfRequest):
    try:
        raw = base64.b64decode(request.pdf_base64, validate=True)
        reader = PdfReader(io.BytesIO(raw))
        pages = []
        for idx, page in enumerate(reader.pages):
            txt = (page.extract_text() or "").strip()
            pages.append({"page_label": f"Page {idx + 1}", "text": txt})
        return {"page_count": len(reader.pages), "pages": pages}
    except Exception as exc:
        logger.warning("Failed to extract PDF bytes: %s", exc)
        raise HTTPException(status_code=400, detail="Unable to extract text from PDF document.") from exc


@app.get("/health", tags=["Health"])
@app.get("/api/health", tags=["Health"])
async def health():
    return {"status": "ok", "agent": "chatbot"}


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("AGENT_BIND_HOST", "127.0.0.1")
    port = int(os.environ.get("AGENT_PORT", 8001))
    uvicorn.run(app, host=host, port=port)
