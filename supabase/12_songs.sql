-- ============================================================
--  예배 자막 — «찬양 모음» (자주 부르는 찬양의 가사를 저장해 두는 곳)
--  Supabase SQL Editor 에 붙여넣고 «Run» 한 번.
--  (몇 번을 다시 실행해도 안전합니다)
--
--  자막 화면에서 가사를 적고 «저장» 을 누르면 여기에 쌓이고,
--  다음부터는 제목만 골라 불러옵니다.
--  로그인한 교사진만 보고·고칠 수 있습니다.
-- ============================================================

create table if not exists public.songs (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  lyrics      text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- 같은 제목으로 두 번 저장되지 않게
create unique index if not exists songs_title_uniq on public.songs (title);

drop trigger if exists songs_touch on public.songs;
create trigger songs_touch before update on public.songs
  for each row execute function public.touch_updated_at();

-- ── RLS — 로그인한 교사진만 ─────────────────────────────────
alter table public.songs enable row level security;
drop policy if exists songs_staff on public.songs;
create policy songs_staff on public.songs for all
  using (public.is_staff()) with check (public.is_staff());

grant select, insert, update, delete on public.songs to authenticated;

-- ============================================================
--  다 됐습니다. 자막 화면의 찬양 칸에서 제목을 적고 «저장» 해 보세요.
-- ============================================================
