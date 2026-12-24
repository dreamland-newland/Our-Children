// ============================================================
//  데이터 계층
//  · Supabase 가 설정돼 있으면 → 실제 서버 (supabaseAdapter)
//  · 비어 있으면            → 데모 모드 (demoAdapter, 이 브라우저에만 저장)
//  두 어댑터는 같은 인터페이스를 가지므로 화면 코드는 동일합니다.
// ============================================================

import {
  SUPABASE_URL, SUPABASE_ANON_KEY, ID_EMAIL_DOMAIN, PUBLIC_SCOPE, SCHOOL_YEAR_START_MONTH,
} from "./config.js";
import { digits, loadScript, toast } from "./ui.js";

export const state = {
  mode: "demo",          // 'supabase' | 'demo'
  ready: false,
  students: [],
  teachers: [],
  versions: [],          // 셀편성 버전 (최신순)
  cells: [],             // 모든 버전의 셀
  members: [],           // { version_id, cell_id, student_id, role }
  versionId: null,       // 화면에서 보고 있는 버전
  profile: null,         // 승인된 로그인 사용자
  pending: null,         // 승인 대기 중인 신청 (로그인은 안 된 상태)
  pendingCount: 0,       // 관리자가 처리해야 할 가입 신청 수
  roleOptions: [],       // 교사·간사 직함 목록 [{id,label,sort_order}] (관리자가 추가/삭제/수정)

  // ── 출석부 (supabase/10_attendance.sql) ──
  attendReady: false,    // 출석부 표가 서버에 만들어져 있는가
  attendEvents: [],      // 모임 목록 (최근 것부터) — 주일예배·수련회·행사
  attendQuotes: [],      // 당겨서 새로고침할 때 뜨는 문구 (관리자가 관리)
  attendGuests: [],      // «처음 온 아이» — 친구 따라왔거나 교회를 둘러보러 온 아이
  guestCounts: {},       // 손님 id → 지금까지 출석한 횟수
  guestLastOn: {},       // 손님 id → 마지막으로 온 날 (yyyy-mm-dd)
  //  개요 화면에서 «지난 주일에 몇 명 왔나» 를 점으로 보여 주려고 한 번만 받아 둡니다
  attendRecent: { loaded: false, event: null, present: [] },
};

/** «최근에 왔던 아이» 를 몇 주까지 보여 줄지 */
export const GUEST_RECENT_WEEKS = 4;

/** 몇 번 이상 나오면 «교적부에 등록할까요?» 하고 물어볼지 */
export const ENROLL_AFTER = 4;
/** 아직 교적부에 넣지 않았고, 물어볼 때가 된 아이들 */
export const guestsToEnroll = () => state.attendGuests.filter(
  (g) => !g.enrolled_student_id && !g.dismissed && (state.guestCounts[g.id] || 0) >= ENROLL_AFTER);

