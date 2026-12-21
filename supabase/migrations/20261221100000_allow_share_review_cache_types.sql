-- Manga Atlas: Allow SHARE and REVIEW cache rows in atlas_media_cache
-- Fixes silent check-constraint rejections when saving public share slugs and community reviews.
-- Idempotent and safe to run multiple times.

do $$
declare
  c_name text;
begin
  if to_regclass('public.atlas_media_cache') is not null then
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
  end if;
end $$;

-- Reload PostgREST schema cache
notify pgrst, 'reload schema';
