-- Panga Stage D — 03-rls-checks.sql
-- Run in Supabase SQL Editor AFTER 01-schema.sql and 02-rls.sql.
-- Paste real results back before moving to Stage E.
-- Replace the two placeholder UUIDs with real test user IDs from Authentication -> Users if testing live rows.

-- ---------------------------------------------------------------------------
-- 1. As ANON (signed out)
-- ---------------------------------------------------------------------------
begin;
set local role anon;
select set_config('request.jwt.claims', '{}', true);

-- EXPECTED: 0 rows (anon cannot read private sync records)
select count(*) as anon_sync_records from public.sync_records;

-- EXPECTED: 0 rows (reports are dashboard-only)
select count(*) as anon_reports from public.reports;

-- EXPECTED: error (new row violates row-level security policy)
-- Uncomment to test:
-- insert into public.reports (workspace_id, reason) values ('00000000-0000-0000-0000-000000000001', 'test');

-- EXPECTED: 0 or only public unblocked profiles with >=1 public post
select count(*) as anon_profiles from public.profiles;

-- EXPECTED: 0 or only public unblocked posts
select count(*) as anon_public_posts from public.public_workspaces;

-- EXPECTED: 0 or only unblocked comments on public unblocked posts
select count(*) as anon_comments from public.comments;

-- EXPECTED: error (permission denied for function delete_my_account)
-- Uncomment to test:
-- select public.delete_my_account();

rollback;

-- ---------------------------------------------------------------------------
-- 2. As USER A (replace USER_A_UUID)
-- ---------------------------------------------------------------------------
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"USER_A_UUID","role":"authenticated"}', true);
--
-- -- EXPECTED: succeeds (own row)
-- insert into public.profiles (id, display_name) values ('USER_A_UUID', 'Alice')
-- on conflict (id) do update set display_name = excluded.display_name;
--
-- -- EXPECTED: succeeds (own sync record)
-- insert into public.sync_records (user_id, workspace_id, table_name, record_id, data)
-- values ('USER_A_UUID', 'main', 'notes', 'r1', '{"title":"private"}'::jsonb);
--
-- -- EXPECTED: succeeds (public post owned by Alice)
-- insert into public.public_workspaces (owner_id, title, caption, visibility, counts, bundle_path, size_bytes)
-- values ('USER_A_UUID', 'Alice Workspace', 'Hello world', 'public', '{"notes":1}'::jsonb, 'USER_A_UUID/test.json', 100)
-- returning id;
--
-- -- EXPECTED: error if posting >10 public workspaces
-- -- EXPECTED: error if posting >20 comments in 1 hour
-- -- EXPECTED: error if profile blocked = true
-- rollback;

-- ---------------------------------------------------------------------------
-- 3. As USER B (replace USER_B_UUID & USER_A_UUID & POST_ID)
-- ---------------------------------------------------------------------------
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', '{"sub":"USER_B_UUID","role":"authenticated"}', true);
--
-- -- EXPECTED: 0 rows (Bob cannot read Alice's sync_records)
-- select count(*) as bob_reads_alice_sync from public.sync_records where user_id = 'USER_A_UUID';
--
-- -- EXPECTED: error (Bob cannot write Alice's sync_records)
-- -- insert into public.sync_records (user_id, workspace_id, table_name, record_id, data)
-- -- values ('USER_A_UUID', 'main', 'notes', 'x', '{}'::jsonb);
--
-- -- EXPECTED: succeeds (Bob comments on Alice's public post)
-- -- insert into public.comments (workspace_id, author_id, body)
-- -- values ('POST_ID', 'USER_B_UUID', 'Nice workspace!');
--
-- -- EXPECTED: 0 rows (Bob cannot read reports)
-- select count(*) as bob_reads_reports from public.reports;
-- rollback;

-- ---------------------------------------------------------------------------
-- 4. Verify buckets exist with correct visibility & limits
-- ---------------------------------------------------------------------------
-- EXPECTED: public-bundles (public=false, 5242880), avatars (public=true, 102400)
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('public-bundles', 'avatars')
order by id;
