-- Document Editor AI — core schema, RLS, storage bucket, profile trigger

-- ---------------------------------------------------------------------------
-- Organizations (enterprise / school roster — optional FK from profiles)
-- ---------------------------------------------------------------------------
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Organization',
  billing_contact_email text,
  seat_limit int,
  subscription_status text DEFAULT 'manual',
  stripe_customer_id text,
  stripe_subscription_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  subscription_tier text NOT NULL DEFAULT 'free' CHECK (subscription_tier IN ('free', 'premium', 'enterprise')),
  stripe_customer_id text,
  stripe_subscription_id text,
  organization_id uuid REFERENCES public.organizations (id) ON DELETE SET NULL,
  drive_scope_granted_at timestamptz,
  style_corpus_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX profiles_organization_id_idx ON public.profiles (organization_id);
CREATE INDEX profiles_role_idx ON public.profiles (role);

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------
CREATE TABLE public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Untitled document',
  content_generation int NOT NULL DEFAULT 1,
  share_code text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX documents_owner_id_idx ON public.documents (owner_id);
CREATE INDEX documents_updated_at_idx ON public.documents (updated_at DESC);

-- ---------------------------------------------------------------------------
-- Edit operations (ProseMirror transaction log)
-- ---------------------------------------------------------------------------
CREATE TABLE public.edit_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.documents (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  seq bigint NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  origin text NOT NULL CHECK (
    origin IN (
      'clipboard_paste',
      'clipboard_cut',
      'clipboard_copy_ui',
      'typing',
      'undo',
      'redo',
      'other'
    )
  ),
  steps_json jsonb,
  meta jsonb,
  UNIQUE (document_id, session_id, seq)
);

CREATE INDEX edit_operations_document_seq_idx ON public.edit_operations (document_id, seq);
CREATE INDEX edit_operations_document_time_idx ON public.edit_operations (document_id, occurred_at);
CREATE INDEX edit_operations_origin_paste_idx ON public.edit_operations (document_id) WHERE origin = 'clipboard_paste';

-- ---------------------------------------------------------------------------
-- Writing style samples (Drive excerpts)
-- ---------------------------------------------------------------------------
CREATE TABLE public.writing_style_samples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'google_drive' CHECK (source IN ('google_drive')),
  drive_file_id text NOT NULL,
  mime_type text,
  title text,
  excerpt_text text NOT NULL,
  total_chars int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX writing_style_samples_user_id_idx ON public.writing_style_samples (user_id);

-- ---------------------------------------------------------------------------
-- AI usage events (for future caps / report)
-- ---------------------------------------------------------------------------
CREATE TABLE public.ai_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  document_id uuid REFERENCES public.documents (id) ON DELETE SET NULL,
  provider text NOT NULL,
  feature text NOT NULL CHECK (
    feature IN ('autofill', 'agent', 'research', 'citations', 'style_prompt')
  ),
  approx_tokens int,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_usage_events_user_time_idx ON public.ai_usage_events (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- updated_at trigger helper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- On signup: create profile
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.profiles (id, email, role, subscription_tier)
  VALUES (
    NEW.id,
    NEW.email,
    'user',
    'free'
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Email sync when auth.users email changes
CREATE OR REPLACE FUNCTION public.handle_user_email_update()
RETURNS trigger AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles SET email = NEW.email WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER on_auth_user_updated
  AFTER UPDATE ON auth.users
  FOR EACH ROW
  WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.handle_user_email_update();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edit_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.writing_style_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_events ENABLE ROW LEVEL SECURITY;

-- Organizations: only global admins (service role bypasses RLS)
CREATE POLICY organizations_admin_all ON public.organizations
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- Profiles: users read/update own row; admins read all
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid());

CREATE POLICY profiles_select_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

CREATE POLICY profiles_update_admin ON public.profiles
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- Documents
CREATE POLICY documents_owner_select ON public.documents
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid());

CREATE POLICY documents_owner_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY documents_owner_update ON public.documents
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY documents_owner_delete ON public.documents
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid());

-- Edit operations
CREATE POLICY edit_ops_select_owner ON public.edit_operations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = edit_operations.document_id AND d.owner_id = auth.uid()
    )
  );

CREATE POLICY edit_ops_insert_owner ON public.edit_operations
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = edit_operations.document_id AND d.owner_id = auth.uid()
    )
  );

-- Writing style samples
CREATE POLICY style_samples_crud_own ON public.writing_style_samples
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- AI usage events
CREATE POLICY ai_usage_select_own ON public.ai_usage_events
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY ai_usage_insert_own ON public.ai_usage_events
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Storage bucket (private doc checkpoints)
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('documents', 'documents', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY storage_documents_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY storage_documents_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY storage_documents_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY storage_documents_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
