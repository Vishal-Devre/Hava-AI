import pytest
from fastapi.testclient import TestClient

import api
from api import AuthenticatedUser, app, get_current_user, get_user_db
from services.embeddings import EmbeddingServiceError

USER_ID = "00000000-0000-0000-0000-000000000001"
OTHER_USER_ID = "00000000-0000-0000-0000-000000000002"
OWN_DOCUMENT_ID = "00000000-0000-0000-0000-000000000010"
OTHER_DOCUMENT_ID = "00000000-0000-0000-0000-000000000020"


class FakeEmbeddingService:
    def __init__(self, **_kwargs):
        pass

    def embed_query(self, query):
        assert query == "What are my skills?"
        return [0.125] * 768


class FakeRpc:
    def __init__(self, database, function_name, params):
        self.database = database
        self.function_name = function_name
        self.params = params

    def execute(self):
        self.database.rpc_calls.append((self.function_name, self.params))
        if self.database.rpc_error:
            raise RuntimeError("simulated Supabase RPC failure")
        rows = [
            row for row in self.database.rpc_rows
            if row["user_id"] == self.database.user_id
        ]
        if self.params["document_id"]:
            rows = [
                row for row in rows
                if row["document_id"] == self.params["document_id"]
            ]
        return type("Response", (), {"data": rows})()


class FakeDocumentQuery:
    def __init__(self, database):
        self.database = database
        self.document_ids = []
        self.user_id = None

    def select(self, _columns):
        return self

    def in_(self, _column, values):
        self.document_ids = values
        return self

    def eq(self, column, value):
        if column == "user_id":
            self.user_id = value
        return self

    def execute(self):
        if self.database.document_query_error:
            raise RuntimeError("simulated document metadata failure")
        records = [
            item for item in self.database.documents
            if item["id"] in self.document_ids and item["user_id"] == self.user_id
        ]
        return type("Response", (), {"data": records})()


class FakeSearchDatabase:
    def __init__(self, user_id=USER_ID):
        self.user_id = user_id
        self.rpc_rows = []
        self.documents = []
        self.rpc_calls = []
        self.rpc_error = False
        self.document_query_error = False

    def rpc(self, function_name, params):
        return FakeRpc(self, function_name, params)

    def table(self, _table_name):
        return FakeDocumentQuery(self)


@pytest.fixture(autouse=True)
def clear_overrides_and_mock_embeddings(monkeypatch):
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


def request_body(**overrides):
    return {
        "query": "What are my skills?",
        "document_id": None,
        "match_count": 5,
        "match_threshold": 0.5,
        **overrides,
    }


def test_search_embeds_query_and_returns_owned_chunk_metadata():
    database = FakeSearchDatabase()
    database.rpc_rows = [
        {
            "user_id": USER_ID,
            "document_id": OWN_DOCUMENT_ID,
            "content": "Python and React experience.",
            "page_number": 2,
            "chunk_index": 1,
            "similarity": 0.87,
        },
        {
            "user_id": OTHER_USER_ID,
            "document_id": OTHER_DOCUMENT_ID,
            "content": "Private content",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.99,
        },
    ]
    database.documents = [
        {
            "id": OWN_DOCUMENT_ID,
            "user_id": USER_ID,
            "filename": "resume.pdf",
        },
        {
            "id": OTHER_DOCUMENT_ID,
            "user_id": OTHER_USER_ID,
            "filename": "private.pdf",
        },
    ]

    with make_client(database) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 200
    body = response.json()
    assert body["query"] == "What are my skills?"
    assert body["results"] == [
        {
            "document_id": OWN_DOCUMENT_ID,
            "filename": "resume.pdf",
            "content": "Python and React experience.",
            "page_number": 2,
            "chunk_index": 1,
            "similarity": 0.87,
        }
    ]
    rpc_name, rpc_params = database.rpc_calls[0]
    assert rpc_name == "match_document_chunks"
    assert len(rpc_params["query_embedding"].strip("[]").split(",")) == 768
    assert rpc_params["match_count"] == 5
    assert rpc_params["match_threshold"] == 0.5


def test_search_passes_optional_document_id_to_rpc():
    database = FakeSearchDatabase()
    database.documents = [{"id": OWN_DOCUMENT_ID, "user_id": USER_ID, "filename": "resume.pdf"}]
    database.rpc_rows = [
        {
            "user_id": USER_ID,
            "document_id": OWN_DOCUMENT_ID,
            "content": "Technical skills.",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.8,
        }
    ]

    with make_client(database) as client:
        response = client.post(
            "/api/v1/documents/search",
            json=request_body(document_id=OWN_DOCUMENT_ID),
        )

    assert response.status_code == 200
    assert database.rpc_calls[0][1]["document_id"] == OWN_DOCUMENT_ID


def test_search_cannot_return_another_users_document():
    database = FakeSearchDatabase()
    database.rpc_rows = [
        {
            "user_id": OTHER_USER_ID,
            "document_id": OTHER_DOCUMENT_ID,
            "content": "Private content",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.99,
        }
    ]

    with make_client(database) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 200
    assert response.json()["results"] == []


def test_no_matching_documents_returns_empty_results():
    database = FakeSearchDatabase()
    with make_client(database) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 200
    assert response.json() == {"query": "What are my skills?", "results": []}


@pytest.mark.parametrize(
    "body",
    [
        request_body(query="  "),
        request_body(document_id="not-a-uuid"),
        request_body(match_count=0),
        request_body(match_threshold=1.1),
    ],
)
def test_invalid_search_inputs_return_validation_error(body):
    with make_client(FakeSearchDatabase()) as client:
        response = client.post("/api/v1/documents/search", json=body)

    assert response.status_code == 422


def test_search_requires_authentication():
    with TestClient(app) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 401


def test_gemini_failure_returns_service_unavailable(monkeypatch):
    class FailedEmbeddingService:
        def __init__(self, **_kwargs):
            raise EmbeddingServiceError("Gemini embedding service is temporarily unavailable.")

    monkeypatch.setattr(api, "GeminiEmbeddingService", FailedEmbeddingService)
    with make_client(FakeSearchDatabase()) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 503
    assert "Gemini" in response.json()["detail"]


def test_supabase_rpc_failure_returns_service_unavailable():
    database = FakeSearchDatabase()
    database.rpc_error = True
    with make_client(database) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 503


def test_document_metadata_failure_returns_service_unavailable():
    database = FakeSearchDatabase()
    database.documents = [{"id": OWN_DOCUMENT_ID, "user_id": USER_ID, "filename": "resume.pdf"}]
    database.rpc_rows = [
        {
            "user_id": USER_ID,
            "document_id": OWN_DOCUMENT_ID,
            "content": "Technical skills.",
            "page_number": 1,
            "chunk_index": 0,
            "similarity": 0.8,
        }
    ]
    database.document_query_error = True
    with make_client(database) as client:
        response = client.post("/api/v1/documents/search", json=request_body())

    assert response.status_code == 503
