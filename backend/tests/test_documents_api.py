import pytest
from fastapi.testclient import TestClient

import api
from api import AuthenticatedUser, app, get_current_user, get_user_db
from tests.fakes import FakeDatabase
from tests.test_pdf_upload import _pdf_bytes

USER_ID = "00000000-0000-0000-0000-000000000001"
OTHER_USER_ID = "00000000-0000-0000-0000-000000000002"


class FakeEmbeddingService:
    def __init__(self, **_kwargs):
        pass

    def embed_documents(self, texts):
        return [[0.1] * 768 for _ in texts]

    def embed_query(self, _query):
        return [0.1] * 768


@pytest.fixture(autouse=True)
def clear_dependency_overrides(monkeypatch):
    monkeypatch.setattr(api, "GeminiEmbeddingService", FakeEmbeddingService)
    yield
    app.dependency_overrides.clear()


def make_client(database, user_id=USER_ID):
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        user_id=user_id,
        access_token="test-token",
    )
    app.dependency_overrides[get_user_db] = lambda: database
    return TestClient(app)


def upload(client, filename="guide.pdf", data=None):
    return client.post(
        "/api/v1/documents/upload",
        files={
            "file": (
                filename,
                data if data is not None else _pdf_bytes(["A test document for search."]),
                "application/pdf",
            )
        },
    )


def test_upload_persists_metadata_chunks_vectors_and_storage():
    database = FakeDatabase()
    with make_client(database) as client:
        response = upload(client)

    assert response.status_code == 200
    document = database.tables["documents"][0]
    chunk = database.tables["document_chunks"][0]
    assert document["processing_status"] == "completed"
    assert document["total_chunks"] == 1
    assert document["content_hash"]
    assert len(chunk["embedding"].strip("[]").split(",")) == 768
    assert chunk["page_number"] == 1
    assert chunk["chunk_index"] == 0
    assert document["storage_path"] in database.storage_objects


def test_duplicate_upload_is_idempotent():
    database = FakeDatabase()
    with make_client(database) as client:
        data = _pdf_bytes(["same source"])
        first = upload(client, data=data)
        second = upload(client, data=data)

    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json()["id"] == first.json()["id"]
    assert len(database.tables["documents"]) == 1


def test_document_listing_and_detail_are_scoped_to_authenticated_user():
    database = FakeDatabase()
    database.tables["documents"] = [
        {
            "id": "00000000-0000-0000-0000-000000000010",
            "user_id": USER_ID,
            "filename": "own.pdf",
            "file_size": 5,
            "total_pages": 1,
            "total_chunks": 0,
            "processing_status": "completed",
            "created_at": "2026-01-01T00:00:00Z",
            "storage_path": f"{USER_ID}/own.pdf",
        },
        {
            "id": "00000000-0000-0000-0000-000000000020",
            "user_id": OTHER_USER_ID,
            "filename": "private.pdf",
            "file_size": 5,
            "total_pages": 1,
            "total_chunks": 0,
            "processing_status": "completed",
            "created_at": "2026-01-02T00:00:00Z",
            "storage_path": f"{OTHER_USER_ID}/private.pdf",
        },
    ]

    with make_client(database) as client:
        listing = client.get("/api/v1/documents")
        own = client.get("/api/v1/documents/00000000-0000-0000-0000-000000000010")
        other = client.get("/api/v1/documents/00000000-0000-0000-0000-000000000020")

    assert [item["filename"] for item in listing.json()["documents"]] == ["own.pdf"]
    assert own.status_code == 200
    assert other.status_code == 404


def test_delete_removes_document_chunks_and_storage_file():
    database = FakeDatabase()
    with make_client(database) as client:
        uploaded = upload(client)
        document_id = uploaded.json()["id"]
        path = database.tables["documents"][0]["storage_path"]
        response = client.delete(f"/api/v1/documents/{document_id}")

    assert uploaded.status_code == 200
    assert response.status_code == 204
    assert database.tables["documents"] == []
    assert database.tables["document_chunks"] == []
    assert path not in database.storage_objects


