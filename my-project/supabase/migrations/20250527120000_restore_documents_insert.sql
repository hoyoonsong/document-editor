-- The sharing migration replaced owner SELECT/UPDATE policies but never defined INSERT.
-- Without an INSERT policy, "New blank document" fails with RLS on public.documents.

DROP POLICY IF EXISTS documents_owner_insert ON public.documents;
DROP POLICY IF EXISTS documents_insert ON public.documents;

CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());
