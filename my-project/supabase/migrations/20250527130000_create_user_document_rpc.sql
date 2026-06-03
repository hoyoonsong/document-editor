-- Create documents without relying on client INSERT RLS (sharing migration dropped insert policy).
CREATE OR REPLACE FUNCTION public.create_user_document(p_title text DEFAULT 'Untitled document')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_uid uuid := auth.uid();
  v_title text := coalesce(nullif(trim(p_title), ''), 'Untitled document');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  INSERT INTO public.documents (owner_id, title)
  VALUES (v_uid, v_title)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_user_document(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_user_document(text) TO authenticated;
