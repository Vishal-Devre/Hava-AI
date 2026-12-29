import asyncio
from dataclasses import dataclass
from difflib import SequenceMatcher
import hashlib
import json
import logging
from pathlib import Path
import re
import threading
import time
from typing import Literal
import uuid

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from jwt import PyJWKClient
from jwt.exceptions import (
    ExpiredSignatureError,
    InvalidTokenError,
    PyJWKClientConnectionError,
    PyJWKClientError,
)
from groq import APIConnectionError, APIError, APIStatusError, AsyncGroq, AuthenticationError, Groq, RateLimitError
from pydantic import BaseModel, Field, field_validator
from supabase import Client, ClientOptions, create_client

from core.config import settings
from services.embeddings import EmbeddingServiceError, GeminiEmbeddingService
from services.pdf_processor import PDFProcessingError, extract_pdf_text
from services.rag import RagResult, RagService, resolve_rag_citations
from services.semantic_search import SemanticSearchError, SemanticSearchService
from services.text_chunker import TextChunker

logger = logging.getLogger("hava.memory")
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("[%(levelname)s] %(name)s: %(message)s"))
    logger.addHandler(handler)
logger.setLevel(logging.INFO)

SUPABASE_URL = settings.supabase_url
SUPABASE_KEY = settings.supabase_key
SUPABASE_PUBLISHABLE_KEY = settings.supabase_publishable_key
SUPABASE_JWT_SECRET = settings.supabase_jwt_secret
GROQ_API_KEY = settings.groq_api_key
DEFAULT_MODEL = settings.groq_model
DEFAULT_SYSTEM_PROMPT = settings.default_system_prompt
MAX_MEMORIES_PER_USER = settings.max_memories_per_user
MAX_PROMPT_MEMORIES = settings.max_prompt_memories

SUPABASE_AUTH_ISSUER = settings.supabase_auth_issuer
SUPABASE_JWKS_URL = settings.supabase_jwks_url
ASYMMETRIC_JWT_ALGS = {"ES256", "RS256", "EdDSA"}

_jwk_client = PyJWKClient(
    SUPABASE_JWKS_URL,
    cache_keys=True,
    cache_jwk_set=True,
    lifespan=3600,
    timeout=5,
)

# Health-check-only client (never used for user-scoped queries)
_health_client: Client | None = (
    create_client(SUPABASE_URL, SUPABASE_KEY) if SUPABASE_KEY else None
)

ResponseLength = Literal["concise", "balanced", "detailed"]
MemoryCategory = Literal[
    "profile",
    "education",
    "skill",
    "interest",
    "preference",
    "goal",
    "project",
    "fact",
]
MemoryConfidence = Literal["confirmed", "uncertain"]

RESPONSE_LENGTH_CONFIG: dict[str, tuple[int, str]] = {
    "concise": (256, "Keep responses concise, focused, and to the point."),
    "balanced": (768, ""),
    "detailed": (1536, "Provide thorough, well-structured explanations with helpful detail."),
}

SENSITIVE_PATTERNS = [
    re.compile(r"\b(?:password|passcode|passphrase|pin\s*code|otp|cvv|cvc|secret\s*key|api\s*key|private\s*key|access\s*token|bearer\s+token)\b", re.I),
    re.compile(r"\b(?:sk-[a-zA-Z0-9_-]{12,}|sb_secret_[a-zA-Z0-9_-]{10,}|ghp_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    re.compile(r"\b(?:\d[ -]?){13,19}\b"),
]

MEMORY_TRIGGER_PATTERNS = [
    re.compile(r"\b(my name is|call me|i am called|i go by)\b", re.I),
    re.compile(r"\b(i am|i'm|i live|i work|i study|i teach|i build|i develop|i speak|i use|now i)\b", re.I),
    re.compile(r"\bmy (laptop|computer|pc|desktop)\b", re.I),
    re.compile(r"\b(studying|majoring|graduated|student|b\.?tech|m\.?tech|b\.?sc|m\.?sc|degree|university|college|semester|year)\b", re.I),
    re.compile(r"\b(working on|building|developing|project|skilled in|experience with|proficient in|familiar with)\b", re.I),
    re.compile(r"\b(i like|i love|i enjoy|i prefer|i hate|i dislike|my favorite|my favourite|interested in|focus on)\b", re.I),
    re.compile(r"\b(my goal|career|aiming to|hoping to|planning to|plan to|thinking about|considering|want to|i'm learning|i am learning|i might|i may)\b", re.I),
    re.compile(r"\b(remember that|please remember|keep in mind|switched to|moved to|changed my|no longer|always |never )\b", re.I),
]

UNCERTAINTY_HINT_PATTERN = re.compile(
    r"\b(might|maybe|perhaps|possibly|probably|considering|thinking about|not sure|unsure|undecided|leaning toward|might try)\b",
    re.I,
)

# A fact must be both first-person and related to one of these durable domains before
# it earns an extraction call. This admits natural statements without sending every chat
# message to Groq.
DURABLE_MEMORY_SIGNAL_PATTERN = re.compile(
    r"\b(?:education|student|studying|degree|university|college|semester|career|job|work|"
    r"developer|engineer|skill|experience|project|building|learning|goal|plan|interest|"
    r"prefer|preference|laptop|computer|desktop|pc|gpu|graphics card|programming|python|"
    r"javascript|typescript|react|fastapi|supabase)\b",
    re.I,
)

app = FastAPI()
APP_DIRECTORY = Path(__file__).resolve().parent
NO_CACHE_HEADERS = {"Cache-Control": "no-store, no-cache, must-revalidate"}
bearer_scheme = HTTPBearer(auto_error=False)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)


