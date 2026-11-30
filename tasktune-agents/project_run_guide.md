# AI Agents — Architecture & Setup

## Overview
All five TaskTune AI agents run as **FastAPI** microservices backed by `tasktune_shared/` (`llm_factory`, `prompt_guard`, `usage_metadata`) and `agent_security.py`. The .NET 10 Web API calls them over HTTP with service authentication (`X-TaskTune-Service-Key`) and atomic tenant quota reservation.

## Agents

| Agent | Module | Port | Endpoint |
|---|---|---|---|
| Chatbot | `agent1_chatbot.server:app` | `8001` | `POST /api/chat` |
| Task Guidance | `agent2_task_guidance.server:app` | `5050` | `POST /api/guidance` |
| Progress Tracking | `agent3_progress_tracking.server:app` | `8003` | `POST /api/ai/progress-tracking` |
| Report Agent | `agent4_Report_Agent.server:app` | `8004` | `POST /api/report/generate` |
| Email Recommendation | `agent5_email.server:app` | `8005` | `POST /api/email/recommendation` |

## Configuration
Copy `.env.example` to `.env` inside `tasktune-agents/` (never commit `.env`):

```env
TASKTUNE_SERVICE_API_KEY=<same secret as AgentServices:ServiceApiKey in dotnet user-secrets>
GROQ_API_KEY=<optional default provider key>
OPENAI_API_KEY=<optional>
AGENT_MAX_BODY_BYTES=31457280
AGENT_MAX_CONCURRENCY=24
# Optional operator-only exact host=IP allowlist for private Ollama/custom endpoints.
# Example: ollama.internal=10.20.0.12;localhost=127.0.0.1,::1
TASKTUNE_AGENT_ALLOWED_PRIVATE_PROVIDER_DESTINATIONS=
```

Agent request bodies are bounded before FastAPI parses them, including chunked requests without `Content-Length`; body messages are buffered only up to the configured cap while a concurrency slot is held. Tune both limits for the container memory budget. LLM HTTP clients pin DNS answers to the checked IP at connection time, reject private/reserved destinations by default, disable environment proxies, redirects, and cross-request cookies. Private provider endpoints require an operator-managed exact host-to-IP allowlist; never put tenant-controlled values in that variable.

## How to Run

### 1. Install Python dependencies
```powershell
cd tasktune-agents
python -m pip install -r requirements.txt
```

### 2. Start all 5 agents together
```powershell
cd tasktune-agents
python start_all_agents.py
```

Or run an individual agent cleanly from `tasktune-agents/`:
```powershell
python -m uvicorn agent1_chatbot.server:app --port 8001
python -m uvicorn agent2_task_guidance.server:app --port 5050
python -m uvicorn agent3_progress_tracking.server:app --port 8003
python -m uvicorn agent4_Report_Agent.server:app --port 8004
python -m uvicorn agent5_email.server:app --port 8005
```

### 3. Verify Agent Health & Tests
```powershell
python -m compileall -q tasktune-agents
python -m pytest tasktune-agents/tests -v
```
