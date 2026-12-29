import json
from types import SimpleNamespace

from fastapi.testclient import TestClient
from groq import APIConnectionError, RateLimitError
import httpx
import pytest

import api
from api import AuthenticatedUser, app, get_current_user, get_user_db

_REAL_CREATE_GROQ_CLIENT = api.create_groq_client
from services.embeddings import EmbeddingServiceError
from services.rag import (
    RAG_SYSTEM_INSTRUCTION,
    RagService,
    build_rag_context,
    resolve_rag_citations,
)
from tests.fakes import FakeDatabase

USER_ID = "00000000-0000-0000-0000-000000000001"
OTHER_USER_ID = "00000000-0000-0000-0000-000000000002"
RESUME_DOC_ID = "00000000-0000-0000-0000-000000000101"
NOTES_DOC_ID = "00000000-0000-0000-0000-000000000102"
OTHER_DOC_ID = "00000000-0000-0000-0000-000000000201"


class FakeEmbeddingService:
    calls: list[str] = []

    def __init__(self, **_kwargs):
        pass

    def embed_query(self, query: str) -> list[float]:
        FakeEmbeddingService.calls.append(query)
        return [0.5] * 768


class FakeGroqCompletions:
    def __init__(self, state):
        self.state = state

    def create(self, **kwargs):
        self.state.chat_calls.append(kwargs)
        if self.state.chat_error:
            raise self.state.chat_error
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=self.state.reply))]
        )


class FakeAsyncGroqCompletions:
    def __init__(self, state):
        self.state = state

    async def create(self, **kwargs):
        self.state.chat_calls.append(kwargs)
        if self.state.chat_error:
            raise self.state.chat_error

        async def _stream():
            for token in self.state.stream_tokens:
                yield SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(content=token))]
                )

        return _stream()


class FakeGroqState:
    def __init__(self, reply="Groq reply", stream_tokens=None):
        self.reply = reply
        self.stream_tokens = stream_tokens if stream_tokens is not None else ["Groq ", "stream ", "reply"]
        self.chat_calls = []
        self.chat_error = None


class FakeSyncGroqClient:
    def __init__(self, state):
        self.models = SimpleNamespace(
            list=lambda: SimpleNamespace(
                data=[SimpleNamespace(id=api.DEFAULT_MODEL, size=None, owned_by="openai")]
            )
        )
        self.chat = SimpleNamespace(completions=FakeGroqCompletions(state))


class FakeAsyncGroqClient:
    def __init__(self, state):
        self.chat = SimpleNamespace(completions=FakeAsyncGroqCompletions(state))


@pytest.fixture(autouse=True)
def reset_fakes(monkeypatch):
    FakeEmbeddingService.calls = []
    state = FakeGroqState()
    monkeypatch.setattr(api, "GeminiEmbeddingService", FakeEmbeddingService)
    monkeypatch.setattr(api, "create_groq_client", lambda: FakeSyncGroqClient(state))
    monkeypatch.setattr(api, "create_async_groq_client", lambda: FakeAsyncGroqClient(state))
    yield state
    app.dependency_overrides.clear()


def make_client(database: FakeDatabase, user_id: str = USER_ID, monkeypatch=None) -> TestClient:
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        user_id=user_id,
        access_token="test-token",
    )
    app.dependency_overrides[get_user_db] = lambda: database
    if monkeypatch is not None:
        monkeypatch.setattr(api, "create_user_supabase_client", lambda _token: database)
    return TestClient(app)


def seed_resume_document(
    database: FakeDatabase,
    *,
    doc_id: str = RESUME_DOC_ID,
    user_id: str = USER_ID,
    filename: str = "resume.pdf",
):
    database.tables.setdefault("documents", []).append(
        {
            "id": doc_id,
            "user_id": user_id,
            "filename": filename,
            "file_size": 2048,
            "total_pages": 2,
            "total_chunks": 2,
            "processing_status": "completed",
            "storage_path": f"{user_id}/{doc_id}.pdf",
            "content_hash": f"hash-{doc_id}",
            "created_at": "2026-12-28T00:00:00Z",
        }
    )


