from types import SimpleNamespace

import pytest
from google.genai import errors

from services.embeddings import (
    EMBEDDING_DIMENSIONS,
    EmbeddingServiceError,
    GeminiEmbeddingService,
)


class FakeModels:
    def __init__(self, vector_size=EMBEDDING_DIMENSIONS, error=None):
        self.vector_size = vector_size
        self.error = error
        self.calls = []

    def embed_content(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        contents = kwargs["contents"]
        return SimpleNamespace(
            embeddings=[
                SimpleNamespace(values=[0.25] * self.vector_size) for _ in contents
            ]
        )


class FakeGenAIClient:
    def __init__(self, models):
        self.models = models


def test_document_embedding_uses_model_retrieval_task_and_768_dimensions():
    models = FakeModels()
    service = GeminiEmbeddingService(
        model="gemini-embedding-001",
        client=FakeGenAIClient(models),
    )

    vectors = service.embed_documents(["first", "second"])

    assert len(vectors) == 2
    assert all(len(vector) == EMBEDDING_DIMENSIONS for vector in vectors)
    assert models.calls[0]["model"] == "gemini-embedding-001"
    assert models.calls[0]["config"].task_type == "RETRIEVAL_DOCUMENT"
    assert models.calls[0]["config"].output_dimensionality == 768


def test_large_document_batches_embeddings_to_sdk_limit():
    models = FakeModels()
    service = GeminiEmbeddingService(client=FakeGenAIClient(models))

    assert len(service.embed_documents(["chunk"] * 101)) == 101
    assert [len(call["contents"]) for call in models.calls] == [100, 1]


def test_query_embedding_uses_same_model_and_query_task():
    models = FakeModels()
    service = GeminiEmbeddingService(
        model="gemini-embedding-001",
        client=FakeGenAIClient(models),
    )

    vector = service.embed_query("Where is the policy?")

    assert len(vector) == 768
    assert models.calls[0]["config"].task_type == "RETRIEVAL_QUERY"
    assert models.calls[0]["model"] == "gemini-embedding-001"


def test_embedding_dimension_is_validated():
    service = GeminiEmbeddingService(client=FakeGenAIClient(FakeModels(vector_size=767)))

    with pytest.raises(EmbeddingServiceError, match="invalid dimension"):
        service.embed_documents(["wrong dimensions"])


def test_rate_limit_is_reported_as_retryable_without_provider_details():
    service = GeminiEmbeddingService(
        client=FakeGenAIClient(FakeModels(error=errors.ClientError(429, {})))
    )

    with pytest.raises(EmbeddingServiceError, match="rate limit") as error:
        service.embed_documents(["limited"])

    assert error.value.retryable
