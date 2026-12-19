-- Manga Atlas: Ensure service_role & authenticated grants, owner RLS policies,
-- admin profiles/invites tables, and reload PostgREST schema cache.
-- Idempotent and safe to run on existing Supabase projects.

grant usage on schema public to anon, authenticated, service_role;

-- 1) Ensure Admin profiles & weekend invites tables exist
create table if not exists public.atlas_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.atlas_invites (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  email text,
  note text,
  role text not null default 'member' check (role in ('admin', 'member')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  created_by uuid references auth.users(id) on delete set null,
  accepted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz
);

create index if not exists atlas_invites_status_idx
  on public.atlas_invites (status, created_at desc);

create or replace function public.is_atlas_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.atlas_profiles
    where user_id = auth.uid()
      and role = 'admin'
  );
$$;

-- 2) Grants & RLS on user-owned tables (library_entries, watch_events, critical_ratings, user_preferences, sync_state)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'library_entries',
    'watch_events',
    'critical_ratings',
    'user_preferences',
    'sync_state'
  ] loop
    if to_regclass('public.' || tbl) is not null then
      execute format('grant all privileges on table public.%I to service_role', tbl);
      execute format('grant select, insert, update, delete on table public.%I to authenticated', tbl);
      execute format('alter table public.%I enable row level security', tbl);
      execute format('drop policy if exists %I on public.%I', 'Atlas owner full access ' || tbl, tbl);
      execute format(
        'create policy %I on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
        'Atlas owner full access ' || tbl,
        tbl
      );
    end if;
  end loop;
end $$;

-- 3) Grants & RLS on shared cache tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array['chapter_references', 'atlas_media_cache'] loop
    if to_regclass('public.' || tbl) is not null then
      execute format('grant all privileges on table public.%I to service_role', tbl);
      execute format('grant select on table public.%I to authenticated', tbl);
      execute format('alter table public.%I enable row level security', tbl);
    end if;
  end loop;
end $$;

-- 4) Grants & RLS on admin/invite tables
grant all privileges on table public.atlas_profiles to service_role;
grant select on table public.atlas_profiles to authenticated;
alter table public.atlas_profiles enable row level security;

drop policy if exists "Users read own profile or admin reads all" on public.atlas_profiles;
create policy "Users read own profile or admin reads all"
  on public.atlas_profiles
  for select
  to authenticated
  using (auth.uid() = user_id or public.is_atlas_admin());

grant all privileges on table public.atlas_invites to service_role;
grant select, insert, update, delete on table public.atlas_invites to authenticated;
alter table public.atlas_invites enable row level security;

drop policy if exists "Only admin manages invites" on public.atlas_invites;
create policy "Only admin manages invites"
  on public.atlas_invites
  for all
  to authenticated
  using (public.is_atlas_admin())
  with check (public.is_atlas_admin());

-- 5) Bootstrap owner account as Admin
insert into public.atlas_profiles (user_id, email, role)
select id, lower(email), 'admin'
from auth.users
where lower(email) = 'rodrigotomasi.sl@gmail.com'
on conflict (user_id) do update
  set role = 'admin',
      email = excluded.email,
      updated_at = now();

-- 6) Ensure PostgREST reloads schema cache immediately
notify pgrst, 'reload schema';
