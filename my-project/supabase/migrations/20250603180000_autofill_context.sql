-- Autofill: writing samples (manual + document), task prompts, daily quota RPC

-- ---------------------------------------------------------------------------
-- writing_style_samples — manual + document sources (Drive remains optional)
-- ---------------------------------------------------------------------------
ALTER TABLE public.writing_style_samples
  DROP CONSTRAINT IF EXISTS writing_style_samples_source_check;

ALTER TABLE public.writing_style_samples
  ADD CONSTRAINT writing_style_samples_source_check
    CHECK (source IN ('google_drive', 'manual', 'document'));

ALTER TABLE public.writing_style_samples
  ALTER COLUMN drive_file_id DROP NOT NULL;

ALTER TABLE public.writing_style_samples
  ADD COLUMN IF NOT EXISTS document_id uuid REFERENCES public.documents (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS writing_style_samples_document_id_idx
  ON public.writing_style_samples (document_id)
  WHERE document_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Task prompts
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS default_autofill_prompt text;

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS autofill_context_prompt text;

-- ---------------------------------------------------------------------------
-- Daily autofill quota (tier-based)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.autofill_daily_limit(p_tier text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_tier, 'free')
    WHEN 'premium' THEN 3000
    WHEN 'enterprise' THEN 15000
    ELSE 150
  END;
$$;

CREATE OR REPLACE FUNCTION public.check_autofill_quota(p_user_id uuid)
RETURNS TABLE (
  allowed boolean,
  used_today int,
  daily_limit int,
  remaining int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tier text;
  v_limit int;
  v_used int;
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid()
     AND NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT subscription_tier INTO v_tier
  FROM public.profiles
  WHERE id = p_user_id;

  v_limit := public.autofill_daily_limit(v_tier);

  SELECT count(*)::int INTO v_used
  FROM public.ai_usage_events
  WHERE user_id = p_user_id
    AND feature = 'autofill'
    AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC');

  allowed := v_used < v_limit;
  used_today := v_used;
  daily_limit := v_limit;
  remaining := greatest(0, v_limit - v_used);
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.autofill_daily_limit(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.autofill_daily_limit(text) TO authenticated;

REVOKE ALL ON FUNCTION public.check_autofill_quota(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_autofill_quota(uuid) TO authenticated;
