-- Monthly AI quotas (Cursor-style billing period) + token-weighted agent usage

CREATE OR REPLACE FUNCTION public.autofill_monthly_limit(p_tier text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_tier, 'free')
    WHEN 'premium' THEN 1000
    WHEN 'enterprise' THEN 2000
    ELSE 200
  END;
$$;

CREATE OR REPLACE FUNCTION public.agent_monthly_unit_limit(p_tier text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_tier, 'free')
    WHEN 'premium' THEN 2000
    WHEN 'enterprise' THEN 3000
    ELSE 300
  END;
$$;

-- Agent turns consume multiple units based on approx_tokens (~1 unit per 1500 tokens).
CREATE OR REPLACE FUNCTION public.agent_usage_units(p_approx_tokens int)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT greatest(
    1,
    ceil(coalesce(p_approx_tokens, 2000)::numeric / 1500)::int
  );
$$;

-- Return columns changed from daily → monthly; must drop before recreate.
DROP FUNCTION IF EXISTS public.check_autofill_quota(uuid);
DROP FUNCTION IF EXISTS public.check_agent_quota(uuid);

CREATE FUNCTION public.check_autofill_quota(p_user_id uuid)
RETURNS TABLE (
  allowed boolean,
  used_this_month int,
  monthly_limit int,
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

  v_limit := public.autofill_monthly_limit(v_tier);

  SELECT count(*)::int INTO v_used
  FROM public.ai_usage_events
  WHERE user_id = p_user_id
    AND feature = 'autofill'
    AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC');

  allowed := v_used < v_limit;
  used_this_month := v_used;
  monthly_limit := v_limit;
  remaining := greatest(0, v_limit - v_used);
  RETURN NEXT;
END;
$$;

CREATE FUNCTION public.check_agent_quota(p_user_id uuid)
RETURNS TABLE (
  allowed boolean,
  used_this_month int,
  monthly_limit int,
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

  v_limit := public.agent_monthly_unit_limit(v_tier);

  SELECT coalesce(
    sum(public.agent_usage_units(approx_tokens)),
    0
  )::int INTO v_used
  FROM public.ai_usage_events
  WHERE user_id = p_user_id
    AND feature = 'agent'
    AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC');

  allowed := v_used < v_limit;
  used_this_month := v_used;
  monthly_limit := v_limit;
  remaining := greatest(0, v_limit - v_used);
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.autofill_monthly_limit(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.autofill_monthly_limit(text) TO authenticated;

REVOKE ALL ON FUNCTION public.agent_monthly_unit_limit(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.agent_monthly_unit_limit(text) TO authenticated;

REVOKE ALL ON FUNCTION public.agent_usage_units(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.agent_usage_units(int) TO authenticated;

REVOKE ALL ON FUNCTION public.check_autofill_quota(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_autofill_quota(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.check_agent_quota(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_agent_quota(uuid) TO authenticated;
