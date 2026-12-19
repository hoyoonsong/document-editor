-- Personal plans: Free / Plus / Premium / Max, plus Enterprise.
-- Free is 80 auto complete accepts and 80 Agent units per month.
-- Paid personal plans are 4x, 10x, and 25x Free.

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_subscription_tier_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_subscription_tier_check
  CHECK (subscription_tier IN ('free', 'plus', 'premium', 'max', 'enterprise'));

CREATE OR REPLACE FUNCTION public.autofill_monthly_limit(p_tier text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_tier, 'free')
    WHEN 'plus' THEN 320
    WHEN 'premium' THEN 800
    WHEN 'max' THEN 2000
    WHEN 'enterprise' THEN 4000
    ELSE 80
  END;
$$;

CREATE OR REPLACE FUNCTION public.agent_monthly_unit_limit(p_tier text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_tier, 'free')
    WHEN 'plus' THEN 320
    WHEN 'premium' THEN 800
    WHEN 'max' THEN 2000
    WHEN 'enterprise' THEN 4000
    ELSE 80
  END;
$$;
