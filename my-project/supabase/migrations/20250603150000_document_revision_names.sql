-- Named versions (Google Docs: File → Version history → Name current version).

ALTER TABLE public.document_revisions
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS is_named boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.name_document_revision(
  p_document_id uuid,
  p_revision bigint,
  p_display_name text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF coalesce(trim(p_display_name), '') = '' THEN
    RAISE EXCEPTION 'display name required';
  END IF;

  UPDATE public.document_revisions
  SET
    display_name = left(trim(p_display_name), 120),
    is_named = true
  WHERE document_id = p_document_id
    AND revision = p_revision
    AND kind = 'checkpoint';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'revision not found';
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.list_document_revision_checkpoints(uuid, int);

CREATE OR REPLACE FUNCTION public.list_document_revision_checkpoints(
  p_document_id uuid,
  p_limit int DEFAULT 80,
  p_named_only boolean DEFAULT false
)
RETURNS TABLE (
  revision bigint,
  body_hash text,
  preview_text text,
  storage_path text,
  byte_size int,
  display_name text,
  is_named boolean,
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
    r.display_name,
    r.is_named,
    r.created_at
  FROM public.document_revisions r
  WHERE r.document_id = p_document_id
    AND r.kind = 'checkpoint'
    AND public.document_can_edit(p_document_id)
    AND (NOT p_named_only OR r.is_named)
  ORDER BY r.revision DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 80), 200));
$$;

REVOKE ALL ON FUNCTION public.name_document_revision(uuid, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.name_document_revision(uuid, bigint, text) TO authenticated;

REVOKE ALL ON FUNCTION public.list_document_revision_checkpoints(uuid, int, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_document_revision_checkpoints(uuid, int, boolean) TO authenticated;

-- Align server default with Google Docs–style ~1 minute active editing interval.
CREATE OR REPLACE FUNCTION public.record_document_revision_checkpoint(
  p_document_id uuid,
  p_body_hash text,
  p_preview_text text DEFAULT NULL,
  p_storage_path text DEFAULT NULL,
  p_byte_size int DEFAULT 0,
  p_max_checkpoints int DEFAULT 120,
  p_min_interval_seconds int DEFAULT 60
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
  v_last_hash text;
  v_last_rev bigint;
  v_last_at timestamptz;
  v_min int;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  v_min := GREATEST(COALESCE(p_min_interval_seconds, 60), 45);

  SELECT revision_head, revision_checkpoint
  INTO v_head, v_cp
  FROM public.documents
  WHERE id = p_document_id
  FOR UPDATE;

  IF v_head IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  SELECT r.body_hash, r.revision, r.created_at
  INTO v_last_hash, v_last_rev, v_last_at
  FROM public.document_revisions r
  WHERE r.document_id = p_document_id AND r.kind = 'checkpoint'
  ORDER BY r.revision DESC
  LIMIT 1;

  IF v_last_hash IS NOT NULL AND v_last_hash = p_body_hash THEN
    RETURN v_last_rev;
  END IF;

  IF v_last_at IS NOT NULL
    AND EXTRACT(EPOCH FROM (now() - v_last_at)) < v_min THEN
    RETURN COALESCE(v_last_rev, v_cp);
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
    left(coalesce(p_preview_text, ''), 160),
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
