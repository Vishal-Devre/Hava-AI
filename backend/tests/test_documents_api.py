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


def test_duplicate_upload_returns_conflict():
    database = FakeDatabase()
    with make_client(database) as client:
        data = _pdf_bytes(["same source"])
        first = upload(client, data=data)
        second = upload(client, data=data)

    assert first.status_code == 200
    assert second.status_code == 409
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
