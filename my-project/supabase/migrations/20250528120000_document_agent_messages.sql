-- Persist in-document agent chat turns (AI report + audit trail).
-- Inlines user_can_view_ai_report() so this migration succeeds even if
-- 20250528110000 was not applied yet (requires user_feature_permissions from 20250528100000).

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

CREATE TABLE IF NOT EXISTS public.document_agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL DEFAULT '',
  tool_calls jsonb,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_agent_messages_doc_time_idx
  ON public.document_agent_messages (document_id, created_at DESC);

CREATE INDEX IF NOT EXISTS document_agent_messages_session_idx
  ON public.document_agent_messages (session_id, created_at ASC);

ALTER TABLE public.document_agent_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS document_agent_messages_select ON public.document_agent_messages;
CREATE POLICY document_agent_messages_select ON public.document_agent_messages
  FOR SELECT TO authenticated
  USING (
    public.document_can_read(document_id)
    AND public.user_can_view_ai_report()
  );

DROP POLICY IF EXISTS document_agent_messages_insert ON public.document_agent_messages;
CREATE POLICY document_agent_messages_insert ON public.document_agent_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND public.document_can_edit(document_id)
  );

DO $r$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.document_agent_messages;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$r$;
