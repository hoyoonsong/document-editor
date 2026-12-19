-- Stop school_org_self_create from spawning a second school when the user is
-- already a member elsewhere, and merge accidental duplicate orgs so pending
-- invites stay consistent for everyone in the same school.

CREATE OR REPLACE FUNCTION public.school_org_self_create(p_name text DEFAULT 'My school')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_existing_role text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM set_config('padder.bypass_profile_guard', '1', true);

  -- Already belongs to a school → reuse it (never create a second org).
  SELECT m.org_id, m.role
  INTO v_org_id, v_existing_role
  FROM public.organization_members m
  WHERE m.user_id = v_uid
  ORDER BY
    CASE WHEN m.role = 'admin' THEN 0 ELSE 1 END,
    m.created_at ASC
  LIMIT 1;

  IF v_org_id IS NOT NULL THEN
    IF v_existing_role = 'admin' AND v_name IS NOT NULL THEN
      UPDATE public.organizations
      SET name = v_name
      WHERE id = v_org_id;
    END IF;

    UPDATE public.profiles
    SET organization_id = v_org_id,
        role = CASE
          WHEN role = 'superadmin' THEN role
          WHEN v_existing_role = 'admin' THEN 'admin'
          ELSE role
        END
    WHERE id = v_uid;

    RETURN v_org_id;
  END IF;

  INSERT INTO public.organizations (name, subscription_status)
  VALUES (coalesce(v_name, 'My school'), 'trial')
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_members (org_id, user_id, role)
  VALUES (v_org_id, v_uid, 'admin');

  UPDATE public.profiles
  SET organization_id = v_org_id,
      role = CASE
        WHEN role = 'superadmin' THEN role
        ELSE 'admin'
      END
  WHERE id = v_uid;

  RETURN v_org_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Repair: merge duplicate memberships into the "primary" org per user
-- Primary = most invites, then most members, then oldest.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_keep uuid;
  v_drop uuid;
  v_was_admin boolean;
BEGIN
  FOR r IN
    SELECT user_id
    FROM public.organization_members
    GROUP BY user_id
    HAVING count(DISTINCT org_id) > 1
  LOOP
    SELECT x.org_id INTO v_keep
    FROM (
      SELECT
        m.org_id,
        (SELECT count(*) FROM public.organization_invites i WHERE i.org_id = m.org_id) AS invites,
        (SELECT count(*) FROM public.organization_members mm WHERE mm.org_id = m.org_id) AS members,
        min(m.created_at) AS joined_at
      FROM public.organization_members m
      WHERE m.user_id = r.user_id
      GROUP BY m.org_id
    ) x
    ORDER BY x.invites DESC, x.members DESC, x.joined_at ASC
    LIMIT 1;

    IF v_keep IS NULL THEN
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.organization_members m
      WHERE m.user_id = r.user_id
        AND m.role = 'admin'
    ) INTO v_was_admin;

    -- Ensure membership on keep org
    INSERT INTO public.organization_members (org_id, user_id, role)
    VALUES (
      v_keep,
      r.user_id,
      CASE WHEN v_was_admin THEN 'admin' ELSE 'student' END
    )
    ON CONFLICT (org_id, user_id) DO UPDATE
      SET role = CASE
        WHEN EXCLUDED.role = 'admin' OR public.organization_members.role = 'admin'
          THEN 'admin'
        ELSE public.organization_members.role
      END;

    -- Move invites from duplicate orgs (where this user is/was admin) onto keep
    FOR v_drop IN
      SELECT DISTINCT m.org_id
      FROM public.organization_members m
      WHERE m.user_id = r.user_id
        AND m.org_id IS DISTINCT FROM v_keep
    LOOP
      UPDATE public.organization_invites i
      SET org_id = v_keep
      WHERE i.org_id = v_drop
        AND NOT EXISTS (
          SELECT 1
          FROM public.organization_invites x
          WHERE x.org_id = v_keep
            AND x.email = i.email
        );

      DELETE FROM public.organization_invites
      WHERE org_id = v_drop;

      -- Move other members onto keep
      INSERT INTO public.organization_members (org_id, user_id, role)
      SELECT v_keep, m.user_id, m.role
      FROM public.organization_members m
      WHERE m.org_id = v_drop
      ON CONFLICT (org_id, user_id) DO UPDATE
        SET role = CASE
          WHEN EXCLUDED.role = 'admin' OR public.organization_members.role = 'admin'
            THEN 'admin'
          ELSE public.organization_members.role
        END;

      DELETE FROM public.organization_members
      WHERE org_id = v_drop;

      -- Drop empty duplicate org
      DELETE FROM public.organizations o
      WHERE o.id = v_drop
        AND NOT EXISTS (
          SELECT 1 FROM public.organization_members m WHERE m.org_id = o.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.organization_invites i WHERE i.org_id = o.id
        );
    END LOOP;

    UPDATE public.profiles
    SET organization_id = v_keep
    WHERE id = r.user_id;
  END LOOP;
END;
$$;

-- Platform admins of an org can always read that org's invites (belt + suspenders)
DROP POLICY IF EXISTS organization_invites_select ON public.organization_invites;
CREATE POLICY organization_invites_select ON public.organization_invites
  FOR SELECT TO authenticated
  USING (
    public.is_superadmin()
    OR public.is_org_admin(org_id)
    OR (
      public.is_global_admin()
      AND org_id = public.my_organization_id()
    )
    OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
