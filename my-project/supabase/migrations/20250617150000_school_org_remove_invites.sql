-- Allow school admins to remove pending invites

CREATE OR REPLACE FUNCTION public.school_org_remove_invites(
  p_org_id uuid,
  p_emails text[]
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_count int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_global_admin() THEN
    RAISE EXCEPTION 'Not an organization admin';
  END IF;

  IF p_emails IS NULL OR array_length(p_emails, 1) IS NULL THEN
    RETURN 0;
  END IF;

  WITH deleted AS (
    DELETE FROM public.organization_invites i
    WHERE i.org_id = p_org_id
      AND i.email = ANY (
        SELECT lower(trim(e))
        FROM unnest(p_emails) AS e
        WHERE nullif(trim(e), '') IS NOT NULL
      )
    RETURNING i.id
  )
  SELECT count(*)::int INTO v_count FROM deleted;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.school_org_remove_invites(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_remove_invites(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_remove_invites(uuid, text[]) TO service_role;