def _parse_sse(raw_text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw_text.replace("\r\n", "\n").split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines = []
        for line in block.split("\n"):
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_lines.append(line[5:].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_1_normal_chatbot_question_without_documents(reset_fakes):
    database = FakeDatabase(active_user_id=USER_ID)
    reset_fakes.reply = "Paris is the capital of France."

    with make_client(database) as client:
        response = client.post(
            "/chat",
            json={"message": "What is the capital of France?", "session_id": "s-normal"},
        )

    assert response.status_code == 200
    body = response.json()
    assert body["reply"] == "Paris is the capital of France."
    assert body["sources"] == []
    assert FakeEmbeddingService.calls == []
    assert database.rpc_calls == []
    system_msg = reset_fakes.chat_calls[0]["messages"][0]["content"]
    assert "Retrieved document context" not in system_msg
    assert [m["role"] for m in database.tables["messages"]] == ["user", "assistant"]


def test_2_question_about_uploaded_resume_uses_rag_in_chat_and_stream(reset_fakes, monkeypatch):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database)
    database.rpc_rows = [
        {
            "document_id": RESUME_DOC_ID,
            "content": "Technical Skills: Python, FastAPI, React, TypeScript, Supabase.",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.88,
        },
        {
            "document_id": RESUME_DOC_ID,
            "content": "Internship at Acme AI Labs (2025): Built semantic search pipelines.",
            "page_number": 2,
            "chunk_index": 1,
            "similarity": 0.74,
        },
    ]
    reset_fakes.reply = (
        "Your technical skills include Python, FastAPI, React, TypeScript, and Supabase "
        "[Source 1]. Your internship involved semantic search pipelines [Source 2]."
    )

    with make_client(database) as client:
        res = client.post(
            "/chat",
            json={"message": "What are my technical skills?", "session_id": "s-resume"},
        )

    assert res.status_code == 200
    body = res.json()
    assert body["sources"] == [
        {
            "document_id": RESUME_DOC_ID,
            "filename": "resume.pdf",
            "pages": [1, 2],
            "max_similarity": 0.88,
        }
    ]
    assert "(resume.pdf, p. 1)" in body["reply"]
    assert "(resume.pdf, p. 2)" in body["reply"]
    assert FakeEmbeddingService.calls == ["What are my technical skills?"]
    sent_messages = reset_fakes.chat_calls[0]["messages"]
    system_content = sent_messages[0]["content"]
    assert RAG_SYSTEM_INSTRUCTION in system_content
    assert "Document: resume.pdf" in system_content
    assert "Page: 1" in system_content
    assert "Similarity: 0.88" in system_content
    assert "Python, FastAPI, React, TypeScript, Supabase." in system_content
    # Document context must NOT be stored as a visible user message.
    stored_user = [m for m in database.tables["messages"] if m["role"] == "user"]
    assert len(stored_user) == 1
    assert stored_user[0]["content"] == "What are my technical skills?"

    # Verify /chat/stream also emits sources on meta and done.
    reset_fakes.stream_tokens = ["Python and FastAPI [Source 1]. Internship work [Source 2]."]
    with make_client(database, monkeypatch=monkeypatch) as client:
        stream_res = client.post(
            "/chat/stream",
            json={"message": "Explain my internship experience.", "session_id": "s-resume-stream"},
        )

    assert stream_res.status_code == 200
    events = _parse_sse(stream_res.text)
    meta_event = next(data for name, data in events if name == "meta")
    done_event = next(data for name, data in events if name == "done")
    assert "sources" not in meta_event
    assert done_event["sources"][0]["pages"] == [1, 2]
    assert "(resume.pdf, p. 1)" in done_event["reply"]
    assert "(resume.pdf, p. 2)" in done_event["reply"]


def test_3_context_builder_respects_token_char_limit_and_formats_metadata():
    chunks = [
        {
            "document_id": RESUME_DOC_ID,
            "filename": "resume.pdf",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.91,
            "content": "A" * 400,
        },
        {
            "document_id": RESUME_DOC_ID,
            "filename": "resume.pdf",
            "page_number": 2,
            "chunk_index": 1,
            "similarity": 0.82,
            "content": "B" * 400,
        },
    ]
    included, context_text = build_rag_context(chunks, max_context_chars=520)

    assert len(included) == 1
    assert "Document: resume.pdf" in context_text
    assert "Page: 1" in context_text
    assert "Similarity: 0.91" in context_text
    assert "B" * 20 not in context_text


def test_rag_retrieval_excludes_chunks_below_configured_relevance_threshold():
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database)
    database.rpc_rows = [
        {
            "document_id": RESUME_DOC_ID,
            "content": "Weakly related text.",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.64,
        },
        {
            "document_id": RESUME_DOC_ID,
            "content": "Relevant answer text.",
            "page_number": 2,
            "chunk_index": 1,
            "similarity": 0.78,
        },
    ]

    result = RagService(
        embedding_service_factory=FakeEmbeddingService,
        match_threshold=0.65,
    ).retrieve(database, user_id=USER_ID, question="What is relevant?")

    assert [chunk["content"] for chunk in result.chunks] == ["Relevant answer text."]
    assert "[Source 1]" in result.context_text
    assert result.citation_references[0]["page_number"] == 2
    assert database.rpc_calls[0][1]["match_threshold"] == 0.65


