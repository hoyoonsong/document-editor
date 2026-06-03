-- Soft-delete documents for 30 days before hard purge.

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS documents_owner_active_idx
  ON public.documents (owner_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS documents_owner_trash_idx
  ON public.documents (owner_id, deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- Hide trashed documents from normal read/edit paths.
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
      AND d.deleted_at IS NULL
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
      AND d.deleted_at IS NULL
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

-- Owners can list trashed documents in the dashboard trash UI.
DROP POLICY IF EXISTS documents_trash_select ON public.documents;
CREATE POLICY documents_trash_select ON public.documents
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    AND deleted_at IS NOT NULL
    AND deleted_at > now() - interval '30 days'
  );

CREATE OR REPLACE FUNCTION public.soft_delete_document(p_document_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  UPDATE public.documents
  SET deleted_at = now(), updated_at = now()
  WHERE id = p_document_id
    AND owner_id = auth.uid()
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_document(p_document_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  UPDATE public.documents
  SET deleted_at = NULL, updated_at = now()
  WHERE id = p_document_id
    AND owner_id = auth.uid()
    AND deleted_at IS NOT NULL
    AND deleted_at > now() - interval '30 days';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_expired_deleted_documents()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n int;
BEGIN
  WITH doomed AS (
    SELECT id
    FROM public.documents
    WHERE deleted_at IS NOT NULL
      AND deleted_at <= now() - interval '30 days'
  ),
  removed AS (
    DELETE FROM public.documents d
    USING doomed
    WHERE d.id = doomed.id
    RETURNING d.id
  )
  SELECT count(*)::int INTO n FROM removed;

  RETURN coalesce(n, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.soft_delete_document(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.restore_document(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.purge_expired_deleted_documents() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.soft_delete_document(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restore_document(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_deleted_documents() TO service_role;