def test_account_deletion_removes_owned_pdf_files_and_auth_user(monkeypatch):
    database = FakeDatabase()
    database.tables["documents"] = [
        {
            "id": "00000000-0000-0000-0000-000000000010",
            "user_id": USER_ID,
            "storage_path": f"{USER_ID}/owned.pdf",
        },
        {
            "id": "00000000-0000-0000-0000-000000000020",
            "user_id": OTHER_USER_ID,
            "storage_path": f"{OTHER_USER_ID}/private.pdf",
        },
    ]
    database.storage_objects = {
        f"{USER_ID}/owned.pdf": b"owned",
        f"{OTHER_USER_ID}/private.pdf": b"private",
    }
    deleted_users = []

    class FakeAdmin:
        def delete_user(self, user_id):
            deleted_users.append(user_id)

    class FakeAuth:
        admin = FakeAdmin()

    class FakeAdminClient:
        auth = FakeAuth()

    monkeypatch.setattr(api, "SUPABASE_KEY", "server-only-test-key")
    monkeypatch.setattr(api, "create_client", lambda *_args: FakeAdminClient())

    with make_client(database) as client:
        response = client.delete("/account")

    assert response.status_code == 204
    assert deleted_users == [USER_ID]
    assert database.storage_objects == {f"{OTHER_USER_ID}/private.pdf": b"private"}


def test_account_deletion_requires_server_side_supabase_key(monkeypatch):
    database = FakeDatabase()
    monkeypatch.setattr(api, "SUPABASE_KEY", None)

    with make_client(database) as client:
        response = client.delete("/account")

    assert response.status_code == 503
    assert database.storage_objects == {}


def test_chunk_database_failure_marks_failed_and_removes_uploaded_object():
    database = FakeDatabase()
    database.fail_operation = ("document_chunks", "insert")
    with make_client(database) as client:
        response = upload(client)

    assert response.status_code == 503
    assert database.tables["documents"][0]["processing_status"] == "failed"
    assert database.tables["document_chunks"] == []
    assert database.storage_objects == {}


def test_embedding_provider_failure_cleans_up_storage_and_marks_document_failed(monkeypatch):
    class FailedEmbeddingService:
        def __init__(self, **_kwargs):
            pass

        def embed_documents(self, _texts):
            raise api.EmbeddingServiceError("Gemini embedding service is temporarily unavailable.")

    monkeypatch.setattr(api, "GeminiEmbeddingService", FailedEmbeddingService)
    database = FakeDatabase()
    with make_client(database) as client:
        response = upload(client)

    assert response.status_code == 503
    assert response.json()["detail"] == "Could not generate document embeddings. Please retry."
    assert database.tables["documents"][0]["processing_status"] == "failed"
    assert database.storage_objects == {}


def test_document_routes_require_supabase_authentication():
    with TestClient(app) as client:
        response = client.get("/api/v1/documents")

    assert response.status_code == 401


def test_gemini_rate_limit_returns_429_and_cleans_up(monkeypatch):
    class RateLimitedEmbeddingService:
        def __init__(self, **_kwargs):
            pass

        def embed_documents(self, _texts):
            raise api.EmbeddingServiceError(
                "Gemini embedding rate limit reached. Please try again shortly.",
                retryable=True,
            )

    monkeypatch.setattr(api, "GeminiEmbeddingService", RateLimitedEmbeddingService)
    database = FakeDatabase()
    with make_client(database) as client:
        response = upload(client)

    assert response.status_code == 429
    assert database.tables["documents"][0]["processing_status"] == "failed"
    assert database.storage_objects == {}


