-- Commenters could pass document_can_sync_body in sync_document_body_json but the
-- UPDATE still ran as INVOKER and hit documents_update RLS (editor/owner only).
-- Run as SECURITY DEFINER with the same guard so commenter suggestions persist.

CREATE OR REPLACE FUNCTION public.document_can_sync_body(p_document_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.documents d
    WHERE d.id = p_document_id
      AND (
        d.owner_id = auth.uid()
        OR d.link_access = 'link_edit'
        OR EXISTS (
          SELECT 1
          FROM public.document_members m
          WHERE m.document_id = d.id
            AND m.user_id = auth.uid()
            AND m.role IN ('editor', 'commenter')
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.document_can_sync_body(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.document_can_sync_body(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_document_body_json(
  p_document_id uuid,
  p_body jsonb
) RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v bigint;
  v_body jsonb;
  lim int := 2500000;
BEGIN
  IF NOT public.document_can_sync_body(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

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
  WHERE id = p_document_id
  RETURNING text_sync_revision INTO v;

  IF v IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_document_body_json(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_document_body_json(uuid, jsonb) TO authenticated;
