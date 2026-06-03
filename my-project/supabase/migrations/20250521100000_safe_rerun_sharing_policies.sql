-- Safe to re-run in SQL Editor (fixes "policy already exists" when re-running sharing migration).
-- Does NOT recreate documents_read or storage policies if you only need edit_ops fix.

DROP POLICY IF EXISTS documents_owner_insert ON public.documents;
DROP POLICY IF EXISTS documents_insert ON public.documents;

CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS edit_ops_select ON public.edit_operations;
DROP POLICY IF EXISTS edit_ops_insert ON public.edit_operations;
DROP POLICY IF EXISTS document_flagged_select ON public.document_flagged_events;
DROP POLICY IF EXISTS document_flagged_insert ON public.document_flagged_events;

CREATE POLICY edit_ops_select ON public.edit_operations
  FOR SELECT TO authenticated
  USING (public.document_can_read(document_id));

CREATE POLICY edit_ops_insert ON public.edit_operations
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.document_can_edit(document_id)
  );

CREATE POLICY document_flagged_select ON public.document_flagged_events
  FOR SELECT TO authenticated
  USING (public.document_can_read(document_id));

CREATE POLICY document_flagged_insert ON public.document_flagged_events
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.document_can_edit(document_id)
  );