def test_upload_attaches_to_conversation_and_detach_preserves_stored_document():
    database = FakeDatabase()
    with make_client(database) as client:
        uploaded = upload(client)
        document_id = uploaded.json()["id"]
        attached = client.post(
            "/api/v1/conversations/session-attach/documents",
            json={"document_id": document_id},
        )
        listed = client.get("/api/v1/conversations/session-attach/documents")
        detached = client.delete(
            f"/api/v1/conversations/session-attach/documents/{document_id}"
        )

    assert uploaded.status_code == 200
    assert attached.status_code == 200
    assert listed.status_code == 200
    assert listed.json()["documents"][0]["id"] == document_id
    assert detached.status_code == 204
    assert len(database.tables["documents"]) == 1
    assert len(database.storage_objects) == 1
    assert database.tables["conversation_documents"] == []


def test_user_cannot_attach_another_users_document():
    database = FakeDatabase()
    database.tables["documents"] = [{
        "id": "00000000-0000-0000-0000-000000000020",
        "user_id": OTHER_USER_ID,
        "filename": "private.pdf",
        "processing_status": "completed",
    }]
    with make_client(database) as client:
        response = client.post(
            "/api/v1/conversations/session-attach/documents",
            json={"document_id": "00000000-0000-0000-0000-000000000020"},
        )

    assert response.status_code == 404
    assert database.tables.get("conversation_documents", []) == []


def test_chat_message_keeps_document_reference_and_conversation_reload():
    database = FakeDatabase()
    with make_client(database) as client:
        uploaded = upload(client)
        document_id = uploaded.json()["id"]
        attached = client.post(
            "/api/v1/conversations/session-history/documents",
            json={"document_id": document_id},
        )
        conversation_id = database.tables["conversations"][0]["id"]
        api._persist_chat_turn(
            database,
            USER_ID,
            {
                "session_id": "session-history",
                "conversation_id": conversation_id,
                "user_message": "What is in this PDF?",
                "document_ids": [document_id],
                "user_id": USER_ID,
                "regenerate": False,
                "trailing_assistant_ids": [],
            },
            "It contains a test document.",
        )
        detail = client.get("/conversations/session-history")

    assert attached.status_code == 200
    assert detail.status_code == 200
    body = detail.json()
    user_message = next(message for message in body["messages"] if message["role"] == "user")
    assert user_message["documents"][0]["id"] == document_id
    assert body["attached_documents"][0]["filename"] == "guide.pdf"


def test_chat_document_ids_must_be_attached_and_ready():
    database = FakeDatabase()
    document_id = "00000000-0000-0000-0000-000000000030"
    database.tables["documents"] = [{
        "id": document_id,
        "user_id": USER_ID,
        "filename": "ready.pdf",
        "processing_status": "completed",
    }]
    database.tables["conversations"] = [{
        "id": "conversation-id",
        "session_id": "session-owned",
        "user_id": USER_ID,
    }]
    database.tables["conversation_documents"] = [{
        "conversation_id": "conversation-id",
        "document_id": document_id,
        "user_id": USER_ID,
    }]
    request = api.ChatRequest(
        message="Summarize this.",
        session_id="session-owned",
        document_ids=[document_id],
    )
    prepared = api._prepare_chat_turn(
        database,
        AuthenticatedUser(user_id=USER_ID, access_token="test-token"),
        request,
        {"system_prompt": "", "length_hint": ""},
    )
    assert prepared["document_ids"] == [document_id]

    database.tables["conversation_documents"] = []
    with pytest.raises(api.HTTPException) as error:
        api._prepare_chat_turn(
            database,
            AuthenticatedUser(user_id=USER_ID, access_token="test-token"),
            request,
            {"system_prompt": "", "length_hint": ""},
        )
    assert error.value.status_code == 403


def test_normal_chat_without_documents_keeps_existing_message_flow():
    database = FakeDatabase()
    request = api.ChatRequest(message="Hello Hava.", session_id="normal-chat")
    prepared = api._prepare_chat_turn(
        database,
        AuthenticatedUser(user_id=USER_ID, access_token="test-token"),
        request,
        {"system_prompt": "", "length_hint": ""},
    )
    api._persist_chat_turn(database, USER_ID, prepared, "Hello!")

    assert [message["role"] for message in database.tables["messages"]] == [
        "user",
        "assistant",
    ]
    assert database.tables.get("message_documents", []) == []