def test_rag_citations_only_include_referenced_pages_and_ignore_unknown_markers():
    reply, sources = resolve_rag_citations(
        "Supported [Source 2]. Unsupported [Source 99]. `literal [Source 1]`\n```text\n[Source 1]\n```",
        [
            {
                "source_id": 1,
                "document_id": RESUME_DOC_ID,
                "filename": "resume.pdf",
                "page_number": 1,
                "similarity": 0.9,
            },
            {
                "source_id": 2,
                "document_id": RESUME_DOC_ID,
                "filename": "resume.pdf",
                "page_number": 2,
                "similarity": 0.8,
            },
        ],
    )

    assert reply == (
        "Supported (resume.pdf, p. 2). Unsupported. `literal [Source 1]`\n"
        "```text\n[Source 1]\n```"
    )
    assert sources == [
        {
            "document_id": RESUME_DOC_ID,
            "filename": "resume.pdf",
            "pages": [2],
            "max_similarity": 0.8,
        }
    ]


def test_rag_citations_escape_markdown_filename_syntax():
    reply, sources = resolve_rag_citations(
        "Supported [Source 1].",
        [
            {
                "source_id": 1,
                "document_id": RESUME_DOC_ID,
                "filename": "resume_[final].pdf",
                "page_number": 7,
                "similarity": 0.9,
            }
        ],
    )

    assert reply == r"Supported (resume\_\[final\].pdf, p. 7)."
    assert sources[0]["filename"] == "resume_[final].pdf"


def test_4_no_relevant_chunks_found_does_not_hallucinate_or_emit_sources(reset_fakes):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database)
    database.tables["conversations"] = [
        {"id": "conv-1", "session_id": "s-empty", "user_id": USER_ID}
    ]
    database.tables["conversation_documents"] = [
        {"conversation_id": "conv-1", "document_id": RESUME_DOC_ID, "user_id": USER_ID}
    ]
    database.rpc_rows = []
    reset_fakes.reply = "Your attached resume does not contain information about that."

    with make_client(database) as client:
        res = client.post(
            "/chat",
            json={
                "message": "What is my SAT score?",
                "session_id": "s-empty",
                "document_ids": [RESUME_DOC_ID],
            },
        )

    assert res.status_code == 200
    assert res.json()["sources"] == []
    system_content = reset_fakes.chat_calls[0]["messages"][0]["content"]
    assert "Retrieved document context" not in system_content
    assert "resume.pdf" in system_content
    assert "no relevant matching passages" in system_content


