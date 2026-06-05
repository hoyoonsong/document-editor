-- Record which document section tab was active for agent chat and autofill usage.

ALTER TABLE public.document_agent_messages
  ADD COLUMN IF NOT EXISTS workspace_tab_id text;

CREATE INDEX IF NOT EXISTS document_agent_messages_workspace_tab_idx
  ON public.document_agent_messages (document_id, workspace_tab_id)
  WHERE workspace_tab_id IS NOT NULL;

ALTER TABLE public.ai_usage_events
  ADD COLUMN IF NOT EXISTS workspace_tab_id text;

CREATE INDEX IF NOT EXISTS ai_usage_events_doc_tab_autofill_idx
  ON public.ai_usage_events (document_id, workspace_tab_id, created_at DESC)
  WHERE feature = 'autofill' AND workspace_tab_id IS NOT NULL;

-- Text the user accepted with Tab (null = legacy suggestion-only row).
ALTER TABLE public.ai_usage_events
  ADD COLUMN IF NOT EXISTS accepted_text text;
