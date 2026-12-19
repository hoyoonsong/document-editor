-- School self-serve orgs: members, invites, create / invite / accept RPCs

-- Allow SECURITY DEFINER school RPCs to set profiles.organization_id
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
    IF auth.uid() IS DISTINCT FROM OLD.id
       AND NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only superadmin can change roles';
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

-- ---------------------------------------------------------------------------
-- Membership
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organization_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'student')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

CREATE INDEX IF NOT EXISTS organization_members_user_id_idx
  ON public.organization_members (user_id);
CREATE INDEX IF NOT EXISTS organization_members_org_id_idx
  ON public.organization_members (org_id);

-- ---------------------------------------------------------------------------
-- Pending invites
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organization_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'student')),
  invited_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, email)
);

CREATE INDEX IF NOT EXISTS organization_invites_email_idx
  ON public.organization_invites (lower(email));
CREATE INDEX IF NOT EXISTS organization_invites_org_id_idx
  ON public.organization_invites (org_id);

-- Normalize invite emails to lowercase
CREATE OR REPLACE FUNCTION public.organization_invites_normalize_email()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.email := lower(trim(NEW.email));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organization_invites_normalize_email
  ON public.organization_invites;
CREATE TRIGGER organization_invites_normalize_email
  BEFORE INSERT OR UPDATE OF email ON public.organization_invites
  FOR EACH ROW EXECUTE FUNCTION public.organization_invites_normalize_email();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_org_admin(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.org_id = p_org_id
      AND m.user_id = auth.uid()
      AND m.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_member(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.org_id = p_org_id
      AND m.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_org_admin(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_org_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_org_admin(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organization_members_select ON public.organization_members;
CREATE POLICY organization_members_select ON public.organization_members
  FOR SELECT TO authenticated
  USING (
    public.is_global_admin()
    OR public.is_org_member(org_id)
  );

DROP POLICY IF EXISTS organization_invites_select ON public.organization_invites;
CREATE POLICY organization_invites_select ON public.organization_invites
  FOR SELECT TO authenticated
  USING (
    public.is_global_admin()
    OR public.is_org_admin(org_id)
    OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

-- Members can read their own org row
DROP POLICY IF EXISTS organizations_member_select ON public.organizations;
CREATE POLICY organizations_member_select ON public.organizations
  FOR SELECT TO authenticated
  USING (
    public.is_global_admin()
    OR public.is_org_member(id)
  );

-- ---------------------------------------------------------------------------
-- school_org_self_create
-- ---------------------------------------------------------------------------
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
    SET organization_id = v_org_id
    WHERE id = v_uid
      AND organization_id IS DISTINCT FROM v_org_id;
    RETURN v_org_id;
  END IF;

  INSERT INTO public.organizations (name, subscription_status)
  VALUES (coalesce(v_name, 'My school'), 'trial')
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_members (org_id, user_id, role)
  VALUES (v_org_id, v_uid, 'admin');

  UPDATE public.profiles
  SET organization_id = v_org_id
  WHERE id = v_uid;

  RETURN v_org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.school_org_self_create(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_self_create(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_self_create(text) TO service_role;

-- ---------------------------------------------------------------------------
-- school_org_invite_members
-- ---------------------------------------------------------------------------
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

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_global_admin() THEN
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

REVOKE ALL ON FUNCTION public.school_org_invite_members(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_invite_members(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_invite_members(uuid, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- school_org_accept_invite
-- ---------------------------------------------------------------------------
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
  SET organization_id = v_invite.org_id
  WHERE id = v_uid;

  DELETE FROM public.organization_invites
  WHERE id = v_invite.id;

  RETURN v_invite.org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.school_org_accept_invite() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_accept_invite() TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_accept_invite() TO service_role;

-- Seat summary for checkout UI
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

  IF NOT public.is_org_admin(p_org_id) AND NOT public.is_global_admin() THEN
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

REVOKE ALL ON FUNCTION public.school_org_seat_summary(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.school_org_seat_summary(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.school_org_seat_summary(uuid) TO service_role;
