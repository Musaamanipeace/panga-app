-- Panga Stage D — 02-rls.sql
-- Paste into Supabase SQL Editor AFTER 01-schema.sql.
-- Enables RLS on all tables, creates storage buckets/policies, rate-limit triggers, and safe RPCs.

-- 1. Enable RLS on every table
alter table public.profiles enable row level security;
alter table public.sync_records enable row level security;
alter table public.public_workspaces enable row level security;
alter table public.comments enable row level security;
alter table public.reports enable row level security;

-- 2. profiles policies
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles_select_public_publishers" on public.profiles;
create policy "profiles_select_public_publishers"
  on public.profiles for select
  using (
    blocked = false
    and exists (
      select 1
      from public.public_workspaces pw
      where pw.owner_id = profiles.id
        and pw.visibility = 'public'
        and pw.blocked = false
    )
  );

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id and blocked = false);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id and blocked = (select p.blocked from public.profiles p where p.id = auth.uid()));

-- 3. sync_records policies (owner only for every operation)
drop policy if exists "sync_records_owner_all" on public.sync_records;
create policy "sync_records_owner_all"
  on public.sync_records for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. public_workspaces policies
drop policy if exists "public_workspaces_select_public" on public.public_workspaces;
create policy "public_workspaces_select_public"
  on public.public_workspaces for select
  using (visibility = 'public' and blocked = false);

drop policy if exists "public_workspaces_owner_select" on public.public_workspaces;
create policy "public_workspaces_owner_select"
  on public.public_workspaces for select
  using (auth.uid() = owner_id);

drop policy if exists "public_workspaces_owner_insert" on public.public_workspaces;
create policy "public_workspaces_owner_insert"
  on public.public_workspaces for insert
  with check (auth.uid() = owner_id and blocked = false);

drop policy if exists "public_workspaces_owner_update" on public.public_workspaces;
create policy "public_workspaces_owner_update"
  on public.public_workspaces for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and blocked = (select pw.blocked from public.public_workspaces pw where pw.id = public_workspaces.id)
  );

drop policy if exists "public_workspaces_owner_delete" on public.public_workspaces;
create policy "public_workspaces_owner_delete"
  on public.public_workspaces for delete
  using (auth.uid() = owner_id);

-- 5. comments policies (no editing in v1; public unblocked posts only)
drop policy if exists "comments_select_public" on public.comments;
create policy "comments_select_public"
  on public.comments for select
  using (
    blocked = false
    and exists (
      select 1
      from public.public_workspaces pw
      where pw.id = comments.workspace_id
        and pw.visibility = 'public'
        and pw.blocked = false
    )
  );

drop policy if exists "comments_insert_authed" on public.comments;
create policy "comments_insert_authed"
  on public.comments for insert
  with check (
    auth.uid() = author_id
    and blocked = false
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.blocked = false
    )
    and exists (
      select 1 from public.public_workspaces pw
      where pw.id = comments.workspace_id
        and pw.visibility = 'public'
        and pw.blocked = false
    )
  );

drop policy if exists "comments_delete_author_or_owner" on public.comments;
create policy "comments_delete_author_or_owner"
  on public.comments for delete
  using (
    auth.uid() = author_id
    or exists (
      select 1 from public.public_workspaces pw
      where pw.id = comments.workspace_id
        and pw.owner_id = auth.uid()
    )
  );

-- 6. reports policies (signed-in insert only; dashboard/service reads only)
drop policy if exists "reports_insert_authed" on public.reports;
create policy "reports_insert_authed"
  on public.reports for insert
  with check (auth.uid() is not null and (reporter_id is null or reporter_id = auth.uid()));

-- 7. Triggers: quotas & blocked enforcement
create or replace function public.enforce_public_workspace_rules()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  is_blocked boolean;
  existing_count int;
begin
  select blocked into is_blocked from public.profiles where id = new.owner_id;
  if coalesce(is_blocked, false) then
    raise exception 'Blocked profiles cannot publish workspaces.';
  end if;

  if new.visibility = 'public' then
    select count(*) into existing_count
    from public.public_workspaces
    where owner_id = new.owner_id
      and visibility = 'public'
      and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);
    if existing_count >= 10 then
      raise exception 'Limit reached: at most 10 public workspaces per user.';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_public_workspace_rules on public.public_workspaces;
create trigger trg_public_workspace_rules
  before insert or update on public.public_workspaces
  for each row execute function public.enforce_public_workspace_rules();

create or replace function public.enforce_comment_rules()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  is_blocked boolean;
  recent_count int;
begin
  select blocked into is_blocked from public.profiles where id = new.author_id;
  if coalesce(is_blocked, false) then
    raise exception 'Blocked profiles cannot post comments.';
  end if;

  select count(*) into recent_count
  from public.comments
  where author_id = new.author_id
    and created_at >= now() - interval '1 hour';
  if recent_count >= 20 then
    raise exception 'Rate limit reached: at most 20 comments per hour.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_comment_rules on public.comments;
create trigger trg_comment_rules
  before insert on public.comments
  for each row execute function public.enforce_comment_rules();

