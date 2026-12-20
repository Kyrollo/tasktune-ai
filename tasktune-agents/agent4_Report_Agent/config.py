from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    groq_api_key: str = ""
    openai_api_key: str = ""
    ai_model: str = "openai/gpt-oss-120b"
    max_tokens: int = 2000


@lru_cache
def get_settings() -> Settings:
    return Settings()
