-- Persist best-effort external paste source URL for AI report links/tooltips.
ALTER TABLE public.document_flagged_events
  ADD COLUMN IF NOT EXISTS source_page_url text;

COMMENT ON COLUMN public.document_flagged_events.source_page_url IS
  'Best-effort page URL from clipboard HTML/uri-list when kind is external_paste.';

CREATE INDEX IF NOT EXISTS document_flagged_events_source_page_url_idx
  ON public.document_flagged_events (document_id, source_page_url)
  WHERE source_page_url IS NOT NULL;
