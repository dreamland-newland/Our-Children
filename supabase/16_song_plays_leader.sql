-- ============================================================
--  지난 송리스트 — 예배마다 «인도자» · «설명» 적기
--  15_song_tempo_plays.sql 다음에, Supabase SQL Editor 에 붙여넣고 «Run» 한 번.
--  (몇 번을 다시 실행해도 안전합니다)
--
--  · 그날 찬양을 인도한 사람의 이름을 남깁니다 (보통 간사 · 선생님).
--  · 그날 예배에 대한 짧은 설명(성탄 예배, 수련회 둘째 날 …)도 남길 수 있습니다.
--  · 자막 PPT 를 다시 만들어도 적어 둔 인도자 · 설명은 그대로 남습니다.
-- ============================================================

alter table public.song_plays add column if not exists leader text;
alter table public.song_plays add column if not exists note text;
