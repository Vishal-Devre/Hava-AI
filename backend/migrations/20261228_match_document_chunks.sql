-- Apply manually after 20261228_documents_rag.sql in the Supabase SQL Editor.
-- The invoker role and explicit auth.uid() filters preserve per-user isolation.
DO $$
BEGIN
    CREATE TYPE public.document_chunk_match AS (
        content text,
        document_id uuid,
        page_number integer,
        chunk_index integer,
        similarity double precision
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;

GRANT USAGE ON TYPE public.document_chunk_match TO authenticated;

CREATE OR REPLACE FUNCTION public.match_document_chunks(
    query_embedding extensions.vector(768),
    match_threshold double precision,
    match_count integer,
    document_id uuid DEFAULT NULL
)
RETURNS SETOF public.document_chunk_match
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
    SELECT ROW(
        chunk.content,
        chunk.document_id,
        chunk.page_number,
        chunk.chunk_index,
        1 - (chunk.embedding OPERATOR(extensions.<=>) query_embedding)
    )::public.document_chunk_match
    FROM public.document_chunks AS chunk
    INNER JOIN public.documents AS doc
        ON doc.id = chunk.document_id
        AND doc.user_id = auth.uid()
        AND doc.processing_status = 'completed'
    WHERE chunk.user_id = auth.uid()
        AND (
            document_id IS NULL
            OR chunk.document_id = document_id
        )
        AND 1 - (chunk.embedding OPERATOR(extensions.<=>) query_embedding)
            >= match_threshold
    ORDER BY chunk.embedding OPERATOR(extensions.<=>) query_embedding
    LIMIT LEAST(GREATEST(match_count, 0), 100);
$function$;

REVOKE ALL ON FUNCTION public.match_document_chunks(
    extensions.vector,
    double precision,
    integer,
    uuid
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_document_chunks(
    extensions.vector,
    double precision,
    integer,
    uuid
) TO authenticated;
