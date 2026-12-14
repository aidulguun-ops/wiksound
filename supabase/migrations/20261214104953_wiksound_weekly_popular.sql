begin;

create table wiksound_private.sound_plays (
  played_on date not null,
  sound_id uuid not null references public.sounds(public_id) on delete cascade,
  browser_hash uuid not null,
  primary key (played_on, sound_id, browser_hash)
);

create index sound_plays_sound_id on wiksound_private.sound_plays (sound_id);
alter table wiksound_private.sound_plays enable row level security;
revoke all on wiksound_private.sound_plays from public, anon, authenticated;

create function public.wiksound_record_play(sound_key uuid, browser_key uuid)
returns void
language sql security definer set search_path = ''
as $$
  with local_date as (
    select (now() at time zone 'Asia/Ulaanbaatar')::date as played_on
  )
  insert into wiksound_private.sound_plays (played_on, sound_id, browser_hash)
  select local_date.played_on, sound.public_id,
    md5(browser_key::text || ':' || local_date.played_on::text || ':' || sound.public_id::text)::uuid
  from public.sounds as sound
  cross join local_date
  where sound.public_id = sound_key and sound.status = 'published' and browser_key is not null
  on conflict (played_on, sound_id, browser_hash) do nothing;
$$;

create function public.wiksound_weekly_popular()
returns table (sound_id uuid, play_count bigint)
language sql stable security definer set search_path = ''
as $$
  with week_start as (
    select date_trunc('week', now() at time zone 'Asia/Ulaanbaatar')::date as monday
  )
  select play.sound_id, count(*) as play_count
  from wiksound_private.sound_plays as play
  join public.sounds as sound on sound.public_id = play.sound_id and sound.status = 'published'
  cross join week_start
  where play.played_on >= week_start.monday and play.played_on < week_start.monday + 7
  group by play.sound_id, sound.created_at
  order by play_count desc, sound.created_at desc nulls last, play.sound_id
  limit 5;
$$;

revoke all on function public.wiksound_record_play(uuid, uuid),
  public.wiksound_weekly_popular() from public, anon, authenticated;
grant execute on function public.wiksound_record_play(uuid, uuid),
  public.wiksound_weekly_popular() to anon, authenticated;

commit;
