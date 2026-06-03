-- Google Docs–style revision log: periodic checkpoints + incremental block patches.
-- Checkpoints store full body in Storage; deltas stay small in Postgres.

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS revision_head bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS revision_checkpoint bigint NOT NULL DEFAULT 0;

CREATE TABLE public.document_revisions (
  document_id uuid NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
  revision bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('checkpoint', 'delta')),
  parent_revision bigint NOT NULL DEFAULT 0,
  patch_json jsonb,
  body_hash text,
  preview_text text,
  storage_path text,
  byte_size int NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision)
);

CREATE INDEX document_revisions_doc_kind_time_idx
  ON public.document_revisions (document_id, kind, created_at DESC);

CREATE INDEX document_revisions_doc_parent_idx
  ON public.document_revisions (document_id, parent_revision);

ALTER TABLE public.document_revisions ENABLE ROW LEVEL SECURITY;

CREATE POLICY document_revisions_select ON public.document_revisions
  FOR SELECT TO authenticated
  USING (public.document_can_edit(document_id));

CREATE POLICY document_revisions_insert ON public.document_revisions
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND public.document_can_edit(document_id)
  );

CREATE OR REPLACE FUNCTION public.append_document_revision_delta(
  p_document_id uuid,
  p_base_revision bigint,
  p_patch jsonb,
  p_body_hash text,
  p_byte_size int DEFAULT 0
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_head bigint;
  v_new bigint;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF p_patch IS NULL OR jsonb_typeof(p_patch) != 'object' THEN
    RAISE EXCEPTION 'p_patch must be a JSON object';
  END IF;

  SELECT revision_head INTO v_head
  FROM public.documents
  WHERE id = p_document_id
  FOR UPDATE;

  IF v_head IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF p_base_revision IS DISTINCT FROM v_head THEN
    RAISE EXCEPTION 'revision conflict: base % head %', p_base_revision, v_head
      USING ERRCODE = '40001';
  END IF;

  v_new := v_head + 1;

  INSERT INTO public.document_revisions (
    document_id,
    revision,
    kind,
    parent_revision,
    patch_json,
    body_hash,
    byte_size,
    created_by
  )
  VALUES (
    p_document_id,
    v_new,
    'delta',
    v_head,
    p_patch,
    p_body_hash,
    GREATEST(COALESCE(p_byte_size, 0), 0),
    auth.uid()
  );

  UPDATE public.documents
  SET revision_head = v_new
  WHERE id = p_document_id;

  RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_document_revision_checkpoint(
  p_document_id uuid,
  p_body_hash text,
  p_preview_text text DEFAULT NULL,
  p_storage_path text DEFAULT NULL,
  p_byte_size int DEFAULT 0,
  p_max_checkpoints int DEFAULT 120
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_head bigint;
  v_cp bigint;
  v_new bigint;
  v_keep bigint;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  SELECT revision_head, revision_checkpoint
  INTO v_head, v_cp
  FROM public.documents
  WHERE id = p_document_id
  FOR UPDATE;

  IF v_head IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  v_new := v_head + 1;

  INSERT INTO public.document_revisions (
    document_id,
    revision,
    kind,
    parent_revision,
    patch_json,
    body_hash,
    preview_text,
    storage_path,
    byte_size,
    created_by
  )
  VALUES (
    p_document_id,
    v_new,
    'checkpoint',
    v_cp,
    NULL,
    p_body_hash,
    left(coalesce(p_preview_text, ''), 500),
    p_storage_path,
    GREATEST(COALESCE(p_byte_size, 0), 0),
    auth.uid()
  );

  UPDATE public.documents
  SET
    revision_head = v_new,
    revision_checkpoint = v_new
  WHERE id = p_document_id;

  DELETE FROM public.document_revisions r
  WHERE r.document_id = p_document_id
    AND r.kind = 'delta'
    AND r.revision <= v_new;

  v_keep := GREATEST(COALESCE(p_max_checkpoints, 120), 10);

  DELETE FROM public.document_revisions r
  WHERE r.document_id = p_document_id
    AND r.kind = 'checkpoint'
    AND r.revision NOT IN (
      SELECT revision
      FROM public.document_revisions
      WHERE document_id = p_document_id AND kind = 'checkpoint'
      ORDER BY revision DESC
      LIMIT v_keep
    );

  RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_document_revision_checkpoints(
  p_document_id uuid,
  p_limit int DEFAULT 80
)
RETURNS TABLE (
  revision bigint,
  body_hash text,
  preview_text text,
  storage_path text,
  byte_size int,
  created_at timestamptz
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    r.revision,
    r.body_hash,
    r.preview_text,
    r.storage_path,
    r.byte_size,
    r.created_at
  FROM public.document_revisions r
  WHERE r.document_id = p_document_id
    AND r.kind = 'checkpoint'
    AND public.document_can_edit(p_document_id)
  ORDER BY r.revision DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 80), 200));
$$;

CREATE OR REPLACE FUNCTION public.list_document_revision_deltas(
  p_document_id uuid,
  p_after_revision bigint,
  p_through_revision bigint
)
RETURNS TABLE (
  revision bigint,
  parent_revision bigint,
  patch_json jsonb,
  body_hash text,
  byte_size int,
  created_at timestamptz
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    r.revision,
    r.parent_revision,
    r.patch_json,
    r.body_hash,
    r.byte_size,
    r.created_at
  FROM public.document_revisions r
  WHERE r.document_id = p_document_id
    AND r.kind = 'delta'
    AND r.revision > p_after_revision
    AND r.revision <= p_through_revision
    AND public.document_can_edit(p_document_id)
  ORDER BY r.revision ASC;
$$;

REVOKE ALL ON FUNCTION public.append_document_revision_delta(uuid, bigint, jsonb, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_document_revision_delta(uuid, bigint, jsonb, text, int) TO authenticated;

REVOKE ALL ON FUNCTION public.record_document_revision_checkpoint(uuid, text, text, text, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_document_revision_checkpoint(uuid, text, text, text, int, int) TO authenticated;

REVOKE ALL ON FUNCTION public.list_document_revision_checkpoints(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_document_revision_checkpoints(uuid, int) TO authenticated;

REVOKE ALL ON FUNCTION public.list_document_revision_deltas(uuid, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_document_revision_deltas(uuid, bigint, bigint) TO authenticated;
