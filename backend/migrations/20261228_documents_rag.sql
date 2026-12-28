-- Apply manually in the Supabase SQL Editor. This migration creates only new objects.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.documents (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    filename text NOT NULL,
    file_size bigint NOT NULL CHECK (file_size >= 0),
    total_pages integer NOT NULL CHECK (total_pages >= 0),
    total_chunks integer NOT NULL DEFAULT 0 CHECK (total_chunks >= 0),
    processing_status text NOT NULL DEFAULT 'processing'
        CHECK (processing_status IN ('processing', 'completed', 'failed')),
    storage_path text NOT NULL,
    content_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT documents_user_content_hash_key UNIQUE (user_id, content_hash)
);

CREATE TABLE IF NOT EXISTS public.document_chunks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    content text NOT NULL,
    embedding extensions.vector(768) NOT NULL,
    page_number integer NOT NULL CHECK (page_number > 0),
    chunk_index integer NOT NULL CHECK (chunk_index >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT document_chunks_document_chunk_index_key UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS documents_user_created_at_idx
    ON public.documents (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS document_chunks_document_id_idx
    ON public.document_chunks (document_id);
CREATE INDEX IF NOT EXISTS document_chunks_user_id_idx
    ON public.document_chunks (user_id);
CREATE INDEX IF NOT EXISTS document_chunks_embedding_hnsw_idx
    ON public.document_chunks USING hnsw (embedding extensions.vector_cosine_ops);

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.documents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_chunks TO authenticated;

CREATE POLICY documents_select_own ON public.documents
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY documents_insert_own ON public.documents
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY documents_update_own ON public.documents
    FOR UPDATE TO authenticated USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
CREATE POLICY documents_delete_own ON public.documents
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE POLICY document_chunks_select_own ON public.document_chunks
    FOR SELECT TO authenticated USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.documents d
            WHERE d.id = document_id AND d.user_id = auth.uid()
        )
    );
CREATE POLICY document_chunks_insert_own ON public.document_chunks
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.documents d
            WHERE d.id = document_id AND d.user_id = auth.uid()
        )
    );
CREATE POLICY document_chunks_delete_own ON public.document_chunks
    FOR DELETE TO authenticated USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.documents d
            WHERE d.id = document_id AND d.user_id = auth.uid()
        )
    );

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('documents', 'documents', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY documents_storage_select_own ON storage.objects
    FOR SELECT TO authenticated USING (
        bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text
    );
CREATE POLICY documents_storage_insert_own ON storage.objects
    FOR INSERT TO authenticated WITH CHECK (
        bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text
    );
CREATE POLICY documents_storage_update_own ON storage.objects
    FOR UPDATE TO authenticated USING (
        bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text
    ) WITH CHECK (
        bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text
    );
CREATE POLICY documents_storage_delete_own ON storage.objects
    FOR DELETE TO authenticated USING (
        bucket_id = 'documents' AND (storage.foldername(name))[1] = auth.uid()::text
    );