class AISettingsPayload(BaseModel):
    model: str = Field(default=DEFAULT_MODEL, min_length=1, max_length=120)
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    system_prompt: str = Field(default="", max_length=2000)
    response_length: ResponseLength = "balanced"

    @field_validator("model")
    @classmethod
    def clean_model(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Model name cannot be empty.")
        return cleaned

    @field_validator("system_prompt")
    @classmethod
    def clean_system_prompt(cls, value: str) -> str:
        return value.strip()


class ChatRequest(BaseModel):
    message: str = Field(default="", max_length=16000)
    session_id: str | None = Field(default=None, max_length=128)
    document_ids: list[uuid.UUID] = Field(default_factory=list, max_length=10)
    regenerate: bool = False
    model: str | None = Field(default=None, min_length=1, max_length=120)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    system_prompt: str | None = Field(default=None, max_length=2000)
    response_length: ResponseLength | None = None

    @field_validator("model")
    @classmethod
    def clean_optional_model(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Model name cannot be empty.")
        return cleaned

    @field_validator("system_prompt")
    @classmethod
    def clean_optional_prompt(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip()

    @field_validator("document_ids")
    @classmethod
    def unique_document_ids(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(set(value)) != len(value):
            raise ValueError("A document can only be attached once per message.")
        return value


class DocumentSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=4000)
    document_id: uuid.UUID | None = None
    match_count: int = Field(default=5, ge=1, le=20)
    match_threshold: float = Field(default=0.5, ge=0.0, le=1.0)

    @field_validator("query")
    @classmethod
    def clean_query(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Search query cannot be empty.")
        return cleaned


class ConversationDocumentRequest(BaseModel):
    document_id: uuid.UUID


class GuestHistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=16000)

    @field_validator("content")
    @classmethod
    def clean_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message content cannot be empty.")
        return cleaned


class GuestChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=8000)
    guest_id: str = Field(..., min_length=8, max_length=128)
    history: list[GuestHistoryMessage] = Field(default_factory=list, max_length=10)

    @field_validator("message", "guest_id")
    @classmethod
    def clean_non_empty(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty.")
        return cleaned


class ConversationImportRequest(BaseModel):
    messages: list[GuestHistoryMessage] = Field(..., min_length=1, max_length=12)


class MemoryCreateRequest(BaseModel):
    content: str = Field(..., min_length=2, max_length=300)
    category: MemoryCategory = "fact"
    confidence: MemoryConfidence = "confirmed"

    @field_validator("content")
    @classmethod
    def clean_content(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Memory content must be at least 2 characters.")
        return cleaned


class MemoryUpdateRequest(BaseModel):
    content: str | None = Field(default=None, min_length=2, max_length=300)
    category: MemoryCategory | None = None
    confidence: MemoryConfidence | None = None

    @field_validator("content")
    @classmethod
    def clean_content(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Memory content must be at least 2 characters.")
        return cleaned


@dataclass(frozen=True)
class AuthenticatedUser:
    user_id: str
    access_token: str
    email: str | None = None
    display_name: str | None = None


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def verify_supabase_jwt(token: str) -> dict:
    """Verify a Supabase JWT using JWKS (ES256/RS256/EdDSA) or optional HS256 secret."""
    try:
        header = jwt.get_unverified_header(token)
    except InvalidTokenError as exc:
        raise _unauthorized("Invalid authentication token.") from exc

    alg = header.get("alg")
    try:
        if alg in ASYMMETRIC_JWT_ALGS:
            signing_key = _jwk_client.get_signing_key_from_jwt(token)
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=[alg],
                audience="authenticated",
                issuer=SUPABASE_AUTH_ISSUER,
                options={"require": ["exp", "sub", "aud", "iss"]},
            )
        elif alg == "HS256" and SUPABASE_JWT_SECRET:
            payload = jwt.decode(
                token,
                SUPABASE_JWT_SECRET,
                algorithms=["HS256"],
                audience="authenticated",
                issuer=SUPABASE_AUTH_ISSUER,
                options={"require": ["exp", "sub", "aud", "iss"]},
            )
        else:
            raise _unauthorized("Unsupported authentication token algorithm.")
    except ExpiredSignatureError as exc:
        raise _unauthorized("Session expired. Please sign in again.") from exc
    except PyJWKClientConnectionError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to reach authentication signing keys.",
        ) from exc
    except (PyJWKClientError, InvalidTokenError) as exc:
        raise _unauthorized("Invalid authentication token.") from exc

    if payload.get("role") == "anon":
        raise _unauthorized("Anonymous tokens are not permitted.")

    return payload


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> AuthenticatedUser:
    """Extract and verify the authenticated Supabase user UUID from the Bearer JWT."""
    if not credentials or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise _unauthorized("Authentication required.")

    token = credentials.credentials.strip()
    payload = verify_supabase_jwt(token)

    try:
        user_uuid = str(uuid.UUID(str(payload.get("sub"))))
    except (TypeError, ValueError) as exc:
        raise _unauthorized("Invalid user subject in token.") from exc

    meta = payload.get("user_metadata") or {}
    display_name = None
    if isinstance(meta, dict):
        display_name = meta.get("full_name") or meta.get("name")

    return AuthenticatedUser(
        user_id=user_uuid,
        access_token=token,
        email=payload.get("email"),
        display_name=str(display_name).strip() if display_name else None,
    )


def create_user_supabase_client(access_token: str) -> Client:
    """Create a user-scoped Supabase client using the publishable key + user JWT so RLS applies."""
    if not SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase publishable key is not configured.",
        )

    return create_client(
        SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY,
        options=ClientOptions(
            headers={"Authorization": f"Bearer {access_token}"},
            auto_refresh_token=False,
            persist_session=False,
        ),
    )


def get_user_db(user: AuthenticatedUser = Depends(get_current_user)):
    """FastAPI dependency providing a per-request, RLS-enforced Supabase client."""
    client = create_user_supabase_client(user.access_token)
    try:
        yield client
    finally:
        try:
            client.postgrest.session.close()
        except Exception:
            pass


class GroqConfigurationError(RuntimeError):
    """Raised when the server-side Groq credential has not been configured."""


def _groq_api_key() -> str:
    if not GROQ_API_KEY:
        raise GroqConfigurationError("GROQ_API_KEY is not configured.")
    return GROQ_API_KEY


def create_groq_client() -> Groq:
    return Groq(api_key=_groq_api_key(), timeout=30.0, max_retries=2)


def create_async_groq_client() -> AsyncGroq:
    return AsyncGroq(api_key=_groq_api_key(), timeout=30.0, max_retries=2)


def _groq_error_detail(exc: Exception) -> str:
    if isinstance(exc, GroqConfigurationError):
        return "Groq API key is not configured."
    if isinstance(exc, AuthenticationError):
        return "Groq credentials were rejected. Check the server-side API key."
    if isinstance(exc, RateLimitError):
        return "Groq is temporarily rate-limiting requests. Please try again shortly."
    if isinstance(exc, (APIConnectionError, APIStatusError, APIError)):
        return "Groq could not complete the request. Please try again shortly."
    return "Groq could not complete the request. Please try again shortly."


def _is_missing_table_error(exc: Exception) -> bool:
    msg = str(exc)
    return "PGRST205" in msg or "42P01" in msg or "Could not find the table" in msg


def _validate_session_id(session_id: str | None) -> str:
    cleaned = (session_id or "").strip()
    if not cleaned:
        return str(uuid.uuid4())
    if len(cleaned) > 128 or any(ch.isspace() for ch in cleaned):
        raise HTTPException(status_code=400, detail="Invalid session_id.")
    return cleaned


def _validate_uuid(raw_id: str, label: str = "ID") -> str:
    try:
        return str(uuid.UUID(raw_id))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid {label}.") from exc


def list_groq_models() -> tuple[list[dict], bool, str | None]:
    """Return Groq models available to the configured server-side API key."""
    try:
        client = create_groq_client()
        response = client.models.list()
        models = []
        for item in getattr(response, "data", []) or []:
            name = getattr(item, "id", None)
            if not name:
                continue
            models.append({
                "name": name,
                "size": getattr(item, "size", None),
                "parameter_size": None,
                "family": getattr(item, "owned_by", None),
            })
        return models, True, None
    except Exception as exc:
        return [], False, _groq_error_detail(exc)


def resolve_valid_model(requested_model: str, enforce_available: bool = True) -> str:
    """Validate the selected model against the Groq account's available models."""
    models, available, detail = list_groq_models()
    if not available:
        if enforce_available:
            raise HTTPException(
                status_code=503,
                detail=detail or "Groq is unavailable. Please try again shortly.",
            )
        return requested_model

    names = [m["name"] for m in models]
    if not names:
        raise HTTPException(
            status_code=503,
            detail="No Groq models are available to this API key.",
        )

    if requested_model in names:
        return requested_model
    # Migrate the project's previous local-Ollama defaults without changing stored settings.
    if requested_model.endswith(":latest") and DEFAULT_MODEL in names:
        return DEFAULT_MODEL

    raise HTTPException(
        status_code=400,
        detail=f"Model '{requested_model}' is not available from Groq.",
    )


def _default_settings_dict() -> dict:
    return {
        "model": DEFAULT_MODEL,
        "temperature": 0.7,
        "system_prompt": "",
        "response_length": "balanced",
        "persisted": False,
        "has_saved_settings": False,
    }


def load_user_settings(db: Client, user_id: str) -> dict:
    """Load user-specific AI settings from Supabase, falling back to defaults if absent."""
    defaults = _default_settings_dict()
    try:
        res = (
            db.table("user_settings")
            .select("model, temperature, system_prompt, response_length")
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        if res.data:
            row = res.data[0]
            return {
                "model": row.get("model") or DEFAULT_MODEL,
                "temperature": float(row["temperature"]) if row.get("temperature") is not None else 0.7,
                "system_prompt": row.get("system_prompt") or "",
                "response_length": row.get("response_length") if row.get("response_length") in RESPONSE_LENGTH_CONFIG else "balanced",
                "persisted": True,
                "has_saved_settings": True,
            }
        return {**defaults, "persisted": True, "has_saved_settings": False}
    except Exception as exc:
        if _is_missing_table_error(exc):
            return defaults
        return defaults


def resolve_effective_ai_settings(request: ChatRequest, db: Client, user_id: str) -> dict:
    """Merge saved user preferences with per-request overrides and validate for Groq."""
    saved = load_user_settings(db, user_id)
    merged = AISettingsPayload(
        model=request.model if request.model is not None else saved["model"],
        temperature=request.temperature if request.temperature is not None else saved["temperature"],
        system_prompt=request.system_prompt if request.system_prompt is not None else saved["system_prompt"],
        response_length=request.response_length if request.response_length is not None else saved["response_length"],
    )
    resolved_model = resolve_valid_model(merged.model, enforce_available=True)
    num_predict, length_hint = RESPONSE_LENGTH_CONFIG[merged.response_length]
    return {
        "model": resolved_model,
        "temperature": merged.temperature,
        "system_prompt": merged.system_prompt or DEFAULT_SYSTEM_PROMPT,
        "response_length": merged.response_length,
        "num_predict": num_predict,
        "length_hint": length_hint,
    }


def contains_sensitive_data(text: str) -> bool:
    """Reject secrets, credentials, card numbers, SSNs, and private keys from long-term memory."""
    return any(pattern.search(text) for pattern in SENSITIVE_PATTERNS)


def should_extract_memory(user_message: str) -> bool:
    """Select likely durable first-person facts without calling Groq for ordinary chat."""
    cleaned = " ".join(user_message.split())
    if len(cleaned) < 8 or contains_sensitive_data(cleaned):
        return False
    lowered = cleaned.lower()
    # Skip questions (only allow explicit imperative statements like "Please remember that ...").
    if cleaned.endswith("?"):
        return False
    if re.match(r"^(?:do|did|can|could|would|will|what|which|who|where|when|why|how|is|are|was|were)\b", lowered):
        return False
    if any(p.search(cleaned) for p in MEMORY_TRIGGER_PATTERNS):
        return True
    return bool(re.search(r"\b(?:i|my)\b", cleaned, re.I) and DURABLE_MEMORY_SIGNAL_PATTERN.search(cleaned))


def _normalize_memory_for_comparison(content: str) -> str:
    """Normalize common wording variants before comparing durable facts."""
    normalized = content.lower()
    normalized = re.sub(r"\bb\.?\s*tech\b", "btech", normalized)
    normalized = re.sub(
        r"\bai\s*(?:&|and)\s*(?:ds|data\s+science)\b",
        "ai data science",
        normalized,
    )
    normalized = re.sub(r"[\-_/,;:]", " ", normalized)
    return " ".join(normalized.split())


def _is_duplicate_memory(candidate: str, existing_contents: list[str]) -> bool:
    norm_cand = _normalize_memory_for_comparison(candidate)
    for existing in existing_contents:
        norm_exist = _normalize_memory_for_comparison(existing)
        if norm_cand == norm_exist:
            return True
        if norm_cand in norm_exist or norm_exist in norm_cand:
            return True
        if SequenceMatcher(None, norm_cand, norm_exist).ratio() >= 0.84:
            return True
    return False


def load_user_memories(db: Client, user_id: str) -> list[dict]:
    """Fetch user-owned memories ordered by recency; returns [] gracefully if unmigrated."""
    try:
        res = (
            db.table("user_memories")
            .select("id, category, confidence, content, source_session_id, created_at, updated_at")
            .eq("user_id", user_id)
            .order("updated_at", desc=True)
            .limit(MAX_MEMORIES_PER_USER)
            .execute()
        )
        rows = res.data or []
        logger.info("Retrieved %d memories for user %s", len(rows), user_id[:8])
        return rows
    except Exception as exc:
        if _is_missing_table_error(exc):
            logger.error(
                "Memory table 'public.user_memories' is missing in Supabase (PGRST205). "
                "Run the SQL migration in Supabase SQL Editor to enable persistent memory."
            )
            return []
        logger.error("Failed to retrieve memories for user %s: %s", user_id[:8], exc)
        return []


def select_relevant_memories(memories: list[dict], query: str, limit: int = MAX_PROMPT_MEMORIES) -> list[dict]:
    """Prioritize confirmed profile/education/preference memories plus memories overlapping the prompt."""
    if not memories:
        return []
    query_words = {w for w in re.findall(r"[a-z0-9]{3,}", query.lower())}
    category_priority = {
        "education": 4,
        "profile": 4,
        "preference": 3,
        "goal": 3,
        "skill": 2,
        "project": 2,
        "interest": 2,
        "fact": 1,
    }

    def score(mem: dict) -> tuple[int, int, int]:
        cat = mem.get("category", "fact")
        conf = 1 if mem.get("confidence", "confirmed") == "confirmed" else 0
        base = category_priority.get(cat, 1)
        mem_words = set(re.findall(r"[a-z0-9]{3,}", str(mem.get("content", "")).lower()))
        overlap = len(query_words & mem_words)
        return (overlap, conf, base)

    ranked = sorted(memories, key=score, reverse=True)
    return ranked[:limit]


def build_system_prompt(
    ai_settings: dict,
    memories: list[dict],
    user: AuthenticatedUser,
    rag_result: RagResult | None = None,
) -> dict:
    """Construct system prompt combining personality, length guidance, memory, and RAG context."""
    parts: list[str] = []
    has_rag_chunks = bool(rag_result and rag_result.chunks)

    if has_rag_chunks and rag_result is not None:
        parts.append(rag_result.system_instruction)
        custom_prompt = (ai_settings.get("system_prompt") or "").strip()
        if custom_prompt and custom_prompt != DEFAULT_SYSTEM_PROMPT:
            parts.append(f"Additional assistant instructions:\n{custom_prompt}")
    else:
        parts.append(ai_settings["system_prompt"])

    if ai_settings["length_hint"]:
        parts.append(ai_settings["length_hint"])

    if rag_result is not None and not has_rag_chunks and rag_result.system_instruction:
        parts.append(rag_result.system_instruction)

    context_lines: list[str] = []
    if user.display_name:
        context_lines.append(f"- [account | confirmed] Signed-in user's name is {user.display_name}")
    for mem in memories:
        cat = mem.get("category") or "fact"
        conf = mem.get("confidence") or "confirmed"
        content = str(mem.get("content") or "").strip()
        if content:
            conf_note = "confirmed fact" if conf == "confirmed" else "uncertain / tentative — treat as unconfirmed"
            context_lines.append(f"- [{cat} | {conf_note}] {content}")

    if context_lines:
        parts.append(
            "Persistent personal memory for this user (apply naturally when answering questions, "
            "recommendations, or learning paths; treat 'uncertain / tentative' items as possibilities rather than finalized facts; "
            "do not invent details or reveal sensitive info):\n"
            + "\n".join(context_lines)
        )

    if has_rag_chunks and rag_result is not None and rag_result.context_text:
        parts.append(
            "Retrieved document context (use only facts present below when referencing the user's documents; "
            "cite filenames and page numbers):\n\n"
            + rag_result.context_text
        )

    return {"role": "system", "content": "\n\n".join(parts)}


def _rule_based_memory_candidates(user_message: str) -> list[dict]:
    """Conservative fallback extractor for explicit statements if LLM JSON extraction yields none."""
    candidates: list[dict] = []
    is_uncertain = bool(UNCERTAINTY_HINT_PATTERN.search(user_message))
    conf = "uncertain" if is_uncertain else "confirmed"

    name_match = re.search(r"\b(?:my name is|call me)\s+([A-Za-z][A-Za-z .'-]{1,40})", user_message, re.I)
    if name_match:
        name = re.split(r"[.,!?;]| and | but ", name_match.group(1).strip(), maxsplit=1)[0].strip()
        if 2 <= len(name) <= 40:
            candidates.append({"action": "add", "target_id": None, "category": "profile", "confidence": conf, "content": f"Name is {name}"})

    edu_match = re.search(
        r"\b(?:i am|i'm)\s+(?:a\s+)?((?:first|second|third|fourth|1st|2nd|3rd|4th|final)[- ]year\b[^.!?\n]{3,120})",
        user_message,
        re.I,
    )
    if edu_match:
        edu_fact = edu_match.group(1).strip(" .")
        if edu_fact:
            candidates.append({"action": "add", "target_id": None, "category": "education", "confidence": conf, "content": edu_fact[0].upper() + edu_fact[1:]})

    device_match = re.search(
        r"\bmy\s+(laptop|computer|pc|desktop)(?:\s+(?:is|has)\b|\s*[:,-])?\s+([^.!?\n]{4,160})",
        user_message,
        re.I,
    )
    if device_match:
        device = device_match.group(1).lower()
        details = device_match.group(2).strip(" .")
        if details:
            candidates.append({
                "action": "add",
                "target_id": None,
                "category": "fact",
                "confidence": conf,
                "content": f"{device.capitalize()} is {details}",
            })

    rem_match = re.search(r"\bremember(?:\s+that)?\s+([^.!?\n]{6,180})", user_message, re.I)
    if rem_match:
        fact = rem_match.group(1).strip()
        if fact:
            candidates.append({"action": "add", "target_id": None, "category": "preference", "confidence": conf, "content": fact})
    return candidates


MEMORY_EXTRACTION_SCHEMA = {
    "name": "hava_memory_operations",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "operations": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "action": {"type": "string", "enum": ["add", "update"]},
                        "target_id": {"type": ["string", "null"]},
                        "category": {
                            "type": "string",
                            "enum": ["education", "skill", "interest", "preference", "goal", "project", "profile", "fact"],
                        },
                        "confidence": {"type": "string", "enum": ["confirmed", "uncertain"]},
                        "content": {"type": "string"},
                    },
                    "required": ["action", "target_id", "category", "confidence", "content"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["operations"],
        "additionalProperties": False,
    },
}


def _memory_response_format(model_name: str) -> dict:
    """Use Groq strict Structured Outputs where the configured model supports it."""
    if model_name.startswith("openai/gpt-oss-"):
        return {"type": "json_schema", "json_schema": MEMORY_EXTRACTION_SCHEMA}
    return {"type": "json_object"}


def extract_and_store_memories(
    db: Client,
    user_id: str,
    session_id: str,
    user_message: str,
    model_name: str,
) -> list[dict]:
    """Extract durable, non-sensitive personal facts (add or update outdated ones) under RLS."""
    if not should_extract_memory(user_message):
        logger.info("Memory extraction skipped for user %s (no durable fact trigger or sensitive text)", user_id[:8])
        return []

    existing = load_user_memories(db, user_id)
    existing_contents = [str(m.get("content") or "") for m in existing]

    # Map short numeric aliases ("1", "2", ...) to real UUIDs so small local LLMs update accurately.
    id_map: dict[str, dict] = {}
    compact_existing = []
    for idx, mem in enumerate(existing[:25], start=1):
        alias = str(idx)
        id_map[alias] = mem
        compact_existing.append({
            "id": alias,
            "category": mem.get("category") or "fact",
            "confidence": mem.get("confidence") or "confirmed",
            "content": mem.get("content") or "",
        })

    extractor_prompt = (
        "Extract durable personal facts about the user (education, career goals, technical skills, "
        "interests, long-term preferences, ongoing projects) from their message.\n"
        "Return ONLY valid JSON: "
        '{"operations": [{"action": "add"|"update", "target_id": null_or_id, '
        '"category": "education|skill|interest|preference|goal|project|profile|fact", '
        '"confidence": "confirmed|uncertain", "content": "concise self-contained 3rd-person fact"}]}.\n'
        "Rules:\n"
        "1) Ignore greetings, temporary questions, or general knowledge statements not about the user.\n"
        "2) NEVER extract passwords, PINs, API keys, tokens, card numbers, SSNs, or secrets.\n"
        '3) Write each content as a complete concise phrase (at least 3 words, e.g., "Third-year B.Tech AI & DS student" or "Considering focusing on MLOps later").\n'
        '4) Use confidence="uncertain" if the user hedges (might, maybe, considering, thinking about, not sure, possibly).\n'
        '5) Use action="update" with target_id from existing memories when replacing or updating an outdated fact (e.g. year/role/preference change).\n'
        "6) Do not add duplicates of existing facts. Return up to 2 operations or {\"operations\": []}.\n"
        f"Existing memories: {json.dumps(compact_existing)}"
    )

    operations: list[dict] = []
    try:
        client = create_groq_client()
        resp = client.chat.completions.create(
            model=model_name,
            messages=[
                {"role": "system", "content": extractor_prompt},
                {"role": "user", "content": user_message},
            ],
            response_format=_memory_response_format(model_name),
            temperature=0.0,
            max_completion_tokens=240,
        )
        raw_json = resp.choices[0].message.content or ""
        parsed = json.loads(raw_json)
        if isinstance(parsed, dict):
            if isinstance(parsed.get("operations"), list):
                operations = parsed["operations"]
            elif isinstance(parsed.get("memories"), list):
                operations = [{"action": "add", **m} for m in parsed["memories"] if isinstance(m, dict)]
    except Exception as exc:
        logger.error(
            "Memory extraction Groq request failed for user %s (error=%s, status=%s)",
            user_id[:8],
            type(exc).__name__,
            getattr(exc, "status_code", None),
        )
        operations = []

    if not operations:
        operations = _rule_based_memory_candidates(user_message)
        if operations:
            logger.info("Memory extraction used rule-based fallback: %d candidate(s)", len(operations))

    safe_ops_summary = [
        {
            "action": str(op.get("action") or "add"),
            "category": str(op.get("category") or "fact"),
            "confidence": str(op.get("confidence") or "confirmed"),
            "content": str(op.get("content") or "")[:100],
        }
        for op in operations[:2]
        if isinstance(op, dict) and not contains_sensitive_data(str(op.get("content") or ""))
    ]
    logger.info("Memory extraction result for user %s: %s", user_id[:8], safe_ops_summary)

    saved: list[dict] = []
    valid_categories = {"profile", "education", "skill", "interest", "preference", "goal", "project", "fact"}
    msg_uncertain = bool(UNCERTAINTY_HINT_PATTERN.search(user_message))

    for item in operations[:2]:
        if not isinstance(item, dict):
            continue
        action = str(item.get("action") or "add").lower().strip()
        target_alias = str(item.get("target_id") or "").strip()
        content = " ".join(str(item.get("content") or "").split()).strip(" .")
        category = str(item.get("category") or "fact").lower().strip()
        confidence = str(item.get("confidence") or "confirmed").lower().strip()

        if category not in valid_categories:
            category = "fact"
        if confidence not in ("confirmed", "uncertain"):
            confidence = "confirmed"
        if msg_uncertain:
            confidence = "uncertain"
        if not (4 <= len(content) <= 220):
            continue
        if content.lower() in {"null", "none", "n/a", "unknown", "empty", "nothing", "na", "undefined"}:
            continue
        if contains_sensitive_data(content):
            continue

        if action == "update" and target_alias in id_map:
            target_row = id_map[target_alias]
            target_uuid = target_row.get("id")
            if not target_uuid:
                continue
            try:
                upd = (
                    db.table("user_memories")
                    .update({
                        "category": category,
                        "confidence": confidence,
                        "content": content,
                        "source_session_id": session_id,
                    })
                    .eq("id", target_uuid)
                    .eq("user_id", user_id)
                    .execute()
                )
                if upd.data:
                    saved.append(upd.data[0])
                    existing_contents = [c for c in existing_contents if c != target_row.get("content")]
                    existing_contents.append(content)
                    logger.info("Memory UPDATED for user %s: [%s|%s] %s", user_id[:8], category, confidence, content)
            except Exception as exc:
                logger.error("Memory UPDATE failed for user %s: %s", user_id[:8], exc)
                continue
            continue

        if len(existing) + len(saved) >= MAX_MEMORIES_PER_USER:
            logger.info("Memory INSERT skipped for user %s: max limit (%d) reached", user_id[:8], MAX_MEMORIES_PER_USER)
            continue
        if _is_duplicate_memory(content, existing_contents):
            logger.info("Memory INSERT skipped for user %s: duplicate of existing memory", user_id[:8])
            continue

        try:
            ins = (
                db.table("user_memories")
                .insert({
                    "user_id": user_id,
                    "category": category,
                    "confidence": confidence,
                    "content": content,
                    "source_session_id": session_id,
                })
                .execute()
            )
            if ins.data:
                saved.append(ins.data[0])
                existing_contents.append(content)
                logger.info("Memory SAVED for user %s: [%s|%s] %s", user_id[:8], category, confidence, content)
        except Exception as exc:
            logger.error("Memory INSERT failed for user %s: %s", user_id[:8], exc)
            continue

    return saved


def _prepare_chat_turn(
    db: Client,
    user: AuthenticatedUser,
    request: ChatRequest,
    ai_settings: dict,
) -> dict:
    """Validate session ownership, assemble history + memories, and identify regenerate target."""
    session_id = _validate_session_id(request.session_id)
    user_message = request.message.strip()

    if request.regenerate and not request.session_id:
        raise HTTPException(status_code=400, detail="session_id is required to regenerate a response.")
    if not request.regenerate and not user_message:
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    conv_res = (
        db.table("conversations")
        .select("id")
        .eq("session_id", session_id)
        .eq("user_id", user.user_id)
        .limit(1)
        .execute()
    )
    conversation_id = conv_res.data[0]["id"] if conv_res.data else None
    requested_document_ids = [str(document_id) for document_id in request.document_ids]
    if requested_document_ids:
        if conversation_id is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Attach documents to this conversation before sending the message.",
            )
        try:
            attached = (
                db.table("conversation_documents")
                .select("document_id")
                .eq("conversation_id", conversation_id)
                .eq("user_id", user.user_id)
                .in_("document_id", requested_document_ids)
                .execute()
                .data
            )
            attached_ids = {str(row["document_id"]) for row in attached or []}
            ready = (
                db.table("documents")
                .select("id")
                .eq("user_id", user.user_id)
                .eq("processing_status", "completed")
                .in_("id", requested_document_ids)
                .execute()
                .data
            )
            ready_ids = {str(row["id"]) for row in ready or []}
        except Exception as exc:
            logger.error("Attached-document validation failed (error=%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Could not validate attached documents. Please try again.",
            ) from exc

        if attached_ids != set(requested_document_ids):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="One or more documents are not attached to this conversation.",
            )
        if ready_ids != set(requested_document_ids):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="One or more attached documents are still processing.",
            )

    history_rows: list[dict] = []
    if conversation_id is not None:
        hist_res = (
            db.table("messages")
            .select("id, role, content")
            .eq("conversation_id", conversation_id)
            .order("id")
            .execute()
        )
        history_rows = hist_res.data or []

    trailing_assistant_ids: list[int] = []
    if request.regenerate:
        if conversation_id is None:
            raise HTTPException(status_code=404, detail="Conversation not found")
        last_user_idx = -1
        for idx in range(len(history_rows) - 1, -1, -1):
            if history_rows[idx].get("role") == "user":
                last_user_idx = idx
                break
        if last_user_idx < 0:
            raise HTTPException(status_code=400, detail="No user message found to regenerate.")

        user_message = str(history_rows[last_user_idx].get("content") or "")
        trailing_assistant_ids = [
            row["id"]
            for row in history_rows[last_user_idx + 1 :]
            if row.get("role") == "assistant" and row.get("id") is not None
        ]
        history_for_llm = [
            {"role": r["role"], "content": r["content"]}
            for r in history_rows[: last_user_idx + 1]
        ]
    else:
        history_for_llm = [
            {"role": r["role"], "content": r["content"]}
            for r in history_rows
        ]
        history_for_llm.append({"role": "user", "content": user_message})

    all_memories = load_user_memories(db, user.user_id)
    relevant_memories = select_relevant_memories(all_memories, user_message)

    scoped_document_ids: list[str] | None = requested_document_ids or None
    if scoped_document_ids is None and conversation_id is not None:
        try:
            conv_attached = (
                db.table("conversation_documents")
                .select("document_id")
                .eq("conversation_id", conversation_id)
                .eq("user_id", user.user_id)
                .execute()
                .data
            )
            conv_doc_ids = [str(row["document_id"]) for row in conv_attached or []]
            if conv_doc_ids:
                scoped_document_ids = conv_doc_ids
        except Exception as exc:
            logger.warning("Could not load conversation document scope (error=%s)", type(exc).__name__)

    rag_service = RagService(
        embedding_service_factory=lambda: GeminiEmbeddingService(
            api_key=settings.gemini_api_key,
            model=settings.gemini_embedding_model,
        ),
        search_service_cls=SemanticSearchService,
        match_count=settings.rag_match_count,
        match_threshold=settings.rag_match_threshold,
        max_context_chars=settings.rag_max_context_chars,
    )
    try:
        rag_result = rag_service.retrieve(
            db,
            user_id=user.user_id,
            question=user_message,
            explicit_document_ids=scoped_document_ids,
        )
    except EmbeddingServiceError as exc:
        logger.warning("RAG embedding failed (retryable=%s)", exc.retryable)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS
            if exc.retryable and "rate limit" in str(exc).lower()
            else status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except SemanticSearchError as exc:
        logger.error("RAG semantic search failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.error("RAG retrieval failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not search your documents right now. Please try again.",
        ) from exc

    system_prompt = build_system_prompt(ai_settings, relevant_memories, user, rag_result=rag_result)
    safe_mem_preview = [
        f"[{m.get('category')}|{m.get('confidence', 'confirmed')}] {m.get('content')}"
        for m in relevant_memories
        if not contains_sensitive_data(str(m.get("content") or ""))
    ]
    logger.info(
        "LLM context prepared for user %s (session=%s): %d memories injected: %s | rag_chunks=%d | system_prompt_has_memory_block=%s",
        user.user_id[:8],
        session_id[:8],
        len(relevant_memories),
        safe_mem_preview,
        len(rag_result.chunks),
        len(relevant_memories) > 0 and "Persistent personal memory for this user" in system_prompt["content"],
    )

    return {
        "session_id": session_id,
        "conversation_id": conversation_id,
        "user_message": user_message,
        "document_ids": requested_document_ids,
        "rag_sources": rag_result.sources,
        "rag_citation_references": rag_result.citation_references,
        "user_id": user.user_id,
        "messages": [system_prompt, *history_for_llm],
        "regenerate": request.regenerate,
        "trailing_assistant_ids": trailing_assistant_ids,
    }


