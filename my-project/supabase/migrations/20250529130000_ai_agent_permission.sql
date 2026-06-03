-- Superadmin toggle: show/hide in-document AI agent panel per user.

ALTER TABLE public.user_feature_permissions
  ADD COLUMN IF NOT EXISTS ai_agent_enabled boolean NOT NULL DEFAULT true;
