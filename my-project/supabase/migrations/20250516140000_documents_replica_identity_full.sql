-- Stronger WAL row images for `documents` UPDATEs → Reliable postgres_changes delivery to Realtime clients.
-- (Default replica identity can omit column-level detail some pipelines expect.)

ALTER TABLE public.documents REPLICA IDENTITY FULL;
