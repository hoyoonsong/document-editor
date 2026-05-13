-- Structured document body for reports / AI (lists, numbering, runs) + keep plaintext optional for legacy rows.

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS doc_body_json jsonb;

-- Backfill minimal JSON from legacy plaintext so reports keep some text until next editor sync.
UPDATE public.documents
SET doc_body_json = jsonb_build_object(
  'v', 1,
  'plainFallback', to_jsonb(doc_plaintext),
  'content', '[]'::jsonb
)
WHERE doc_body_json IS NULL
  AND doc_plaintext IS NOT NULL
  AND length(trim(doc_plaintext)) > 0;

CREATE OR REPLACE FUNCTION public.sync_document_body_json(
  p_document_id uuid,
  p_body jsonb
) RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v bigint;
  v_body jsonb;
  lim int := 2500000;
BEGIN
  IF octet_length(coalesce(p_body::text, '')) > lim THEN
    v_body := jsonb_build_object(
      '_truncated', true,
      '_maxBytes', lim,
      '_receivedBytes', octet_length(p_body::text)
    );
  ELSE
    v_body := coalesce(p_body, '{}'::jsonb);
  END IF;

  UPDATE public.documents
  SET
    doc_body_json = v_body,
    text_sync_revision = text_sync_revision + 1
  WHERE id = p_document_id AND owner_id = auth.uid()
  RETURNING text_sync_revision INTO v;

  IF v IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_document_body_json(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_document_body_json(uuid, jsonb) TO authenticated;
