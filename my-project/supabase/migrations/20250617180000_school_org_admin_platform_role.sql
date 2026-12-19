-- School org admins get profiles.role = 'admin' so they can use /admin (org-scoped).
-- Also: unscoped platform admins (no organization_id) keep full user-list access.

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
        public.my_organization_id() IS NULL
        OR (
          target_org_id IS NOT NULL
          AND target_org_id = public.my_organization_id()
        )
      )
    );
$$;

-- Backfill existing org admins
UPDATE public.profiles p
SET role = 'admin'
FROM public.organization_members m
WHERE m.user_id = p.id
  AND m.role = 'admin'
  AND p.role = 'user';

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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM set_config('padder.bypass_profile_guard', '1', true);

  -- Idempotent: already an org admin → return that org
  SELECT m.org_id INTO v_org_id
  FROM public.organization_members m
  WHERE m.user_id = v_uid AND m.role = 'admin'
  ORDER BY m.created_at ASC
  LIMIT 1;

  IF v_org_id IS NOT NULL THEN
    IF v_name IS NOT NULL THEN
      UPDATE public.organizations
      SET name = v_name
      WHERE id = v_org_id;
    END IF;
    UPDATE public.profiles
    SET organization_id = v_org_id,
        role = CASE
          WHEN role = 'superadmin' THEN role
          ELSE 'admin'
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

CREATE OR REPLACE FUNCTION public.school_org_accept_invite()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_invite public.organization_invites%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT lower(coalesce(email, '')) INTO v_email
  FROM public.profiles
  WHERE id = v_uid;

  IF v_email = '' THEN
    SELECT lower(coalesce(auth.jwt() ->> 'email', '')) INTO v_email;
  END IF;

  IF v_email = '' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_invite
  FROM public.organization_invites
  WHERE lower(email) = v_email
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  PERFORM set_config('padder.bypass_profile_guard', '1', true);

  INSERT INTO public.organization_members (org_id, user_id, role)
  VALUES (v_invite.org_id, v_uid, v_invite.role)
  ON CONFLICT (org_id, user_id) DO UPDATE
    SET role = EXCLUDED.role;

  UPDATE public.profiles
  SET organization_id = v_invite.org_id,
      role = CASE
        WHEN role = 'superadmin' THEN role
        WHEN v_invite.role = 'admin' THEN 'admin'
        ELSE role
      END
  WHERE id = v_uid;

  DELETE FROM public.organization_invites
  WHERE id = v_invite.id;

  RETURN v_invite.org_id;
END;
$$;