// ════════════════════════════════════════════════════════════
//  출석부 — 날짜 이름표
//  «9/20 (9월 3주차)» 처럼 적습니다.
//  주차는 «그 달의 몇 번째 같은 요일인가» 로 셉니다.
//  (일요일이면 곧 «몇째 주일» 이 됩니다 — 6일=1주차, 13일=2주차, 20일=3주차 …)
// ════════════════════════════════════════════════════════════
export const ymd = (d = new Date()) => {
  const t = new Date(d);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
};
export const parseYmd = (s) => {
  const [y, m, d] = String(s).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
export const weekOfMonth = (s) => Math.ceil(parseYmd(s).getDate() / 7);
const WD = ["일", "월", "화", "수", "목", "금", "토"];
/** «9/20 (9월 3주차)» */
export function dateLabel(s) {
  const d = parseYmd(s);
  return `${d.getMonth() + 1}/${d.getDate()} (${d.getMonth() + 1}월 ${weekOfMonth(s)}주차)`;
}
/** «9/20 (일)» — 좁은 자리에 쓰는 짧은 이름표 */
export const dateShort = (s) => {
  const d = parseYmd(s);
  return `${d.getMonth() + 1}/${d.getDate()} (${WD[d.getDay()]})`;
};
/** 모임 한 줄 이름 — 주일예배는 종류만, 행사·수련회는 이름까지 */
export const eventName = (ev) =>
  !ev ? "" : (ev.title ? `${ev.kind} · ${ev.title}` : ev.kind);
/** 그 날짜가 속한 «그 주 일요일» (일요일이면 그날 그대로) */
export function sundayOf(d = new Date()) {
  const t = new Date(d); t.setHours(12, 0, 0, 0);
  t.setDate(t.getDate() - t.getDay());
  return ymd(t);
}
export const ATTEND_KINDS = ["주일예배", "수련회", "행사"];

// 교회에 아직 직함 목록이 없을 때(맨 처음) 채워 두는 기본값
export const DEFAULT_ROLE_OPTIONS = ["담임목사", "교역자", "사모", "교사", "간사"];
/** 지금 쓰는 직함 이름 목록 (순서대로) — 목록이 아직 없으면 기본값 */
export const roleLabels = () =>
  state.roleOptions.length ? state.roleOptions.map((r) => r.label) : DEFAULT_ROLE_OPTIONS;
/** 직함 이름 → 표시 순서 (모르는 직함은 맨 뒤) */
export const roleOptionRank = (label) => {
  const i = roleLabels().indexOf(label);
  return i < 0 ? 99 : i;
};

export const isConfigured = () => !!(SUPABASE_URL && SUPABASE_ANON_KEY);
// ════════════════════════════════════════════════════════════
//  학년 — 생년월일에서 자동으로 계산합니다
//  · 학년 칸을 비워두면 자동, 직접 적으면 적은 값이 그대로 쓰입니다
//  · 고3을 지나면 «졸업(청년부)» 이 되어 교적에서 자연스럽게 빠집니다
// ════════════════════════════════════════════════════════════
const AGE_GRADE = { 12: "예비중1", 13: "중1", 14: "중2", 15: "중3", 16: "고1", 17: "고2", 18: "고3" };

/** 오늘이 몇 학년도인가 (3월 시작 기준) */
export function schoolYear(d = new Date()) {
  return d.getMonth() + 1 >= SCHOOL_YEAR_START_MONTH ? d.getFullYear() : d.getFullYear() - 1;
}

/** 생년월일(또는 연도만) → 올해 학년 (초등 이하는 null, 고3 넘으면 '졸업') */
export function autoGrade(birth, sy = schoolYear()) {
  if (!birth) return null;
  const by = Number(String(birth).slice(0, 4));
  if (!by) return null;
  const n = sy - by;
  if (n < 12) return null;
  return AGE_GRADE[n] || "졸업";
}

/** 태어난 해 — 생년월일이 있으면 거기서, 없으면 «출생연도» 칸에서 */
export const birthYearOf = (s) =>
  (s?.birth ? Number(String(s.birth).slice(0, 4)) : Number(s?.birth_year)) || null;

/** 학년 — 직접 적어둔 값이 있으면 그 값, 없으면 태어난 해에서 계산 */
export const gradeOf = (s) => (s?.grade || autoGrade(birthYearOf(s)));
/** 학년이 자동으로 정해진 아이인가 */
export const isAutoGrade = (s) => !s?.grade && !!autoGrade(birthYearOf(s));
/** «2026학년도 기준 중3» 처럼 풀어 쓴 학년 (1~2월에 헷갈리지 않도록) */
export const gradeWithYear = (s, sy = schoolYear()) => {
  const g = s?.grade || autoGrade(birthYearOf(s), sy);
  return g ? `${sy}학년도 기준 ${g}` : null;
};
/** 청소년부를 마쳤는가 (청년부로 올라감) */
export const isGraduated = (s) => gradeOf(s) === "졸업";
/** 상태 — 졸업은 나이에서 자동, 장기결석·전출은 직접 지정 */
export const statusOf = (s) => {
  if (s?.status === "장기결석" || s?.status === "전출") return s.status;
  return isGraduated(s) ? "졸업" : "재적";
};
/** 지금 청소년부에 있는 아이인가 (졸업·전출 제외) */
export const isActive = (s) => { const st = statusOf(s); return st === "재적" || st === "장기결석"; };

// ── 사진 «원본» (다시 자르기용) ─────────────────────────────
//  잘린 사진과 함께 원본을 한 장 더 올려 둡니다 — 그래야 다시 자를 때 여백이 남아 있습니다.
//  «원본의 어느 부분을 잘랐는지» 는 잘린 사진 이름에 적어 둡니다 (표를 따로 만들지 않으려고요).
//    잘린 사진:  <id>/<시각>.c<x>_<y>_<w>.jpg   (x·y·w 는 원본 가로·세로에 대한 비율)
//    원본:       <id>/<시각>.orig.jpg
//  이름에 이 표시가 없는 사진은 예전에 올린 것이라 원본이 없습니다 — 잘린 사진으로 다시 자릅니다.
const CROP_RE = /^(.*\/(\d+))\.c([\d.]+)_([\d.]+)_([\d.]+)\.jpg$/;
const cropTag = (c) => `.c${[c.x, c.y, c.w].map((v) => Math.max(0, Number(v) || 0).toFixed(4)).join("_")}`;
export function parsePhotoPath(path) {
  const m = CROP_RE.exec(path || "");
  return m ? { orig: `${m[1]}.orig.jpg`, crop: { x: +m[3], y: +m[4], w: +m[5] } } : null;
}
/** 사진을 바꾸거나 지울 때 같이 치워야 할 파일들 (잘린 사진 + 원본) */
const photoFiles = (path) => {
  if (!path) return [];
  const p = parsePhotoPath(path);
  return p ? [path, p.orig] : [path];
};
/** 잘린 사진에 원본이 붙어 있는가 (ui.js 의 cropImage 가 붙여 줍니다) */
const hasOriginal = (blob) => blob?.original instanceof Blob && !!blob.crop;

/** 학생 id → 볼 수 있는 사진 주소 (비로그인이면 비어 있음) */
export const photoUrls = new Map();
export const photoOf = (studentId) => photoUrls.get(studentId) || null;
export const PHOTO_BUCKET = "student-photos";
/** 교사·간사 id → 볼 수 있는 사진 주소 (학생과 같은 방식, 버킷만 따로) */
export const teacherPhotoUrls = new Map();
export const teacherPhotoOf = (teacherId) => teacherPhotoUrls.get(teacherId) || null;
export const TEACHER_PHOTO_BUCKET = "teacher-photos";
/** 찬양 모음의 악보 그림 — «곡 id/올린시각.jpg» (13_song_sheets.sql) */
export const SHEET_BUCKET = "song-sheets";
let songCols = "id,title,lyrics,updated_at,tempo";
let playCols = "worship_date,slot,song_id,title,leader,note";
const SQL16 = "인도자 · 설명 칸이 아직 없습니다. 관리자가 Supabase SQL Editor 에서 supabase/16_song_plays_leader.sql 을 한 번 실행해 주세요.";
const SQL15 = "분류 · 부른 기록이 아직 켜지지 않았습니다. 관리자가 Supabase SQL Editor 에서 supabase/15_song_tempo_plays.sql 을 한 번 실행해 주세요.";
const sheetExt = (blob) => ({ "image/png": "png", "image/webp": "webp" })[blob?.type] || "jpg";
/** 프라이버시 모드에서 비로그인 방문자에게 학생 민감정보를 가리는 중인가 */
export const isMasked = () => PUBLIC_SCOPE === "basic" && !isLoggedIn();
export const isLoggedIn = () => !!state.profile;
export const isAdmin = () => !!state.profile?.is_admin;

const phoneKey = (p) => digits(p).slice(-8);
const nameKey = (n) => String(n || "").replace(/\s/g, "").trim();
const maskPhone = (p) => {
  const d = digits(p);
  return d.length >= 8 ? `${d.slice(0, 3)}-****-${d.slice(-4)}` : "-";
};

// 프라이버시 모드일 때 비로그인 방문자가 읽을 수 있는 컬럼
const PUBLIC_STUDENT_COLS =
  "id,seq,name,gender,grade,school,birth,birth_year,is_promoted,status,created_at,updated_at";
const PUBLIC_TEACHER_COLS = "id,seq,name,role,birth_md,user_id,claimed_at,created_at";

// ════════════════════════════════════════════════════════════
//  Supabase 어댑터
// ════════════════════════════════════════════════════════════
let sb = null;

const supabaseAdapter = {
  async init() {
    // supabase-js 도 저장소에 포함돼 있습니다(assets/vendor/supabase.js).
    if (!window.supabase?.createClient) await loadScript("./assets/vendor/supabase.js");
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const { data } = await sb.auth.getSession();
    if (data?.session) await this.loadProfile();
  },

  /** 승인된 계정만 «로그인» 으로 칩니다. 승인 전이면 세션을 정리하고 대기 상태로 둡니다. */
  async loadProfile() {
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) { state.profile = null; return; }
    const { data } = await sb.from("profiles").select("*").eq("id", u.user.id).maybeSingle();
    if (!data) {                                   // 해제된 계정
      state.profile = null; state.pending = null;
      await sb.auth.signOut();
      return;
    }
    if (!data.approved) {                          // 아직 승인 전
      state.profile = null;
      // 로그아웃하기 «전에» 문의처(관리자 연락처)를 받아 둡니다 — 계정이 있어야 볼 수 있습니다
      let admins = [];
      try {
        const r = await sb.rpc("admin_contacts");
        admins = r.data || [];
      } catch { /* 없어도 안내는 뜹니다 */ }
      state.pending = { username: data.username, name: data.name,
                        created_at: data.created_at, admins };
      await sb.auth.signOut();                     // 서버도 막지만, 세션부터 정리합니다
      return;
    }
    state.pending = null;
    state.profile = data;
  },

  async refresh() {
    const limited = PUBLIC_SCOPE === "basic" && !isLoggedIn();
    const [v, c, m, t, s] = await Promise.all([
      sb.from("cell_versions").select("*").order("created_at", { ascending: false }),
      sb.from("cells").select("*").order("sort_order"),
      sb.from("cell_members").select("id,version_id,cell_id,student_id,role")
        // 05_cell_seat.sql 을 아직 실행하지 않았어도 화면이 열리도록
        .then((r) => (r.error && /role/.test(r.error.message || "")
          ? sb.from("cell_members").select("id,version_id,cell_id,student_id") : r)),
      // 교사 전화번호는 «전부 공개» 설정에서도 로그인해야 받아옵니다(계정 사칭 방지)
      sb.from("teachers").select(isLoggedIn() ? "*" : PUBLIC_TEACHER_COLS).order("seq"),
      sb.from("students").select(limited ? PUBLIC_STUDENT_COLS : "*").order("seq"),
    ]);
    for (const r of [v, c, m, t, s]) if (r.error) throw new Error(r.error.message);
    state.versions = v.data; state.cells = c.data; state.members = m.data;
    state.teachers = t.data; state.students = s.data;
    ensureVersion();
    await this.loadPhotoUrls();
    await this.loadTeacherPhotoUrls();
    await this.loadPendingCount();
    await this.loadRoleOptions();
    await this.loadAttendance();
  },

  // ── 출석부 ────────────────────────────────────────────
  //   supabase/10_attendance.sql 을 아직 실행하지 않은 교적부에서도
  //   다른 화면은 그대로 열리도록, 표가 없으면 조용히 «아직 꺼짐» 으로 둡니다.
  async loadAttendance() {
    state.attendReady = false; state.attendEvents = []; state.attendQuotes = [];
    state.attendRecent = { loaded: false, event: null, present: [] };
    if (!isLoggedIn()) return;
    const { data, error } = await sb.from("attend_events").select("*")
      .order("held_on", { ascending: false }).limit(500);
    if (error) return;
    state.attendReady = true;
    state.attendEvents = data || [];
    const q = await sb.from("attend_quotes").select("*").order("sort_order");
    if (!q.error) state.attendQuotes = q.data || [];
    await this.loadGuests();
  },

  /** «처음 온 아이» 와 그 아이들이 지금까지 몇 번 나왔는지
   *  (11_attendance_guests.sql 을 아직 실행하지 않았으면 조용히 비워 둡니다) */
  async loadGuests() {
    state.attendGuests = []; state.guestCounts = {}; state.guestLastOn = {};
    const { data, error } = await sb.from("attend_guests").select("*").order("first_on");
    if (error) return;
    state.attendGuests = data || [];
    if (!state.attendGuests.length) return;
    const m = await sb.from("attend_marks").select("guest_id,event_id").eq("present", true)
      .not("guest_id", "is", null);
    if (m.error) return;
    const day = {};
    state.attendEvents.forEach((e) => { day[e.id] = e.held_on; });
    const c = {}, last = {};
    (m.data || []).forEach((r) => {
      c[r.guest_id] = (c[r.guest_id] || 0) + 1;
      const d = day[r.event_id];
      if (d && (!last[r.guest_id] || d > last[r.guest_id])) last[r.guest_id] = d;
    });
    state.guestCounts = c; state.guestLastOn = last;
  },

  async saveGuest(row) {
    const { data, error } = await sb.from("attend_guests").upsert(row).select().single();
    if (error) throw new Error(translate(error.message));
    upsertLocalGuest(data);
    return data;
  },
  async deleteGuest(id) {
    const { error } = await sb.from("attend_guests").delete().eq("id", id);
    if (error) throw new Error(translate(error.message));
    state.attendGuests = state.attendGuests.filter((g) => g.id !== id);
    delete state.guestCounts[id]; delete state.guestLastOn[id];
  },
  /** 손님의 출석 표시 — 부분 인덱스라서 upsert 대신 찾아서 고칩니다 */
  async markGuest(eventId, guestId, patch) {
    const found = await sb.from("attend_marks").select("id,present")
      .eq("event_id", eventId).eq("guest_id", guestId).maybeSingle();
    if (found.error) throw new Error(translate(found.error.message));
    //  «누가 눌렀는지» 는 남기지 않습니다 — 누가 했는지가 중요한 기록이 아니라서요
    const body = { ...patch, marked_at: new Date().toISOString() };
    const r = found.data
      ? await sb.from("attend_marks").update(body).eq("id", found.data.id).select().single()
      : await sb.from("attend_marks")
          .insert({ event_id: eventId, guest_id: guestId, student_id: null, ...body })
          .select().single();
    if (r.error) throw new Error(translate(r.error.message));
    bumpGuestStat(guestId, state.attendEvents.find((e) => e.id === eventId)?.held_on,
                  !!found.data?.present, !!r.data.present);
    return r.data;
  },

  /** 그 날짜·종류의 모임을 찾고, 없으면 만듭니다 (동시에 둘이 눌러도 하나만 생깁니다) */
  async openEvent({ held_on, kind = "주일예배", title = "" }) {
    const find = () => sb.from("attend_events").select("*")
      .eq("held_on", held_on).eq("kind", kind).eq("title", title || "").maybeSingle();
    let { data, error } = await find();
    if (error) throw new Error(translate(error.message));
    if (!data) {
      const body = { held_on, kind, title: title || "", version_id: versionOn(held_on) };
      let ins = await sb.from("attend_events").insert(body).select().single();
      //  11_attendance_guests.sql 을 아직 실행하지 않았으면 version_id 칸이 없습니다 — 빼고 한 번 더
      if (ins.error && /version_id/.test(ins.error.message || "")) {
        const { version_id, ...plain } = body;
        ins = await sb.from("attend_events").insert(plain).select().single();
      }
      if (ins.error) {
        ({ data } = await find());                 // 찰나에 다른 분이 먼저 만든 경우
        if (!data) throw new Error(translate(ins.error.message));
      } else data = ins.data;
    }
    upsertLocalEvent(data);
    return data;
  },

  async saveEvent(row) {
    const { data, error } = await sb.from("attend_events")
      .update(row).eq("id", row.id)
      .select().single();
    if (error) throw new Error(translate(error.message));
    upsertLocalEvent(data);
    return data;
  },
  async deleteEvent(id) {
    const { error } = await sb.from("attend_events").delete().eq("id", id);
    if (error) throw new Error(translate(error.message));
    state.attendEvents = state.attendEvents.filter((e) => e.id !== id);
  },

  async listMarks(eventId) {
    const { data, error } = await sb.from("attend_marks").select("*").eq("event_id", eventId);
    if (error) throw new Error(translate(error.message));
    return data || [];
  },
  /** 한 아이의 «왔다/안 왔다» 또는 심방 기록을 저장합니다.
   *  한 번에 밀어 넣어 보고(빠릅니다), 서버가 거절하면
   *  «찾아서 고치기» 로 한 번 더 시도합니다 — 어떤 설정에서도 저장되도록. */
  async mark(eventId, studentId, patch) {
    const row = { event_id: eventId, student_id: studentId, ...patch,
                  marked_at: new Date().toISOString() };
    const { data, error } = await sb.from("attend_marks")
      .upsert(row, { onConflict: "event_id,student_id" }).select().single();
    if (!error) return data;

    const found = await sb.from("attend_marks").select("id")
      .eq("event_id", eventId).eq("student_id", studentId).maybeSingle();
    if (found.error) throw new Error(translate(error.message));
    const r = found.data
      ? await sb.from("attend_marks").update(row).eq("id", found.data.id).select().single()
      : await sb.from("attend_marks").insert(row).select().single();
    if (r.error) throw new Error(translate(r.error.message));
    return r.data;
  },
  /** 셀 하나를 한꺼번에 (전체 출석 / 전체 결석) */
  async markMany(eventId, studentIds, present) {
    if (!studentIds.length) return [];
    const now = new Date().toISOString();
    const rows = studentIds.map((student_id) => ({
      event_id: eventId, student_id, present, marked_at: now }));
    const { data, error } = await sb.from("attend_marks")
      .upsert(rows, { onConflict: "event_id,student_id" }).select();
    if (error) throw new Error(translate(error.message));
    return data || [];
  },

  /** 다른 선생님이 누른 것을 «바로» 받아 보기 (Supabase Realtime).
   *  켜져 있지 않아도 괜찮습니다 — 조용히 아무 일도 하지 않고, 자동 새로고침이 대신합니다. */
  watchMarks(eventId, onChange) {
    try {
      const ch = sb.channel(`attend-${eventId}`)
        .on("postgres_changes",
            { event: "*", schema: "public", table: "attend_marks", filter: `event_id=eq.${eventId}` },
            () => onChange())
        .subscribe();
      return () => { try { sb.removeChannel(ch); } catch { /* 이미 끊겼으면 그만 */ } };
    } catch { return () => {}; }
  },

  async addQuote(text) {
    const t = String(text || "").trim();
    if (!t) throw new Error("문구를 적어 주세요.");
    const next = Math.max(0, ...state.attendQuotes.map((q) => q.sort_order || 0)) + 1;
    const { error } = await sb.from("attend_quotes").insert({ text: t, sort_order: next });
    if (error) throw new Error(translate(error.message));
    await this.loadAttendance();
  },
  async deleteQuote(id) {
    const { error } = await sb.from("attend_quotes").delete().eq("id", id);
    if (error) throw new Error(translate(error.message));
    state.attendQuotes = state.attendQuotes.filter((q) => q.id !== id);
  },

  // ── 찬양 모음 (예배 자막 화면에서만 씁니다 — 그때그때 불러옵니다) ──
  async listSongs() {
    //  서버는 한 번에 1000줄까지만 내주므로, 곡이 많으면 나눠서 받습니다
    const all = [];
    for (let from = 0; ; from += 1000) {
      //  분류(tempo) 칸은 15_song_tempo_plays.sql 을 돌린 뒤에 생깁니다 — 없으면 빼고 다시 받습니다
      let { data, error } = await sb.from("songs").select(songCols)
        .order("title").order("id").range(from, from + 999);
      if (error && songCols.includes("tempo") && /tempo/i.test(error.message)) {
        songCols = "id,title,lyrics,updated_at";
        ({ data, error } = await sb.from("songs").select(songCols).order("title").order("id").range(from, from + 999));
      }
      if (error) throw new Error(translate(error.message));
      all.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return all;
  },
  async saveSong({ id, title, lyrics }) {
    const row = { title: String(title || "").trim(), lyrics: String(lyrics || "") };
    if (!row.title) throw new Error("찬양 제목을 적어 주세요.");
    const q = id ? sb.from("songs").update(row).eq("id", id) : sb.from("songs").insert(row);
    const { data, error } = await q.select().single();
    if (error) throw new Error(translate(error.message));
    return data;
  },
  /** 분류 — "fast" · "slow" · null(미분류) */
  async setSongTempo(id, tempo) {
    const { error } = await sb.from("songs").update({ tempo: tempo || null }).eq("id", id);
    if (error) throw new Error(/tempo/i.test(error.message) ? SQL15 : translate(error.message));
  },
  /** 부른 기록 전부 (1년에 200줄 남짓이라 한 번에 받습니다) */
  async listPlays() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      //  인도자(leader) · 설명(note) 칸은 16_song_plays_leader.sql 을 돌린 뒤에 생깁니다 — 없으면 빼고 다시 받습니다
      let data, error;
      for (;;) {
        ({ data, error } = await sb.from("song_plays").select(playCols)
          .order("worship_date", { ascending: false }).range(from, from + 999));
        const miss = error && ["note", "leader"].find((c) => playCols.includes("," + c) && new RegExp(c, "i").test(error.message));
        if (!miss) break;
        playCols = playCols.replace("," + miss, "");
      }
      if (error) throw new Error(/song_plays/i.test(error.message) ? SQL15 : translate(error.message));
      all.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return all;
  },
  /** 그날 기록을 새로 씁니다 (같은 날짜로 다시 만들면 덮어씀).
   *  meta({ leader, note }) 를 주지 않으면(자막 PPT 를 만들 때) 그날 적어 둔 인도자 · 설명을 그대로 둡니다. */
  async savePlays(date, rows, meta) {
    meta = { ...(meta || {}) };
    if (meta.leader === undefined || meta.note === undefined) {     // 주지 않은 것은 그날 적어 둔 것을 그대로
      const old = await sb.from("song_plays").select("*").eq("worship_date", date).limit(50);
      const l = old.data || [];
      if (meta.leader === undefined) meta.leader = l.find((x) => x.leader)?.leader;
      if (meta.note === undefined) meta.note = l.find((x) => x.note)?.note;
    }
    const del = await sb.from("song_plays").delete().eq("worship_date", date);
    if (del.error) throw new Error(/song_plays/i.test(del.error.message) ? SQL15 : translate(del.error.message));
    if (!rows.length) return;
    const extra = {};
    if (meta?.leader) extra.leader = meta.leader;
    if (meta?.note) extra.note = meta.note;
    const { error } = await sb.from("song_plays").insert(rows.map((r) => ({ worship_date: date, ...r, ...extra })));
    if (error) throw new Error(/leader|note/i.test(error.message) ? SQL16 : translate(error.message));
  },
  async deleteSong(id) {
    const { error } = await sb.from("songs").delete().eq("id", id);
    if (error) throw new Error(translate(error.message));
    //  그 곡의 악보도 치웁니다 (악보 기능을 안 켰으면 조용히 넘어갑니다)
    try { const l = await this.listSheets(id); if (l.length) await sb.storage.from(SHEET_BUCKET).remove(l.map((x) => x.path)); }
    catch { /* 넘어갑니다 */ }
  },
  /** 악보가 하나라도 있는 곡 id 들 (저장소의 폴더 이름) */
  async sheetSongIds() {
    const ids = new Set();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await sb.storage.from(SHEET_BUCKET).list("", { limit: 1000, offset });
      if (error) throw new Error(translate(error.message));
      (data || []).forEach((f) => { if (!f.id && f.name && !f.name.startsWith(".")) ids.add(f.name); });   // 폴더는 id 가 없습니다
      if (!data || data.length < 1000) break;
    }
    return ids;
  },
  /** 한 곡의 악보 — 올린 순서대로 [{ path, url }] */
  async listSheets(songId) {
    const { data, error } = await sb.storage.from(SHEET_BUCKET)
      .list(String(songId), { limit: 200, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(translate(error.message));
    const paths = (data || []).filter((f) => f.id && !f.name.startsWith(".")).map((f) => `${songId}/${f.name}`);
    if (!paths.length) return [];
    const r = await sb.storage.from(SHEET_BUCKET).createSignedUrls(paths, 60 * 60);
    if (r.error) throw new Error(translate(r.error.message));
    return paths.map((path, i) => ({ path, url: r.data[i]?.signedUrl || "" })).filter((x) => x.url);
  },
  async addSheet(songId, blob) {
    const path = `${songId}/${Date.now()}${Math.random().toString(36).slice(2, 6)}.${sheetExt(blob)}`;
    const { error } = await sb.storage.from(SHEET_BUCKET).upload(path, blob, { contentType: blob.type || "image/jpeg" });
    if (error) throw new Error(translate(error.message));
  },
  async removeSheet(path) {
    const { error } = await sb.storage.from(SHEET_BUCKET).remove([path]);
    if (error) throw new Error(translate(error.message));
  },

  /** 직함 목록 — supabase/08_role_options.sql 을 실행하지 않은 교적부에서도 화면이 열리도록 */
  async loadRoleOptions() {
    const { data, error } = await sb.from("role_options").select("*").order("sort_order");
    if (error) { state.roleOptions = []; return; }     // 아직 설치 전 — 기본값으로 동작
    state.roleOptions = data || [];
  },
  async addRoleOption(label) {
    const l = String(label || "").trim();
    if (!l) throw new Error("직함 이름을 적어 주세요.");
    if (roleLabels().includes(l)) throw new Error("이미 있는 직함입니다.");
    const nextOrder = Math.max(0, ...state.roleOptions.map((r) => r.sort_order || 0)) + 1;
    const { error } = await sb.from("role_options").insert({ label: l, sort_order: nextOrder });
    if (error) throw new Error(translate(error.message));
    await this.loadRoleOptions();
  },
  async renameRoleOption(id, newLabel) {
    const l = String(newLabel || "").trim();
    if (!l) throw new Error("직함 이름을 적어 주세요.");
    const cur = state.roleOptions.find((r) => r.id === id);
    if (!cur) throw new Error("직함을 찾을 수 없습니다.");
    if (cur.label === l) return;
    if (roleLabels().includes(l)) throw new Error("이미 있는 직함입니다.");
    const { error } = await sb.from("role_options").update({ label: l }).eq("id", id);
    if (error) throw new Error(translate(error.message));
    // 이 직함을 쓰고 있던 분들도 새 이름으로 함께 바꿉니다
    const { error: e2 } = await sb.from("teachers").update({ role: l }).eq("role", cur.label);
    if (e2) throw new Error(translate(e2.message));
    await this.loadRoleOptions();
    await this.refresh();
  },
  async deleteRoleOption(id) {
    const cur = state.roleOptions.find((r) => r.id === id);
    if (!cur) return;
    if (state.teachers.some((t) => t.role === cur.label))
      throw new Error("이 직함을 쓰고 있는 분이 있어 지울 수 없습니다. 먼저 다른 직함으로 바꿔 주세요.");
    const { error } = await sb.from("role_options").delete().eq("id", id);
    if (error) throw new Error(translate(error.message));
    await this.loadRoleOptions();
  },
  async moveRoleOption(id, dir) {
    const list = [...state.roleOptions];
    const i = list.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i].sort_order, list[j].sort_order] = [list[j].sort_order, list[i].sort_order];
    const r1 = await sb.from("role_options").update({ sort_order: list[i].sort_order }).eq("id", list[i].id);
    const r2 = await sb.from("role_options").update({ sort_order: list[j].sort_order }).eq("id", list[j].id);
    if (r1.error || r2.error) throw new Error(translate((r1.error || r2.error).message));
    await this.loadRoleOptions();
  },

  /** 관리자에게 «처리할 가입 신청» 개수를 보여주기 위한 값 */
  async loadPendingCount() {
    state.pendingCount = 0;
    if (!isAdmin()) return;
    const { count } = await sb.from("profiles")
      .select("id", { count: "exact", head: true }).eq("approved", false);
    state.pendingCount = count || 0;
  },

  /** 비공개 버킷이라 로그인한 교사진에게만 잠깐 유효한 링크를 발급합니다. */
  async loadPhotoUrls() {
    photoUrls.clear();
    if (!isLoggedIn()) return;                       // 비로그인은 사진을 볼 수 없습니다
    const rows = state.students.filter((s) => s.photo_path);
    if (!rows.length) return;
    const { data, error } = await sb.storage.from(PHOTO_BUCKET)
      .createSignedUrls(rows.map((s) => s.photo_path), 60 * 60);
    if (error) return;
    data.forEach((d, i) => { if (d.signedUrl) photoUrls.set(rows[i].id, d.signedUrl); });
  },

  async uploadPhoto(studentId, blob) {
    const path = await this._putPhoto(PHOTO_BUCKET, studentId, blob);
    const old = state.students.find((s) => s.id === studentId)?.photo_path;
    const { error } = await sb.from("students").update({ photo_path: path }).eq("id", studentId);
    if (error) throw new Error(translate(error.message));
    if (old && old !== path) await sb.storage.from(PHOTO_BUCKET).remove(photoFiles(old));
    return path;
  },

  async removePhoto(studentId) {
    const old = state.students.find((s) => s.id === studentId)?.photo_path;
    const { error } = await sb.from("students").update({ photo_path: null }).eq("id", studentId);
    if (error) throw new Error(translate(error.message));
    if (old) await sb.storage.from(PHOTO_BUCKET).remove(photoFiles(old));
  },

  /** 잘린 사진(과 원본)을 올리고, 잘린 사진의 자리를 돌려줍니다.
   *  원본을 먼저 올려서, 원본이 실패하면 «원본 있음» 표시 없이 잘린 사진만 올립니다. */
  async _putPhoto(bucket, id, blob) {
    const ts = Date.now();
    let tag = "";
    if (hasOriginal(blob)) {
      const o = await sb.storage.from(bucket)
        .upload(`${id}/${ts}.orig.jpg`, blob.original, { contentType: "image/jpeg", upsert: true });
      if (!o.error) tag = cropTag(blob.crop);
      else console.warn("원본 사진을 올리지 못했습니다 — 잘린 사진만 올립니다.", o.error);
    }
    const path = `${id}/${ts}${tag}.jpg`;
    const up = await sb.storage.from(bucket).upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (up.error) throw new Error(translate(up.error.message));
    return path;
  },

  /** 다시 자르기용 원본 — 없으면 null (예전에 올린 사진) */
  async photoOriginal(kind, id) {
    const teacher = kind === "teacher";
    const row = (teacher ? state.teachers : state.students).find((x) => x.id === id);
    const p = parsePhotoPath(row?.photo_path);
    if (!p) return null;
    const { data, error } = await sb.storage.from(teacher ? TEACHER_PHOTO_BUCKET : PHOTO_BUCKET).download(p.orig);
    if (error || !data) return null;
    return { blob: /^image\//.test(data.type) ? data : new Blob([data], { type: "image/jpeg" }), crop: p.crop };
  },

  /** 비공개 버킷이라 로그인한 교사진에게만 잠깐 유효한 링크를 발급합니다. (교사·간사) */
  async loadTeacherPhotoUrls() {
    teacherPhotoUrls.clear();
    if (!isLoggedIn()) return;
    const rows = state.teachers.filter((t) => t.photo_path);
    if (!rows.length) return;
    const { data, error } = await sb.storage.from(TEACHER_PHOTO_BUCKET)
      .createSignedUrls(rows.map((t) => t.photo_path), 60 * 60);
    if (error) return;
    data.forEach((d, i) => { if (d.signedUrl) teacherPhotoUrls.set(rows[i].id, d.signedUrl); });
  },

  async uploadTeacherPhoto(teacherId, blob) {
    const path = await this._putPhoto(TEACHER_PHOTO_BUCKET, teacherId, blob);
    const old = state.teachers.find((t) => t.id === teacherId)?.photo_path;
    const { error } = await sb.from("teachers").update({ photo_path: path }).eq("id", teacherId);
    if (error) throw new Error(translate(error.message));
    if (old && old !== path) await sb.storage.from(TEACHER_PHOTO_BUCKET).remove(photoFiles(old));
    return path;
  },

  async removeTeacherPhoto(teacherId) {
    const old = state.teachers.find((t) => t.id === teacherId)?.photo_path;
    const { error } = await sb.from("teachers").update({ photo_path: null }).eq("id", teacherId);
    if (error) throw new Error(translate(error.message));
    if (old) await sb.storage.from(TEACHER_PHOTO_BUCKET).remove(photoFiles(old));
  },

  async listAccounts() {
    const { data, error } = await sb.rpc("list_accounts");
    if (error) throw new Error(translate(error.message));
    return data || [];
  },
  async setAdmin(profileId, isAdmin) {
    const { error } = await sb.rpc("set_admin", { p_profile_id: profileId, p_is_admin: isAdmin });
    if (error) throw new Error(translate(error.message));
    if (profileId === state.profile?.id) await this.loadProfile();
  },
  async revokeAccount(profileId) {
    const { error } = await sb.rpc("revoke_account", { p_profile_id: profileId });
    if (error) throw new Error(translate(error.message));
    if (profileId === state.profile?.id) { await this.signOut(); }
  },

  async signupRequirements() {
    const { data, error } = await sb.rpc("signup_requirements");
    if (error) return { is_open: true, needs_first_admin: false };
    return data?.[0] || { is_open: true, needs_first_admin: false };
  },
  async setSignupOpen(open) {
    const { error } = await sb.rpc("set_signup_open", { p_open: !!open });
    if (error) throw new Error(translate(error.message));
  },

  // ── 가입 알림 메일 (06_notify_email.sql 을 실행한 교적부에서만) ──
  async notifyStatus() {
    const { data, error } = await sb.rpc("notify_status");
    if (error) {
      if (/does not exist|schema cache/i.test(error.message)) return null;   // 아직 설정 전
      throw new Error(translate(error.message));
    }
    return data?.[0] || null;
  },
  async setNotifyEmails(emails, enabled) {
    const { error } = await sb.rpc("set_notify_emails", { p_emails: emails, p_enabled: !!enabled });
    if (error) throw new Error(translate(error.message));
  },
  async notifyTest() {
    const { data, error } = await sb.rpc("notify_test");
    if (error) throw new Error(translate(error.message));
    return data === true;
  },

  async findTeacherCandidates(name, phone) {
    const { data, error } = await sb.rpc("find_teacher_candidates", { p_name: name, p_phone: phone });
    if (error) throw new Error(error.message);
    return data || [];
  },

  async usernameAvailable(username) {
    const { data, error } = await sb.rpc("username_available", { p_username: username });
    return error ? true : data;
  },

  /** 아이디·비밀번호를 잊었을 때 — 이름+휴대폰번호로 «내 계정» 찾기 */
  async findMyAccounts(name, phone) {
    const { data, error } = await sb.rpc("find_my_accounts", { p_name: name, p_phone: phone });
    if (error) throw new Error(translate(error.message));
    return data || [];
  },
  /** 찾은 계정에 새 비밀번호를 걸어 줍니다 */
  async resetPassword({ name, phone, username, password }) {
    const { error } = await sb.rpc("reset_my_password", {
      p_name: name, p_phone: phone, p_username: username, p_new_password: password,
    });
    if (error) throw new Error(translate(error.message));
  },

  /** 가입 «신청». 첫 계정만 바로 열리고, 나머지는 관리자 승인을 기다립니다. */
  async signUp({ username, password, name, phone, teacherId }) {
    const { error } = await sb.auth.signUp({
      email: `${username.toLowerCase()}@${ID_EMAIL_DOMAIN}`,
      password,
      options: { data: { username, name, phone, teacher_id: teacherId || null } },
    });
    if (error) throw new Error(translate(error.message));
    state.pending = { username, name, admins: [] };
    await this.loadProfile();          // 승인됐으면 profile, 아니면 pending(+문의처) 이 채워집니다
    return { approved: !!state.profile };
  },

  async signIn(username, password) {
    const { error } = await sb.auth.signInWithPassword({
      email: `${username.toLowerCase()}@${ID_EMAIL_DOMAIN}`, password,
    });
    if (error) throw new Error(translate(error.message));
    await this.loadProfile();
    if (!state.profile) throw new Error(state.pending
      ? "아직 승인 대기 중입니다. 관리자(간사)에게 문의해 주세요."
      : "사용할 수 없는 계정입니다. 관리자에게 문의해 주세요.");
  },

  async approveAccount(profileId, teacherId) {
    const { error } = await sb.rpc("approve_account",
      { p_profile_id: profileId, p_teacher_id: teacherId || null });
    if (error) throw new Error(translate(error.message));
  },
  async setAccountTeacher(profileId, teacherId) {
    const { error } = await sb.rpc("set_account_teacher",
      { p_profile_id: profileId, p_teacher_id: teacherId || null });
    if (error) throw new Error(translate(error.message));
  },
  async unlinkedTeachers() {
    const { data, error } = await sb.rpc("unlinked_teachers");
    if (error) throw new Error(translate(error.message));
    return data || [];
  },

  async signOut() { await sb.auth.signOut(); state.profile = null; state.pending = null; },

  async save(table, row) {
    const { data, error } = await sb.from(table).upsert(row).select().single();
    if (error) throw new Error(translate(error.message));
    return data;
  },
  async saveMany(table, rows) {
    if (!rows.length) return [];
    let { data, error } = await sb.from(table).upsert(rows).select();
    // 05_cell_seat.sql 을 아직 실행하지 않은 교적부에서도 저장은 되도록 («자리» 만 빠집니다)
    if (error && /role/.test(error.message || "") && table === "cell_members") {
      const plain = rows.map(({ role, ...r }) => r);
      ({ data, error } = await sb.from(table).upsert(plain).select());
      if (!error) toast("셀리더·셀헬퍼는 supabase/05_cell_seat.sql 을 한 번 실행해야 저장됩니다.", "err");
    }
    if (error) throw new Error(translate(error.message));
    return data;
  },
  async remove(table, id) {
    const { error } = await sb.from(table).delete().eq("id", id);
    if (error) throw new Error(translate(error.message));
  },

  async setMembership(studentId, cellId, versionId, role = null) {
    await sb.from("cell_members").delete()
      .eq("student_id", studentId).eq("version_id", versionId);
    if (!cellId) return;
    const { error } = await sb.from("cell_members")
      .insert({ student_id: studentId, cell_id: cellId, version_id: versionId, role: role || null });
    if (error) throw new Error(translate(error.message));
  },
};

