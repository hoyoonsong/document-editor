-- Org admin console: promote named superadmins, allow org admins to toggle
-- feature flags for their org, and set student/admin membership roles.

UPDATE public.profiles
SET role = 'superadmin'
WHERE lower(email) IN (
  'hoyoonsong06@gmail.com',
  'hoyoon@stanford.edu'
);

-- Org admins may update feature permissions for users in their organization
DROP POLICY IF EXISTS user_feature_permissions_update_org_admin ON public.user_feature_permissions;
CREATE POLICY user_feature_permissions_update_org_admin ON public.user_feature_permissions
  FOR UPDATE TO authenticated
  USING (
    public.is_superadmin()
    OR (
      public.is_global_admin()
      AND public.my_organization_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = user_feature_permissions.user_id
          AND p.organization_id = public.my_organization_id()
      )
    )
  )
  WITH CHECK (
    public.is_superadmin()
    OR (
      public.is_global_admin()
      AND public.my_organization_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = user_feature_permissions.user_id
          AND p.organization_id = public.my_organization_id()
      )
    )
  );

-- Keep superadmin update policy (either policy may allow the update)
DROP POLICY IF EXISTS user_feature_permissions_update_superadmin ON public.user_feature_permissions;
CREATE POLICY user_feature_permissions_update_superadmin ON public.user_feature_permissions
  FOR UPDATE TO authenticated
  USING (public.is_superadmin())
  WITH CHECK (public.is_superadmin());

CREATE OR REPLACE FUNCTION public.school_org_set_member_role(
  p_org_id uuid,
  p_user_id uuid,
  p_role text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := lower(trim(coalesce(p_role, '')));
  v_admin_count int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Not an organization admin';
  END IF;

  IF v_role NOT IN ('admin', 'student') THEN
    RAISE EXCEPTION 'Role must be admin or student';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.org_id = p_org_id
      AND m.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'User is not a member of this organization';
  END IF;

  IF v_role = 'student' THEN
    SELECT count(*)::int INTO v_admin_count
    FROM public.organization_members m
    WHERE m.org_id = p_org_id
      AND m.role = 'admin'
      AND m.user_id IS DISTINCT FROM p_user_id;

    IF v_admin_count < 1 THEN
      RAISE EXCEPTION 'Cannot remove the last organization admin';
    END IF;
  END IF;

  UPDATE public.organization_members
  SET role = v_role
  WHERE org_id = p_org_id
    AND user_id = p_user_id;

  PERFORM set_config('padder.bypass_profile_guard', '1', true);

  UPDATE public.profiles
  SET role = CASE
    WHEN role = 'superadmin' THEN role
    WHEN v_role = 'admin' THEN 'admin'
    ELSE 'user'
  END
  WHERE id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.school_org_set_member_role(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_set_member_role(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_set_member_role(uuid, uuid, text) TO service_role;
