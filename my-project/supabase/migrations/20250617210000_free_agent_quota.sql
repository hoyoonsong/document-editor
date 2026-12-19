-- Free agent allowance: 80 units/month. Premium and enterprise stay put.

CREATE OR REPLACE FUNCTION public.agent_monthly_unit_limit(p_tier text)
RETURNS int
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_tier, 'free')
    WHEN 'premium' THEN 2000
    WHEN 'enterprise' THEN 3000
    ELSE 80
  END;
$$;
