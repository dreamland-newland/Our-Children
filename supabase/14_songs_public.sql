-- ============================================================
--  찬양 모음 · 악보를 «로그인하지 않아도 보기» 로 열기
--  12_songs.sql · 13_song_sheets.sql 다음에, Supabase SQL Editor 에 붙여넣고 «Run» 한 번.
--  (몇 번을 다시 실행해도 안전합니다)
--
--  · 누구나 볼 수만 있습니다. 저장 · 고치기 · 지우기는 그대로 로그인한 교사진만.
--  · 악보 그림도 누구나 볼 수 있게 됩니다 (사이트 주소를 아는 사람 누구나).
--
--  되돌리려면 맨 아래 «되돌리기» 두 줄만 실행하세요.
-- ============================================================

-- 가사: 누구나 읽기
drop policy if exists songs_public_read on public.songs;
create policy songs_public_read on public.songs for select using (true);
grant select on public.songs to anon;

-- 악보 그림: 누구나 읽기 (목록 보기 + 잠깐 쓰는 링크 받기)
drop policy if exists "song_sheets_public_read" on storage.objects;
create policy "song_sheets_public_read" on storage.objects for select
  using (bucket_id = 'song-sheets');

-- ── 되돌리기 (다시 교사진만 보게) ───────────────────────────
-- drop policy if exists songs_public_read on public.songs;
-- drop policy if exists "song_sheets_public_read" on storage.objects;
