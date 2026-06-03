-- Version history files live at {owner_id}/{document_id}/rev/{revision}.json
-- (previous storage RLS only allowed {owner_id}/{document_id}.docx).
-- Also store checkpoint_body in Postgres so preview works even if Storage fails.

ALTER TABLE public.document_revisions
  ADD COLUMN IF NOT EXISTS checkpoint_body jsonb;

CREATE OR REPLACE FUNCTION public.storage_path_document_id(p_object_name text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN split_part(p_object_name, '/', 3) = 'rev' THEN
      NULLIF(split_part(p_object_name, '/', 2), '')::uuid
    WHEN split_part(p_object_name, '/', 2) LIKE '%.docx' THEN
      NULLIF(replace(split_part(p_object_name, '/', 2), '.docx', ''), '')::uuid
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.storage_path_document_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.storage_path_document_id(text) TO authenticated;

DROP POLICY IF EXISTS storage_documents_select ON storage.objects;
DROP POLICY IF EXISTS storage_documents_insert ON storage.objects;
DROP POLICY IF EXISTS storage_documents_update ON storage.objects;
DROP POLICY IF EXISTS storage_documents_delete ON storage.objects;

CREATE POLICY storage_documents_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'documents'
    AND EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE split_part(name, '/', 1) = d.owner_id::text
        AND public.storage_path_document_id(name) = d.id
        AND public.document_can_read(d.id)
    )
  );

CREATE POLICY storage_documents_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'documents'
    AND EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE split_part(name, '/', 1) = d.owner_id::text
        AND public.storage_path_document_id(name) = d.id
        AND public.document_can_edit(d.id)
    )
  );

CREATE POLICY storage_documents_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'documents'
    AND EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE split_part(name, '/', 1) = d.owner_id::text
        AND public.storage_path_document_id(name) = d.id
        AND public.document_can_edit(d.id)
    )
  )
  WITH CHECK (
    bucket_id = 'documents'
    AND EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE split_part(name, '/', 1) = d.owner_id::text
        AND public.storage_path_document_id(name) = d.id
        AND public.document_can_edit(d.id)
    )
  );

CREATE POLICY storage_documents_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'documents'
    AND public.document_is_owner(public.storage_path_document_id(name))
  );

CREATE OR REPLACE FUNCTION public.record_document_revision_checkpoint(
  p_document_id uuid,
  p_body_hash text,
  p_preview_text text DEFAULT NULL,
  p_storage_path text DEFAULT NULL,
  p_byte_size int DEFAULT 0,
  p_max_checkpoints int DEFAULT 120,
  p_min_interval_seconds int DEFAULT 60,
  p_checkpoint_body jsonb DEFAULT NULL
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
  v_body jsonb;
  lim int := 2500000;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  v_min := GREATEST(COALESCE(p_min_interval_seconds, 60), 45);

  IF p_checkpoint_body IS NOT NULL THEN
    IF octet_length(coalesce(p_checkpoint_body::text, '')) > lim THEN
      v_body := jsonb_build_object(
        '_truncated', true,
        '_maxBytes', lim,
        '_receivedBytes', octet_length(p_checkpoint_body::text)
      );
    ELSE
      v_body := p_checkpoint_body;
    END IF;
  END IF;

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
    checkpoint_body,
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
    v_body,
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

CREATE OR REPLACE FUNCTION public.get_document_revision_checkpoint_body(
  p_document_id uuid,
  p_revision bigint
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT r.checkpoint_body
  FROM public.document_revisions r
  WHERE r.document_id = p_document_id
    AND r.revision = p_revision
    AND r.kind = 'checkpoint'
    AND public.document_can_edit(p_document_id);
$$;

REVOKE ALL ON FUNCTION public.record_document_revision_checkpoint(uuid, text, text, text, int, int, int, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_document_revision_checkpoint(uuid, text, text, text, int, int, int, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.get_document_revision_checkpoint_body(uuid, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_document_revision_checkpoint_body(uuid, bigint) TO authenticated;
