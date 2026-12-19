-- Writing-style memory is a Max (and school / Enterprise) feature.

CREATE OR REPLACE FUNCTION public.can_use_writing_style_memory()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND (
        p.organization_id IS NOT NULL
        OR p.subscription_tier IN ('max', 'enterprise')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_use_writing_style_memory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_use_writing_style_memory() TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_use_writing_style_memory() TO service_role;

DROP POLICY IF EXISTS style_samples_crud_own ON public.writing_style_samples;

CREATE POLICY style_samples_select_own ON public.writing_style_samples
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY style_samples_delete_own ON public.writing_style_samples
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY style_samples_insert_paid ON public.writing_style_samples
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.can_use_writing_style_memory());

CREATE POLICY style_samples_update_paid ON public.writing_style_samples
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.can_use_writing_style_memory())
  WITH CHECK (user_id = auth.uid() AND public.can_use_writing_style_memory());
