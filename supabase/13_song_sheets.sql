-- ============================================================
--  예배 자막 — «찬양 모음» 의 악보 그림 (한 곡에 여러 장)
--  12_songs.sql 다음에, Supabase SQL Editor 에 붙여넣고 «Run» 한 번.
--  (몇 번을 다시 실행해도 안전합니다)
--
--  · 악보는 «비공개» 저장소에 «곡 id/올린시각.jpg» 로 저장됩니다.
--  · 로그인한 교사진만 보고 · 올리고 · 지울 수 있습니다.
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('song-sheets', 'song-sheets', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "song_sheets_read"   on storage.objects;
drop policy if exists "song_sheets_insert" on storage.objects;
drop policy if exists "song_sheets_update" on storage.objects;
drop policy if exists "song_sheets_delete" on storage.objects;

create policy "song_sheets_read" on storage.objects for select
  using (bucket_id = 'song-sheets' and public.is_staff());

create policy "song_sheets_insert" on storage.objects for insert
  with check (bucket_id = 'song-sheets' and public.is_staff());

create policy "song_sheets_update" on storage.objects for update
  using (bucket_id = 'song-sheets' and public.is_staff())
  with check (bucket_id = 'song-sheets' and public.is_staff());

create policy "song_sheets_delete" on storage.objects for delete
  using (bucket_id = 'song-sheets' and public.is_staff());

-- 확인
-- select id, public, file_size_limit from storage.buckets where id = 'song-sheets';
