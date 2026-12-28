-- Apply manually after the document-ingestion migration.
-- These join tables preserve conversation context and per-message references
-- without changing existing conversations, messages, or stored documents.
CREATE TABLE IF NOT EXISTS public.conversation_documents (
    conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, document_id)
);

DO $migration$
DECLARE
    message_id_type text;
BEGIN
    SELECT format_type(attribute.atttypid, attribute.atttypmod)
    INTO message_id_type
    FROM pg_attribute AS attribute
    WHERE attribute.attrelid = 'public.messages'::regclass
        AND attribute.attname = 'id'
        AND NOT attribute.attisdropped;

    IF message_id_type IS NULL THEN
        RAISE EXCEPTION 'public.messages.id was not found; cannot create message document associations';
    END IF;

    EXECUTE format(
        'CREATE TABLE IF NOT EXISTS public.message_documents (
            message_id %s NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
            document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
            user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (message_id, document_id)
        )',
        message_id_type
    );
END
$migration$;

CREATE INDEX IF NOT EXISTS conversation_documents_user_conversation_idx
    ON public.conversation_documents (user_id, conversation_id);
CREATE INDEX IF NOT EXISTS message_documents_user_message_idx
    ON public.message_documents (user_id, message_id);
CREATE INDEX IF NOT EXISTS message_documents_document_id_idx
    ON public.message_documents (document_id);

ALTER TABLE public.conversation_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_documents ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.conversation_documents TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.message_documents TO authenticated;

CREATE POLICY conversation_documents_select_own ON public.conversation_documents
    FOR SELECT TO authenticated USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.conversations AS conversation
            WHERE conversation.id = conversation_id
                AND conversation.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.documents AS document
            WHERE document.id = document_id AND document.user_id = auth.uid()
        )
    );
CREATE POLICY conversation_documents_insert_own ON public.conversation_documents
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.conversations AS conversation
            WHERE conversation.id = conversation_id
                AND conversation.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.documents AS document
            WHERE document.id = document_id
                AND document.user_id = auth.uid()
                AND document.processing_status = 'completed'
        )
    );
CREATE POLICY conversation_documents_delete_own ON public.conversation_documents
    FOR DELETE TO authenticated USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.conversations AS conversation
            WHERE conversation.id = conversation_id
                AND conversation.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.documents AS document
            WHERE document.id = document_id AND document.user_id = auth.uid()
        )
    );

CREATE POLICY message_documents_select_own ON public.message_documents
    FOR SELECT TO authenticated USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.messages AS message
            INNER JOIN public.conversations AS conversation
                ON conversation.id = message.conversation_id
            WHERE message.id = message_id
                AND conversation.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.documents AS document
            WHERE document.id = document_id AND document.user_id = auth.uid()
        )
    );
CREATE POLICY message_documents_insert_own ON public.message_documents
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.messages AS message
            INNER JOIN public.conversations AS conversation
                ON conversation.id = message.conversation_id
            INNER JOIN public.conversation_documents AS attached
                ON attached.conversation_id = conversation.id
                AND attached.document_id = document_id
                AND attached.user_id = auth.uid()
            WHERE message.id = message_id
                AND conversation.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.documents AS document
            WHERE document.id = document_id
                AND document.user_id = auth.uid()
                AND document.processing_status = 'completed'
        )
    );
CREATE POLICY message_documents_delete_own ON public.message_documents
    FOR DELETE TO authenticated USING (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.messages AS message
            INNER JOIN public.conversations AS conversation
                ON conversation.id = message.conversation_id
            WHERE message.id = message_id
                AND conversation.user_id = auth.uid()
        )
    );
