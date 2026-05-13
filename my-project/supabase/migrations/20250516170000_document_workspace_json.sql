-- Persist editor workspace chrome/state that is not part of the DOCX body:
-- document tabs/sections, active tab, and per-tab body JSON snapshots for
-- multi-tab documents. Single-tab bodies stay in documents.doc_body_json.

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS workspace_json jsonb;
