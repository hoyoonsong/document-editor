-- Bump this only when Storage checkpoint succeeds (not on title-only edits) so
-- clients can subscribe to postgres_changes and reload the .docx in near real time.
ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS storage_revision bigint NOT NULL DEFAULT 0;

-- Broadcast row updates to Realtime subscribers (collaboration / multi-tab).
DO $real$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.documents;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$real$;

-- One aggregate row per document instead of one row per edit_operation.
CREATE TABLE public.document_edit_aggregate (
  document_id uuid PRIMARY KEY REFERENCES public.documents(id) ON DELETE CASCADE,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX document_edit_aggregate_updated_idx
  ON public.document_edit_aggregate (updated_at DESC);

ALTER TABLE public.document_edit_aggregate ENABLE ROW LEVEL SECURITY;

CREATE POLICY document_edit_agg_select ON public.document_edit_aggregate
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_edit_aggregate.document_id AND d.owner_id = auth.uid()
    )
  );

CREATE POLICY document_edit_agg_insert ON public.document_edit_aggregate
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_edit_aggregate.document_id AND d.owner_id = auth.uid()
    )
  );

CREATE POLICY document_edit_agg_update ON public.document_edit_aggregate
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_edit_aggregate.document_id AND d.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_edit_aggregate.document_id AND d.owner_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.append_document_edit_entries(
  p_document_id uuid,
  p_entries jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.documents d
    WHERE d.id = p_document_id AND d.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_entries IS NULL OR jsonb_typeof(p_entries) != 'array' THEN
    RAISE EXCEPTION 'p_entries must be a JSON array';
  END IF;

  INSERT INTO public.document_edit_aggregate (document_id, entries, updated_at)
  VALUES (p_document_id, p_entries, now())
  ON CONFLICT (document_id) DO UPDATE SET
    entries = document_edit_aggregate.entries || EXCLUDED.entries,
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_document_storage(p_document_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE v bigint;
BEGIN
  UPDATE public.documents
  SET
    storage_revision = storage_revision + 1,
    updated_at = now()
  WHERE id = p_document_id AND owner_id = auth.uid()
  RETURNING storage_revision INTO v;

  IF v IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.append_document_edit_entries(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_document_edit_entries(uuid, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.touch_document_storage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.touch_document_storage(uuid) TO authenticated;
