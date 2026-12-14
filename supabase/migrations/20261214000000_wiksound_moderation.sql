begin;

create schema if not exists wiksound_private;
revoke all on schema wiksound_private from public, anon, authenticated;

create table wiksound_private.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.sounds
  add column public_id uuid not null default gen_random_uuid() unique,
  add column status text not null default 'published'
    check (status in ('uploading', 'pending', 'published', 'removed')),
  add column source text not null default '',
  add column keywords text not null default '',
  add column storage_bucket text not null default 'sounds';

alter table public.sounds alter column status set default 'pending';

create index wiksound_published_created
  on public.sounds (created_at desc, public_id) where status = 'published';
create unique index wiksound_submission_path
  on public.sounds (file_name) where storage_bucket = 'wiksound-submissions';

create table public.sound_reports (
  id uuid primary key default gen_random_uuid(),
  sound_id uuid not null references public.sounds(public_id) on delete cascade,
  reason text not null check (reason in ('copyright', 'duplicate', 'inappropriate', 'other')),
  note text not null check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index wiksound_reports_sound_id on public.sound_reports (sound_id);
create unique index wiksound_open_report
  on public.sound_reports (sound_id, reason, note) where resolved_at is null;

create function public.wiksound_is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from wiksound_private.admins where user_id = (select auth.uid())
  );
$$;

alter table public.sounds enable row level security;
alter table public.sound_reports enable row level security;

-- Replace earlier Wiksound policies, including any permissive upload or admin policies.
do $$
declare rule record;
begin
  for rule in select policyname from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'sounds'
  loop
    execute format('drop policy %I on public.sounds', rule.policyname);
  end loop;
end;
$$;

revoke all on public.sounds, public.sound_reports from public, anon, authenticated;
grant select on public.sounds to anon, authenticated;
grant update (title, source, keywords, status), delete on public.sounds to authenticated;
grant select, update (resolved_at) on public.sound_reports to authenticated;

create policy wiksound_sound_read on public.sounds for select to anon, authenticated
  using (status = 'published' or (select public.wiksound_is_admin()));
create policy wiksound_sound_update on public.sounds for update to authenticated
  using ((select public.wiksound_is_admin())) with check ((select public.wiksound_is_admin()));
create policy wiksound_sound_delete on public.sounds for delete to authenticated
  using ((select public.wiksound_is_admin()) and status = 'removed');
create policy wiksound_report_admin_read on public.sound_reports for select to authenticated
  using ((select public.wiksound_is_admin()));
create policy wiksound_report_admin_update on public.sound_reports for update to authenticated
  using ((select public.wiksound_is_admin())) with check ((select public.wiksound_is_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wiksound-submissions', 'wiksound-submissions', false, 10485760,
  array['audio/mpeg', 'audio/wav', 'audio/ogg']);

create function public.wiksound_storage_allowed(object_path text, expected_status text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sounds
    where storage_bucket = 'wiksound-submissions'
      and file_name = object_path
      and status = expected_status
      and (expected_status = 'published' or created_at >= now() - interval '1 day')
  ) and expected_status in ('uploading', 'published');
$$;

-- Restrictive policies keep existing broad Storage policies from bypassing moderation.
create policy wiksound_storage_read_guard on storage.objects as restrictive
  for select to anon, authenticated using (
    bucket_id <> 'wiksound-submissions' or (select public.wiksound_is_admin())
      or public.wiksound_storage_allowed(name, 'published')
  );
create policy wiksound_storage_insert_guard on storage.objects as restrictive
  for insert to anon, authenticated with check (
    case bucket_id
      when 'wiksound-submissions' then public.wiksound_storage_allowed(name, 'uploading')
      when 'sounds' then (select public.wiksound_is_admin())
      else true
    end
  );
create policy wiksound_storage_update_guard on storage.objects as restrictive
  for update to anon, authenticated
  using (bucket_id not in ('sounds', 'wiksound-submissions'))
  with check (bucket_id not in ('sounds', 'wiksound-submissions'));
create policy wiksound_storage_delete_guard on storage.objects as restrictive
  for delete to anon, authenticated using (
    bucket_id not in ('sounds', 'wiksound-submissions') or (select public.wiksound_is_admin())
  );

create policy wiksound_storage_read on storage.objects for select to anon, authenticated
  using (
    (bucket_id = 'wiksound-submissions' and public.wiksound_storage_allowed(name, 'published'))
    or (bucket_id in ('sounds', 'wiksound-submissions') and (select public.wiksound_is_admin()))
  );
create policy wiksound_storage_insert on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'wiksound-submissions' and public.wiksound_storage_allowed(name, 'uploading'));
create policy wiksound_storage_delete on storage.objects for delete to authenticated
  using (bucket_id in ('sounds', 'wiksound-submissions') and (select public.wiksound_is_admin()));

