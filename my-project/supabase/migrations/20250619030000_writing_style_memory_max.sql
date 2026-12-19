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
