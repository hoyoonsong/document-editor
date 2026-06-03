-- Keep inserting flagged events when report UI is hidden; block SELECT (report page / API reads).

CREATE OR REPLACE FUNCTION public.user_can_view_ai_report()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT COALESCE(
    (
      SELECT ufp.ai_report_visible
      FROM public.user_feature_permissions ufp
      WHERE ufp.user_id = auth.uid()
    ),
    true
  );
$$;

REVOKE ALL ON FUNCTION public.user_can_view_ai_report() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_can_view_ai_report() TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_can_view_ai_report() TO service_role;

DROP POLICY IF EXISTS document_flagged_select ON public.document_flagged_events;

CREATE POLICY document_flagged_select ON public.document_flagged_events
  FOR SELECT TO authenticated
  USING (
    public.document_can_read(document_id)
    AND public.user_can_view_ai_report()
  );
