from __future__ import annotations

from supabase import Client

from services.embeddings import EMBEDDING_DIMENSIONS, GeminiEmbeddingService


class SemanticSearchError(RuntimeError):
    """Raised when the document search RPC or its metadata lookup fails."""


def _serialize_embedding(values: list[float]) -> str:
    if len(values) != EMBEDDING_DIMENSIONS:
        raise ValueError(f"Query embedding must have {EMBEDDING_DIMENSIONS} dimensions.")
    return "[" + ",".join(format(value, ".9g") for value in values) + "]"


class SemanticSearchService:
    def __init__(self, embedding_service: GeminiEmbeddingService) -> None:
        self.embedding_service = embedding_service

    def search(
        self,
        db: Client,
        *,
        user_id: str,
        query: str,
        document_id: str | None,
        match_count: int,
        match_threshold: float,
        query_embedding: list[float] | None = None,
    ) -> list[dict]:
        embedding_values = (
            query_embedding
            if query_embedding is not None
            else self.embedding_service.embed_query(query)
        )
        query_vector = _serialize_embedding(embedding_values)
        try:
            rpc_data = (
                db.rpc(
                    "match_document_chunks",
                    {
                        "query_embedding": query_vector,
                        "match_threshold": match_threshold,
                        "match_count": match_count,
                        "document_id": document_id,
                    },
                )
                .execute()
                .data
            )
        except Exception as exc:
            raise SemanticSearchError("Supabase could not search document chunks.") from exc

        rows = rpc_data or []
        if not rows:
            return []

        document_ids = list(dict.fromkeys(str(row["document_id"]) for row in rows))
        try:
            documents = (
                db.table("documents")
                .select("id,filename")
                .in_("id", document_ids)
                .eq("user_id", user_id)
                .execute()
                .data
            )
        except Exception as exc:
            raise SemanticSearchError("Supabase could not load document search results.") from exc

        filenames = {str(item["id"]): item["filename"] for item in documents or []}
        results: list[dict] = []
        for row in rows:
            result_document_id = str(row["document_id"])
            filename = filenames.get(result_document_id)
            if filename is None:
                raise SemanticSearchError(
                    "Search results did not include accessible document metadata."
                )
            results.append(
                {
                    "document_id": result_document_id,
                    "filename": filename,
                    "content": row["content"],
                    "page_number": row["page_number"],
                    "chunk_index": row["chunk_index"],
                    "similarity": float(row["similarity"]),
                }
            )
        return results

    def search_documents(
        self,
        db: Client,
        *,
        user_id: str,
        query: str,
        document_ids: list[str] | None,
        match_count: int,
        match_threshold: float,
    ) -> list[dict]:
        """Search across zero, one, or multiple specific documents while embedding the query once."""
        if not document_ids:
            return self.search(
                db,
                user_id=user_id,
                query=query,
                document_id=None,
                match_count=match_count,
                match_threshold=match_threshold,
            )

        unique_ids = list(dict.fromkeys(document_ids))
        if len(unique_ids) == 1:
            return self.search(
                db,
                user_id=user_id,
                query=query,
                document_id=unique_ids[0],
                match_count=match_count,
                match_threshold=match_threshold,
            )

        query_embedding = self.embedding_service.embed_query(query)
        combined: list[dict] = []
        seen: set[tuple[str, int]] = set()
        for doc_id in unique_ids:
            matches = self.search(
                db,
                user_id=user_id,
                query=query,
                document_id=doc_id,
                match_count=match_count,
                match_threshold=match_threshold,
                query_embedding=query_embedding,
            )
            for item in matches:
                key = (str(item["document_id"]), int(item["chunk_index"]))
                if key not in seen:
                    seen.add(key)
                    combined.append(item)

        combined.sort(key=lambda item: float(item["similarity"]), reverse=True)
        return combined[:match_count]