function translate(msg = "") {
  const m = msg.toLowerCase();
  if (m.includes("invalid login")) return "아이디 또는 비밀번호가 올바르지 않습니다.";
  if (m.includes("already registered")) return "이미 사용 중인 아이디입니다.";
  if (m.includes("password should be")) return "비밀번호는 6자 이상이어야 합니다.";
  if (m.includes("email address") && m.includes("invalid"))
    return "아이디 형식이 올바르지 않습니다. 영문·숫자만 사용해 주세요.";
  if (m.includes("row-level security")) return "권한이 없습니다. 로그인 상태와 관리자 권한을 확인해 주세요.";
  // 09_password_reset.sql 을 아직 실행하지 않은 경우
  if ((m.includes("find_my_accounts") || m.includes("reset_my_password"))
      && (m.includes("does not exist") || m.includes("could not find") || m.includes("schema cache")))
    return "이 기능은 아직 켜지지 않았습니다. 관리자가 Supabase SQL Editor 에서 " +
           "supabase/09_password_reset.sql 을 한 번 실행해 주세요.";
  // 10_attendance.sql 을 아직 실행하지 않은 경우
  if (m.includes("attend_guests") && (m.includes("does not exist") || m.includes("could not find")
      || m.includes("schema cache")))
    return "«처음 온 아이» 기능이 아직 켜지지 않았습니다. 관리자가 Supabase SQL Editor 에서 " +
           "supabase/11_attendance_guests.sql 을 한 번 실행해 주세요.";
  if (m.includes("attend_") && (m.includes("does not exist") || m.includes("could not find")
      || m.includes("schema cache")))
    return "출석부가 아직 켜지지 않았습니다. 관리자가 Supabase SQL Editor 에서 " +
           "supabase/10_attendance.sql 을 한 번 실행해 주세요.";
  // 12_songs.sql 을 아직 실행하지 않은 경우
  if (m.includes("songs") && (m.includes("does not exist") || m.includes("could not find")
      || m.includes("schema cache")))
    return "찬양 모음이 아직 켜지지 않았습니다. 관리자가 Supabase SQL Editor 에서 " +
           "supabase/12_songs.sql 을 한 번 실행해 주세요.";
  // 13_song_sheets.sql 을 아직 실행하지 않은 경우 (악보 저장소가 없음)
  if (m.includes("bucket not found"))
    return "악보 넣기가 아직 켜지지 않았습니다. 관리자가 Supabase SQL Editor 에서 " +
           "supabase/13_song_sheets.sql 을 한 번 실행해 주세요.";
  if (m.includes("exceeded the maximum allowed size") || m.includes("payload too large"))
    return "그림이 너무 큽니다 (10MB 까지).";
  if (m.includes("songs_title_uniq")) return "같은 제목의 찬양이 이미 있습니다.";
  if (m.includes("teachers_role_check"))
    return "예전 설정이 남아 있어 새 직함을 쓸 수 없습니다. " +
           "Supabase SQL Editor 에서 supabase/08_role_options.sql 을 한 번 실행해 주세요.";
  return msg;
}

