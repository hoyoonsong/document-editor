-- One authoritative moment: after Storage upload, bump storage_revision and optionally
-- refresh doc_body_json + text_sync_revision in the same UPDATE (no drifting JSON vs .docx).

DROP FUNCTION IF EXISTS public.touch_document_storage(uuid);

CREATE OR REPLACE FUNCTION public.touch_document_storage(
  p_document_id uuid,
  p_body jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_storage bigint;
  v_text bigint;
  v_body jsonb;
  lim int := 2500000;
BEGIN
  IF p_body IS NOT NULL THEN
    IF octet_length(coalesce(p_body::text, '')) > lim THEN
      v_body := jsonb_build_object(
        '_truncated', true,
        '_maxBytes', lim,
        '_receivedBytes', octet_length(p_body::text)
      );
    ELSE
      v_body := coalesce(p_body, '{}'::jsonb);
    END IF;
  END IF;

  UPDATE public.documents
  SET
    storage_revision = storage_revision + 1,
    updated_at = now(),
    doc_body_json = CASE
      WHEN p_body IS NOT NULL THEN coalesce(v_body, doc_body_json)
      ELSE doc_body_json
    END,
    text_sync_revision = CASE
      WHEN p_body IS NOT NULL THEN text_sync_revision + 1
      ELSE text_sync_revision
    END
  WHERE id = p_document_id AND owner_id = auth.uid()
  RETURNING storage_revision, text_sync_revision INTO v_storage, v_text;

  IF v_storage IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN jsonb_build_object(
    'storage_revision', v_storage,
    'text_sync_revision', v_text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.touch_document_storage(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.touch_document_storage(uuid, jsonb) TO authenticated;
