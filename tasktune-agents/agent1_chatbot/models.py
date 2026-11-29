from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ChatbotUser(BaseModel):
    id: int
    name: str
    email: str = ""
    role: str = "Employee"
    department: str = "Unassigned"
    position: str = "N/A"


class ChatbotThread(BaseModel):
    id: int
    title: str = "New Chat"
    related_task_id: int | None = None
    related_project_id: int | None = None


class ChatbotHistoryItem(BaseModel):
    role: str
    content: str
    sent_at: str | None = None


class ChatbotAgentConfig(BaseModel):
    model_config = ConfigDict(extra="allow")

    provider: str = "groq"
    model: str = "openai/gpt-oss-120b"
    api_key: str | None = None
    provider_base_url: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None


class ChatbotRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    message: str
    current_date: str | None = None
    scope_only: bool = True
    user: ChatbotUser
    thread: ChatbotThread
    history: list[ChatbotHistoryItem] = Field(default_factory=list)
    scope: dict[str, Any] = Field(default_factory=dict)
    focus: dict[str, Any] = Field(default_factory=dict)
    available_data: dict[str, Any] = Field(default_factory=dict)
    sql_context: Any = None
    agent_config: ChatbotAgentConfig | None = None


class ChatbotTokenUsage(BaseModel):
    input_tokens: int
    output_tokens: int
    total_tokens: int


class ChatbotResponse(BaseModel):
    reply: str
    sql_query: str | None = None
    mode_used: str | None = None
    token_usage: ChatbotTokenUsage | None = None
