-- Manga Atlas: Role-based Admin Access & Weekend User Invites
-- Safe, idempotent migration for existing Supabase projects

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

alter table public.atlas_profiles enable row level security;
alter table public.atlas_invites enable row level security;

drop policy if exists "Users read own profile or admin reads all" on public.atlas_profiles;
create policy "Users read own profile or admin reads all"
  on public.atlas_profiles
  for select
  to authenticated
  using (auth.uid() = user_id or public.is_atlas_admin());

drop policy if exists "Only admin manages invites" on public.atlas_invites;
create policy "Only admin manages invites"
  on public.atlas_invites
  for all
  to authenticated
  using (public.is_atlas_admin())
  with check (public.is_atlas_admin());

-- Bootstrap owner account as Admin if already registered in auth.users
insert into public.atlas_profiles (user_id, email, role)
select id, lower(email), 'admin'
from auth.users
where lower(email) = 'rodrigotomasi.sl@gmail.com'
on conflict (user_id) do update
  set role = 'admin',
      email = excluded.email,
      updated_at = now();
