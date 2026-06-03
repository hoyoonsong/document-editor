-- AI autofill enabled by default (admin can still disable per user).
ALTER TABLE public.user_feature_permissions
  ALTER COLUMN ai_autofill_enabled SET DEFAULT true;