def _persist_chat_turn(db: Client, user_id: str, prepared: dict, reply: str) -> None:
    """Persist new or regenerated chat turns in Supabase under user ownership."""
    conversation_id = prepared["conversation_id"]
    if prepared["regenerate"]:
        trailing_ids = prepared["trailing_assistant_ids"]
        if trailing_ids:
            keep_id = trailing_ids[-1]
            db.table("messages").update({"content": reply}).eq("id", keep_id).eq("conversation_id", conversation_id).execute()
            extra_ids = trailing_ids[:-1]
            if extra_ids:
                db.table("messages").delete().in_("id", extra_ids).eq("conversation_id", conversation_id).execute()
        else:
            db.table("messages").insert({
                "conversation_id": conversation_id,
                "role": "assistant",
                "content": reply,
            }).execute()
        return

    if conversation_id is None:
        new_conversation = (
            db.table("conversations")
            .insert({
                "session_id": prepared["session_id"],
                "user_id": user_id,
            })
            .execute()
        )
        if not new_conversation.data:
            raise HTTPException(status_code=500, detail="Could not create conversation.")
        conversation_id = new_conversation.data[0]["id"]
        prepared["conversation_id"] = conversation_id

    inserted_messages = db.table("messages").insert([
        {
            "conversation_id": conversation_id,
            "role": "user",
            "content": prepared["user_message"],
        },
        {
            "conversation_id": conversation_id,
            "role": "assistant",
            "content": reply,
        },
    ]).execute()

    if prepared["document_ids"]:
        user_message_row = next(
            (
                row for row in (inserted_messages.data or [])
                if row.get("role") == "user"
            ),
            None,
        )
        if user_message_row is None or user_message_row.get("id") is None:
            raise RuntimeError("Could not save document references for this message.")
        try:
            db.table("message_documents").insert(
                [
                    {
                        "message_id": user_message_row["id"],
                        "document_id": document_id,
                        "user_id": prepared["user_id"],
                    }
                    for document_id in prepared["document_ids"]
                ]
            ).execute()
        except Exception as exc:
            logger.error("Message document association failed (error=%s)", type(exc).__name__)
            raise RuntimeError("Could not save document references for this message.") from exc


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@app.get("/")
def home():
    return {"status": "ok", "service": "Hava AI Backend"}


