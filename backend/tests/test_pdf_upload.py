import io

import fitz
import pytest
from fastapi.testclient import TestClient

import api
from api import AuthenticatedUser, app, get_current_user, get_user_db
from tests.fakes import FakeDatabase

USER_ID = "00000000-0000-0000-0000-000000000001"


class FakeEmbeddingService:
    def __init__(self, **_kwargs):
        pass

    def embed_documents(self, texts):
        return [[float(index)] * 768 for index, _ in enumerate(texts)]


@pytest.fixture(autouse=True)
def fake_embedding_service(monkeypatch):
    monkeypatch.setattr(api, "GeminiEmbeddingService", FakeEmbeddingService)
    yield
    app.dependency_overrides.clear()


def _pdf_bytes(pages: list[str]) -> bytes:
    document = fitz.open()
    for text in pages:
        page = document.new_page()
        if text:
            page.insert_text((72, 72), text)
    output = io.BytesIO()
    document.save(output)
    document.close()
    return output.getvalue()


def _client() -> TestClient:
    database = FakeDatabase()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        user_id=USER_ID,
        access_token="test-token",
    )
    app.dependency_overrides[get_user_db] = lambda: database
    return TestClient(app)


def test_normal_pdf_upload():
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("normal.pdf", _pdf_bytes(["Hello Hava"]), "application/pdf")},
        )
        body = response.json()
        detail_response = client.get(f"/api/v1/documents/{body['id']}")

    assert response.status_code == 200
    assert body["filename"] == "normal.pdf"
    assert body["total_pages"] == 1
    assert body["file_size"] > 0
    assert body["total_chunks"] == 1
    assert body["processing_status"] == "completed"
    detail = detail_response.json()
    assert detail["chunks"][0]["page_number"] == 1
    assert detail["chunks"][0]["chunk_index"] == 0


def test_multi_page_pdf_preserves_page_numbers():
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("multi.pdf", _pdf_bytes(["Page one", "Page two"]), "application/pdf")},
        )
        body = response.json()
        detail_response = client.get(f"/api/v1/documents/{body['id']}")
    assert response.status_code == 200
    assert body["total_pages"] == 2
    detail = detail_response.json()
    assert [chunk["page_number"] for chunk in detail["chunks"]] == [1, 2]
    assert [chunk["chunk_index"] for chunk in detail["chunks"]] == [0, 1]


def test_empty_pdf_returns_ocr_required_error():
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("empty.pdf", _pdf_bytes([""]), "application/pdf")},
        )

    assert response.status_code == 422
    assert "OCR" in response.json()["detail"]


def test_corrupted_pdf_returns_bad_request():
    data = b"%PDF-1.7\nthis is not valid PDF data"
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("corrupt.pdf", data, "application/pdf")},
        )

    assert response.status_code == 400
    assert "corrupted" in response.json()["detail"].lower()


def test_invalid_file_extension_returns_bad_request():
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("notes.txt", b"plain text", "text/plain")},
        )

    assert response.status_code == 400
    assert "PDF" in response.json()["detail"]


def test_invalid_mime_type_returns_unsupported_media_type():
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("notes.pdf", b"%PDF-1.7\n", "text/plain")},
        )

    assert response.status_code == 415


def test_pdf_exceeding_size_limit_returns_request_too_large(monkeypatch):
    monkeypatch.setattr(api.settings, "max_pdf_upload_mb", 1)
    data = b"%PDF-" + (b"a" * (1024 * 1024 + 1))
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("large.pdf", data, "application/pdf")},
        )

    assert response.status_code == 413


def test_scanned_pdf_requests_ocr():
    with _client() as client:
        response = client.post(
            "/api/v1/documents/upload",
            files={"file": ("scanned.pdf", _pdf_bytes([""]), "application/pdf")},
        )

    assert response.status_code == 422
    assert "OCR" in response.json()["detail"]
