-- ============================================================
--  찬양 — «분류(빠른 · 느린)» 와 «부른 기록»
--  12_songs.sql 다음에, Supabase SQL Editor 에 붙여넣고 «Run» 한 번.
--  (몇 번을 다시 실행해도 안전합니다)
--
--  · 분류: 곡마다 빠른 / 느린 / (비워 두면 미분류)
--  · 부른 기록: 자막 PPT 를 만들 때 «예배 날짜 · 몇 번째 찬양 · 곡» 을 남깁니다.
--    같은 날짜로 다시 만들면 그날 기록을 새로 덮어씁니다.
--  · 로그인한 교사진만 보고 · 고칠 수 있습니다.
-- ============================================================

-- 분류
alter table public.songs add column if not exists tempo text;
alter table public.songs drop constraint if exists songs_tempo_check;
alter table public.songs add constraint songs_tempo_check check (tempo is null or tempo in ('fast', 'slow'));

-- 부른 기록
create table if not exists public.song_plays (
  id            uuid primary key default gen_random_uuid(),
  worship_date  date not null,
  slot          text not null,                 -- 찬양 1 · 찬양 2 · … · 결단 찬양
  song_id       uuid references public.songs(id) on delete set null,
  title         text not null,                 -- 곡을 지우거나 이름을 바꿔도 기록은 남게
  created_at    timestamptz not null default now()
);
create unique index if not exists song_plays_date_slot on public.song_plays (worship_date, slot);
create index if not exists song_plays_song on public.song_plays (song_id);

alter table public.song_plays enable row level security;
drop policy if exists song_plays_staff on public.song_plays;
create policy song_plays_staff on public.song_plays for all
  using (public.is_staff()) with check (public.is_staff());

grant select, insert, update, delete on public.song_plays to authenticated;

-- ============================================================
--  다 됐습니다. 찬양 화면에서 «빠른 · 느린» 을 골라 보세요.
--  부른 기록은 이제부터 만드는 자막 PPT 부터 쌓입니다.
-- ============================================================