@app.get("/style.css")
def styles():
    return FileResponse(APP_DIRECTORY / "style.css", media_type="text/css", headers=NO_CACHE_HEADERS)


@app.get("/auth.css")
def auth_styles():
    return FileResponse(APP_DIRECTORY / "auth.css", media_type="text/css", headers=NO_CACHE_HEADERS)


@app.get("/chat.css")
def chat_styles():
    return FileResponse(APP_DIRECTORY / "chat.css", media_type="text/css", headers=NO_CACHE_HEADERS)


@app.get("/auth.js")
def auth_script():
    return FileResponse(APP_DIRECTORY / "auth.js", media_type="application/javascript", headers=NO_CACHE_HEADERS)


@app.get("/app.js")
def app_script():
    return FileResponse(APP_DIRECTORY / "app.js", media_type="application/javascript", headers=NO_CACHE_HEADERS)


@app.get("/auth/config")
def auth_config():
    """Return browser-safe Supabase configuration without exposing secret keys."""
    if not SUPABASE_PUBLISHABLE_KEY:
        return {
            "configured": False,
            "supabase_url": None,
            "publishable_key": None,
            "detail": "Add SUPABASE_PUBLISHABLE_KEY to .env to enable sign-in.",
        }

    return {
        "configured": True,
        "supabase_url": SUPABASE_URL,
        "publishable_key": SUPABASE_PUBLISHABLE_KEY,
    }