// ════════════════════════════════════════════════════════════
//  데모 어댑터 (localStorage)
// ════════════════════════════════════════════════════════════
const DEMO_KEY = "kkumttang.demo.v3";   // 데이터 구조가 바뀌면 올립니다 (오래된 브라우저 캐시 무시)
let demo = null;

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    }));

const demoAdapter = {
  async init() {
    const saved = localStorage.getItem(DEMO_KEY);
    if (saved) { try { demo = JSON.parse(saved); } catch { demo = null; } }
    if (!demo) {
      const res = await fetch("./assets/data/demo.json");
      demo = { ...(await res.json()), accounts: [], session: null };
      this.persist();
    }
    demo.settings ||= { open: true };
    delete demo.settings.code_hash;                 // 예전 데모 데이터 정리
    if (!demo.roleOptions?.length)
      demo.roleOptions = DEFAULT_ROLE_OPTIONS.map((label, i) => ({ id: uid(), label, sort_order: i + 1 }));
    if (demo.session) {
      const acc = demo.accounts.find((a) => a.username === demo.session);
      state.profile = acc && acc.approved !== false ? publicProfile(acc) : null;
      if (!state.profile) demo.session = null;
    }
  },
  persist() { localStorage.setItem(DEMO_KEY, JSON.stringify(demo)); },

  async refresh() {
    state.versions = [...demo.cell_versions].sort((a, b) => b.created_at.localeCompare(a.created_at));
    state.cells = [...demo.cells].sort((a, b) => a.sort_order - b.sort_order);
    state.members = [...demo.cell_members];
    state.teachers = [...demo.teachers]
      .sort((a, b) => (a.seq || 0) - (b.seq || 0))
      .map((t) => (isLoggedIn() ? t : { ...t, phone: null, birth: null, note: null }));
    state.students = [...demo.students]
      .sort((a, b) => (a.seq || 0) - (b.seq || 0))
      .map((s) => (isMasked() ? { ...s, phone: null, mother_name: null, mother_phone: null,
                                  father_name: null, father_phone: null, siblings: null,
                                  address: null, note: null } : s));
    ensureVersion();
    photoUrls.clear();
    teacherPhotoUrls.clear();
    demo.photos ||= {};
    demo.teacherPhotos ||= {};
    if (isLoggedIn()) {                               // 사진은 로그인해야 보입니다
      for (const [sid, url] of Object.entries(demo.photos)) photoUrls.set(sid, url);
      for (const [tid, url] of Object.entries(demo.teacherPhotos)) teacherPhotoUrls.set(tid, url);
    }
    state.pendingCount = isAdmin()
      ? demo.accounts.filter((a) => a.approved === false).length : 0;
    state.roleOptions = [...demo.roleOptions].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    await this.loadAttendance();
  },

  // ── 출석부 (데모) ─────────────────────────────────────
  async loadAttendance() {
    demo.attend_events ||= [];
    demo.attend_marks ||= [];
    if (!demo.attend_quotes?.length)
      demo.attend_quotes = [
        "오늘도 한 명 한 명 이름을 불러 주셔서 고맙습니다.",
        "빠진 아이 한 명이 오늘의 기도 제목입니다.",
        "출석은 숫자가 아니라 얼굴입니다.",
        "수고하셨어요. 오늘도 잘 하고 계십니다.",
      ].map((text, i) => ({ id: uid(), text, sort_order: i + 1 }));
    state.attendRecent = { loaded: false, event: null, present: [] };
    state.attendReady = isLoggedIn();
    state.attendEvents = isLoggedIn()
      ? [...demo.attend_events].sort((a, b) => String(b.held_on).localeCompare(String(a.held_on))) : [];
    state.attendQuotes = isLoggedIn()
      ? [...demo.attend_quotes].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)) : [];
    demo.attend_guests ||= [];
    state.attendGuests = isLoggedIn()
      ? [...demo.attend_guests].sort((a, b) => String(a.first_on).localeCompare(String(b.first_on))) : [];
    const day = {};
    (demo.attend_events || []).forEach((e) => { day[e.id] = e.held_on; });
    const c = {}, last = {};
    (demo.attend_marks || []).forEach((m) => {
      if (!m.guest_id || !m.present) return;
      c[m.guest_id] = (c[m.guest_id] || 0) + 1;
      const d = day[m.event_id];
      if (d && (!last[m.guest_id] || d > last[m.guest_id])) last[m.guest_id] = d;
    });
    state.guestCounts = isLoggedIn() ? c : {};
    state.guestLastOn = isLoggedIn() ? last : {};
    this.persist();
  },

  async saveGuest(row) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.attend_guests ||= [];
    const out = { ...row };
    if (out.id) {
      const i = demo.attend_guests.findIndex((g) => g.id === out.id);
      if (i >= 0) demo.attend_guests[i] = { ...demo.attend_guests[i], ...out };
      out.id && Object.assign(out, demo.attend_guests.find((g) => g.id === out.id));
    } else {
      out.id = uid();
      out.first_on ||= ymd();
      out.dismissed = false;
      out.created_at = new Date().toISOString();
      demo.attend_guests.push(out);
    }
    this.persist();
    upsertLocalGuest(out);
    return out;
  },
  async deleteGuest(id) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.attend_guests = (demo.attend_guests || []).filter((g) => g.id !== id);
    demo.attend_marks = (demo.attend_marks || []).filter((m) => m.guest_id !== id);
    state.attendGuests = state.attendGuests.filter((g) => g.id !== id);
    delete state.guestCounts[id]; delete state.guestLastOn[id];
    this.persist();
  },
  async markGuest(eventId, guestId, patch) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.attend_marks ||= [];
    const i = demo.attend_marks.findIndex((m) => m.event_id === eventId && m.guest_id === guestId);
    const base = i >= 0 ? demo.attend_marks[i]
                        : { id: uid(), event_id: eventId, guest_id: guestId, student_id: null, present: true };
    const row = { ...base, ...patch, marked_at: new Date().toISOString() };
    if (i >= 0) demo.attend_marks[i] = row; else demo.attend_marks.push(row);
    const day = {};
    (demo.attend_events || []).forEach((e) => { day[e.id] = e.held_on; });
    const c = {}, last = {};
    demo.attend_marks.forEach((x) => {
      if (!x.guest_id || !x.present) return;
      c[x.guest_id] = (c[x.guest_id] || 0) + 1;
      const d = day[x.event_id];
      if (d && (!last[x.guest_id] || d > last[x.guest_id])) last[x.guest_id] = d;
    });
    state.guestCounts = c; state.guestLastOn = last;
    this.persist();
    return { ...row };
  },

  async openEvent({ held_on, kind = "주일예배", title = "" }) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    let ev = demo.attend_events.find(
      (e) => e.held_on === held_on && e.kind === kind && (e.title || "") === (title || ""));
    if (!ev) {
      ev = { id: uid(), held_on, kind, title: title || "", note: null,
             version_id: versionOn(held_on), created_at: new Date().toISOString() };
      demo.attend_events.push(ev);
      this.persist();
    }
    upsertLocalEvent(ev);
    return ev;
  },
  async saveEvent(row) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    const i = demo.attend_events.findIndex((e) => e.id === row.id);
    if (i < 0) throw new Error("모임을 찾을 수 없습니다.");
    demo.attend_events[i] = { ...demo.attend_events[i], ...row };
    this.persist();
    upsertLocalEvent(demo.attend_events[i]);
    return demo.attend_events[i];
  },
  async deleteEvent(id) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.attend_events = demo.attend_events.filter((e) => e.id !== id);
    demo.attend_marks = demo.attend_marks.filter((m) => m.event_id !== id);
    state.attendEvents = state.attendEvents.filter((e) => e.id !== id);
    this.persist();
  },
  async listMarks(eventId) {
    return (demo.attend_marks || []).filter((m) => m.event_id === eventId).map((m) => ({ ...m }));
  },
  async mark(eventId, studentId, patch) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.attend_marks ||= [];
    const i = demo.attend_marks.findIndex((m) => m.event_id === eventId && m.student_id === studentId);
    const base = i >= 0 ? demo.attend_marks[i]
                        : { id: uid(), event_id: eventId, student_id: studentId, present: true };
    const row = { ...base, ...patch, marked_at: new Date().toISOString() };
    if (i >= 0) demo.attend_marks[i] = row; else demo.attend_marks.push(row);
    this.persist();
    return { ...row };
  },
  async markMany(eventId, studentIds, present) {
    const out = [];
    for (const sid of studentIds) out.push(await this.mark(eventId, sid, { present }));
    return out;
  },
  watchMarks() { return () => {}; },   // 데모 모드에는 서버가 없습니다

  async addQuote(text) {
    if (!state.profile?.is_admin) throw new Error("문구 관리는 관리자만 할 수 있습니다.");
    const t = String(text || "").trim();
    if (!t) throw new Error("문구를 적어 주세요.");
    const next = Math.max(0, ...demo.attend_quotes.map((q) => q.sort_order || 0)) + 1;
    demo.attend_quotes.push({ id: uid(), text: t, sort_order: next });
    this.persist();
    await this.loadAttendance();
  },
  async deleteQuote(id) {
    if (!state.profile?.is_admin) throw new Error("문구 관리는 관리자만 할 수 있습니다.");
    demo.attend_quotes = demo.attend_quotes.filter((q) => q.id !== id);
    state.attendQuotes = state.attendQuotes.filter((q) => q.id !== id);
    this.persist();
  },

  async listSongs() {
    demo.songs ||= [];
    return [...demo.songs].sort((a, b) => a.title.localeCompare(b.title, "ko"));
  },
  async saveSong({ id, title, lyrics }) {
    demo.songs ||= [];
    const row = { title: String(title || "").trim(), lyrics: String(lyrics || "") };
    if (!row.title) throw new Error("찬양 제목을 적어 주세요.");
    if (demo.songs.some((x) => x.title === row.title && x.id !== id)) throw new Error("같은 제목의 찬양이 이미 있습니다.");
    let cur = demo.songs.find((x) => x.id === id);
    if (cur) Object.assign(cur, row); else demo.songs.push(cur = { id: uid(), ...row });
    this.persist();
    return { ...cur };
  },
  async setSongTempo(id, tempo) {
    const cur = (demo.songs || []).find((x) => x.id === id);
    if (cur) { cur.tempo = tempo || null; this.persist(); }
  },
  async listPlays() {
    return [...(demo.plays || [])].sort((a, b) => String(b.worship_date).localeCompare(String(a.worship_date)));
  },
  async savePlays(date, rows, meta) {
    meta = { ...(meta || {}) };
    const l = (demo.plays || []).filter((x) => x.worship_date === date);
    if (meta.leader === undefined) meta.leader = l.find((x) => x.leader)?.leader;
    if (meta.note === undefined) meta.note = l.find((x) => x.note)?.note;
    const extra = {};
    if (meta?.leader) extra.leader = meta.leader;
    if (meta?.note) extra.note = meta.note;
    demo.plays = (demo.plays || []).filter((x) => x.worship_date !== date)
      .concat(rows.map((r) => ({ worship_date: date, ...r, ...extra })));
    this.persist();
  },
  async deleteSong(id) {
    demo.songs = (demo.songs || []).filter((x) => x.id !== id);
    if (demo.sheets) delete demo.sheets[id];
    this.persist();
  },
  async sheetSongIds() {
    return new Set(Object.entries(demo.sheets || {}).filter(([, l]) => l.length).map(([k]) => k));
  },
  async listSheets(songId) {
    return ((demo.sheets || {})[songId] || []).map((x) => ({ ...x }));
  },
  async addSheet(songId, blob) {
    const { blobToDataURL } = await import("./ui.js");
    demo.sheets ||= {};
    (demo.sheets[songId] ||= []).push({ path: `${songId}/${Date.now()}.${sheetExt(blob)}`, url: await blobToDataURL(blob) });
    this.persist();
  },
  async removeSheet(path) {
    for (const k of Object.keys(demo.sheets || {})) demo.sheets[k] = demo.sheets[k].filter((x) => x.path !== path);
    this.persist();
  },

  /** demo.roleOptions 를 고친 뒤에는 늘 이걸 불러서 state.roleOptions 도 같이 맞춰 둡니다
   *  (그렇지 않으면 화면에 반영되지 않습니다 — state 는 refresh() 때 한 번 복사해 둔 배열이라
   *   demo.roleOptions 에 새로 밀어 넣거나 통째로 바꾼 내용은 저절로 따라가지 않습니다) */
  _syncRoleOptions() {
    state.roleOptions = [...demo.roleOptions].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  },
  async addRoleOption(label) {
    if (!state.profile?.is_admin) throw new Error("직함 관리는 관리자만 할 수 있습니다.");
    const l = String(label || "").trim();
    if (!l) throw new Error("직함 이름을 적어 주세요.");
    if (roleLabels().includes(l)) throw new Error("이미 있는 직함입니다.");
    const nextOrder = Math.max(0, ...demo.roleOptions.map((r) => r.sort_order || 0)) + 1;
    demo.roleOptions.push({ id: uid(), label: l, sort_order: nextOrder });
    this.persist();
    this._syncRoleOptions();
  },
  async renameRoleOption(id, newLabel) {
    if (!state.profile?.is_admin) throw new Error("직함 관리는 관리자만 할 수 있습니다.");
    const l = String(newLabel || "").trim();
    if (!l) throw new Error("직함 이름을 적어 주세요.");
    const cur = demo.roleOptions.find((r) => r.id === id);
    if (!cur) throw new Error("직함을 찾을 수 없습니다.");
    if (cur.label === l) return;
    if (roleLabels().includes(l)) throw new Error("이미 있는 직함입니다.");
    const old = cur.label;
    cur.label = l;
    for (const t of demo.teachers) if (t.role === old) t.role = l;
    this.persist();
    this._syncRoleOptions();
    await this.refresh();
  },
  async deleteRoleOption(id) {
    if (!state.profile?.is_admin) throw new Error("직함 관리는 관리자만 할 수 있습니다.");
    const cur = demo.roleOptions.find((r) => r.id === id);
    if (!cur) return;
    if (demo.teachers.some((t) => t.role === cur.label))
      throw new Error("이 직함을 쓰고 있는 분이 있어 지울 수 없습니다. 먼저 다른 직함으로 바꿔 주세요.");
    demo.roleOptions = demo.roleOptions.filter((r) => r.id !== id);
    this.persist();
    this._syncRoleOptions();
  },
  async moveRoleOption(id, dir) {
    if (!state.profile?.is_admin) throw new Error("직함 관리는 관리자만 할 수 있습니다.");
    const list = [...demo.roleOptions].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const i = list.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i].sort_order, list[j].sort_order] = [list[j].sort_order, list[i].sort_order];
    this.persist();
    this._syncRoleOptions();
  },

  async uploadPhoto(studentId, blob) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    const { blobToDataURL } = await import("./ui.js");
    demo.photos ||= {}; demo.photoOrig ||= {};
    demo.photos[studentId] = await blobToDataURL(blob);
    if (hasOriginal(blob)) demo.photoOrig[studentId] = { url: await blobToDataURL(blob.original), crop: blob.crop };
    else delete demo.photoOrig[studentId];
    const st = demo.students.find((s) => s.id === studentId);
    if (st) st.photo_path = `demo/${studentId}`;
    try { this.persist(); }
    catch {
      delete demo.photos[studentId]; delete demo.photoOrig[studentId];
      throw new Error("브라우저 저장 공간이 가득 찼습니다. 데모 모드에서는 사진을 몇 장만 넣을 수 있어요.");
    }
    return st?.photo_path;
  },

  async photoOriginal(kind, id) {
    const o = (kind === "teacher" ? demo.teacherPhotoOrig : demo.photoOrig)?.[id];
    if (!o?.url) return null;
    return { blob: await (await fetch(o.url)).blob(), crop: o.crop };
  },

  async removePhoto(studentId) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.photos ||= {};
    delete demo.photos[studentId];
    if (demo.photoOrig) delete demo.photoOrig[studentId];
    const st = demo.students.find((s) => s.id === studentId);
    if (st) st.photo_path = null;
    this.persist();
  },

  async uploadTeacherPhoto(teacherId, blob) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    const { blobToDataURL } = await import("./ui.js");
    demo.teacherPhotos ||= {}; demo.teacherPhotoOrig ||= {};
    demo.teacherPhotos[teacherId] = await blobToDataURL(blob);
    if (hasOriginal(blob)) demo.teacherPhotoOrig[teacherId] = { url: await blobToDataURL(blob.original), crop: blob.crop };
    else delete demo.teacherPhotoOrig[teacherId];
    const t = demo.teachers.find((x) => x.id === teacherId);
    if (t) t.photo_path = `demo/${teacherId}`;
    try { this.persist(); }
    catch { delete demo.teacherPhotos[teacherId]; throw new Error("브라우저 저장 공간이 가득 찼습니다. 데모 모드에서는 사진을 몇 장만 넣을 수 있어요."); }
    return t?.photo_path;
  },

  async removeTeacherPhoto(teacherId) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.teacherPhotos ||= {};
    delete demo.teacherPhotos[teacherId];
    if (demo.teacherPhotoOrig) delete demo.teacherPhotoOrig[teacherId];
    const t = demo.teachers.find((x) => x.id === teacherId);
    if (t) t.photo_path = null;
    this.persist();
  },

  async findTeacherCandidates(name, phone) {
    if (!nameKey(name) || phoneKey(phone).length < 8) return [];
    return demo.teachers
      .filter((t) => nameKey(t.name) === nameKey(name) && phoneKey(t.phone) === phoneKey(phone))
      .map((t) => ({ id: t.id, name: t.name, role: t.role, note: t.note,
                     phone_masked: maskPhone(t.phone), already_claimed: !!t.user_id }));
  },

  async usernameAvailable(u) {
    return !demo.accounts.some((a) => a.username.toLowerCase() === u.toLowerCase());
  },

  /** 이름+휴대폰번호가 맞는 계정 (계정에 적은 번호나, 명부에 적힌 번호 둘 중 하나만 맞으면 됩니다) */
  _myAccounts(name, phone) {
    if (!nameKey(name) || phoneKey(phone).length < 8) return [];
    return demo.accounts.filter((a) => {
      if (nameKey(a.name) !== nameKey(name)) return false;
      const t = demo.teachers.find((x) => x.id === a.teacher_id);
      return phoneKey(a.phone) === phoneKey(phone)
          || (t && phoneKey(t.phone) === phoneKey(phone));
    });
  },
  async findMyAccounts(name, phone) {
    return this._myAccounts(name, phone).map((a) => {
      const t = demo.teachers.find((x) => x.id === a.teacher_id);
      return { username: a.username, name: a.name, role: t?.role || "명부 밖",
               approved: a.approved !== false, created_at: a.created_at };
    });
  },
  async resetPassword({ name, phone, username, password }) {
    if (String(password || "").length < 6) throw new Error("비밀번호는 6자 이상이어야 합니다.");
    const acc = this._myAccounts(name, phone)
      .find((a) => a.username.toLowerCase() === String(username || "").trim().toLowerCase());
    if (!acc) throw new Error("이름·휴대폰번호·아이디가 맞지 않습니다. 관리자에게 문의해 주세요.");
    if (acc.approved === false) throw new Error("아직 승인 전인 계정입니다. 관리자(간사)에게 문의해 주세요.");
    acc.pw = await sha256(password);
    this.persist();
  },

  async listAccounts() {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    const admin = !!state.profile.is_admin;
    return demo.accounts.map((a) => {
      const t = demo.teachers.find((x) => x.id === a.teacher_id);
      return {
        id: a.id, username: a.username, name: a.name,
        phone: admin ? a.phone : null,
        is_admin: !!a.is_admin, approved: a.approved !== false,
        role: t?.role || "-", teacher_id: a.teacher_id || null, teacher_name: t?.name || null,
        created_at: a.created_at || null, approved_at: a.approved_at || null,
        is_me: a.id === state.profile.id,
      };
    }).sort((x, y) => (x.approved - y.approved) || (y.is_admin - x.is_admin));
  },

  /** 문의처 — 지금 관리자인 분들의 이름·번호 */
  _adminContacts() {
    return demo.accounts.filter((a) => a.is_admin && a.approved !== false).map((a) => {
      const t = demo.teachers.find((x) => x.id === a.teacher_id);
      return { name: t?.name || a.name, role: t?.role || "관리자", phone: t?.phone || a.phone };
    });
  },

  async unlinkedTeachers() {
    if (!state.profile?.is_admin) throw new Error("관리자만 볼 수 있습니다.");
    return demo.teachers
      .filter((t) => !t.user_id && !demo.accounts.some((a) => a.teacher_id === t.id))
      .map((t) => ({ id: t.id, name: t.name, role: t.role, phone_masked: maskPhone(t.phone) }));
  },

  /** 계정 ↔ 교사 명부 연결 갈아 끼우기 (승인된 계정만 명부에 «가입» 표시) */
  _link(acc, teacherId) {
    if (teacherId) {
      const t = demo.teachers.find((x) => x.id === teacherId);
      if (!t) throw new Error("교사/간사 명부에서 찾을 수 없습니다.");
      if (demo.accounts.some((a) => a.teacher_id === teacherId && a.id !== acc.id))
        throw new Error("그 교사/간사는 이미 다른 계정과 연결돼 있습니다.");
    }
    const old = demo.teachers.find((x) => x.id === acc.teacher_id);
    if (old && old.id !== teacherId) { old.user_id = null; old.claimed_at = null; }
    acc.teacher_id = teacherId || null;
    const nu = teacherId ? demo.teachers.find((x) => x.id === teacherId) : null;
    if (nu && acc.approved !== false) { nu.user_id = acc.id; nu.claimed_at = new Date().toISOString(); }
  },

  async approveAccount(profileId, teacherId) {
    if (!state.profile?.is_admin) throw new Error("가입 승인은 관리자만 할 수 있습니다.");
    const acc = demo.accounts.find((a) => a.id === profileId);
    if (!acc) throw new Error("해당 신청을 찾을 수 없습니다.");
    acc.approved = true; acc.approved_at = new Date().toISOString();
    this._link(acc, teacherId);
    this.persist();
  },

  async setAccountTeacher(profileId, teacherId) {
    if (!state.profile?.is_admin) throw new Error("명부 연결은 관리자만 바꿀 수 있습니다.");
    const acc = demo.accounts.find((a) => a.id === profileId);
    if (!acc) throw new Error("해당 계정을 찾을 수 없습니다.");
    this._link(acc, teacherId);
    this.persist();
  },
  async setAdmin(profileId, isAdmin) {
    if (!state.profile?.is_admin) throw new Error("관리자만 변경할 수 있습니다.");
    const acc = demo.accounts.find((a) => a.id === profileId);
    if (!acc) throw new Error("해당 계정을 찾을 수 없습니다.");
    if (acc.approved === false) throw new Error("승인된 계정만 관리자로 지정할 수 있습니다.");
    if (!isAdmin && !demo.accounts.some((a) => a.is_admin && a.approved !== false && a.id !== profileId))
      throw new Error("마지막 관리자입니다. 다른 분을 먼저 관리자로 지정해 주세요.");
    acc.is_admin = !!isAdmin;
    if (acc.id === state.profile.id) state.profile = publicProfile(acc);
    this.persist();
  },
  async revokeAccount(profileId) {
    if (!state.profile?.is_admin) throw new Error("관리자만 변경할 수 있습니다.");
    const acc = demo.accounts.find((a) => a.id === profileId);
    if (!acc) throw new Error("해당 계정을 찾을 수 없습니다.");
    if (acc.is_admin && !demo.accounts.some((a) => a.is_admin && a.approved !== false && a.id !== profileId))
      throw new Error("마지막 관리자입니다. 다른 분을 먼저 관리자로 지정해 주세요.");
    demo.accounts = demo.accounts.filter((a) => a.id !== profileId);
    const t = demo.teachers.find((x) => x.id === acc.teacher_id);
    if (t) { t.user_id = null; t.claimed_at = null; }
    if (acc.id === state.profile.id) { demo.session = null; state.profile = null; }
    this.persist();
  },

  async signupRequirements() {
    demo.settings ||= { open: true };
    return { is_open: demo.settings.open !== false, needs_first_admin: demo.accounts.length === 0 };
  },
  async setSignupOpen(open) {
    if (!state.profile?.is_admin) throw new Error("관리자만 변경할 수 있습니다.");
    demo.settings ||= { open: true };
    demo.settings.open = !!open;
    this.persist();
  },

  // 데모 모드에는 메일 보낼 서버가 없습니다 (설정 전으로 보여 줍니다)
  async notifyStatus() { return null; },
  async setNotifyEmails() { throw new Error("데모 모드에서는 알림을 설정할 수 없습니다."); },
  async notifyTest() { throw new Error("데모 모드에서는 메일을 보낼 수 없습니다."); },

  /** 가입 «신청». 맨 처음 한 사람만 바로 열리고, 나머지는 관리자 승인을 기다립니다. */
  async signUp({ username, password, name, phone, teacherId }) {
    demo.settings ||= { open: true };
    if (demo.settings.open === false)
      throw new Error("지금은 가입 신청을 받지 않습니다. 관리자에게 문의해 주세요.");
    if (!nameKey(name) || !phoneKey(phone)) throw new Error("이름과 휴대폰번호를 적어 주세요.");
    if (!(await this.usernameAvailable(username))) throw new Error("이미 사용 중인 아이디입니다.");

    if (teacherId) {                       // «나예요!» 를 고른 경우에만 대조합니다
      const t = demo.teachers.find((x) => x.id === teacherId);
      if (!t) throw new Error("교사/간사 명부에서 찾을 수 없습니다.");
      if (t.user_id) throw new Error("이미 가입된 교사/간사입니다. 로그인해 주세요.");
      if (demo.accounts.some((a) => a.teacher_id === teacherId))
        throw new Error("이미 신청이 들어와 있는 교사/간사입니다. 관리자에게 문의해 주세요.");
      if (nameKey(t.name) !== nameKey(name) || phoneKey(t.phone) !== phoneKey(phone))
        throw new Error("이름 또는 휴대폰번호가 명부와 일치하지 않습니다.");
    }

    const first = demo.accounts.length === 0;
    const acc = { id: uid(), username, pw: await sha256(password), name, phone,
                  teacher_id: teacherId || null, is_admin: first, approved: first,
                  approved_at: first ? new Date().toISOString() : null,
                  created_at: new Date().toISOString() };
    demo.accounts.push(acc);
    if (first && teacherId) {
      const t = demo.teachers.find((x) => x.id === teacherId);
      if (t) { t.user_id = acc.id; t.claimed_at = new Date().toISOString(); }
    }
    if (first) { demo.session = username; state.profile = publicProfile(acc); state.pending = null; }
    else {
      demo.session = null; state.profile = null;
      state.pending = { username, name, admins: this._adminContacts() };
    }
    this.persist();
    return { approved: first };
  },

  async signIn(username, password) {
    const acc = demo.accounts.find((a) => a.username.toLowerCase() === username.toLowerCase());
    if (!acc || acc.pw !== (await sha256(password)))
      throw new Error("아이디 또는 비밀번호가 올바르지 않습니다.");
    if (acc.approved === false) {
      state.pending = { username: acc.username, name: acc.name,
                        created_at: acc.created_at, admins: this._adminContacts() };
      throw new Error("아직 승인 대기 중입니다. 관리자(간사)에게 문의해 주세요.");
    }
    demo.session = acc.username;
    state.pending = null;
    state.profile = publicProfile(acc);
    this.persist();
  },

  async signOut() { demo.session = null; state.profile = null; state.pending = null; this.persist(); },

  async save(table, row) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    const arr = (demo[table] ||= []);
    const out = { ...row };
    if (out.id) {
      const i = arr.findIndex((r) => r.id === out.id);
      if (i >= 0) arr[i] = { ...arr[i], ...out }; else arr.push(out);
    } else {
      out.id = uid();
      if (table === "students" && !out.seq)
        out.seq = Math.max(0, ...arr.map((r) => r.seq || 0)) + 1;
      if (table === "cell_versions" && !out.created_at) out.created_at = new Date().toISOString();
      arr.push(out);
    }
    this.persist();
    return out;
  },
  async saveMany(table, rows) {
    const out = [];
    for (const r of rows) out.push(await this.save(table, r));
    return out;
  },

  async remove(table, id) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    if (table === "cell_versions" && !state.profile.is_admin)
      throw new Error("셀편성 버전 삭제는 관리자만 가능합니다.");
    demo[table] = demo[table].filter((r) => r.id !== id);
    if (table === "cell_versions") {
      const gone = demo.cells.filter((c) => c.version_id === id).map((c) => c.id);
      demo.cells = demo.cells.filter((c) => c.version_id !== id);
      demo.cell_members = demo.cell_members.filter((m) => m.version_id !== id && !gone.includes(m.cell_id));
    }
    if (table === "cells") demo.cell_members = demo.cell_members.filter((m) => m.cell_id !== id);
    if (table === "students") demo.cell_members = demo.cell_members.filter((m) => m.student_id !== id);
    this.persist();
  },

  async setMembership(studentId, cellId, versionId, role = null) {
    if (!state.profile) throw new Error("로그인이 필요합니다.");
    demo.cell_members = demo.cell_members.filter(
      (m) => !(m.student_id === studentId && m.version_id === versionId));
    if (cellId) demo.cell_members.push({ id: uid(), version_id: versionId, cell_id: cellId,
                                        student_id: studentId, role: role || null });
    this.persist();
  },

  reset() { localStorage.removeItem(DEMO_KEY); },
};

