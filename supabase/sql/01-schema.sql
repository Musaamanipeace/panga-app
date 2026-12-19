-- Panga Stage D — 01-schema.sql
-- Paste into Supabase SQL Editor AFTER creating your project (Step 1 & 5 of docs/agent/PLAN_MASTER_2026-12.md).
-- OPEN QUESTION 10: bio check below is <= 400 (matching Section 8 D3). Section 13 mentions 200 graphemes.
-- Confirm 400 vs 200 before applying if you want the stricter limit.

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  bio text check (char_length(bio) <= 400),
  avatar_path text,
  blocked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sync_records (
  user_id uuid not null references auth.users on delete cascade,
  workspace_id text not null,
  table_name text not null,
  record_id text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  device_id text,
  primary key (user_id, workspace_id, table_name, record_id)
);

create index if not exists sync_records_user_updated_idx
  on public.sync_records (user_id, updated_at desc);

create table if not exists public.public_workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  caption text not null check (char_length(caption) <= 280),
  visibility text not null check (visibility in ('public', 'unlisted', 'private')),
  counts jsonb not null default '{}'::jsonb,
  bundle_path text not null,
  size_bytes int not null check (size_bytes >= 0 and size_bytes <= 5242880),
  blocked boolean not null default false,
  search tsvector generated always as (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(caption, ''))) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists public_workspaces_feed_idx
  on public.public_workspaces (visibility, blocked, created_at desc);

create index if not exists public_workspaces_search_idx
  on public.public_workspaces using gin (search);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.public_workspaces(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists comments_by_post
  on public.comments (workspace_id, created_at);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.public_workspaces(id) on delete cascade,
  comment_id uuid references public.comments(id) on delete cascade,
  reporter_id uuid references auth.users on delete set null,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  check ((workspace_id is not null)::int + (comment_id is not null)::int = 1)
);
