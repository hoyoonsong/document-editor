-- Ensure Realtime UPDATE payloads include full doc_body_json (not just changed columns).
ALTER TABLE public.documents REPLICA IDENTITY FULL;
