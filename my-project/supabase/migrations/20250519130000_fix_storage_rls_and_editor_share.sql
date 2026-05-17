-- Fix storage RLS: foldername() does not include the filename segment.
-- Path layout: {owner_id}/{document_id}.docx
-- Also let editors (not only owners) manage sharing via RPCs.

-- ---------------------------------------------------------------------------
-- Storage policies (use split_part on full object name)
-- ---------------------------------------------------------------------------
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
        AND split_part(name, '/', 2) = d.id::text || '.docx'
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
        AND split_part(name, '/', 2) = d.id::text || '.docx'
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
        AND split_part(name, '/', 2) = d.id::text || '.docx'
        AND public.document_can_edit(d.id)
    )
  )
  WITH CHECK (
    bucket_id = 'documents'
    AND EXISTS (
      SELECT 1
      FROM public.documents d
      WHERE split_part(name, '/', 1) = d.owner_id::text
        AND split_part(name, '/', 2) = d.id::text || '.docx'
        AND public.document_can_edit(d.id)
    )
  );

CREATE POLICY storage_documents_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'documents'
    AND public.document_is_owner(
      replace(split_part(name, '/', 2), '.docx', '')::uuid
    )
  );

-- ---------------------------------------------------------------------------
-- Sharing RPCs: owners and editors may invite / manage (not viewers)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invite_document_member(
  p_document_id uuid,
  p_email text,
  p_role text DEFAULT 'editor'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target uuid;
  v_member_id uuid;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF p_role NOT IN ('viewer', 'commenter', 'editor') THEN
    RAISE EXCEPTION 'invalid role';
  END IF;

  v_target := public.lookup_profile_id_by_email(p_email);
  IF v_target IS NULL THEN
    RAISE EXCEPTION 'user not found';
  END IF;

  IF v_target = auth.uid() THEN
    RAISE EXCEPTION 'cannot invite yourself';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.documents d
    WHERE d.id = p_document_id AND d.owner_id = v_target
  ) THEN
    RAISE EXCEPTION 'user is already the owner';
  END IF;

  INSERT INTO public.document_members (document_id, user_id, role, invited_by)
  VALUES (p_document_id, v_target, p_role, auth.uid())
  ON CONFLICT (document_id, user_id) DO UPDATE
  SET role = EXCLUDED.role,
      invited_by = EXCLUDED.invited_by
  RETURNING id INTO v_member_id;

  RETURN v_member_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_document_member(
  p_document_id uuid,
  p_member_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.documents d
    WHERE d.id = p_document_id AND d.owner_id = p_member_user_id
  ) THEN
    RAISE EXCEPTION 'cannot remove the owner';
  END IF;

  DELETE FROM public.document_members
  WHERE document_id = p_document_id
    AND user_id = p_member_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_document_sharing(
  p_document_id uuid,
  p_link_access text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
BEGIN
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF p_link_access NOT IN ('restricted', 'link_view', 'link_edit') THEN
    RAISE EXCEPTION 'invalid link access';
  END IF;

  UPDATE public.documents
  SET link_access = p_link_access
  WHERE id = p_document_id
  RETURNING share_code INTO v_code;

  IF v_code IS NULL THEN
    UPDATE public.documents
    SET share_code = replace(gen_random_uuid()::text, '-', '')
    WHERE id = p_document_id
    RETURNING share_code INTO v_code;
  END IF;

  RETURN jsonb_build_object(
    'link_access', p_link_access,
    'share_code', v_code
  );
END;
$$;