/** 화면이 들고 있는 모임 목록에 새 모임을 끼워 넣거나 갱신합니다 */
function upsertLocalEvent(ev) {
  const i = state.attendEvents.findIndex((e) => e.id === ev.id);
  if (i >= 0) state.attendEvents[i] = ev;
  else {
    state.attendEvents.push(ev);
    state.attendEvents.sort((a, b) => String(b.held_on).localeCompare(String(a.held_on)));
  }
}

/** 손님 목록에 새 아이를 끼워 넣거나 갱신합니다 */
/** 손님의 «몇 번 나왔는지 · 마지막으로 온 날» 을 화면에서도 바로 맞춰 둡니다.
 *  (서버에 다시 묻지 않고 방금 누른 것만 반영합니다 — 4주 등록 물음과
 *   «최근 4주에 왔던 아이» 가 새로고침 없이도 맞게 보이도록) */
function bumpGuestStat(guestId, heldOn, wasPresent, nowPresent) {
  if (wasPresent === nowPresent) return;
  const n = state.guestCounts[guestId] || 0;
  if (nowPresent) {
    state.guestCounts[guestId] = n + 1;
    if (heldOn && (!state.guestLastOn[guestId] || heldOn > state.guestLastOn[guestId]))
      state.guestLastOn[guestId] = heldOn;
  } else {
    state.guestCounts[guestId] = Math.max(0, n - 1);
    //  마지막으로 온 날은 다른 모임까지 봐야 알 수 있어서, 그 날을 지운 경우만 비웁니다.
    if (heldOn && state.guestLastOn[guestId] === heldOn) delete state.guestLastOn[guestId];
  }
}

