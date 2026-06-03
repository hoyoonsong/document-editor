-- Owners may open their own soft-deleted documents (read-only preview in the app).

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
        (
          d.deleted_at IS NULL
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
        )
        OR (
          d.deleted_at IS NOT NULL
          AND d.owner_id = auth.uid()
        )
      )
  );
$$;
