-- Version history: avoid duplicate checkpoints (same content / too frequent).

CREATE OR REPLACE FUNCTION public.record_document_revision_checkpoint(
  p_document_id uuid,
  p_body_hash text,
  p_preview_text text DEFAULT NULL,
  p_storage_path text DEFAULT NULL,
  p_byte_size int DEFAULT 0,
  p_max_checkpoints int DEFAULT 120,
  p_min_interval_seconds int DEFAULT 600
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

  v_min := GREATEST(COALESCE(p_min_interval_seconds, 600), 60);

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
