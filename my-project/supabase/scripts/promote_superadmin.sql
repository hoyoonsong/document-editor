-- Run once in Supabase SQL Editor (or via psql) after applying migration
-- 20250528100000_superadmin_user_permissions.sql
--
-- Replace the email with your auth account email.

UPDATE public.profiles
SET role = 'superadmin'
WHERE lower(email) IN (
  'hoyoonsong06@gmail.com',
  'hoyoon@stanford.edu'
);

-- Verify:
-- SELECT id, email, role FROM public.profiles WHERE role = 'superadmin';