function upsertLocalGuest(g) {
  const i = state.attendGuests.findIndex((x) => x.id === g.id);
  if (i >= 0) state.attendGuests[i] = g;
  else {
    state.attendGuests.push(g);
    state.attendGuests.sort((a, b) => String(a.first_on).localeCompare(String(b.first_on)));
  }
}

const publicProfile = (a) => ({
  id: a.id, username: a.username, name: a.name, phone: a.phone,
  teacher_id: a.teacher_id, is_admin: a.is_admin, approved: a.approved !== false,
});

// ════════════════════════════════════════════════════════════
//  공개 API
// ════════════════════════════════════════════════════════════
let adapter = demoAdapter;

function ensureVersion() {
  if (!state.versions.length) { state.versionId = null; return; }
  if (!state.versions.some((v) => v.id === state.versionId))
    state.versionId = state.versions[0].id;          // 가장 최근 등록 버전
}

export async function initData() {
  if (isConfigured()) { state.mode = "supabase"; adapter = supabaseAdapter; }
  else { state.mode = "demo"; adapter = demoAdapter; }
  await adapter.init();
  await adapter.refresh();
  state.ready = true;
}

export const api = {
  refresh: () => adapter.refresh(),
  findTeacherCandidates: (n, p) => adapter.findTeacherCandidates(n, p),
  usernameAvailable: (u) => adapter.usernameAvailable(u),
  signUp: (o) => adapter.signUp(o),
  findMyAccounts: (n, p) => adapter.findMyAccounts(n, p),
  resetPassword: (o) => adapter.resetPassword(o),
  listAccounts: () => adapter.listAccounts(),
  setAdmin: (id, v) => adapter.setAdmin(id, v),
  revokeAccount: (id) => adapter.revokeAccount(id),
  signupRequirements: () => adapter.signupRequirements(),
  setSignupOpen: (b) => adapter.setSignupOpen(b),
  notifyStatus: () => adapter.notifyStatus(),
  setNotifyEmails: (list, on) => adapter.setNotifyEmails(list, on),
  notifyTest: () => adapter.notifyTest(),
  approveAccount: (id, tid) => adapter.approveAccount(id, tid),
  setAccountTeacher: (id, tid) => adapter.setAccountTeacher(id, tid),
  unlinkedTeachers: () => adapter.unlinkedTeachers(),
  signIn: (u, p) => adapter.signIn(u, p),
  signOut: () => adapter.signOut(),

  listSongs: () => adapter.listSongs(),
  saveSong: (o) => adapter.saveSong(o),
  deleteSong: (id) => adapter.deleteSong(id),
  listSheets: (id) => adapter.listSheets(id),
  sheetSongIds: () => adapter.sheetSongIds().catch(() => new Set()),
  setSongTempo: (id, t) => adapter.setSongTempo(id, t),
  listPlays: () => adapter.listPlays(),
  savePlays: (date, rows, meta) => adapter.savePlays(date, rows, meta),
  addSheet: (id, blob) => adapter.addSheet(id, blob),
  removeSheet: (path) => adapter.removeSheet(path),

  uploadPhoto: (id, blob) => adapter.uploadPhoto(id, blob),
  /** 다시 자르기용 원본 {blob, crop} — 예전 사진이라 없으면 null */
  photoOriginal: (kind, id) => adapter.photoOriginal(kind, id).catch(() => null),
  copyPhotoToTeacher,
  removePhoto: (id) => adapter.removePhoto(id),
  saveStudent: (r) => adapter.save("students", r),
  saveStudents: (rows) => adapter.saveMany("students", rows),
  deleteStudent: (id) => adapter.remove("students", id),

  uploadTeacherPhoto: (id, blob) => adapter.uploadTeacherPhoto(id, blob),
  removeTeacherPhoto: (id) => adapter.removeTeacherPhoto(id),
  saveTeacher: (r) => adapter.save("teachers", r),
  saveTeachers: (rows) => adapter.saveMany("teachers", rows),
  deleteTeacher: (id) => adapter.remove("teachers", id),

  saveVersion: (r) => adapter.save("cell_versions", r),
  deleteVersion: (id) => adapter.remove("cell_versions", id),

  saveCell: (r) => adapter.save("cells", r),
  saveCells: (rows) => adapter.saveMany("cells", rows),
  deleteCell: (id) => adapter.remove("cells", id),

  setMembership: (sid, cid, vid = state.versionId, role = null) =>
    adapter.setMembership(sid, cid, vid, role),
  saveMembers: (rows) => adapter.saveMany("cell_members", rows),

  resetDemo: () => demoAdapter.reset(),

  addRoleOption: (label) => adapter.addRoleOption(label),
  renameRoleOption: (id, label) => adapter.renameRoleOption(id, label),
  deleteRoleOption: (id) => adapter.deleteRoleOption(id),
  moveRoleOption: (id, dir) => adapter.moveRoleOption(id, dir),

  // ── 출석부 ──
  reloadAttendance: () => adapter.loadAttendance(),
  openEvent: (o) => adapter.openEvent(o),
  saveEvent: (r) => adapter.saveEvent(r),
  deleteEvent: (id) => adapter.deleteEvent(id),
  listMarks: (eid) => adapter.listMarks(eid),
  mark: (eid, sid, patch) => adapter.mark(eid, sid, patch),
  markMany: (eid, sids, present) => adapter.markMany(eid, sids, present),
  watchMarks: (eid, cb) => adapter.watchMarks(eid, cb),
  saveGuest: (r) => adapter.saveGuest(r),
  deleteGuest: (id) => adapter.deleteGuest(id),
  markGuest: (eid, gid, patch) => adapter.markGuest(eid, gid, patch),
  addQuote: (t) => adapter.addQuote(t),
  deleteQuote: (id) => adapter.deleteQuote(id),
  loadRecentAttendance,
};

