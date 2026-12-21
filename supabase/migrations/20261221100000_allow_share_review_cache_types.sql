-- Manga Atlas: Ensure atlas_media_cache exists and allows SHARE and REVIEW cache rows
-- Fixes "Could not find the table 'public.atlas_media_cache' in the schema cache"
-- and silent check-constraint rejections when saving public share slugs and community reviews.
-- Idempotent and safe to run multiple times.

create table if not exists public.atlas_media_cache (
  cache_key text primary key,
  media_type text not null check (media_type in ('MANGA', 'ANIME', 'SHARE', 'REVIEW')),
  anilist_id integer not null default 0,
  payload jsonb not null,
  expires_at timestamptz not null default '2099-12-31T23:59:59.000Z',
  updated_at timestamptz not null default now()
);

create index if not exists atlas_media_cache_expires_idx
  on public.atlas_media_cache (expires_at);

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.atlas_media_cache'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%media_type%'
  loop
    execute format('alter table public.atlas_media_cache drop constraint %I', c_name);
  end loop;

  alter table public.atlas_media_cache
    add constraint atlas_media_cache_media_type_check
    check (media_type in ('MANGA', 'ANIME', 'SHARE', 'REVIEW'));
end $$;

alter table public.atlas_media_cache enable row level security;

drop policy if exists "Authenticated read atlas_media_cache" on public.atlas_media_cache;
create policy "Authenticated read atlas_media_cache"
  on public.atlas_media_cache
  for select
  to authenticated
  using (true);

grant select on table public.atlas_media_cache to authenticated;
grant all on table public.atlas_media_cache to service_role;

-- Reload PostgREST schema cache
notify pgrst, 'reload schema';
