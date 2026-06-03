-- Version history is separate from autosave: keep only user-facing checkpoints.
-- Remove incremental delta rows (they were creating ~10+ DB writes per minute).

DELETE FROM public.document_revisions WHERE kind = 'delta';

-- Optional: reclaim revision_head to match latest checkpoint after delta purge.
UPDATE public.documents d
SET revision_head = COALESCE(
  (
    SELECT MAX(r.revision)
    FROM public.document_revisions r
    WHERE r.document_id = d.id AND r.kind = 'checkpoint'
  ),
  0
),
revision_checkpoint = COALESCE(
  (
    SELECT MAX(r.revision)
    FROM public.document_revisions r
    WHERE r.document_id = d.id AND r.kind = 'checkpoint'
  ),
  0
)
WHERE EXISTS (
  SELECT 1 FROM public.document_revisions r WHERE r.document_id = d.id
);
