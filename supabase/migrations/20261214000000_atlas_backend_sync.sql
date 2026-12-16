-- Manga Atlas: Backend sync caches, chapter catalog & hardened RLS policies
-- Idempotent migration safe to re-run on existing Supabase project

create table if not exists public.chapter_references (
  anilist_id integer primary key,
  original_chapters integer,
  translated_chapters integer,
  original_source text,
  translation_source text,
  translation_url text,
  publication_status text,
  mangabaka_id integer,
  error_message text,
  checked_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.chapter_references
  add column if not exists publication_status text,
  add column if not exists mangabaka_id integer,
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.atlas_media_cache (
  cache_key text primary key,
  media_type text not null check (media_type in ('MANGA', 'ANIME')),
  anilist_id integer not null,
  payload jsonb not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists atlas_media_cache_expires_idx
  on public.atlas_media_cache (expires_at);

alter table public.chapter_references enable row level security;
alter table public.atlas_media_cache enable row level security;

-- Authenticated users can read shared catalog caches; writes happen only via service_role in Edge Functions
drop policy if exists "Authenticated read chapter_references" on public.chapter_references;
create policy "Authenticated read chapter_references"
  on public.chapter_references
  for select
  to authenticated
  using (true);

drop policy if exists "Authenticated read atlas_media_cache" on public.atlas_media_cache;
create policy "Authenticated read atlas_media_cache"
  on public.atlas_media_cache
  for select
  to authenticated
  using (true);

-- Allow Jellyfin alongside Crunchyroll in watch_events if an older CHECK constraint exists
do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conname = 'watch_events_source_check'
      and conrelid = 'public.watch_events'::regclass
  ) then
    alter table public.watch_events drop constraint watch_events_source_check;
    alter table public.watch_events
      add constraint watch_events_source_check check (source in ('crunchyroll', 'jellyfin'));
  end if;
exception
  when undefined_table then
    null;
end $$;
