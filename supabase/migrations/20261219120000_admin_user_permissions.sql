-- Manga Atlas: Admin User Management, Status & Granular Permissions
-- Safe, idempotent migration for existing Supabase projects

alter table public.atlas_profiles
  add column if not exists display_name text;

alter table public.atlas_profiles
  add column if not exists status text not null default 'active';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'atlas_profiles_status_check'
      and conrelid = 'public.atlas_profiles'::regclass
  ) then
    alter table public.atlas_profiles
      add constraint atlas_profiles_status_check
      check (status in ('active', 'suspended'));
  end if;
end $$;

alter table public.atlas_profiles
  add column if not exists permissions jsonb not null default '{}'::jsonb;

-- Ensure owner account always remains active admin with full permissions
update public.atlas_profiles
set
  role = 'admin',
  status = 'active',
  permissions = jsonb_build_object(
    'canAccessDiscover', true,
    'canImportExternal', true,
    'canSyncLists', true,
    'canManageInvites', true,
    'canAccessAudit', true
  ),
  updated_at = now()
where lower(email) = 'rodrigotomasi.sl@gmail.com';
