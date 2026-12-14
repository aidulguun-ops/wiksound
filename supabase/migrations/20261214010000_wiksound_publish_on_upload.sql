begin;

create or replace function public.wiksound_finish_sound(sound_key uuid)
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
  if submission.status = 'published' then return; end if;
  if not exists (
    select 1 from storage.objects where bucket_id = 'wiksound-submissions' and name = submission.file_name
  ) then
    raise exception 'Uploaded file unavailable';
  end if;
  update public.sounds set status = 'published' where public_id = sound_key;
end;
$$;

-- Publish completed submissions sent before this change.
update public.sounds as sound set status = 'published'
where sound.status = 'pending' and sound.storage_bucket = 'wiksound-submissions'
  and exists (
    select 1 from storage.objects as object
    where object.bucket_id = sound.storage_bucket and object.name = sound.file_name
  );

commit;
