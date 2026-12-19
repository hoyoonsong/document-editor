-- Platform admins (profiles.role = 'admin') only manage users in their organization.
-- Superadmins retain global access. School RPC bypasses use superadmin only.

CREATE OR REPLACE FUNCTION public.my_organization_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT p.organization_id
  FROM public.profiles p
  WHERE p.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.my_organization_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_organization_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_organization_id() TO service_role;

CREATE OR REPLACE FUNCTION public.can_admin_manage_profile(target_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT public.is_superadmin()
    OR (
      public.is_global_admin()
      AND (
        -- Unscoped platform admin (no org): full user list
        public.my_organization_id() IS NULL
        OR (
          target_org_id IS NOT NULL
          AND target_org_id = public.my_organization_id()
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_admin_manage_profile(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_admin_manage_profile(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_admin_manage_profile(uuid) TO service_role;

-- Profiles: org-scoped for admin, global for superadmin
DROP POLICY IF EXISTS profiles_select_admin ON public.profiles;
CREATE POLICY profiles_select_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (public.can_admin_manage_profile(organization_id));

DROP POLICY IF EXISTS profiles_update_admin ON public.profiles;
CREATE POLICY profiles_update_admin ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.can_admin_manage_profile(organization_id))
  WITH CHECK (public.can_admin_manage_profile(organization_id));

-- Feature permissions visible for users the admin can manage
DROP POLICY IF EXISTS user_feature_permissions_select_admin ON public.user_feature_permissions;
CREATE POLICY user_feature_permissions_select_admin ON public.user_feature_permissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = user_feature_permissions.user_id
        AND public.can_admin_manage_profile(p.organization_id)
    )
  );

-- Organizations: full ALL only for superadmin (members still use organizations_member_select)
DROP POLICY IF EXISTS organizations_admin_all ON public.organizations;
CREATE POLICY organizations_admin_all ON public.organizations
  FOR ALL TO authenticated
  USING (public.is_superadmin())
  WITH CHECK (public.is_superadmin());

-- School roster / invite visibility: global bypass is superadmin only
DROP POLICY IF EXISTS organization_members_select ON public.organization_members;
CREATE POLICY organization_members_select ON public.organization_members
  FOR SELECT TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_org_member(org_id)
  );

DROP POLICY IF EXISTS organization_invites_select ON public.organization_invites;
CREATE POLICY organization_invites_select ON public.organization_invites
  FOR SELECT TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_org_admin(org_id)
    OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS organizations_member_select ON public.organizations;
CREATE POLICY organizations_member_select ON public.organizations
  FOR SELECT TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_org_member(id)
    OR (
      public.is_global_admin()
      AND id = public.my_organization_id()
    )
  );

-- Guard: org admins cannot edit outside their org or change roles
CREATE OR REPLACE FUNCTION public.profiles_self_update_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF current_setting('padder.bypass_profile_guard', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF public.is_superadmin() THEN
    RETURN NEW;
  END IF;

  IF public.is_global_admin() THEN
    IF auth.uid() IS DISTINCT FROM OLD.id THEN
      IF NOT public.can_admin_manage_profile(OLD.organization_id) THEN
        RAISE EXCEPTION 'Forbidden profile change';
      END IF;
      IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
        RAISE EXCEPTION 'Forbidden profile change';
      END IF;
      IF NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'Only superadmin can change roles';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.subscription_tier IS DISTINCT FROM OLD.subscription_tier
     OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
     OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Forbidden profile change';
  END IF;

  RETURN NEW;
END;
$$;

-- School RPCs: only superadmin bypasses org-admin checks (bodies unchanged)
CREATE OR REPLACE FUNCTION public.school_org_invite_members(
  p_org_id uuid,
  p_invites jsonb
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item jsonb;
  v_email text;
  v_role text;
  v_count int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Not an organization admin';
  END IF;

  IF p_invites IS NULL OR jsonb_typeof(p_invites) <> 'array' THEN
    RAISE EXCEPTION 'invites must be a JSON array';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_invites)
  LOOP
    v_email := lower(trim(coalesce(v_item ->> 'email', '')));
    v_role := lower(trim(coalesce(v_item ->> 'role', 'student')));

    IF v_email = '' OR position('@' in v_email) = 0 THEN
      CONTINUE;
    END IF;

    IF v_role NOT IN ('admin', 'student') THEN
      v_role := 'student';
    END IF;

    INSERT INTO public.organization_invites (org_id, email, role, invited_by)
    VALUES (p_org_id, v_email, v_role, v_uid)
    ON CONFLICT (org_id, email) DO UPDATE
      SET role = EXCLUDED.role,
          invited_by = EXCLUDED.invited_by,
          created_at = now();

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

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

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_superadmin() THEN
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

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_superadmin() THEN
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

CREATE OR REPLACE FUNCTION public.school_org_seat_summary(p_org_id uuid)
RETURNS TABLE (
  member_count int,
  invite_count int,
  seat_count int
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

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_superadmin() THEN
    RAISE EXCEPTION 'Not an organization admin';
  END IF;

  RETURN QUERY
  SELECT
    (SELECT count(*)::int FROM public.organization_members m WHERE m.org_id = p_org_id),
    (SELECT count(*)::int FROM public.organization_invites i WHERE i.org_id = p_org_id),
    (
      (SELECT count(*)::int FROM public.organization_members m WHERE m.org_id = p_org_id)
      + (SELECT count(*)::int FROM public.organization_invites i WHERE i.org_id = p_org_id)
    );
END;
$$;
