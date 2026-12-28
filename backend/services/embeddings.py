from __future__ import annotations

import os
from typing import Literal

from google import genai
from google.genai import errors, types


EMBEDDING_DIMENSIONS = 768
EmbeddingTask = Literal["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]


class EmbeddingServiceError(RuntimeError):
    def __init__(self, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable


class GeminiEmbeddingService:
    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        client: genai.Client | None = None,
    ) -> None:
        self.model = model or os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
        key = api_key or os.getenv("GEMINI_API_KEY")
        if client is None and not key:
            raise EmbeddingServiceError("Gemini embeddings are not configured.")
        self._client = client or genai.Client(api_key=key)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts, "RETRIEVAL_DOCUMENT")

    def embed_query(self, query: str) -> list[float]:
        vectors = self._embed([query], "RETRIEVAL_QUERY")
        return vectors[0]

    def _embed(self, texts: list[str], task: EmbeddingTask) -> list[list[float]]:
        if not texts:
            return []
        if any(not text.strip() for text in texts):
            raise ValueError("Embedding inputs cannot be empty.")

        vectors: list[list[float]] = []
        for offset in range(0, len(texts), 100):
            batch = texts[offset : offset + 100]
            try:
                response = self._client.models.embed_content(
                    model=self.model,
                    contents=batch,
                    config=types.EmbedContentConfig(
                        task_type=task,
                        output_dimensionality=EMBEDDING_DIMENSIONS,
                    ),
                )
            except errors.ClientError as exc:
                retryable = getattr(exc, "code", None) == 429
                message = (
                    "Gemini embedding rate limit reached. Please try again shortly."
                    if retryable
                    else "Gemini could not generate embeddings. Check the server configuration and try again."
                )
                raise EmbeddingServiceError(message, retryable=retryable) from exc
            except errors.ServerError as exc:
                raise EmbeddingServiceError(
                    "Gemini embedding service is temporarily unavailable.",
                    retryable=True,
                ) from exc
            except Exception as exc:
                raise EmbeddingServiceError(
                    "Gemini could not generate embeddings. Please try again shortly."
                ) from exc

            embeddings = getattr(response, "embeddings", None)
            if not isinstance(embeddings, list) or len(embeddings) != len(batch):
                raise EmbeddingServiceError("Gemini returned an incomplete embedding response.")

            for embedding in embeddings:
                values = getattr(embedding, "values", None)
                if not isinstance(values, list) or len(values) != EMBEDDING_DIMENSIONS:
                    raise EmbeddingServiceError(
                        f"Gemini returned an embedding with an invalid dimension; expected {EMBEDDING_DIMENSIONS}."
                    )
                vectors.append([float(value) for value in values])
        return vectors