@app.post("/api/v1/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Extract, chunk, embed, and persist an authenticated user's PDF."""
    original_filename = (file.filename or "").strip()
    if not original_filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file type. Only PDF files are supported.",
        )

    if (file.content_type or "").lower() != "application/pdf":
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Invalid MIME type. The file must be application/pdf.",
        )

    max_upload_bytes = settings.max_pdf_upload_mb * 1024 * 1024
    if file.size is not None and file.size > max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"PDF exceeds the {settings.max_pdf_upload_mb} MB upload limit.",
        )

    data = await file.read(max_upload_bytes + 1)
    if len(data) > max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"PDF exceeds the {settings.max_pdf_upload_mb} MB upload limit.",
        )

    if not data.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF signature. The uploaded file is not a valid PDF.",
        )

    try:
        extraction = extract_pdf_text(data)
    except PDFProcessingError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    chunker = TextChunker(
        chunk_size=settings.pdf_chunk_size,
        overlap=settings.pdf_chunk_overlap,
    )
    chunks = chunker.chunk_pages(extraction.pages)

    if not chunks:
        detail = (
            "No text could be extracted. OCR is required; scanned PDFs are not supported yet."
            if extraction.ocr_required
            else "The PDF contains no extractable text."
        )
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)

    content_hash = hashlib.sha256(data).hexdigest()
    try:
        existing = (
            db.table("documents")
            .select("id,filename,file_size,total_pages,total_chunks,processing_status,created_at,storage_path")
            .eq("user_id", user.user_id)
            .eq("content_hash", content_hash)
            .execute()
            .data
        )
        if existing:
            previous = existing[0]
            if previous["processing_status"] == "completed":
                return {
                    key: previous.get(key)
                    for key in (
                        "id",
                        "filename",
                        "file_size",
                        "total_pages",
                        "total_chunks",
                        "processing_status",
                        "created_at",
                    )
                }
            if previous["processing_status"] == "processing":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This PDF is already being processed. Please wait before retrying.",
                )
            try:
                try:
                    db.storage.from_(settings.document_storage_bucket).remove(
                        [previous["storage_path"]]
                    )
                except Exception as storage_error:
                    storage_error_message = str(storage_error).lower()
                    object_missing = (
                        "not found" in storage_error_message
                        or "does not exist" in storage_error_message
                    )
                    if not object_missing:
                        raise
                db.table("documents").delete().eq("id", previous["id"]).eq(
                    "user_id", user.user_id
                ).execute()
            except Exception as exc:
                logger.error("Failed to clear prior failed upload (error=%s)", type(exc).__name__)
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Could not reset the previous failed upload. Remove it from document management and retry.",
                ) from exc
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Document duplicate check failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not check for duplicate documents. Please try again.",
        ) from exc

    document_id = str(uuid.uuid4())
    storage_path = f"{user.user_id}/{document_id}.pdf"
    try:
        db.table("documents").insert(
            {
                "id": document_id,
                "user_id": user.user_id,
                "filename": original_filename,
                "file_size": len(data),
                "total_pages": extraction.total_pages,
                "total_chunks": 0,
                "processing_status": "processing",
                "storage_path": storage_path,
                "content_hash": content_hash,
            }
        ).execute()
        db.storage.from_(settings.document_storage_bucket).upload(
            storage_path,
            data,
            {"content-type": "application/pdf", "upsert": "false"},
        )

        embedding_service = GeminiEmbeddingService(
            api_key=settings.gemini_api_key,
            model=settings.gemini_embedding_model,
        )
        embeddings = embedding_service.embed_documents([chunk.content for chunk in chunks])
        chunk_rows = [
            {
                "document_id": document_id,
                "user_id": user.user_id,
                "content": chunk.content,
                "embedding": "[" + ",".join(format(value, ".9g") for value in embedding) + "]",
                "page_number": chunk.page_number,
                "chunk_index": chunk.chunk_index,
            }
            for chunk, embedding in zip(chunks, embeddings, strict=True)
        ]
        db.table("document_chunks").insert(chunk_rows).execute()
        db.table("documents").update(
            {
                "total_chunks": len(chunks),
                "processing_status": "completed",
            }
        ).eq("id", document_id).eq("user_id", user.user_id).execute()
    except EmbeddingServiceError as exc:
        _cleanup_failed_document_ingestion(db, document_id, user.user_id, storage_path)
        rate_limited = exc.retryable and "rate limit" in str(exc).lower()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS
            if rate_limited
            else status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "The embedding service is rate limited. Please wait a moment and retry."
                if rate_limited
                else "Could not generate document embeddings. Please retry."
            ),
        ) from exc
    except Exception as exc:
        _cleanup_failed_document_ingestion(db, document_id, user.user_id, storage_path)
        logger.error("Document ingestion failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document ingestion failed. Please try again.",
        ) from exc

    return {
        "id": document_id,
        "filename": original_filename,
        "file_size": len(data),
        "total_pages": extraction.total_pages,
        "total_chunks": len(chunks),
        "processing_status": "completed",
        "created_at": None,
    }


def _cleanup_failed_document_ingestion(
    db: Client,
    document_id: str,
    user_id: str,
    storage_path: str,
) -> None:
    try:
        db.table("document_chunks").delete().eq("document_id", document_id).eq(
            "user_id", user_id
        ).execute()
    except Exception as exc:
        logger.error("Failed to remove partial document chunks (error=%s)", type(exc).__name__)
    try:
        db.table("documents").update(
            {"processing_status": "failed", "total_chunks": 0}
        ).eq("id", document_id).eq("user_id", user_id).execute()
    except Exception as exc:
        logger.error("Failed to mark partial document ingestion failed (error=%s)", type(exc).__name__)
    try:
        db.storage.from_(settings.document_storage_bucket).remove([storage_path])
    except Exception as exc:
        logger.error("Failed to remove partial PDF from storage (error=%s)", type(exc).__name__)