-- 8. Storage buckets (no media bucket — media lives in user's Google Drive)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('public-bundles', 'public-bundles', false, 5242880, array['application/json']),
  ('avatars', 'avatars', true, 102400, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "public_bundles_read" on storage.objects;
create policy "public_bundles_read"
  on storage.objects for select
  using (
    bucket_id = 'public-bundles'
    and exists (
      select 1 from public.public_workspaces pw
      where pw.bundle_path = storage.objects.name
        and pw.blocked = false
        and (
          pw.visibility in ('public', 'unlisted')
          or pw.owner_id = auth.uid()
        )
    )
  );

drop policy if exists "public_bundles_owner_write" on storage.objects;
create policy "public_bundles_owner_write"
  on storage.objects for insert
  with check (
    bucket_id = 'public-bundles'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "public_bundles_owner_update" on storage.objects;
create policy "public_bundles_owner_update"
  on storage.objects for update
  using (
    bucket_id = 'public-bundles'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'public-bundles'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "public_bundles_owner_delete" on storage.objects;
create policy "public_bundles_owner_delete"
  on storage.objects for delete
  using (
    bucket_id = 'public-bundles'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "avatars_owner_write" on storage.objects;
create policy "avatars_owner_write"
  on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_owner_update" on storage.objects;
create policy "avatars_owner_update"
  on storage.objects for update
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_owner_delete" on storage.objects;
create policy "avatars_owner_delete"
  on storage.objects for delete
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 9. Safe RPCs
create or replace function public.discover_people(limit_count int default 20)
returns table (
  id uuid,
  display_name text,
  bio text,
  avatar_path text,
  workspace_count bigint,
  latest_published_at timestamptz
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    p.id,
    p.display_name,
    p.bio,
    p.avatar_path,
    count(pw.id) as workspace_count,
    max(pw.created_at) as latest_published_at
  from public.profiles p
  join public.public_workspaces pw
    on pw.owner_id = p.id
   and pw.visibility = 'public'
   and pw.blocked = false
  where p.blocked = false
  group by p.id, p.display_name, p.bio, p.avatar_path
  order by max(pw.created_at) desc
  limit least(greatest(coalesce(limit_count, 20), 1), 50);
$$;

create or replace function public.search_people(query_text text, limit_count int default 20)
returns table (
  id uuid,
  display_name text,
  bio text,
  avatar_path text,
  workspace_count bigint
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    p.id,
    p.display_name,
    p.bio,
    p.avatar_path,
    count(pw.id) as workspace_count
  from public.profiles p
  join public.public_workspaces pw
    on pw.owner_id = p.id
   and pw.visibility = 'public'
   and pw.blocked = false
  where p.blocked = false
    and p.display_name ilike (replace(replace(replace(coalesce(query_text, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
  group by p.id, p.display_name, p.bio, p.avatar_path
  order by max(pw.created_at) desc
  limit least(greatest(coalesce(limit_count, 20), 1), 50);
$$;

create or replace function public.search_posts(query_text text, before_created_at timestamptz default null, limit_count int default 20)
returns table (
  id uuid,
  owner_id uuid,
  display_name text,
  avatar_path text,
  title text,
  caption text,
  counts jsonb,
  bundle_path text,
  size_bytes int,
  comment_count bigint,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    pw.id,
    pw.owner_id,
    p.display_name,
    p.avatar_path,
    pw.title,
    pw.caption,
    pw.counts,
    pw.bundle_path,
    pw.size_bytes,
    (select count(*) from public.comments c where c.workspace_id = pw.id and c.blocked = false) as comment_count,
    pw.created_at
  from public.public_workspaces pw
  join public.profiles p on p.id = pw.owner_id
  where pw.visibility = 'public'
    and pw.blocked = false
    and p.blocked = false
    and (before_created_at is null or pw.created_at < before_created_at)
    and (
      coalesce(trim(query_text), '') = ''
      or pw.search @@ plainto_tsquery('simple', query_text)
      or pw.title ilike (replace(replace(replace(trim(query_text), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
    )
  order by pw.created_at desc
  limit least(greatest(coalesce(limit_count, 20), 1), 50);
$$;

create or replace function public.get_workspace(target_id uuid)
returns table (
  id uuid,
  owner_id uuid,
  display_name text,
  avatar_path text,
  title text,
  caption text,
  visibility text,
  counts jsonb,
  bundle_path text,
  size_bytes int,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    pw.id,
    pw.owner_id,
    p.display_name,
    p.avatar_path,
    pw.title,
    pw.caption,
    pw.visibility,
    pw.counts,
    pw.bundle_path,
    pw.size_bytes,
    pw.created_at
  from public.public_workspaces pw
  join public.profiles p on p.id = pw.owner_id
  where pw.id = target_id
    and pw.blocked = false
    and (
      pw.visibility in ('public', 'unlisted')
      or pw.owner_id = auth.uid()
    )
  limit 1;
$$;

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated.';
  end if;
  delete from public.sync_records where user_id = uid;
  delete from public.comments where author_id = uid;
  delete from public.public_workspaces where owner_id = uid;
  delete from public.profiles where id = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.discover_people(int) to anon, authenticated;
grant execute on function public.search_people(text, int) to anon, authenticated;
grant execute on function public.search_posts(text, timestamptz, int) to anon, authenticated;
grant execute on function public.get_workspace(uuid) to anon, authenticated;