create function public.wiksound_reserve_sound(
  sound_key uuid, title_input text, category_input text, source_input text,
  keywords_input text, extension_input text
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  object_path text := sound_key::text || '.' || extension_input;
  saved_path text;
begin
  if sound_key is null
    or coalesce(char_length(btrim(title_input)), 0) not between 1 and 120
    or coalesce(char_length(btrim(source_input)), 0) not between 1 and 500
    or coalesce(char_length(btrim(keywords_input)), 0) > 300
    or coalesce(extension_input, '') not in ('mp3', 'wav', 'ogg')
    or coalesce(category_input, '') not in
      ('Сонгодог meme', 'Хөөмий / Дуу', 'Кино', 'Спорт', 'Reaction', 'Бусад')
  then
    raise exception 'Invalid sound submission';
  end if;

  insert into public.sounds
    (public_id, title, category, source, keywords, file_name, file_url, storage_bucket, status)
  values
    (sound_key, btrim(title_input), category_input, btrim(source_input),
     coalesce(btrim(keywords_input), ''), object_path, '', 'wiksound-submissions', 'uploading')
  on conflict (public_id) do nothing;

  select file_name into saved_path from public.sounds
    where public_id = sound_key and storage_bucket = 'wiksound-submissions'
      and file_name = object_path and status in ('uploading', 'pending', 'published');
  if not found then raise exception 'Sound submission unavailable'; end if;
  return saved_path;
end;
$$;

create function public.wiksound_finish_sound(sound_key uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  submission record;
begin
  select status, file_name into submission from public.sounds
    where public_id = sound_key and storage_bucket = 'wiksound-submissions'
    for update;
  if not found or submission.status = 'removed' then
    raise exception 'Sound submission unavailable';
  end if;
  if submission.status in ('pending', 'published') then return; end if;
  if not exists (
    select 1 from storage.objects where bucket_id = 'wiksound-submissions' and name = submission.file_name
  ) then
    raise exception 'Uploaded file unavailable';
  end if;
  update public.sounds set status = 'pending' where public_id = sound_key;
end;
$$;

create function public.wiksound_report_sound(sound_key uuid, reason_input text, note_input text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(reason_input, '') not in ('copyright', 'duplicate', 'inappropriate', 'other')
    or coalesce(char_length(btrim(note_input)), 0) > 500
    or not exists (select 1 from public.sounds where public_id = sound_key and status = 'published')
  then
    raise exception 'Invalid sound report';
  end if;
  insert into public.sound_reports (sound_id, reason, note)
    values (sound_key, reason_input, coalesce(btrim(note_input), ''))
    on conflict (sound_id, reason, note) where resolved_at is null do nothing;
end;
$$;

revoke all on function public.wiksound_is_admin(),
  public.wiksound_storage_allowed(text, text),
  public.wiksound_reserve_sound(uuid, text, text, text, text, text),
  public.wiksound_finish_sound(uuid),
  public.wiksound_report_sound(uuid, text, text) from public, anon, authenticated;
grant execute on function public.wiksound_is_admin(),
  public.wiksound_storage_allowed(text, text),
  public.wiksound_reserve_sound(uuid, text, text, text, text, text),
  public.wiksound_finish_sound(uuid),
  public.wiksound_report_sound(uuid, text, text) to anon, authenticated;

commit;
