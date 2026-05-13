-- Replace unbounded JSON aggregate with:
-- 1) documents.doc_plaintext — debounced full body text for "typed" content + AI/report
-- 2) document_flagged_events — one row per notable action (paste, undo, AI hooks, etc.)

DROP FUNCTION IF EXISTS public.append_document_edit_entries(uuid, jsonb);
DROP TABLE IF EXISTS public.document_edit_aggregate;

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS doc_plaintext text,
  ADD COLUMN IF NOT EXISTS text_sync_revision bigint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.sync_document_plaintext(
  p_document_id uuid,
  p_plaintext text
) RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE v bigint;
BEGIN
  UPDATE public.documents
  SET
    doc_plaintext = left(coalesce(p_plaintext, ''), 250000),
    text_sync_revision = text_sync_revision + 1
  WHERE id = p_document_id AND owner_id = auth.uid()
  RETURNING text_sync_revision INTO v;

  IF v IS NULL THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_document_plaintext(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_document_plaintext(uuid, text) TO authenticated;

CREATE TABLE public.document_flagged_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX document_flagged_events_doc_time_idx
  ON public.document_flagged_events (document_id, created_at DESC);

ALTER TABLE public.document_flagged_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY document_flagged_select ON public.document_flagged_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_flagged_events.document_id AND d.owner_id = auth.uid()
    )
  );

CREATE POLICY document_flagged_insert ON public.document_flagged_events
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_flagged_events.document_id AND d.owner_id = auth.uid()
    )
  );

DO $r$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.document_flagged_events;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$r$;
