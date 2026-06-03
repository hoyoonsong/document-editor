-- Point-in-time document body snapshots (Google Docs–style version history).
-- Written on successful storage checkpoints; pruned to the latest 40 per document.

CREATE TABLE public.document_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
  storage_revision bigint NOT NULL,
  text_sync_revision bigint,
  title text,
  body_json jsonb,
  created_by uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX document_snapshots_doc_time_idx
  ON public.document_snapshots (document_id, created_at DESC);

ALTER TABLE public.document_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY document_snapshots_select ON public.document_snapshots
  FOR SELECT TO authenticated
  USING (public.document_can_edit(document_id));

CREATE POLICY document_snapshots_insert ON public.document_snapshots
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.document_can_edit(document_id)
  );

CREATE OR REPLACE FUNCTION public.record_document_snapshot(
  p_document_id uuid,
  p_storage_revision bigint,
  p_text_sync_revision bigint DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_body jsonb DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  lim int := 2500000;
  v_body jsonb;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF p_body IS NOT NULL AND octet_length(coalesce(p_body::text, '')) > lim THEN
    v_body := jsonb_build_object(
      '_truncated', true,
      '_maxBytes', lim,
      '_receivedBytes', octet_length(p_body::text)
    );
  ELSE
    v_body := p_body;
  END IF;

  INSERT INTO public.document_snapshots (
    document_id,
    storage_revision,
    text_sync_revision,
    title,
    body_json,
    created_by
  )
  VALUES (
    p_document_id,
    p_storage_revision,
    p_text_sync_revision,
    p_title,
    v_body,
    auth.uid()
  )
  RETURNING id INTO v_id;

  DELETE FROM public.document_snapshots s
  WHERE s.document_id = p_document_id
    AND s.id NOT IN (
      SELECT id
      FROM public.document_snapshots
      WHERE document_id = p_document_id
      ORDER BY created_at DESC
      LIMIT 40
    );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_document_snapshot(uuid, bigint, bigint, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_document_snapshot(uuid, bigint, bigint, text, jsonb) TO authenticated;