def test_5_multiple_uploaded_documents_retrieve_relevant_chunks_across_docs(reset_fakes):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database, doc_id=RESUME_DOC_ID, filename="resume.pdf")
    seed_resume_document(database, doc_id=NOTES_DOC_ID, filename="project_notes.pdf")
    database.rpc_rows = [
        {
            "document_id": NOTES_DOC_ID,
            "content": "Hava AI uses pgvector HNSW index with 768-dim Gemini embeddings.",
            "page_number": 3,
            "chunk_index": 2,
            "similarity": 0.90,
        },
        {
            "document_id": RESUME_DOC_ID,
            "content": "Built Hava AI project using FastAPI and Supabase.",
            "page_number": 1,
            "chunk_index": 1,
            "similarity": 0.81,
        },
    ]
    reset_fakes.reply = "Project notes describe pgvector [Source 1]; my resume covers Hava AI [Source 2]."

    with make_client(database) as client:
        res = client.post(
            "/chat",
            json={"message": "What projects have I built and how do they work?", "session_id": "s-multi"},
        )

    assert res.status_code == 200
    sources = res.json()["sources"]
    assert [s["filename"] for s in sources] == ["project_notes.pdf", "resume.pdf"]
    assert sources[0]["pages"] == [3]
    assert sources[1]["pages"] == [1]
    assert len(FakeEmbeddingService.calls) == 1


def test_6_user_asks_about_specific_document_by_attachment_and_filename(reset_fakes):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database, doc_id=RESUME_DOC_ID, filename="resume.pdf")
    seed_resume_document(database, doc_id=NOTES_DOC_ID, filename="architecture_notes.pdf")
    database.rpc_rows = [
        {
            "document_id": NOTES_DOC_ID,
            "content": "Architecture uses FastAPI SSE streaming.",
            "page_number": 4,
            "chunk_index": 0,
            "similarity": 0.84,
        },
        {
            "document_id": RESUME_DOC_ID,
            "content": "Resume summary.",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.89,
        },
    ]

    # Case A: User names a specific document in their question without explicit attachment.
    reset_fakes.reply = "Architecture notes describe streaming with FastAPI [Source 1]."
    with make_client(database) as client:
        res = client.post(
            "/chat",
            json={
                "message": "What does architecture_notes.pdf say about streaming?",
                "session_id": "s-specific",
            },
        )

    assert res.status_code == 200
    assert database.rpc_calls[0][1]["document_id"] == NOTES_DOC_ID
    assert [s["filename"] for s in res.json()["sources"]] == ["architecture_notes.pdf"]

    # Case B: Multiple documents attached, user specifies one explicitly by name.
    database.tables["conversations"] = [{"id": "conv-2", "session_id": "s-both", "user_id": USER_ID}]
    database.tables["conversation_documents"] = [
        {"conversation_id": "conv-2", "document_id": RESUME_DOC_ID, "user_id": USER_ID},
        {"conversation_id": "conv-2", "document_id": NOTES_DOC_ID, "user_id": USER_ID},
    ]
    database.rpc_calls.clear()
    reset_fakes.reply = "The resume contains a summary [Source 1]."
    with make_client(database) as client:
        res2 = client.post(
            "/chat",
            json={
                "message": "Summarize my resume.pdf",
                "session_id": "s-both",
                "document_ids": [RESUME_DOC_ID, NOTES_DOC_ID],
            },
        )

    assert res2.status_code == 200
    assert database.rpc_calls[0][1]["document_id"] == RESUME_DOC_ID
    assert [s["filename"] for s in res2.json()["sources"]] == ["resume.pdf"]