@app.get("/api/v1/documents")
def list_documents(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    try:
        records = (
            db.table("documents")
            .select("id,filename,file_size,total_pages,total_chunks,processing_status,created_at")
            .eq("user_id", user.user_id)
            .order("created_at", desc=True)
            .execute()
            .data
        )
        return {"documents": records or []}
    except Exception as exc:
        logger.error("Document listing failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not load documents. Please try again.",
        ) from exc


@app.post("/api/v1/documents/search")
def search_documents(
    payload: DocumentSearchRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    try:
        embedding_service = GeminiEmbeddingService(
            api_key=settings.gemini_api_key,
            model=settings.gemini_embedding_model,
        )
        search_service = SemanticSearchService(embedding_service)
        results = search_service.search(
            db,
            user_id=user.user_id,
            query=payload.query,
            document_id=str(payload.document_id) if payload.document_id else None,
            match_count=payload.match_count,
            match_threshold=payload.match_threshold,
        )
        return {"query": payload.query, "results": results}
    except EmbeddingServiceError as exc:
        logger.warning("Semantic search embedding failed (retryable=%s)", exc.retryable)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS
            if exc.retryable and "rate limit" in str(exc).lower()
            else status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except SemanticSearchError as exc:
        logger.error("Semantic search database operation failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.error("Semantic search failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not search documents. Please try again.",
        ) from exc


@app.get("/api/v1/documents/{document_id}")
def get_document(
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    try:
        records = (
            db.table("documents")
            .select("id,filename,file_size,total_pages,total_chunks,processing_status,created_at")
            .eq("id", str(document_id))
            .eq("user_id", user.user_id)
            .execute()
            .data
        )
        if not records:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
        chunks = (
            db.table("document_chunks")
            .select("content,page_number,chunk_index")
            .eq("document_id", str(document_id))
            .eq("user_id", user.user_id)
            .order("chunk_index")
            .execute()
            .data
        )
        return {"document": records[0], "chunks": chunks or []}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Document retrieval failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not load this document. Please try again.",
        ) from exc


@app.delete("/api/v1/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    try:
        records = (
            db.table("documents")
            .select("id,storage_path")
            .eq("id", str(document_id))
            .eq("user_id", user.user_id)
            .execute()
            .data
        )
        if not records:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")

        db.table("documents").delete().eq("id", str(document_id)).eq(
            "user_id", user.user_id
        ).execute()
        try:
            db.storage.from_(settings.document_storage_bucket).remove([records[0]["storage_path"]])
        except Exception as exc:
            logger.error("Document removed but PDF storage cleanup failed (error=%s)", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Document metadata was deleted, but the stored PDF could not be removed.",
            ) from exc
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Document deletion failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not delete this document. Please try again.",
        ) from exc


def _find_conversation_id(db: Client, user_id: str, session_id: str):
    rows = (
        db.table("conversations")
        .select("id")
        .eq("session_id", session_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
    )
    return rows[0]["id"] if rows else None


def _get_or_create_conversation_id(db: Client, user_id: str, session_id: str):
    conversation_id = _find_conversation_id(db, user_id, session_id)
    if conversation_id is not None:
        return conversation_id
    try:
        result = db.table("conversations").insert(
            {"session_id": session_id, "user_id": user_id}
        ).execute()
        if result.data:
            return result.data[0]["id"]
    except Exception:
        conversation_id = _find_conversation_id(db, user_id, session_id)
        if conversation_id is not None:
            return conversation_id
        raise
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Could not save this conversation. Please try again.",
    )


@app.get("/api/v1/conversations/{session_id}/documents")
def get_conversation_documents(
    session_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    valid_session_id = _validate_session_id(session_id)
    try:
        conversation_id = _find_conversation_id(db, user.user_id, valid_session_id)
        if conversation_id is None:
            return {"documents": []}
        links = (
            db.table("conversation_documents")
            .select("document_id")
            .eq("conversation_id", conversation_id)
            .eq("user_id", user.user_id)
            .order("created_at")
            .execute()
            .data
        )
        document_ids = [str(link["document_id"]) for link in links or []]
        if not document_ids:
            return {"documents": []}
        documents = (
            db.table("documents")
            .select("id,filename,file_size,total_pages,total_chunks,processing_status,created_at")
            .eq("user_id", user.user_id)
            .in_("id", document_ids)
            .execute()
            .data
        )
        documents_by_id = {str(item["id"]): item for item in documents or []}
        return {
            "documents": [
                documents_by_id[document_id]
                for document_id in document_ids
                if document_id in documents_by_id
            ]
        }
    except Exception as exc:
        logger.error("Conversation document listing failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not load this conversation's documents.",
        ) from exc


@app.post("/api/v1/conversations/{session_id}/documents", status_code=status.HTTP_200_OK)
def attach_document_to_conversation(
    session_id: str,
    payload: ConversationDocumentRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    valid_session_id = _validate_session_id(session_id)
    try:
        document_rows = (
            db.table("documents")
            .select("id,filename,file_size,total_pages,total_chunks,processing_status,created_at")
            .eq("id", str(payload.document_id))
            .eq("user_id", user.user_id)
            .limit(1)
            .execute()
            .data
        )
        if not document_rows:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
        document = document_rows[0]
        if document["processing_status"] != "completed":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Wait until document processing is complete before attaching it.",
            )

        conversation_id = _get_or_create_conversation_id(
            db, user.user_id, valid_session_id
        )
        existing = (
            db.table("conversation_documents")
            .select("document_id")
            .eq("conversation_id", conversation_id)
            .eq("document_id", str(payload.document_id))
            .eq("user_id", user.user_id)
            .execute()
            .data
        )
        if not existing:
            try:
                db.table("conversation_documents").insert(
                    {
                        "conversation_id": conversation_id,
                        "document_id": str(payload.document_id),
                        "user_id": user.user_id,
                    }
                ).execute()
            except Exception:
                existing = (
                    db.table("conversation_documents")
                    .select("document_id")
                    .eq("conversation_id", conversation_id)
                    .eq("document_id", str(payload.document_id))
                    .eq("user_id", user.user_id)
                    .execute()
                    .data
                )
                if not existing:
                    raise
        return document
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Conversation document attach failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not attach this document to the conversation.",
        ) from exc


@app.delete(
    "/api/v1/conversations/{session_id}/documents/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def detach_document_from_conversation(
    session_id: str,
    document_id: uuid.UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    valid_session_id = _validate_session_id(session_id)
    try:
        conversation_id = _find_conversation_id(db, user.user_id, valid_session_id)
        if conversation_id is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
        existing = (
            db.table("conversation_documents")
            .select("document_id")
            .eq("conversation_id", conversation_id)
            .eq("document_id", str(document_id))
            .eq("user_id", user.user_id)
            .execute()
            .data
        )
        if not existing:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attached document not found.")
        db.table("conversation_documents").delete().eq(
            "conversation_id", conversation_id
        ).eq("document_id", str(document_id)).eq("user_id", user.user_id).execute()
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Conversation document detach failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not remove this document from the conversation.",
        ) from exc


@app.get("/test-db")
def test_db():
    client = _health_client
    if client is None and SUPABASE_PUBLISHABLE_KEY:
        client = create_client(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    if client is None:
        raise HTTPException(status_code=503, detail="Database client is not configured.")

    try:
        client.table("conversations").select("id").limit(1).execute()
        return {
            "status": "connected",
            "message": "Supabase connection successful!",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/models")
def get_models(user: AuthenticatedUser = Depends(get_current_user)):
    """Return Groq models for the authenticated user without changing the API contract."""
    models, available, detail = list_groq_models()
    return {
        "models": models,
        "default_model": DEFAULT_MODEL,
        "ollama_available": available,
        "detail": detail,
    }


@app.get("/settings")
def get_settings(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Return the authenticated user's persisted AI settings."""
    settings = load_user_settings(db, user.user_id)
    return {
        **settings,
        "default_system_prompt": DEFAULT_SYSTEM_PROMPT,
    }


@app.put("/settings")
def update_settings(
    payload: AISettingsPayload,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Validate and persist the authenticated user's AI settings."""
    resolved_model = resolve_valid_model(payload.model, enforce_available=False)
    record = {
        "user_id": user.user_id,
        "model": resolved_model,
        "temperature": payload.temperature,
        "system_prompt": payload.system_prompt,
        "response_length": payload.response_length,
    }
    try:
        db.table("user_settings").upsert(record, on_conflict="user_id").execute()
        return {
            "model": resolved_model,
            "temperature": payload.temperature,
            "system_prompt": payload.system_prompt,
            "response_length": payload.response_length,
            "persisted": True,
        }
    except Exception as exc:
        if _is_missing_table_error(exc):
            return {
                "model": resolved_model,
                "temperature": payload.temperature,
                "system_prompt": payload.system_prompt,
                "response_length": payload.response_length,
                "persisted": False,
                "detail": "Settings validated locally. Run the SQL migration to sync across devices.",
            }
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/memories")
def get_memories(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Return all personal memories owned by the authenticated user."""
    try:
        res = (
            db.table("user_memories")
            .select("id, category, confidence, content, source_session_id, created_at, updated_at")
            .eq("user_id", user.user_id)
            .order("updated_at", desc=True)
            .limit(MAX_MEMORIES_PER_USER)
            .execute()
        )
        return {"memories": res.data or [], "configured": True}
    except Exception as exc:
        if _is_missing_table_error(exc):
            return {
                "memories": [],
                "configured": False,
                "detail": "Personal memory table is not set up yet. Run the SQL migration in Supabase.",
            }
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/memories", status_code=status.HTTP_201_CREATED)
def create_memory(
    payload: MemoryCreateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Create a personal memory owned by the authenticated user."""
    if contains_sensitive_data(payload.content):
        raise HTTPException(
            status_code=400,
            detail="Sensitive credentials or payment details cannot be stored in memory.",
        )

    existing = load_user_memories(db, user.user_id)
    if len(existing) >= MAX_MEMORIES_PER_USER:
        raise HTTPException(
            status_code=400,
            detail=f"Memory limit ({MAX_MEMORIES_PER_USER}) reached. Delete older memories first.",
        )
    if _is_duplicate_memory(payload.content, [str(m.get("content") or "") for m in existing]):
        raise HTTPException(status_code=409, detail="A very similar memory already exists.")

    try:
        res = (
            db.table("user_memories")
            .insert({
                "user_id": user.user_id,
                "category": payload.category,
                "confidence": payload.confidence,
                "content": payload.content,
            })
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=500, detail="Could not save memory.")
        return {"memory": res.data[0]}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_table_error(exc):
            raise HTTPException(
                status_code=503,
                detail="Personal memory table is not set up yet. Run the SQL migration in Supabase.",
            ) from exc
        raise HTTPException(status_code=500, detail=str(exc))


@app.patch("/memories/{memory_id}")
def update_memory(
    memory_id: str,
    payload: MemoryUpdateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Update a user-owned personal memory."""
    valid_id = _validate_uuid(memory_id, "memory_id")
    updates: dict = {}
    if payload.content is not None:
        if contains_sensitive_data(payload.content):
            raise HTTPException(
                status_code=400,
                detail="Sensitive credentials or payment details cannot be stored in memory.",
            )
        updates["content"] = payload.content
    if payload.category is not None:
        updates["category"] = payload.category
    if payload.confidence is not None:
        updates["confidence"] = payload.confidence
    if not updates:
        raise HTTPException(status_code=400, detail="No changes provided.")

    try:
        existing = (
            db.table("user_memories")
            .select("id")
            .eq("id", valid_id)
            .eq("user_id", user.user_id)
            .limit(1)
            .execute()
        )
        if not existing.data:
            raise HTTPException(status_code=404, detail="Memory not found")

        res = (
            db.table("user_memories")
            .update(updates)
            .eq("id", valid_id)
            .eq("user_id", user.user_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Memory not found")
        return {"memory": res.data[0]}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_table_error(exc):
            raise HTTPException(
                status_code=503,
                detail="Personal memory table is not set up yet. Run the SQL migration in Supabase.",
            ) from exc
        raise HTTPException(status_code=500, detail=str(exc))


@app.delete("/memories/{memory_id}")
def delete_memory(
    memory_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Delete a user-owned personal memory."""
    valid_id = _validate_uuid(memory_id, "memory_id")
    try:
        existing = (
            db.table("user_memories")
            .select("id")
            .eq("id", valid_id)
            .eq("user_id", user.user_id)
            .limit(1)
            .execute()
        )
        if not existing.data:
            raise HTTPException(status_code=404, detail="Memory not found")

        (
            db.table("user_memories")
            .delete()
            .eq("id", valid_id)
            .eq("user_id", user.user_id)
            .execute()
        )
        return {"message": "Memory deleted successfully", "id": valid_id}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_table_error(exc):
            raise HTTPException(
                status_code=503,
                detail="Personal memory table is not set up yet. Run the SQL migration in Supabase.",
            ) from exc
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/conversations")
def get_conversations(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Return the authenticated user's conversations, newest first, with optional preview titles."""
    try:
        result = (
            db.table("conversations")
            .select("id, session_id, created_at")
            .eq("user_id", user.user_id)
            .order("created_at", desc=True)
            .execute()
        )
        rows = result.data or []
        titles_by_conv_id: dict[str, str] = {}
        conv_ids = [row["id"] for row in rows if row.get("id") is not None]
        if conv_ids:
            try:
                first_msgs = (
                    db.table("messages")
                    .select("conversation_id, content")
                    .eq("role", "user")
                    .in_("conversation_id", conv_ids)
                    .order("id")
                    .execute()
                )
                for msg in first_msgs.data or []:
                    cid = str(msg.get("conversation_id"))
                    if cid not in titles_by_conv_id and msg.get("content"):
                        preview = " ".join(str(msg["content"]).split())[:58]
                        if preview:
                            titles_by_conv_id[cid] = preview
            except Exception:
                pass

        conversations = [
            {
                "session_id": row["session_id"],
                "created_at": row.get("created_at"),
                "title": titles_by_conv_id.get(str(row.get("id"))),
            }
            for row in rows
        ]
        return {"conversations": conversations}

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/conversations/{session_id}")
def get_conversation(
    session_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Return one user-owned conversation and its messages in chronological order."""
    valid_session_id = _validate_session_id(session_id)
    try:
        conversation = (
            db.table("conversations")
            .select("id, session_id, created_at")
            .eq("session_id", valid_session_id)
            .eq("user_id", user.user_id)
            .limit(1)
            .execute()
        )

        if not conversation.data:
            raise HTTPException(status_code=404, detail="Conversation not found")

        conversation_data = conversation.data[0]
        messages = (
            db.table("messages")
            .select("id, role, content, created_at")
            .eq("conversation_id", conversation_data["id"])
            .order("id")
            .execute()
        )
        message_rows = messages.data or []
        message_ids = [message["id"] for message in message_rows if message.get("id") is not None]
        message_links = []
        attached_links = []
        if message_ids:
            message_links = (
                db.table("message_documents")
                .select("message_id,document_id")
                .eq("user_id", user.user_id)
                .in_("message_id", message_ids)
                .execute()
                .data
            ) or []
        attached_links = (
            db.table("conversation_documents")
            .select("document_id")
            .eq("conversation_id", conversation_data["id"])
            .eq("user_id", user.user_id)
            .order("created_at")
            .execute()
            .data
        ) or []
        linked_document_ids = list(
            dict.fromkeys(
                [
                    str(link["document_id"])
                    for link in [*message_links, *attached_links]
                ]
            )
        )
        documents_by_id = {}
        if linked_document_ids:
            linked_documents = (
                db.table("documents")
                .select("id,filename,file_size,total_pages,total_chunks,processing_status,created_at")
                .eq("user_id", user.user_id)
                .in_("id", linked_document_ids)
                .execute()
                .data
            ) or []
            documents_by_id = {
                str(document["id"]): document for document in linked_documents
            }

        message_documents_by_id: dict[str, list[dict]] = {}
        for link in message_links:
            doc_id = str(link["document_id"])
            if doc_id in documents_by_id:
                message_documents_by_id.setdefault(str(link["message_id"]), []).append(
                    documents_by_id[doc_id]
                )
        attached_documents = [
            documents_by_id[str(link["document_id"])]
            for link in attached_links
            if str(link["document_id"]) in documents_by_id
        ]

        return {
            "session_id": conversation_data["session_id"],
            "created_at": conversation_data["created_at"],
            "messages": [
                {
                    "id": message.get("id"),
                    "role": message["role"],
                    "content": message["content"],
                    "created_at": message.get("created_at"),
                    "documents": message_documents_by_id.get(str(message.get("id")), []),
                }
                for message in message_rows
            ],
            "attached_documents": attached_documents,
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error("Conversation retrieval failed (error=%s)", type(e).__name__)
        raise HTTPException(status_code=503, detail="Could not load this conversation.") from e


@app.delete("/conversations/{session_id}")
def delete_conversation(
    session_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Delete one user-owned conversation; the database cascade removes its messages."""
    valid_session_id = _validate_session_id(session_id)
    try:
        conversation = (
            db.table("conversations")
            .select("id")
            .eq("session_id", valid_session_id)
            .eq("user_id", user.user_id)
            .limit(1)
            .execute()
        )

        if not conversation.data:
            raise HTTPException(status_code=404, detail="Conversation not found")

        conversation_id = conversation.data[0]["id"]
        (
            db.table("conversations")
            .delete()
            .eq("id", conversation_id)
            .eq("user_id", user.user_id)
            .execute()
        )

        return {
            "message": "Conversation deleted successfully",
            "session_id": valid_session_id,
        }

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Delete the authenticated user's stored PDFs and Supabase Auth account."""
    if not SUPABASE_KEY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account deletion is unavailable because the server-side Supabase key is not configured.",
        )

    try:
        documents = (
            db.table("documents")
            .select("storage_path")
            .eq("user_id", user.user_id)
            .execute()
            .data
        ) or []
        storage_paths = [row["storage_path"] for row in documents if row.get("storage_path")]
        if storage_paths:
            db.storage.from_(settings.document_storage_bucket).remove(storage_paths)

        admin_client = create_client(SUPABASE_URL, SUPABASE_KEY)
        admin_client.auth.admin.delete_user(user.user_id)
    except Exception as exc:
        logger.error("Account deletion failed for user %s (error=%s)", user.user_id[:8], type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not delete your account and its stored files. Please try again.",
        ) from exc


@app.post("/chat")
def chat(
    request: ChatRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    try:
        ai_settings = resolve_effective_ai_settings(request, db, user.user_id)
        prepared = _prepare_chat_turn(db, user, request, ai_settings)

        try:
            client = create_groq_client()
            response = client.chat.completions.create(
                model=ai_settings["model"],
                messages=prepared["messages"],
                temperature=ai_settings["temperature"],
                max_completion_tokens=ai_settings["num_predict"],
            )
            reply = response.choices[0].message.content or ""
        except GroqConfigurationError as exc:
            raise HTTPException(
                status_code=503,
                detail=_groq_error_detail(exc),
            ) from exc
        except RateLimitError as exc:
            raise HTTPException(status_code=429, detail=_groq_error_detail(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=_groq_error_detail(exc)) from exc

        reply, used_sources = resolve_rag_citations(
            reply,
            prepared["rag_citation_references"],
        )
        _persist_chat_turn(db, user.user_id, prepared, reply)

        saved_memories: list[dict] = []
        if not prepared["regenerate"]:
            saved_memories = extract_and_store_memories(
                db,
                user.user_id,
                prepared["session_id"],
                prepared["user_message"],
                ai_settings["model"],
            )

        return {
            "session_id": prepared["session_id"],
            "reply": reply,
            "model": ai_settings["model"],
            "memories_saved": len(saved_memories),
            "sources": used_sources,
        }

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


GUEST_PROMPT_LIMIT = 3
GUEST_IP_WINDOW_SECONDS = 3600
GUEST_IP_MAX_PROMPTS = 30
_guest_lock = threading.Lock()
_guest_usage_by_id: dict[str, int] = {}
_guest_ip_timestamps: dict[str, list[float]] = {}


def _get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip() or "unknown"
    return request.client.host if request.client else "unknown"


def _check_guest_quota(guest_id: str, client_ip: str) -> int:
    """Validate guest prompt allowance without consuming quota on failed attempts."""
    now = time.monotonic()
    with _guest_lock:
        used = _guest_usage_by_id.get(guest_id, 0)
        if used >= GUEST_PROMPT_LIMIT:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Guest limit reached. Create a free account or log in to continue.",
            )
        recent = [
            ts for ts in _guest_ip_timestamps.get(client_ip, [])
            if now - ts < GUEST_IP_WINDOW_SECONDS
        ]
        if recent:
            _guest_ip_timestamps[client_ip] = recent
        elif client_ip in _guest_ip_timestamps:
            del _guest_ip_timestamps[client_ip]
        if len(recent) >= GUEST_IP_MAX_PROMPTS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Guest rate limit reached. Sign in to continue without limits.",
            )
        return max(0, GUEST_PROMPT_LIMIT - used)


def _record_guest_success(guest_id: str, client_ip: str) -> int:
    """Increment guest usage only after a successful non-empty Groq reply."""
    now = time.monotonic()
    with _guest_lock:
        if len(_guest_usage_by_id) >= 5000 and guest_id not in _guest_usage_by_id:
            oldest_key = next(iter(_guest_usage_by_id))
            _guest_usage_by_id.pop(oldest_key, None)
        used = _guest_usage_by_id.get(guest_id, 0) + 1
        _guest_usage_by_id[guest_id] = used

        recent = [
            ts for ts in _guest_ip_timestamps.get(client_ip, [])
            if now - ts < GUEST_IP_WINDOW_SECONDS
        ]
        recent.append(now)
        _guest_ip_timestamps[client_ip] = recent
        return max(0, GUEST_PROMPT_LIMIT - used)


@app.post("/api/v1/guest/chat/stream")
async def guest_chat_stream(http_request: Request, payload: GuestChatRequest):
    """Stateless, rate-limited Groq SSE stream for unauthenticated guest trials."""
    if any(ch.isspace() for ch in payload.guest_id):
        raise HTTPException(status_code=400, detail="Invalid guest_id.")

    client_ip = _get_client_ip(http_request)
    remaining = _check_guest_quota(payload.guest_id, client_ip)

    groq_messages = [
        {"role": "system", "content": DEFAULT_SYSTEM_PROMPT},
        *[{"role": item.role, "content": item.content} for item in payload.history[-10:]],
        {"role": "user", "content": payload.message},
    ]

    async def event_generator():
        chunks: list[str] = []
        aborted = False
        try:
            yield _sse_event(
                "meta",
                {
                    "model": DEFAULT_MODEL,
                    "guest": True,
                    "remaining_prompts": remaining,
                },
            )
            try:
                async_client = create_async_groq_client()
                stream = await async_client.chat.completions.create(
                    model=DEFAULT_MODEL,
                    messages=groq_messages,
                    stream=True,
                    temperature=0.7,
                    max_completion_tokens=768,
                )
                async for chunk in stream:
                    if await http_request.is_disconnected():
                        aborted = True
                        break
                    token = ""
                    if getattr(chunk, "choices", None):
                        token = chunk.choices[0].delta.content or ""
                    if token:
                        chunks.append(token)
                        yield _sse_event("delta", {"content": token})
            except GroqConfigurationError as exc:
                yield _sse_event("error", {"detail": _groq_error_detail(exc)})
                return
            except RateLimitError as exc:
                yield _sse_event("error", {"detail": _groq_error_detail(exc)})
                return
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                yield _sse_event("error", {"detail": _groq_error_detail(exc)})
                return

            full_reply = "".join(chunks)
            updated_remaining = remaining
            if full_reply.strip():
                updated_remaining = _record_guest_success(payload.guest_id, client_ip)

            if not aborted:
                yield _sse_event(
                    "done",
                    {
                        "reply": full_reply,
                        "aborted": False,
                        "remaining_prompts": updated_remaining,
                    },
                )
        except asyncio.CancelledError:
            raise

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/conversations/{session_id}/import")
def import_guest_conversation(
    session_id: str,
    payload: ConversationImportRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_user_db),
):
    """Persist a guest preview conversation into Supabase after sign-in."""
    valid_session_id = _validate_session_id(session_id)
    try:
        conversation_id = _get_or_create_conversation_id(db, user.user_id, valid_session_id)
        existing = (
            db.table("messages")
            .select("id")
            .eq("conversation_id", conversation_id)
            .limit(1)
            .execute()
            .data
        )
        if existing:
            return {"session_id": valid_session_id, "imported": 0}

        rows = [
            {
                "conversation_id": conversation_id,
                "role": item.role,
                "content": item.content,
            }
            for item in payload.messages
        ]
        db.table("messages").insert(rows).execute()
        return {"session_id": valid_session_id, "imported": len(rows)}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Guest conversation import failed (error=%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not save your guest conversation.",
        ) from exc


@app.post("/chat/stream")
async def chat_stream(
    http_request: Request,
    payload: ChatRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Stream Groq assistant tokens over SSE while enforcing JWT + RLS persistence."""
    db = create_user_supabase_client(user.access_token)
    try:
        ai_settings = resolve_effective_ai_settings(payload, db, user.user_id)
        prepared = _prepare_chat_turn(db, user, payload, ai_settings)
    except Exception:
        try:
            db.postgrest.session.close()
        except Exception:
            pass
        raise

    async def event_generator():
        chunks: list[str] = []
        persisted = False
        aborted = False

        try:
            yield _sse_event(
                "meta",
                {
                    "session_id": prepared["session_id"],
                    "model": ai_settings["model"],
                    "regenerate": prepared["regenerate"],
                },
            )

            try:
                async_client = create_async_groq_client()
                stream = await async_client.chat.completions.create(
                    model=ai_settings["model"],
                    messages=prepared["messages"],
                    stream=True,
                    temperature=ai_settings["temperature"],
                    max_completion_tokens=ai_settings["num_predict"],
                )

                async for chunk in stream:
                    if await http_request.is_disconnected():
                        aborted = True
                        break
                    token = ""
                    if getattr(chunk, "choices", None):
                        token = chunk.choices[0].delta.content or ""
                    if token:
                        chunks.append(token)
                        yield _sse_event("delta", {"content": token})
            except GroqConfigurationError as exc:
                yield _sse_event("error", {"detail": _groq_error_detail(exc)})
                return
            except RateLimitError as exc:
                yield _sse_event("error", {"detail": _groq_error_detail(exc)})
                return
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                yield _sse_event("error", {"detail": _groq_error_detail(exc)})
                return

            full_reply, used_sources = resolve_rag_citations(
                "".join(chunks),
                prepared["rag_citation_references"],
            )
            if full_reply.strip():
                try:
                    await asyncio.to_thread(_persist_chat_turn, db, user.user_id, prepared, full_reply)
                    persisted = True
                except Exception as exc:
                    yield _sse_event("error", {"detail": f"Could not save response: {exc}"})
                    return

                if not aborted and not prepared["regenerate"]:
                    saved_memories = await asyncio.to_thread(
                        extract_and_store_memories,
                        db,
                        user.user_id,
                        prepared["session_id"],
                        prepared["user_message"],
                        ai_settings["model"],
                    )
                    if saved_memories:
                        yield _sse_event("memory", {"memories": saved_memories})

            if not aborted:
                yield _sse_event(
                    "done",
                    {
                        "session_id": prepared["session_id"],
                        "reply": full_reply,
                        "aborted": False,
                        "sources": used_sources,
                    },
                )
        except asyncio.CancelledError:
            aborted = True
            full_reply, _ = resolve_rag_citations(
                "".join(chunks),
                prepared["rag_citation_references"],
            )
            if not persisted and full_reply.strip():
                try:
                    _persist_chat_turn(db, user.user_id, prepared, full_reply)
                    persisted = True
                except Exception:
                    pass
            raise
        finally:
            if aborted and not persisted:
                full_reply, _ = resolve_rag_citations(
                    "".join(chunks),
                    prepared["rag_citation_references"],
                )
                if full_reply.strip():
                    try:
                        _persist_chat_turn(db, user.user_id, prepared, full_reply)
                    except Exception:
                        pass
            try:
                db.postgrest.session.close()
            except Exception:
                pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
