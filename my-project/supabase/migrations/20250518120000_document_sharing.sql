-- Document sharing: members, link access, RLS, storage, and sync RPCs for collaborators.

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS link_access text NOT NULL DEFAULT 'restricted';

ALTER TABLE public.documents
  DROP CONSTRAINT IF EXISTS documents_link_access_check;

ALTER TABLE public.documents
  ADD CONSTRAINT documents_link_access_check
  CHECK (link_access IN ('restricted', 'link_view', 'link_edit'));

UPDATE public.documents
SET share_code = replace(gen_random_uuid()::text, '-', '')
WHERE share_code IS NULL;

CREATE TABLE IF NOT EXISTS public.document_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('viewer', 'commenter', 'editor')),
  invited_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, user_id)
);

CREATE INDEX IF NOT EXISTS document_members_document_id_idx
  ON public.document_members (document_id);

CREATE INDEX IF NOT EXISTS document_members_user_id_idx
  ON public.document_members (user_id);

-- ---------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER — central policy for RLS + RPCs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.document_can_read(p_document_id uuid)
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
        OR d.link_access IN ('link_view', 'link_edit')
        OR EXISTS (
          SELECT 1
          FROM public.document_members m
          WHERE m.document_id = d.id
            AND m.user_id = auth.uid()
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.document_can_edit(p_document_id uuid)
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
            AND m.role = 'editor'
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.document_is_owner(p_document_id uuid)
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
      AND d.owner_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.lookup_profile_id_by_email(p_email text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id
  FROM public.profiles p
  WHERE lower(trim(p.email)) = lower(trim(p_email))
  LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- Sharing RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_document_members(p_document_id uuid)
RETURNS TABLE (
  member_id uuid,
  user_id uuid,
  role text,
  email text,
  full_name text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.document_can_read(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN QUERY
  SELECT
    m.id AS member_id,
    m.user_id,
    m.role,
    p.email,
    p.full_name,
    m.created_at
  FROM public.document_members m
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.document_id = p_document_id
  ORDER BY m.created_at ASC;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.resolve_document_share_code(p_share_code text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT d.id INTO v_id
  FROM public.documents d
  WHERE d.share_code = p_share_code
    AND d.link_access IN ('link_view', 'link_edit')
  LIMIT 1;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Body sync + storage (collaborators with edit access)
-- ---------------------------------------------------------------------------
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
  IF NOT public.document_can_edit(p_document_id) THEN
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
  IF NOT public.document_can_edit(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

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
  WHERE id = p_document_id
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

-- ---------------------------------------------------------------------------
-- RLS: documents
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS documents_owner_select ON public.documents;
DROP POLICY IF EXISTS documents_owner_update ON public.documents;
DROP POLICY IF EXISTS documents_read ON public.documents;
DROP POLICY IF EXISTS documents_update ON public.documents;

CREATE POLICY documents_read ON public.documents
  FOR SELECT TO authenticated
  USING (public.document_can_read(id));

DROP POLICY IF EXISTS documents_owner_insert ON public.documents;
DROP POLICY IF EXISTS documents_insert ON public.documents;

CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY documents_update ON public.documents
  FOR UPDATE TO authenticated
  USING (public.document_can_edit(id))
  WITH CHECK (public.document_can_edit(id));

-- ---------------------------------------------------------------------------
-- RLS: document_members
-- ---------------------------------------------------------------------------
ALTER TABLE public.document_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS document_members_select ON public.document_members;
DROP POLICY IF EXISTS document_members_insert_owner ON public.document_members;
DROP POLICY IF EXISTS document_members_update_owner ON public.document_members;
DROP POLICY IF EXISTS document_members_delete_owner ON public.document_members;

CREATE POLICY document_members_select ON public.document_members
  FOR SELECT TO authenticated
  USING (public.document_can_read(document_id));

CREATE POLICY document_members_insert_owner ON public.document_members
  FOR INSERT TO authenticated
  WITH CHECK (public.document_is_owner(document_id));

CREATE POLICY document_members_update_owner ON public.document_members
  FOR UPDATE TO authenticated
  USING (public.document_is_owner(document_id))
  WITH CHECK (public.document_is_owner(document_id));

CREATE POLICY document_members_delete_owner ON public.document_members
  FOR DELETE TO authenticated
  USING (public.document_is_owner(document_id));

-- ---------------------------------------------------------------------------
-- RLS: flagged events + edit ops (read/write via document access)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS document_flagged_select ON public.document_flagged_events;
DROP POLICY IF EXISTS document_flagged_insert ON public.document_flagged_events;

CREATE POLICY document_flagged_select ON public.document_flagged_events
  FOR SELECT TO authenticated
  USING (public.document_can_read(document_id));

CREATE POLICY document_flagged_insert ON public.document_flagged_events
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.document_can_edit(document_id)
  );

DROP POLICY IF EXISTS edit_ops_select_owner ON public.edit_operations;
DROP POLICY IF EXISTS edit_ops_insert_owner ON public.edit_operations;
DROP POLICY IF EXISTS edit_ops_select ON public.edit_operations;
DROP POLICY IF EXISTS edit_ops_insert ON public.edit_operations;

CREATE POLICY edit_ops_select ON public.edit_operations
  FOR SELECT TO authenticated
  USING (public.document_can_read(document_id));

CREATE POLICY edit_ops_insert ON public.edit_operations
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.document_can_edit(document_id)
  );

-- ---------------------------------------------------------------------------
-- Storage: collaborators use owner folder `{owner_id}/{document_id}.docx`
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
-- Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.document_can_read(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.document_can_edit(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.document_is_owner(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lookup_profile_id_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_document_members(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invite_document_member(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remove_document_member(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_document_sharing(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_document_share_code(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.document_can_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.document_can_edit(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.document_is_owner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_profile_id_by_email(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_document_members(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.invite_document_member(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_document_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_document_sharing(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_document_share_code(text) TO authenticated;
