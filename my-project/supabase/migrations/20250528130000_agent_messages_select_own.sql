-- Editor panel must load the author's own agent history even when AI report UI is hidden.
-- Report page (gated in app) can show all messages on the doc when ai_report_visible is on.

DROP POLICY IF EXISTS document_agent_messages_select ON public.document_agent_messages;

CREATE POLICY document_agent_messages_select ON public.document_agent_messages
  FOR SELECT TO authenticated
  USING (
    public.document_can_read(document_id)
    AND (
      user_id = auth.uid()
      OR public.user_can_view_ai_report()
    )
  );
