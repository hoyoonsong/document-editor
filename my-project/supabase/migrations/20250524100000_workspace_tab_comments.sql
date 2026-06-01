-- Persist comment threads in workspace_json.tabComments (per tab).
-- Commenters cannot UPDATE documents directly (RLS); use SECURITY DEFINER RPC.

CREATE OR REPLACE FUNCTION public.sync_document_workspace_json(
  p_document_id uuid,
  p_workspace jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lim int := 500000;
  v_workspace jsonb;
BEGIN
  IF NOT public.document_can_sync_body(p_document_id) THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;

  IF octet_length(coalesce(p_workspace::text, '')) > lim THEN
    RAISE EXCEPTION 'workspace_json too large';
  END IF;

  v_workspace := coalesce(p_workspace, '{}'::jsonb);

  UPDATE public.documents
  SET workspace_json = v_workspace
  WHERE id = p_document_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found or forbidden';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_document_workspace_json(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_document_workspace_json(uuid, jsonb) TO authenticated;
