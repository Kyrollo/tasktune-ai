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
```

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