/** 개요 화면용 — 오늘 이전의 가장 최근 모임과, 그날 온 아이들.
 *  가볍게 한 번만 받고 state 에 얹어 둡니다. (실패해도 화면은 그대로 뜹니다) */
async function loadRecentAttendance(force = false) {
  if (state.attendRecent.loaded && !force) return state.attendRecent;
  if (!isLoggedIn() || !state.attendReady) {
    state.attendRecent = { loaded: true, event: null, present: [] };
    return state.attendRecent;
  }
  const today = ymd();
  //  attendEvents 는 최근 것부터라, 오늘까지 중 첫 줄이 «지난 모임» 입니다
  const ev = state.attendEvents.find((e) => String(e.held_on) <= today) || null;
  if (!ev) { state.attendRecent = { loaded: true, event: null, present: [] }; return state.attendRecent; }
  let rows = [];
  try { rows = await adapter.listMarks(ev.id); } catch { /* 못 받아도 그냥 둡니다 */ }
  state.attendRecent = {
    loaded: true, event: ev,
    present: rows.filter((r) => r.present && r.student_id).map((r) => r.student_id),
  };
  return state.attendRecent;
}

// ── 학생 → 교사진 (고3 이 간사로 올라올 때) ──────────────────
//  표를 따로 잇지 않고 «같은 사람인지» 를 이름 + (생년월일 또는 휴대폰 뒷자리) 로 알아봅니다.
//  간사로 올릴 때 생년월일·휴대폰을 그대로 옮기므로, 나중에 한쪽을 고치지 않는 한 늘 이어집니다.
//  학생 기록은 그대로 둡니다 — 2월까지는 고3, 3월이 되면 나이로 저절로 «졸업» 이 됩니다.
const samePerson = (s, t) => {
  if (!s || !t || nameKey(s.name) !== nameKey(t.name)) return false;
  if (s.birth && t.birth && String(s.birth).slice(0, 10) === String(t.birth).slice(0, 10)) return true;
  const a = phoneKey(s.phone), b = phoneKey(t.phone);
  return a.length === 8 && a === b;
};
/** 이 학생이 지금 교사진 명단에 있으면 그 사람 */
export const teacherOfStudent = (s) => state.teachers.find((t) => samePerson(s, t)) || null;
/** 이 교사·간사가 청소년부 출신이면 그 학생 기록 */
export const studentOfTeacher = (t) => state.students.find((s) => samePerson(s, t)) || null;
/** 간사로 올릴 만한 아이 — 고3, 그리고 졸업한 지 2년 안 된 아이 (전출·이미 교사진인 아이는 빼고) */
export function graduatingStudents() {
  const sy = schoolYear();
  return state.students
    .filter((s) => s.status !== "전출" && !teacherOfStudent(s))
    .filter((s) => {
      if (gradeOf(s) === "고3") return true;
      const by = birthYearOf(s);
      return statusOf(s) === "졸업" && by && sy - by <= 20;
    })
    .sort((a, b) => (gradeOf(a) === "고3" ? 0 : 1) - (gradeOf(b) === "고3" ? 0 : 1)
                    || String(a.name).localeCompare(String(b.name), "ko"));
}
/** 학생 사진(다시 자르기용 원본까지)을 교사·간사 사진으로 옮겨 담습니다. 사진이 없으면 false */
async function copyPhotoToTeacher(studentId, teacherId) {
  const url = photoOf(studentId);
  if (!url) return false;
  const res = await fetch(url);
  if (!res.ok) throw new Error("학생 사진을 불러오지 못했습니다.");
  const blob = new Blob([await res.blob()], { type: "image/jpeg" });
  const o = await api.photoOriginal("student", studentId);
  if (o?.blob) { blob.original = o.blob; blob.crop = o.crop; }
  await adapter.uploadTeacherPhoto(teacherId, blob);
  return true;
}

