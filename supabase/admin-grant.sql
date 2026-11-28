-- Grants the admin role to an existing user. Run it as the database owner, for example in the
-- Supabase dashboard SQL editor (which runs as `postgres`). It cannot be done through the app
-- or API: a trigger rejects role changes from every other role.
--
-- 1. The person signs up through the app first (so a profile exists).
-- 2. Replace the placeholder below with their email and run the statement.
--
-- To revoke, set role back to 'user'.

update public.profiles
set role = 'admin'
where email = 'person@example.com'; -- placeholder: replace before running
