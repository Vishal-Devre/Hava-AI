from __future__ import annotations

from functools import lru_cache
import json
import os
from pathlib import Path

from dotenv import load_dotenv
from pydantic import BaseModel, Field, field_validator, model_validator

BACKEND_DIRECTORY = Path(__file__).resolve().parent.parent

# Load backend/.env for local development without overriding host/Vercel env vars.
load_dotenv(BACKEND_DIRECTORY / ".env", override=False)

DEFAULT_CORS_ORIGINS: list[str] = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:5501",
    "http://localhost:5501",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
]


def _normalize_origin(raw: str) -> str:
    return raw.strip().strip('"').strip("'").strip().rstrip("/")


def _parse_cors_origins(raw: str | None) -> list[str]:
    if not raw or not raw.strip():
        return list(DEFAULT_CORS_ORIGINS)

    cleaned = raw.strip()
    if cleaned.startswith("["):
        try:
            parsed = json.loads(cleaned)
            if isinstance(parsed, list):
                origins = [_normalize_origin(str(item)) for item in parsed if _normalize_origin(str(item))]
                return list(dict.fromkeys(origins)) or list(DEFAULT_CORS_ORIGINS)
        except json.JSONDecodeError:
            pass

    origins = [_normalize_origin(item) for item in cleaned.split(",") if _normalize_origin(item)]
    return list(dict.fromkeys(origins)) or list(DEFAULT_CORS_ORIGINS)


def _clean_optional(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = raw.strip()
    return cleaned or None


class Settings(BaseModel):
    """Centralized, validated backend configuration loaded from environment variables."""

    app_env: str = Field(default="development")
    supabase_url: str
    supabase_publishable_key: str | None = Field(default=None)
    # Server-side only secret key (never exposed to frontend or repr/logs).
    supabase_key: str | None = Field(default=None, repr=False)
    # Optional HS256 JWT verification secret (never exposed to frontend or repr/logs).
    supabase_jwt_secret: str | None = Field(default=None, repr=False)
    ollama_host: str = Field(default="http://127.0.0.1:11434")
    # Server-side bearer token for the authenticated Ollama proxy.
    ollama_proxy_token: str | None = Field(default=None, repr=False)
    ollama_model: str = Field(default="llama3.2:latest")
    default_system_prompt: str = Field(
        default="You are Hava, a friendly AI assistant. Answer in simple English."
    )
    cors_allowed_origins: list[str] = Field(default_factory=lambda: list(DEFAULT_CORS_ORIGINS))
    max_memories_per_user: int = Field(default=100, ge=1)
    max_prompt_memories: int = Field(default=12, ge=1)

    @field_validator("supabase_url", "ollama_host")
    @classmethod
    def strip_trailing_slash(cls, value: str) -> str:
        return value.strip().rstrip("/")

    @field_validator("ollama_model", "default_system_prompt")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("cors_allowed_origins")
    @classmethod
    def normalize_origins(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(_normalize_origin(origin) for origin in value if _normalize_origin(origin)))

    @model_validator(mode="after")
    def validate_required_credentials(self) -> Settings:
        if not self.supabase_url:
            raise ValueError(
                "SUPABASE_URL is required. Set it in backend/.env for local development "
                "or in your Vercel project environment variables for production."
            )
        if not (
            self.supabase_url.startswith("http://") or self.supabase_url.startswith("https://")
        ):
            raise ValueError("SUPABASE_URL must start with http:// or https://.")
        if not self.supabase_publishable_key and not self.supabase_key:
            raise ValueError(
                "Supabase credentials are missing. Set SUPABASE_PUBLISHABLE_KEY "
                "(and optionally server-side SUPABASE_KEY) in the environment."
            )
        if not (
            self.ollama_host.startswith("http://") or self.ollama_host.startswith("https://")
        ):
            raise ValueError("OLLAMA_HOST / OLLAMA_BASE_URL must start with http:// or https://.")
        if self.app_env.lower() == "production" and not self.ollama_proxy_token:
            raise ValueError("OLLAMA_PROXY_TOKEN is required in production.")
        return self

    @property
    def ollama_request_headers(self) -> dict[str, str]:
        """Headers applied only to backend-to-Ollama requests."""
        if not self.ollama_proxy_token:
            return {}
        return {"Authorization": f"Bearer {self.ollama_proxy_token}"}

    @property
    def supabase_auth_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    @property
    def supabase_jwks_url(self) -> str:
        return f"{self.supabase_auth_issuer}/.well-known/jwks.json"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Build and cache the validated Settings instance from the process environment."""
    return Settings(
        app_env=_clean_optional(os.getenv("APP_ENV")) or "development",
        supabase_url=(os.getenv("SUPABASE_URL") or "").strip(),
        supabase_publishable_key=_clean_optional(
            os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("SUPABASE_ANON_KEY")
        ),
        supabase_key=_clean_optional(os.getenv("SUPABASE_KEY")),
        supabase_jwt_secret=_clean_optional(os.getenv("SUPABASE_JWT_SECRET")),
        ollama_host=(
            _clean_optional(os.getenv("OLLAMA_BASE_URL"))
            or _clean_optional(os.getenv("OLLAMA_HOST"))
            or "http://127.0.0.1:11434"
        ),
        ollama_proxy_token=_clean_optional(os.getenv("OLLAMA_PROXY_TOKEN")),
        ollama_model=_clean_optional(os.getenv("OLLAMA_MODEL")) or "llama3.2:latest",
        default_system_prompt=(
            _clean_optional(os.getenv("DEFAULT_SYSTEM_PROMPT"))
            or "You are Hava, a friendly AI assistant. Answer in simple English."
        ),
        cors_allowed_origins=_parse_cors_origins(os.getenv("CORS_ALLOWED_ORIGINS")),
    )


settings = get_settings()