// ── 파생 데이터 ──────────────────────────────────────────
export const currentVersion = () => state.versions.find((v) => v.id === state.versionId) || null;
/** 그 날짜에 쓰이고 있던 셀편성 — 그날까지 만들어진 것 중 가장 최근 것 */
export function versionOn(held_on) {
  if (!held_on || !state.versions.length) return state.versionId;
  const end = `${held_on}T23:59:59`;
  const v = [...state.versions]
    .filter((x) => String(x.created_at) <= end)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  //  그 날짜보다 먼저 만들어진 편성이 하나도 없으면(교적부를 나중에 시작한 경우)
  //  가장 오래된 편성을 씁니다
  return (v || [...state.versions].sort((a, b) =>
    String(a.created_at).localeCompare(String(b.created_at)))[0])?.id || state.versionId;
}
export const versionCells = (vid = state.versionId) =>
  state.cells.filter((c) => c.version_id === vid).sort((a, b) => a.sort_order - b.sort_order);
export const activeCells = (vid = state.versionId) =>
  versionCells(vid).filter((c) => c.kind === "셀");
export const cellById = (id) => state.cells.find((c) => c.id === id) || null;

/** 선택된 버전에서 학생이 속한 셀 id */
export function cellIdOf(studentId, vid = state.versionId) {
  return state.members.find((m) => m.student_id === studentId && m.version_id === vid)?.cell_id || null;
}
export function cellNameOf(studentId, vid = state.versionId) {
  const c = cellById(cellIdOf(studentId, vid));
  return c ? c.name : null;
}
export const cellMembers = (cellId) =>
  state.members.filter((m) => m.cell_id === cellId)
    .map((m) => state.students.find((s) => s.id === m.student_id))
    .filter(Boolean);

/** 셀 안에서 맡은 자리 — "셀리더" · "셀헬퍼" · null (편성 버전마다 다릅니다) */
export function cellRoleOf(studentId, vid = state.versionId) {
  return state.members.find((m) => m.student_id === studentId && m.version_id === vid)?.role || null;
}
/** 리더 → 헬퍼 → 나머지 순서 (그다음은 넘겨받은 순서를 그대로 지킵니다) */
export const ROLE_RANK = { 셀리더: 0, 셀헬퍼: 1 };
export const roleRank = (role) => (role in ROLE_RANK ? ROLE_RANK[role] : 2);

export function versionLabel(v) {
  if (!v) return "";
  const d = new Date(v.created_at);
  const ymd = `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  return `${v.label} · ${ymd} 등록`;
}

/** 생일 목록: 학생 + 교사진을 월/일 기준으로 합친 배열 */
export function birthdayList() {
  const out = [];
  for (const s of state.students) {
    if (!s.birth || !isActive(s)) continue;
    const [, m, d] = s.birth.split("-").map(Number);
    out.push({ month: m, day: d, name: s.name, kind: "학생", grade: gradeOf(s), ref: s });
  }
  for (const t of state.teachers) {
    const src = t.birth || (t.birth_md ? `0000-${t.birth_md}` : null);
    if (!src) continue;
    const [, m, d] = src.split("-").map(Number);
    out.push({ month: m, day: d, name: t.name, kind: t.role, ref: t });
  }
  return out.sort((a, b) => a.month - b.month || a.day - b.day || a.name.localeCompare(b.name, "ko"));
}
