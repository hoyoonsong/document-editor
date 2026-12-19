-- List accepted members + pending invites for a school org (admin view)

CREATE OR REPLACE FUNCTION public.school_org_list_people(p_org_id uuid)
RETURNS TABLE (
  email text,
  role text,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_global_admin() THEN
    RAISE EXCEPTION 'Not an organization admin';
  END IF;

  RETURN QUERY
  SELECT people.email, people.role, people.status
  FROM (
    SELECT
      lower(trim(coalesce(p.email, ''))) AS email,
      m.role::text AS role,
      'member'::text AS status
    FROM public.organization_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.org_id = p_org_id
      AND coalesce(p.email, '') <> ''

    UNION ALL

    SELECT
      i.email::text AS email,
      i.role::text AS role,
      'invited'::text AS status
    FROM public.organization_invites i
    WHERE i.org_id = p_org_id
  ) people
  ORDER BY people.role ASC, people.status ASC, people.email ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.school_org_list_people(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_list_people(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_list_people(uuid) TO service_role;