def test_7_authentication_and_cross_user_document_isolation(reset_fakes):
    with TestClient(app) as client:
        unauth_chat = client.post("/chat", json={"message": "Hello"})
        unauth_stream = client.post("/chat/stream", json={"message": "Hello"})
    assert unauth_chat.status_code == 401
    assert unauth_stream.status_code == 401

    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database, doc_id=OTHER_DOC_ID, user_id=OTHER_USER_ID, filename="secret.pdf")
    database.tables["conversations"] = [{"id": "conv-own", "session_id": "s-own", "user_id": USER_ID}]
    # Even if RPC rows contain another user's document, ownership validation blocks it.
    database.rpc_rows = [
        {
            "document_id": OTHER_DOC_ID,
            "content": "Confidential salary info",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.99,
        }
    ]

    with make_client(database, user_id=USER_ID) as client:
        forbidden = client.post(
            "/chat",
            json={
                "message": "Read secret.pdf",
                "session_id": "s-own",
                "document_ids": [OTHER_DOC_ID],
            },
        )
        normal = client.post(
            "/chat",
            json={"message": "What is in secret.pdf?", "session_id": "s-own"},
        )

    assert forbidden.status_code == 403
    assert normal.status_code == 200
    assert normal.json()["sources"] == []
    assert "Confidential salary info" not in reset_fakes.chat_calls[0]["messages"][0]["content"]


def test_8_groq_api_failure_returns_safe_errors_without_persisting(reset_fakes, monkeypatch):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database)
    database.rpc_rows = [
        {
            "document_id": RESUME_DOC_ID,
            "content": "Skills: Python",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.85,
        }
    ]

    # Rate limit on /chat
    fake_response = httpx.Response(429, request=httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions"))
    reset_fakes.chat_error = RateLimitError("rate limited secret-key-check", response=fake_response, body=None)
    with make_client(database) as client:
        res_429 = client.post("/chat", json={"message": "What are my skills?", "session_id": "s-err"})
    assert res_429.status_code == 429
    assert "secret-key-check" not in res_429.json()["detail"]
    assert database.tables.get("messages", []) == []

    # Connection failure on /chat and /chat/stream
    reset_fakes.chat_error = APIConnectionError(request=httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions"))
    with make_client(database, monkeypatch=monkeypatch) as client:
        res_502 = client.post("/chat", json={"message": "What are my skills?", "session_id": "s-err"})
        stream_err = client.post("/chat/stream", json={"message": "What are my skills?", "session_id": "s-err"})
    assert res_502.status_code == 502
    assert "Groq" in res_502.json()["detail"]
    events = _parse_sse(stream_err.text)
    assert any(name == "error" and "Groq" in data["detail"] for name, data in events)
    assert database.tables.get("messages", []) == []

    # Missing GROQ_API_KEY
    monkeypatch.setattr(api, "GROQ_API_KEY", None)
    monkeypatch.setattr(
        api,
        "create_groq_client",
        lambda: SimpleNamespace(
            models=SimpleNamespace(
                list=lambda: SimpleNamespace(
                    data=[SimpleNamespace(id=api.DEFAULT_MODEL, size=None, owned_by="openai")]
                )
            ),
            chat=SimpleNamespace(
                completions=SimpleNamespace(
                    create=lambda **_kw: _REAL_CREATE_GROQ_CLIENT()
                )
            ),
        ),
    )
    with make_client(database) as client:
        res_503 = client.post("/chat", json={"message": "What are my skills?", "session_id": "s-err"})
    assert res_503.status_code == 503
    assert "Groq API key is not configured" in res_503.json()["detail"]


def test_9_gemini_embedding_failure_stops_before_groq_and_reports_clean_error(reset_fakes, monkeypatch):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database)

    class BrokenEmbeddingService:
        def __init__(self, **_kwargs):
            raise EmbeddingServiceError("Gemini embedding service is temporarily unavailable.")

    monkeypatch.setattr(api, "GeminiEmbeddingService", BrokenEmbeddingService)
    with make_client(database, monkeypatch=monkeypatch) as client:
        res = client.post("/chat", json={"message": "Summarise my resume.", "session_id": "s-gem"})
        stream_res = client.post("/chat/stream", json={"message": "Summarise my resume.", "session_id": "s-gem"})

    assert res.status_code == 503
    assert "Gemini" in res.json()["detail"]
    assert stream_res.status_code == 503
    assert reset_fakes.chat_calls == []

    class RateLimitedEmbeddingService:
        def __init__(self, **_kwargs):
            pass

        def embed_query(self, _query):
            raise EmbeddingServiceError("Gemini embedding rate limit reached.", retryable=True)

    monkeypatch.setattr(api, "GeminiEmbeddingService", RateLimitedEmbeddingService)
    with make_client(database) as client:
        res_429 = client.post("/chat", json={"message": "Summarise my resume.", "session_id": "s-gem"})
    assert res_429.status_code == 429


def test_10_existing_conversation_history_and_regenerate_preserve_clean_messages(reset_fakes):
    database = FakeDatabase(active_user_id=USER_ID)
    seed_resume_document(database)
    database.tables["conversations"] = [
        {"id": "conv-hist", "session_id": "s-hist", "user_id": USER_ID, "created_at": "2026-12-28T00:00:00Z"}
    ]
    database.tables["messages"] = [
        {"id": 1, "conversation_id": "conv-hist", "role": "user", "content": "Hi Hava", "created_at": "2026-12-28T00:01:00Z"},
        {"id": 2, "conversation_id": "conv-hist", "role": "assistant", "content": "Hello! How can I help?", "created_at": "2026-12-28T00:01:05Z"},
    ]
    database.tables["conversation_documents"] = [
        {"conversation_id": "conv-hist", "document_id": RESUME_DOC_ID, "user_id": USER_ID}
    ]
    database.rpc_rows = [
        {
            "document_id": RESUME_DOC_ID,
            "content": "Achievements: Winner of Smart Hackathon 2025.",
            "page_number": 2,
            "chunk_index": 3,
            "similarity": 0.86,
        }
    ]
    reset_fakes.reply = "You won Smart Hackathon 2025 [Source 1]."

    with make_client(database) as client:
        res = client.post(
            "/chat",
            json={
                "message": "What are my achievements?",
                "session_id": "s-hist",
                "document_ids": [RESUME_DOC_ID],
            },
        )
        history = client.get("/conversations/s-hist")

    assert res.status_code == 200
    # Groq received system prompt + prior 2 turns + new user question.
    groq_messages = reset_fakes.chat_calls[0]["messages"]
    assert [m["role"] for m in groq_messages] == ["system", "user", "assistant", "user"]
    assert groq_messages[1]["content"] == "Hi Hava"
    assert groq_messages[2]["content"] == "Hello! How can I help?"
    assert groq_messages[3]["content"] == "What are my achievements?"
    assert "Winner of Smart Hackathon 2025" in groq_messages[0]["content"]

    # Stored history contains ONLY clean user and assistant messages (no injected context).
    history_messages = history.json()["messages"]
    assert [m["content"] for m in history_messages] == [
        "Hi Hava",
        "Hello! How can I help?",
        "What are my achievements?",
        "You won Smart Hackathon 2025 (resume.pdf, p. 2).",
    ]
    assert history_messages[2]["documents"][0]["id"] == RESUME_DOC_ID

    # Regenerate reuses conversation_documents scope and updates assistant reply cleanly.
    reset_fakes.reply = "Regenerated: Smart Hackathon 2025 winner [Source 1]."
    with make_client(database) as client:
        regen = client.post(
            "/chat",
            json={"message": "", "session_id": "s-hist", "regenerate": True},
        )
        history_after = client.get("/conversations/s-hist")

    assert regen.status_code == 200
    assert regen.json()["sources"][0]["pages"] == [2]
    assert [m["content"] for m in history_after.json()["messages"]] == [
        "Hi Hava",
        "Hello! How can I help?",
        "What are my achievements?",
        "Regenerated: Smart Hackathon 2025 winner (resume.pdf, p. 2).",
    ]
