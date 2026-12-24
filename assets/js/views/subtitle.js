// ── 예배 자막 만들기 ───────────────────────────────────────
//   매주 바뀌는 것(찬양 1·2·3, 기도 순서, 광고, 설교, 결단 찬양)만 적으면
//   틀 파일에 끼워 넣어 .pptx 로 내려받습니다. 서버로는 아무것도 보내지 않습니다.
//   실제로 파일을 고치는 일은 ../pptx-subtitle.js 가 합니다.
import { state, isActive, isLoggedIn, api, birthdayList } from "../data.js";
import { esc, toast, confirmDialog, modal } from "../ui.js";
import { loadJSZip } from "../xlsx-photos.js";
import { readCueSheet, findMedley, pickTitle } from "../cuesheet.js";
import { PPTX_MIME, buildSubtitle, listSections, arrange, splitLyrics, splitAds, textEm, LYRIC_LINE_EM } from "../pptx-subtitle.js";

const TEMPLATE_FILE = "./assets/templates/subtitle-template.pptx";
const SAVE_KEY = "kkumttang.subtitle";
const ROLES = ["리더", "헬퍼", "학생", "선생님", "사모님", "목사님", "간사"];

const pad = (n) => String(n).padStart(2, "0");
/** 다가오는 주일 (오늘이 주일이면 오늘) — yyyy-mm-dd */
function nextSunday() {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const blank = () => ({
  date: nextSunday(), perSlide: 2, songCount: MIN_SONGS,
  song1: "", song2: "", song3: "", closing: "",
  song1Title: "", song2Title: "", song3Title: "", closingTitle: "",
  prayerName: "", prayerRole: ROLES[0],
  leader: "",               // 찬양 인도자 (지난 송리스트에 남깁니다)
  secTitles: false,         // PPT 의 «찬양 N» 구역 이름을 곡 제목으로 바꿉니다
  ads: "", sermonTitle: "", sermonPassage: "",
  omit: [],                 // 체크를 끈 구역 (빼고 내려받습니다) — 띄어쓰기를 뺀 이름
  order: [],                // 구역 순서를 바꿨을 때의 순서 (비어 있으면 틀 파일 순서)
});

//  적던 내용은 이 브라우저에만 남겨 둡니다 (광고는 지난주 것을 고쳐 쓰는 일이 많아서)
let form = null;
function loadForm() {
  if (form) return form;
  form = blank();
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
    if (saved) Object.assign(form, saved, { date: nextSunday() });
  } catch { /* 깨진 값은 버립니다 */ }
  return form;
}
/** 찬양 화면에서 «이번 주 칸에 넣기» — 자막 화면을 열지 않았어도 적던 내용에 넣어 둡니다 */
function putIntoWeek(key, song) {
  const f = loadForm();
  f[key + "Title"] = song.title; f[key] = song.lyrics;
  saveForm();
}
const saveForm = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(form)); } catch { /* 꽉 찼으면 넘어갑니다 */ } };

//  찬양 모음 — 저장해 둔 가사. 이 화면에 들어올 때 서버에서 불러옵니다.
//  서버에 찬양 모음 표가 없으면(12_songs.sql 을 아직 안 돌렸으면) 이 브라우저에만 저장합니다.
//  나중에 표가 생기면 그때부터는 서버에 저장해 교사진이 함께 씁니다.
const LOCAL_SONGS = "kkumttang.songs";
let songs = [];
let songsLocal = false;     // true = 지금은 이 브라우저에만 저장하는 중
/** «제목으로만 찾기» — 찬양 모음 창과 찬양 화면이 함께 기억합니다 */
const TITLE_ONLY = "kkumttang.songs.titleOnly";
export const titleOnly = () => localStorage.getItem(TITLE_ONLY) === "1";
export const setTitleOnly = (on) => { try { localStorage.setItem(TITLE_ONLY, on ? "1" : "0"); } catch { /* 넘어갑니다 */ } };
/** 찬양 화면(songs.js)에서 씁니다 — 모음을 다시 불러와 돌려줍니다 */
export async function loadSongs() { songs = await store.list(); return songs; }
export const songsAreLocal = () => songsLocal;
const songByTitle = (t) => songs.find((x) => x.title === String(t || "").trim());
const readLocal = () => {
  try { const l = JSON.parse(localStorage.getItem(LOCAL_SONGS) || "[]"); return Array.isArray(l) ? l : []; }
  catch { return []; }
};
const writeLocal = (list) => localStorage.setItem(LOCAL_SONGS, JSON.stringify(list));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `s${Date.now()}${Math.random()}`);
//  로그인하지 않은 사람도 함께 쓰는 찬양 모음·악보를 볼 수 있지만(14_songs_public.sql), 고치는 것은 교사진만
const mustLogin = () => { if (!isLoggedIn() && !songsLocal) throw new Error("찬양 모음을 저장·고치·지우려면 로그인해 주세요."); };
/** 곡 순서 — 한글 제목을 가나다순으로 먼저, 영어 등 한글로 시작하지 않는 제목은 맨 아래에 */
const startsKo = (t) => /^[\s\p{P}\p{S}\d]*[\uac00-\ud7a3\u3131-\u318e]/u.test(String(t || ""));
const byTitle = (a, b) => (startsKo(b.title) - startsKo(a.title)) || String(a.title).localeCompare(String(b.title), "ko");
const store = {
  async list() {
    try { const l = await api.listSongs(); songsLocal = false; return l.sort(byTitle); }
    catch { songsLocal = true; return readLocal().sort(byTitle); }
  },
  async save({ title, lyrics }) {
    mustLogin();
    const old = songByTitle(title);
    if (!songsLocal) return api.saveSong({ id: old?.id, title, lyrics });
    const list = readLocal();
    const cur = list.find((x) => x.title === title);
    if (cur) cur.lyrics = lyrics; else list.push({ id: newId(), title, lyrics });
    writeLocal(list);
  },
  /** 찬양 모음 창에서 고칠 때 — 제목도 바꿀 수 있게 id 로 찾습니다 (id 가 없으면 새 곡) */
  async update({ id, title, lyrics, tempo }) {
    mustLogin();
    if (!songsLocal) return api.saveSong({ id, title, lyrics });
    const list = readLocal();
    if (list.some((x) => x.title === title && x.id !== id)) throw new Error("같은 제목의 찬양이 이미 있습니다.");
    const cur = id && list.find((x) => x.id === id);
    if (cur) Object.assign(cur, { title, lyrics, tempo: tempo || null }); else list.push({ id: newId(), title, lyrics, tempo: tempo || null });
    writeLocal(list);
  },
  async remove(id) {
    mustLogin();
    if (!songsLocal) return api.deleteSong(id);
    writeLocal(readLocal().filter((x) => x.id !== id));
  },
};

/** 메모장으로 만든 txt 는 옛 한글 방식(EUC-KR)일 수 있어서 둘 다 읽어 봅니다. */
function decodeText(buf) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { text = new TextDecoder("euc-kr").decode(buf); }
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}
const titleOfFile = (name) => String(name).split(/[\\/]/).pop().replace(/\.txt$/i, "").trim();
const fileOfTitle = (title) => `${String(title).replace(/[\\/:*?"<>|]/g, " ").trim() || "찬양"}.txt`;

let onCuePaste = null;      // 이 화면에 걸어 둔 «붙여넣기» 듣개 (화면을 다시 그릴 때 갈아 끼웁니다)
let customFile = null;      // 다른 틀 파일을 골랐을 때 (이 화면을 떠나면 잊습니다)

//  틀 파일 — 기본 틀은 한 번 받아 두고 다시 씁니다
let baseTemplate = null;
async function templateData() {
  if (customFile) return customFile;
  if (!baseTemplate) {
    const res = await fetch(TEMPLATE_FILE, { cache: "no-cache" });
    if (!res.ok) throw new Error("틀 파일을 불러오지 못했습니다.");
    baseTemplate = await res.arrayBuffer();
  }
  return baseTemplate;
}
const squashName = (s) => String(s ?? "").replace(/\s+/g, "");
/** 구역 이름 → 이번 주에 적는 칸. 칸이 비어 있으면 그 구역은 틀에 있던 내용이 그대로 남습니다. */
function fieldOfSection(name, f) {
  const n = squashName(name);
  const song = /^찬양(\d+)$/.exec(n);
  if (song) return { filled: !!String(f[`song${song[1]}`] || "").trim() };
  if (n === "결단찬양") return { filled: !!String(f.closing || "").trim() };
  if (n.includes("위한기도")) return { filled: !!String(f.prayerName || "").trim() };
  if (n === "광고") return { filled: !!String(f.ads || "").trim() };
  if (n.startsWith("설교")) return { filled: !!String(f.sermonTitle || f.sermonPassage || "").trim() };
  return null;              // 매주 같은 구역 (사도신경 · 주기도문 …)
}

//  찬양은 보통 세 곡이지만 더 부르는 주도 있어서, 곡 수(songCount)만큼 칸을 그립니다.
const MIN_SONGS = 3, MAX_SONGS = 20;
const songCount = () => Math.min(MAX_SONGS, Math.max(MIN_SONGS, +loadForm().songCount || MIN_SONGS));
const praiseKeys = () => Array.from({ length: songCount() }, (_, i) => `song${i + 1}`);
/** [칸 이름, 보여 줄 이름] — 찬양 1…N, 그리고 결단 찬양 */
const songList = () => [...praiseKeys().map((k, i) => [k, `찬양 ${i + 1}`]), ["closing", "결단 찬양"]];
/** 곡 수를 바꿉니다 (없던 칸은 빈 글로 만들어 둡니다). */
function setSongCount(n) {
  const f = loadForm();
  f.songCount = Math.min(MAX_SONGS, Math.max(MIN_SONGS, n));
  for (const k of praiseKeys()) { f[k] ??= ""; f[k + "Title"] ??= ""; }
}
let cueDone = null;         // 큐시트로 곡 수가 늘어 화면을 다시 그릴 때, 읽은 결과를 넘겨 둡니다

function lyricNote(text, per) {
  const slides = splitLyrics(text, per);
  if (!slides.length) return "비워 두면 틀 파일에 있는 가사가 그대로 남습니다.";
  const long = slides.flat().filter((l) => textEm(l) > LYRIC_LINE_EM).length;
  return `${slides.length}장` + (long ? ` · <b class="sub-warn">긴 줄 ${long}개 — 화면에서 두 줄로 넘어갈 수 있습니다</b>` : "");
}
function adsNote(text) {
  const slides = splitAds(text);
  if (!slides.length) return "비워 두면 틀 파일에 있는 광고가 그대로 남습니다.";
  return `${slides.length}장 · 광고 ${slides.flat().filter((l) => l.head).length}개`;
}

// ── 생일자 광고 ────────────────────────────────────────
//  ◆ 🎂 7월 생일자 생일을 축하합니다! 🎉
//     이은호 (11), 여주은 (15), … 정희주 간사 (9), 최시원 간사 (14)
//  학생을 먼저 생일 순으로, 그다음 교사진(간사·선생님 등)을 생일 순으로.
const BDAY_HEAD = /^\s*◆?\s*(?:\S{1,4}\s+)?\d{1,2}\s*월\s*생일자/;   // 앞에 🎂 같은 이모티콘이 있어도
const STAFF_CALL = { 교사: "선생님", 사모: "사모님", 담임목사: "목사님" };
function birthdayBlock(month) {
  const all = birthdayList().filter((b) => b.month === month);
  const byDay = (a, b) => a.day - b.day || a.name.localeCompare(b.name, "ko");
  const kids = all.filter((b) => b.kind === "학생").sort(byDay);
  const staff = all.filter((b) => b.kind !== "학생").sort(byDay);
  const items = [
    ...kids.map((b) => `${b.name} (${b.day})`),
    ...staff.map((b) => `${b.name}${b.kind ? " " + (STAFF_CALL[b.kind] || b.kind) : ""} (${b.day})`),
  ];
  if (!items.length) return null;
  //  한 줄에 들어갈 만큼씩 끊어서 줄마다 들여 씁니다 (내용 글씨로 한 줄에 30자 남짓)
  const lines = [];
  let line = "";
  items.forEach((it, i) => {
    const piece = it + (i < items.length - 1 ? "," : "");
    const next = line ? `${line} ${piece}` : piece;
    if (line && textEm(next) > 29) { lines.push(line); line = piece; } else line = next;
  });
  if (line) lines.push(line);
  return { count: items.length, text: [`◆ 🎂 ${month}월 생일자 생일을 축하합니다! 🎉`, ...lines.map((l) => `   ${l}`)].join("\n") };
}
/** 광고 글에서 예전에 넣은 생일자 묶음(과 그 앞의 ---)을 빼고, 맨 끝에 새로 붙입니다 */
function withBirthdays(ads, block) {
  const out = [];
  let skip = false;
  for (const line of String(ads || "").split("\n")) {
    if (BDAY_HEAD.test(line)) {
      skip = true;
      while (out.length && /^\s*(-{3,})?\s*$/.test(out[out.length - 1])) out.pop();   // 앞의 빈 줄 · ---
      continue;
    }
    if (skip && /^\s+\S/.test(line)) continue;          // 들여 쓴 이름 줄
    skip = false;
    out.push(line);
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return (out.length ? out.join("\n") + "\n---\n" : "") + block;
}

export function html() {
  const f = loadForm();
  const names = [...new Set([
    ...state.teachers.map((t) => t.name),
    ...state.students.filter(isActive).map((s) => s.name),
  ].filter(Boolean))];

  const songField = ([key, label]) => `
    <div class="field">
      <label for="sub-${key}">${label}</label>
      <div class="sub-song">
        <input type="text" data-k="${key}Title" data-song="${key}" list="subSongs" autocomplete="off"
               aria-label="${label} 제목" placeholder="제목 — 저장된 찬양 찾기 · 새 제목" value="${esc(f[key + "Title"])}">
        <button class="btn btn-sm" type="button" data-save="${key}" title="이 가사를 찬양 모음에 저장">저장</button>
        <button class="btn btn-sm btn-danger" type="button" data-del="${key}" title="찬양 모음에서 지우기" hidden>삭제</button>
      </div>
      <textarea id="sub-${key}" data-k="${key}" rows="9" spellcheck="false"
        placeholder="가사를 붙여 넣으세요.&#10;빈 줄을 넣으면 거기서 다음 장으로 넘어갑니다.">${esc(f[key])}</textarea>
      <span class="hint" data-note="${key}">${lyricNote(f[key], f.perSlide)}</span>
    </div>`;

  return `
  <div class="page-head">
    <div>
      <h1>예배 자막</h1>
      <p>이번 주에 바뀌는 것만 적으면 틀에 끼워 넣어 파워포인트 파일로 내려받습니다.</p>
    </div>
    <div class="page-actions">
      <button class="btn btn-sm" id="subClear" type="button">모두 지우기</button>
      <button class="btn btn-primary" id="subMake" type="button">📥 자막 PPT 만들기</button>
    </div>
  </div>

  <div class="sub-wrap">
    <section class="card card-pad">
      <div class="grid grid-2 sub-top">
        <div class="sub-topleft">
         <div class="sub-topcol">
          <h2 class="sub-h">예배 날짜 · 틀</h2>
          <div class="field">
            <label for="sub-date">예배 날짜</label>
            <input type="date" id="sub-date" data-k="date" value="${esc(f.date)}">
            <span class="hint">파일 이름이 됩니다 (예: 261213.pptx)</span>
          </div>
          <div class="field">
            <label for="sub-file">틀 파일</label>
            <div class="sub-file">
              <span id="subFileName">${customFile ? esc(customFile.name) : "기본 틀"}</span>
              <button class="btn btn-sm" type="button" id="subPick">다른 파일 쓰기</button>
              <button class="btn btn-sm btn-ghost" type="button" id="subUnpick"${customFile ? "" : " hidden"}>기본 틀로</button>
              <input type="file" id="sub-file" accept=".pptx" hidden>
            </div>
            <span class="hint">지난주 파일처럼 «구역» 이름이 같은 pptx 면 그 파일을 틀로 쓸 수 있습니다.</span>
          </div>
         </div>
         <div class="sub-topcol">
          <div class="sub-secs-head">
            <h2 class="sub-h">넣을 구역 · 순서</h2>
            <span class="sub-secs-btns">
              <button class="btn btn-sm btn-ghost" type="button" id="subSecAll" hidden>모두 켜기</button>
              <button class="btn btn-sm btn-ghost" type="button" id="subSecReset" hidden>처음 순서로</button>
            </span>
          </div>
          <ul class="sub-secs" id="subSecs"><li class="hint">틀 파일을 읽는 중…</li></ul>
          <span class="hint">체크를 끄면 그 구역은 빼고 내려받습니다. <b>⠿</b> 를 끌어 옮기거나 ↑↓ 로 순서를 바꿉니다.
            <b class="sub-tag">틀 그대로</b> 는 아래 칸이 비어 있어 틀에 있던 내용이 그대로 들어간다는 뜻입니다.</span>
         </div>
        </div>
        <div class="sub-topright">
          <h2 class="sub-h">큐시트</h2>
          <div class="sub-drop" id="subDrop" tabindex="0" role="button" aria-label="큐시트 그림 넣기">
            <img id="subCueImg" alt="" hidden>
            <div class="sub-drop-msg" id="subCueMsg">
              <b>큐시트 그림을 여기에 붙여 넣으세요</b>
              <span>Ctrl+V · 끌어다 놓기 · 눌러서 파일 고르기</span>
            </div>
          </div>
          <div class="sub-cuebtns">
            <button class="btn btn-sm" id="subCue" type="button">파일 고르기</button>
            <button class="btn btn-sm" id="subCuePaste" type="button" title="복사해 둔 큐시트 그림을 붙여 넣습니다">📋 붙여넣기</button>
            <input type="file" id="subCueFile" accept="image/*" hidden>
          </div>
          <span class="hint">넣은 그림은 칸 안에서 스크롤해 끝까지 볼 수 있고, 누르면 크게 보입니다.
            큐시트를 읽어 아래 칸(찬양·기도·설교·광고)을 채웁니다. 그림은 이 브라우저 안에서만 읽고 어디로도 보내지 않습니다.</span>
        </div>
      </div>
    </section>

    <section class="card card-pad">
      <div class="sub-h-row">
        <h2 class="sub-h">찬양</h2>
        <label class="sub-leader">인도자
          <input type="text" data-k="leader" list="subLeaders" placeholder="이름 간사" value="${esc(f.leader || "")}" autocomplete="off">
        </label>
        <datalist id="subLeaders">${leaderNames().map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
        <span class="sub-gap"></span>
        <label class="sub-per sub-sectitle" title="PPT 의 «찬양 1 · 찬양 2 …» 구역 이름을 그 곡의 제목으로 바꿔 내려받습니다">
          <input type="checkbox" id="subSecTitles"${f.secTitles ? " checked" : ""}> 구역 이름을 찬양 제목으로</label>
        <label class="sub-per">한 장에
          <select id="sub-per" data-k="perSlide">
            ${[1, 2, 3, 4].map((n) => `<option value="${n}"${+f.perSlide === n ? " selected" : ""}>${n}줄</option>`).join("")}
          </select>씩
        </label>
      </div>
      <div class="sub-songbar">
        <span class="sub-songstat" id="subSongStat"></span>
        <button class="btn btn-sm" type="button" id="subBulk" title="수련회처럼 곡이 많을 때 — 제목만 한 창에서 적으면 가사가 한꺼번에 채워집니다">📝 찬양 한번에 넣기</button>
        <button class="btn btn-sm" type="button" id="subLib" title="저장된 찬양을 목록으로 보고 가사를 고칩니다">📖 찬양 모음 보기</button>
        <button class="btn btn-sm" type="button" id="subSongUp" hidden></button>
        <button class="btn btn-sm" type="button" id="subSongImport" title="제목.txt 파일들 또는 내보낸 zip 을 가져옵니다">가져오기</button>
        <button class="btn btn-sm" type="button" id="subSongExport" title="저장된 찬양을 제목.txt 로 묶어 내려받습니다">내보내기</button>
        <input type="file" id="subSongFile" accept=".txt,.zip" multiple hidden>
      </div>
      <datalist id="subSongs"></datalist>
      <div class="grid grid-2">${songList().map(songField).join("")}</div>
      <div class="sub-songcount">
        <button class="btn btn-sm" type="button" id="subSongAdd"${songCount() >= MAX_SONGS ? " disabled" : ""}>＋ 찬양 추가 (찬양 ${songCount() + 1})</button>
        ${songCount() > MIN_SONGS ? `<button class="btn btn-sm btn-ghost" type="button" id="subSongDrop">찬양 ${songCount()} 빼기</button>` : ""}
        <span class="hint">찬양이 세 곡보다 많으면 PPT 에 «찬양 ${MIN_SONGS + 1}» 구역부터 새로 만들어 넣습니다.</span>
      </div>
    </section>

    <section class="card card-pad">
      <h2 class="sub-h">예배를 위한 기도 · 설교</h2>
      <div class="grid grid-2">
        <div class="field">
          <label for="sub-prayerName">기도 순서</label>
          <div class="sub-prayer">
            <input type="text" id="sub-prayerName" data-k="prayerName" list="subNames"
                   placeholder="이름" value="${esc(f.prayerName)}" autocomplete="off">
            <select data-k="prayerRole" aria-label="직분">
              ${ROLES.map((r) => `<option${f.prayerRole === r ? " selected" : ""}>${r}</option>`).join("")}
            </select>
          </div>
          <datalist id="subNames">${names.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
          <span class="hint" data-note="prayer"></span>
        </div>
        <div class="field">
          <label for="sub-sermonTitle">설교 제목 · 성경 본문</label>
          <input type="text" id="sub-sermonTitle" data-k="sermonTitle" placeholder="설교 제목" value="${esc(f.sermonTitle)}">
          <input type="text" data-k="sermonPassage" aria-label="성경 본문" placeholder="성경 본문 (예: 골로새서 2:6-8)" value="${esc(f.sermonPassage)}">
        </div>
      </div>
    </section>

    <section class="card card-pad">
      <div class="sub-h-row">
        <h2 class="sub-h">광고</h2>
        <button class="btn btn-sm" type="button" id="subBday" title="예배 날짜가 있는 달의 생일자를 광고 맨 끝 장에 넣습니다">🎂 생일자 넣기</button>
      </div>
      <div class="field">
        <textarea id="sub-ads" data-k="ads" rows="12" spellcheck="false" aria-label="광고"
          placeholder="1. 광고 제목&#10;자세한 내용&#10;자세한 내용&#10;2. 다음 광고 제목">${esc(f.ads)}</textarea>
        <span class="hint" data-note="ads">${adsNote(f.ads)}</span>
        <span class="hint">받은 광고를 그대로 붙여 넣으세요. <b>1. 2. 3.</b> 처럼 번호로 시작하는 줄(또는 ◆ 줄, 빈 줄 다음 줄)이 제목(주황색 ◆)이 되고,
          그 아래 줄들은 내용이 됩니다. 한 장이 차면 알아서 다음 장으로 넘기며, 직접 넘기려면 <code>---</code> 만 적은 줄을 넣으세요.</span>
      </div>
    </section>

    <div id="subResult"></div>
  </div>`;
}

export function mount(root, rerender = () => {}) {
  const f = loadForm();
  const note = (key, htmlText) => { const el = root.querySelector(`[data-note="${key}"]`); if (el) el.innerHTML = htmlText; };
  const sync = () => {
    for (const [key] of songList()) note(key, lyricNote(f[key], f.perSlide));
    note("ads", adsNote(f.ads));
    note("prayer", f.prayerName.trim()
      ? `«${esc(f.prayerName.trim())} ${esc(f.prayerRole)}» 로 들어갑니다.`
      : "비워 두면 틀 파일에 있는 이름이 그대로 남습니다.");
    // 찬양 모음: 제목이 저장된 곡과 같을 때만 «삭제» 를 보여 줍니다
    for (const [key] of songList()) {
      const del = root.querySelector(`[data-del="${key}"]`);
      if (del) del.hidden = !songByTitle(f[key + "Title"]);
    }
    paintSections();
  };

  // ── 넣을 구역 ──
  let sections = null;      // [{name, slides}] — 틀 파일에서 읽은 구역
  const secBox = root.querySelector("#subSecs");
  const paintSections = () => {
    if (!sections || !secBox) return;
    const off = new Set(f.omit || []);
    const list = ordered();
    secBox.innerHTML = list.map((s, i) => {
      const key = squashName(s.name), field = fieldOfSection(s.name, f);
      return `<li class="sub-sec${off.has(key) ? " off" : ""}" draggable="true" data-key="${esc(key)}">
        <span class="sub-grip" title="끌어서 옮기기" aria-hidden="true">⠿</span>
        <label><input type="checkbox" data-sec="${esc(key)}"${off.has(key) ? "" : " checked"}><span class="sub-sec-name">${esc(s.name)}</span></label>
        <small>${s.slides}장</small>
        ${field && !field.filled && !off.has(key) ? '<b class="sub-tag">틀 그대로</b>' : ""}
        <span class="sub-move">
          <button type="button" class="icon-btn" data-move="-1" title="위로" aria-label="${esc(s.name)} 위로"${i ? "" : " disabled"}>↑</button>
          <button type="button" class="icon-btn" data-move="1" title="아래로" aria-label="${esc(s.name)} 아래로"${i < list.length - 1 ? "" : " disabled"}>↓</button>
        </span>
      </li>`;
    }).join("") || '<li class="hint">이 파일에는 구역이 없습니다.</li>';
    root.querySelector("#subSecAll").hidden = !sections.some((s) => off.has(squashName(s.name)));
    root.querySelector("#subSecReset").hidden = list.every((s, i) => s === sections[i]);
  };
  /** 지금 보이는 순서 (틀 파일 순서에 f.order 를 입힌 것) */
  const ordered = () => arrange(sections, f.order || [], (s) => s.name);
  const setOrder = (keys) => { f.order = keys; saveForm(); paintSections(); };
  const keysNow = () => ordered().map((s) => squashName(s.name));
  /** key 구역을 to 자리로 옮깁니다 */
  const moveTo = (key, to) => {
    const keys = keysNow().filter((k) => k !== key);
    keys.splice(Math.max(0, Math.min(keys.length, to)), 0, key);
    setOrder(keys);
  };
  const loadSections = async () => {
    secBox.innerHTML = '<li class="hint">틀 파일을 읽는 중…</li>';
    try {
      sections = await listSections(await loadJSZip(), await templateData());
      paintSections();
    } catch (err) {
      sections = null;
      secBox.innerHTML = `<li class="form-error" style="margin:0">구역을 읽지 못했습니다 — ${esc(err.message)}</li>`;
    }
  };
  secBox.addEventListener("change", (e) => {
    const key = e.target.dataset?.sec;
    if (!key) return;
    const off = new Set(f.omit || []);
    if (e.target.checked) off.delete(key); else off.add(key);
    f.omit = [...off];
    saveForm(); paintSections();
  });
  root.querySelector("#subSecAll").addEventListener("click", () => { f.omit = []; saveForm(); paintSections(); });
  root.querySelector("#subSecReset").addEventListener("click", () => setOrder([]));
  secBox.addEventListener("click", (e) => {
    const b = e.target.closest("[data-move]");
    if (!b) return;
    const key = b.closest("[data-key]").dataset.key;
    moveTo(key, keysNow().indexOf(key) + +b.dataset.move);
    secBox.querySelector(`[data-key="${CSS.escape(key)}"] [data-move="${b.dataset.move}"]`)?.focus();
  });
  //  끌어서 옮기기 (컴퓨터) — 놓는 줄의 위쪽 절반이면 그 앞, 아래쪽 절반이면 그 뒤로
  let dragKey = null;
  const clearMarks = () => secBox.querySelectorAll(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
  const slot = (e) => {
    const li = e.target.closest?.("li[data-key]");
    if (!li) return null;
    const r = li.getBoundingClientRect();
    return { li, after: e.clientY > r.top + r.height / 2 };
  };
  secBox.addEventListener("dragstart", (e) => {
    const li = e.target.closest?.("li[data-key]");
    if (!li) return;
    dragKey = li.dataset.key;
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragKey);
  });
  secBox.addEventListener("dragover", (e) => {
    if (!dragKey) return;
    const s = slot(e);
    if (!s) return;
    e.preventDefault();
    clearMarks();
    s.li.classList.add(s.after ? "drop-after" : "drop-before");
  });
  secBox.addEventListener("dragleave", (e) => { if (!secBox.contains(e.relatedTarget)) clearMarks(); });
  secBox.addEventListener("drop", (e) => {
    const s = slot(e);
    clearMarks();
    if (!dragKey || !s) return;
    e.preventDefault();
    const keys = keysNow().filter((k) => k !== dragKey);
    const at = keys.indexOf(s.li.dataset.key);
    if (at >= 0) moveTo(dragKey, at + (s.after ? 1 : 0));
  });
  secBox.addEventListener("dragend", () => { dragKey = null; clearMarks(); secBox.querySelector(".dragging")?.classList.remove("dragging"); });
  loadSections();
  const syncSongs = () => {
    root.querySelector("#subSongs").innerHTML = songs.map((x) => `<option value="${esc(x.title)}">`).join("");
    const where = !isLoggedIn() && !songsLocal ? " (보기만 됩니다 — 저장·고치기는 로그인해 주세요)"
      : songsLocal ? " (이 브라우저에만 저장됩니다 — 다른 기기에서는 «내보내기 → 가져오기» 로 옮기세요)" : "";
    root.querySelector("#subSongStat").textContent = (songs.length
      ? `찬양 모음에 ${songs.length}곡이 있습니다. 제목 칸에서 찾아 고르면 가사가 채워집니다.`
      : "가사를 적고 제목을 붙여 «저장» 해 두면, 다음부터는 제목만 골라 불러올 수 있습니다.") + where;
    root.querySelector("#subSongExport").disabled = !songs.length;
    // 서버 모음이 켜졌는데 이 브라우저에 따로 모아 둔 곡이 남아 있으면 올릴 수 있게 합니다
    const left = songsLocal || !isLoggedIn() ? [] : readLocal().filter((x) => !songByTitle(x.title));
    const up = root.querySelector("#subSongUp");
    up.hidden = !left.length;
    up.textContent = `이 브라우저의 ${left.length}곡 올리기`;
    sync();
  };
  const reloadSongs = async () => {
    songs = await store.list();
    if (root.isConnected && root.querySelector("#subSongs")) syncSongs();
  };
  sync();
  syncSongs();
  reloadSongs();

  /** 제목이 저장된 곡과 같으면 그 가사를 채워 넣습니다. */
  const pickSong = async (key) => {
    //  방금 고른 값은 아직 f 에 안 들어갔을 수 있어서 칸에서 직접 읽습니다
    const song = songByTitle(root.querySelector(`[data-song="${key}"]`)?.value);
    const ta = root.querySelector(`#sub-${key}`);
    if (!song || !ta) return;
    const now = ta.value.trim();
    if (now === song.lyrics.trim()) return;
    const mine = now && !songs.some((x) => x.lyrics.trim() === now);   // 저장 안 된, 직접 적은 가사
    if (mine && !(await confirmDialog(`적어 둔 가사를 «${song.title}» 가사로 바꿀까요?`,
      { danger: false, okText: "바꾸기" }))) return;
    f[key] = ta.value = song.lyrics;
    saveForm(); sync();
  };
  root.querySelectorAll("[data-song]").forEach((el) => {
    const key = el.dataset.song;
    // 목록에서 고르면 inputType 이 없거나 insertReplacementText 로 옵니다 (글자를 치는 중에는 건드리지 않습니다)
    el.addEventListener("input", (e) => { if (!e.inputType || e.inputType === "insertReplacementText") pickSong(key); });
    el.addEventListener("change", () => pickSong(key));
  });

  root.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const key = b.dataset.save;
    const title = f[key + "Title"].trim(), lyrics = f[key].trim();
    if (!title) { toast("찬양 제목을 적어 주세요.", "err"); root.querySelector(`[data-song="${key}"]`).focus(); return; }
    if (!lyrics) { toast("가사를 적어 주세요.", "err"); root.querySelector(`#sub-${key}`).focus(); return; }
    const old = songByTitle(title);
    if (old && old.lyrics.trim() === lyrics) { toast("이미 저장되어 있습니다."); return; }
    if (old && !(await confirmDialog(`«${title}» 은(는) 이미 저장되어 있습니다. 지금 가사로 고쳐 저장할까요?`,
      { danger: false, okText: "고쳐 저장" }))) return;
    b.disabled = true;
    try {
      await store.save({ title, lyrics });
      toast(`«${title}» 을(를) 찬양 모음에 저장했습니다.`);
    } catch (err) { toast(err.message, "err"); }
    b.disabled = false;
    await reloadSongs();
  }));

  root.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    const song = songByTitle(f[b.dataset.del + "Title"]);
    if (!song) return;
    if (!(await confirmDialog(`«${song.title}» 을(를) 찬양 모음에서 지울까요? 지금 적혀 있는 가사는 그대로 둡니다.`))) return;
    try { await store.remove(song.id); toast("찬양 모음에서 지웠습니다."); }
    catch (err) { toast(err.message, "err"); }
    await reloadSongs();
  }));

  // ── 찬양 모음 가져오기 · 내보내기 (제목.txt 파일들 / 그것을 묶은 zip) ──
  const songFile = root.querySelector("#subSongFile");
  root.querySelector("#subSongImport").addEventListener("click", () => songFile.click());
  songFile.addEventListener("change", async () => {
    const files = [...songFile.files];
    songFile.value = "";
    try {
      const found = [];
      for (const file of files) {
        if (/\.zip$/i.test(file.name)) {
          const zip = await (await loadJSZip()).loadAsync(file);
          for (const entry of Object.values(zip.files)) {
            if (entry.dir || !/\.txt$/i.test(entry.name)) continue;
            found.push({ title: titleOfFile(entry.name), lyrics: decodeText(await entry.async("arraybuffer")) });
          }
        } else {
          found.push({ title: titleOfFile(file.name), lyrics: decodeText(await file.arrayBuffer()) });
        }
      }
      const good = found.filter((x) => x.title && x.lyrics);
      if (!good.length) { toast("가져올 찬양이 없습니다. «제목.txt» 파일이나 내보낸 zip 을 골라 주세요.", "err"); return; }
      const dup = good.filter((x) => songByTitle(x.title)).length;
      if (dup && !(await confirmDialog(`${good.length}곡 가운데 ${dup}곡은 이미 같은 제목이 있습니다. 파일의 가사로 덮어쓸까요?`,
        { danger: false, okText: "덮어쓰고 가져오기" }))) return;
      for (const x of good) await store.save(x);
      toast(`${good.length}곡을 가져왔습니다.`);
    } catch (err) { console.error(err); toast(err.message || "가져오지 못했습니다.", "err"); }
    await reloadSongs();
  });
  root.querySelector("#subSongExport").addEventListener("click", async () => {
    try {
      const zip = new (await loadJSZip())();
      for (const x of songs) zip.file(fileOfTitle(x.title), x.lyrics);
      download(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), "찬양모음.zip");
    } catch (err) { console.error(err); toast(err.message || "내보내지 못했습니다.", "err"); }
  });
  root.querySelector("#subSongUp").addEventListener("click", async () => {
    const left = readLocal().filter((x) => !songByTitle(x.title));
    try {
      for (const x of left) await api.saveSong({ title: x.title, lyrics: x.lyrics });
      writeLocal([]);
      toast(`${left.length}곡을 함께 쓰는 찬양 모음에 올렸습니다.`);
    } catch (err) { toast(err.message, "err"); }
    await reloadSongs();
  });

  root.querySelectorAll("[data-k]").forEach((el) => {
    const on = () => { f[el.dataset.k] = el.value; saveForm(); sync(); };
    el.addEventListener("input", on);
    el.addEventListener("change", on);
  });

  root.querySelector("#subSecTitles").addEventListener("change", (e) => { f.secTitles = e.target.checked; saveForm(); });

  // 생일자 넣기 — 예배 날짜의 달
  root.querySelector("#subBday").addEventListener("click", () => {
    const month = +String(f.date || "").split("-")[1] || new Date().getMonth() + 1;
    const b = birthdayBlock(month);
    if (!b) { toast(`${month}월 생일자가 없습니다. (생년월일이 적힌 사람만 나옵니다)`, "err"); return; }
    const ta = root.querySelector("#sub-ads");
    ta.value = withBirthdays(ta.value, b.text);
    ta.dispatchEvent(new Event("input"));
    ta.scrollTop = ta.scrollHeight;
    toast(`${month}월 생일자 ${b.count}명을 광고 마지막 장에 넣었습니다.`);
  });

  // 틀 파일 고르기
  const fileEl = root.querySelector("#sub-file");
  const showFile = () => {
    root.querySelector("#subFileName").textContent = customFile ? customFile.name : "기본 틀";
    root.querySelector("#subUnpick").hidden = !customFile;
  };
  root.querySelector("#subPick").addEventListener("click", () => fileEl.click());
  fileEl.addEventListener("change", () => { customFile = fileEl.files[0] || null; fileEl.value = ""; showFile(); loadSections(); });
  root.querySelector("#subUnpick").addEventListener("click", () => { customFile = null; showFile(); loadSections(); });

  // ── 찬양 모음 보기 · 고치기 ──
  root.querySelector("#subLib").addEventListener("click", () => openLibrary({
    reload: reloadSongs,
    //  고친 곡이 이번 주 칸에 들어 있으면 그 칸도 같이 맞춥니다
    onSaved(before, after) {
      if (!before) return;
      for (const [key] of songList()) {
        if (String(f[key + "Title"] || "").trim() !== before.title) continue;
        const sameLyrics = String(f[key] || "").trim() === String(before.lyrics || "").trim();
        f[key + "Title"] = after.title;
        if (sameLyrics) f[key] = after.lyrics;
        const t = root.querySelector(`[data-song="${key}"]`), ta = root.querySelector(`#sub-${key}`);
        if (t) t.value = f[key + "Title"];
        if (ta) ta.value = f[key];
      }
      saveForm(); sync();
    },
    put(key, song) {
      f[key + "Title"] = song.title; f[key] = song.lyrics;
      const t = root.querySelector(`[data-song="${key}"]`), ta = root.querySelector(`#sub-${key}`);
      if (t) t.value = song.title;
      if (ta) ta.value = song.lyrics;
      saveForm(); sync();
    },
  }));

  root.querySelector("#subClear").addEventListener("click", () => {
    const keep = { date: f.date, perSlide: f.perSlide, omit: f.omit || [], order: f.order || [] };
    for (const k of Object.keys(f)) delete f[k];
    Object.assign(f, blank(), keep);
    saveForm();
    rerender();
  });

  // ── 찬양 한번에 넣기 — 제목만 줄줄이 적으면 찬양 모음에서 가사를 찾아 한꺼번에 채웁니다 (최대 20곡) ──
  root.querySelector("#subBulk").addEventListener("click", () => {
    let titles = praiseKeys().map((k) => String(f[k + "Title"] || ""));
    let closing = String(f.closingTitle || "");
    let host = null;
    const grab = () => {
      titles = [...host.querySelectorAll("[data-bslot]")].map((i) => i.value);
      closing = host.querySelector("[data-bclose]").value;
    };
    const paint = (focus) => {
      host.innerHTML = `
        <div class="sg-pform">
          <p class="hint" style="margin:0">곡 제목을 적으면 찬양 모음에서 가사를 찾아 넣습니다.
            곡 목록(한 줄에 한 곡)을 복사해 아무 칸에나 붙여 넣으면 그 칸부터 한 줄씩 나눠 들어갑니다. 최대 ${MAX_SONGS}곡.</p>
          ${titles.map((t, i) => `<label>찬양 ${i + 1} <input type="text" list="subSongs" data-bslot="${i}" value="${esc(t)}" placeholder="곡 제목 (비워 두면 없음)" autocomplete="off"></label>`).join("")}
          <button class="btn btn-sm sg-padd" type="button" data-badd${titles.length >= MAX_SONGS ? " disabled" : ""}>＋ 찬양 추가 (찬양 ${titles.length + 1})</button>
          <label>결단 찬양 <input type="text" list="subSongs" data-bclose value="${esc(closing)}" placeholder="곡 제목 (비워 두면 없음)" autocomplete="off"></label>
          <div class="sg-pfoot">
            <span class="hint" data-bcount></span>
            <span class="lib-gap"></span>
            <button class="btn btn-sm" type="button" data-bcancel>취소</button>
            <button class="btn btn-sm btn-primary" type="button" data-bok>넣기</button>
          </div>
        </div>`;
      count();
      if (focus != null) host.querySelector(`[data-bslot="${focus}"]`)?.focus();
    };
    const count = () => {
      const n = [...host.querySelectorAll("[data-bslot]")].filter((i) => i.value.trim()).length;
      host.querySelector("[data-bcount]").textContent = `찬양 ${n}곡`;
    };
    const close = modal({
      title: "찬양 한번에 넣기", xOnly: true, body: '<div data-bulk></div>',
      async onMount(el) {
        host = el.querySelector("[data-bulk]");
        if (!songs.length) { try { songs = await store.list(); } catch { /* 모음 없이도 제목은 넣습니다 */ } }
        paint(0);
        el.addEventListener("input", count);
        //  여러 줄을 붙여 넣으면 그 칸부터 한 줄씩 — «1. 제목», «- 제목» 의 번호·줄표는 뗍니다. «결단: 제목» 줄은 결단 찬양으로
        el.addEventListener("paste", (e) => {
          const at = e.target.closest?.("[data-bslot]");
          const text = e.clipboardData?.getData("text") || "";
          if (!at || !/\n/.test(text.trim())) return;
          e.preventDefault();
          grab();
          let i = +at.dataset.bslot;
          for (let line of text.split(/\r?\n/)) {
            line = line.trim().replace(/^(?:\d{1,2}\s*[.)]|[-·•*]|찬양\s*\d{1,2}\s*[.:)]?)\s*/, "").trim();
            if (!line) continue;
            const c = /^결단\s*(?:찬양)?\s*[:.)]?\s*(.+)$/.exec(line);
            if (c) { closing = c[1].trim(); continue; }
            if (i >= MAX_SONGS) break;
            titles[i++] = line;
          }
          titles = Array.from({ length: Math.max(titles.length, MIN_SONGS) }, (_, k) => titles[k] || "");
          paint(Math.min(i, titles.length - 1));
        });
        el.addEventListener("click", (e) => {
          if (e.target.closest("[data-badd]")) { grab(); if (titles.length < MAX_SONGS) titles.push(""); paint(titles.length - 1); return; }
          if (e.target.closest("[data-bcancel]")) { close(); return; }
          if (!e.target.closest("[data-bok]")) return;
          grab();
          const list = titles.map((t) => t.trim()).filter(Boolean);   // 빈 칸은 빼고 앞으로 당깁니다
          const old = Object.fromEntries(songList().map(([k]) => [k, { title: f[k + "Title"], lyrics: f[k] }]));
          const missing = [];
          const fill = (key, title) => {
            if (!title) { f[key] = ""; f[key + "Title"] = ""; return; }
            //  제목이 그대로인 곡은 손본 가사를 지키려고 그대로 둡니다
            const same = Object.values(old).find((o) => o.title && o.title.trim() === title && String(o.lyrics || "").trim());
            if (same) { f[key + "Title"] = same.title; f[key] = same.lyrics; return; }
            const m = findMedley(title, songs);
            f[key + "Title"] = m.single ? m.single.title : m.title;
            f[key] = m.lyrics;
            missing.push(...m.missing);
          };
          for (const k of praiseKeys()) { f[k] = ""; f[k + "Title"] = ""; }
          setSongCount(list.length);
          praiseKeys().forEach((k, i) => fill(k, list[i] || ""));
          fill("closing", closing.trim());
          saveForm(); close(); rerender();
          toast(`찬양 ${list.length}곡${closing.trim() ? " · 결단 찬양" : ""}을 넣었습니다.`
            + (missing.length ? ` 찬양 모음에 없는 곡 ${missing.length}개(${missing.slice(0, 3).join(", ")}${missing.length > 3 ? " …" : ""})는 가사를 직접 넣어 주세요.` : ""),
            missing.length ? "err" : "");
        });
      },
    });
  });

  // ── 찬양 곡 수 늘리기 · 줄이기 ──
  root.querySelector("#subSongAdd").addEventListener("click", () => {
    setSongCount(songCount() + 1); saveForm(); rerender();
    document.getElementById(`sub-song${songCount()}`)?.scrollIntoView({ block: "center" });
  });
  root.querySelector("#subSongDrop")?.addEventListener("click", async () => {
    const n = songCount(), last = `song${n}`;
    if (String(f[last] || "").trim() && !(await confirmDialog(`찬양 ${n} 칸을 뺄까요? 적어 둔 가사도 함께 지워집니다.`, { okText: "빼기" }))) return;
    delete f[last]; delete f[last + "Title"];
    setSongCount(n - 1); saveForm(); rerender();
    document.getElementById(`sub-song${songCount()}`)?.scrollIntoView({ block: "center" });
  });

  //  큐시트로 곡 수가 늘어 화면을 새로 그린 직후 — 읽은 결과와 그림을 다시 보여 줍니다
  if (cueDone) {
    const done = cueDone; cueDone = null;
    root.querySelector("#subResult").innerHTML = done.html;
    queueMicrotask(() => { const img = root.querySelector("#subCueImg"); if (img && done.file) { img.src = URL.createObjectURL(done.file); img.hidden = false; root.querySelector("#subCueMsg").hidden = true; root.querySelector("#subDrop").classList.add("has-img"); } });
  }

  // ── 큐시트 그림을 읽어 칸 채우기 ──
  const cueBtn = root.querySelector("#subCue"), cueFile = root.querySelector("#subCueFile");
  cueBtn.addEventListener("click", () => cueFile.click());
  cueFile.addEventListener("change", () => { const file = cueFile.files[0]; cueFile.value = ""; fillFromCue(file); });

  //  큐시트 그림을 복사해 둔 채 이 화면에서 Ctrl+V 를 누르면 바로 읽습니다 (내려받을 필요 없이)
  document.removeEventListener("paste", onCuePaste);
  onCuePaste = (e) => {
    if (!root.isConnected || !root.querySelector("#subCue")) { document.removeEventListener("paste", onCuePaste); return; }
    const item = [...(e.clipboardData?.items || [])].find((it) => it.kind === "file" && it.type.startsWith("image/"));
    if (!item) return;                       // 글자를 붙여 넣는 것은 그대로 둡니다
    if (document.querySelector(".lib-modal")) return;   // 찬양 모음 창이 열려 있으면 그쪽(악보)으로
    e.preventDefault();
    fillFromCue(item.getAsFile());
  };
  document.addEventListener("paste", onCuePaste);

  //  휴대폰처럼 Ctrl+V 가 없는 곳에서는 단추로 붙여 넣습니다
  root.querySelector("#subCuePaste").addEventListener("click", async () => {
    try {
      if (!navigator.clipboard?.read) throw new Error("no-api");
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) { fillFromCue(await item.getType(type)); return; }
      }
      toast("복사해 둔 그림이 없습니다. 큐시트 그림을 먼저 복사해 주세요.", "err");
    } catch {
      toast("이 브라우저에서는 단추로 붙여 넣을 수 없습니다. Ctrl+V 를 누르거나 «파일 고르기» 를 써 주세요.", "err");
    }
  });

  const drop = root.querySelector("#subDrop"), cueImg = root.querySelector("#subCueImg"), cueMsg = root.querySelector("#subCueMsg");
  //  그림이 들어 있으면 눌러서 크게 보고, 비어 있으면 눌러서 파일을 고릅니다
  const openCue = () => {
    if (cueImg.hidden || !cueImg.src) { cueFile.click(); return; }
    modal({ title: "큐시트", wide: true, body: `<img src="${esc(cueImg.src)}" alt="큐시트" style="display:block;width:100%;height:auto">` });
  };
  drop.addEventListener("click", openCue);
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); openCue(); } });
  for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); });
  for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    const file = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/"));
    if (file) fillFromCue(file); else toast("그림 파일(PNG·JPG)을 놓아 주세요.", "err");
  });
  const showCue = (file, msg) => {
    if (file) {
      if (cueImg.src) URL.revokeObjectURL(cueImg.src);
      cueImg.src = URL.createObjectURL(file);
      cueImg.hidden = false;
    }
    drop.classList.toggle("busy", !!msg);
    drop.classList.toggle("has-img", !cueImg.hidden);
    if (msg) drop.scrollTop = 0;
    cueMsg.hidden = !msg && !cueImg.hidden;
    if (msg) cueMsg.innerHTML = `<b>${esc(msg)}</b>`;
  };

  let cueBusy = false;
  async function fillFromCue(file) {
    if (!file || cueBusy) return;
    cueBusy = true;
    try { await fillFromCueNow(file); } finally { cueBusy = false; }
  }
  async function fillFromCueNow(file) {
    const filled = [...songList().map(([k]) => f[k]), f.ads, f.prayerName, f.sermonTitle, f.sermonPassage].some((v) => String(v).trim());
    if (filled && !(await confirmDialog("지금 적어 둔 내용을 큐시트에서 읽은 내용으로 바꿉니다. 계속할까요?",
      { danger: false, okText: "큐시트로 채우기" }))) return;
    const out = root.querySelector("#subResult");
    const label = cueBtn.textContent;
    cueBtn.disabled = true;
    out.innerHTML = "";
    const step = (msg) => showCue(null, msg);
    showCue(file, "큐시트를 읽을 준비를 하는 중…");
    try {
      const cue = await readCueSheet(file, step);
      if (!songs.length) songs = await store.list();
      const notes = [];
      const put = (key, value) => { f[key] = value; const el = root.querySelector(`[data-k="${key}"]`); if (el) el.value = value; };
      const putSong = (key, label2, asked, alt) => {
        asked = pickTitle(asked, alt, songs);   // 두 가지로 읽은 제목 가운데 찬양 모음에 있는 쪽
        if (!asked) { notes.push({ bad: true, text: `${label2}: 큐시트에서 찾지 못했습니다.` }); return; }
        const m = findMedley(asked, songs);
        put(key + "Title", m.single ? m.single.title : m.title);
        put(key, m.lyrics);
        notes.push(m.missing.length
          ? { bad: true, text: `${label2}: «${asked}» — 찬양 모음에 없는 곡: ${m.missing.join(", ")} (가사를 직접 넣어 주세요)` }
          : { text: `${label2}: «${m.title}» 가사를 채웠습니다.` });
      };
      //  큐시트의 곡 수에 맞춰 칸 수를 정합니다 (세 곡보다 적어도 칸은 셋을 둡니다)
      const before = songCount();
      const alts = cue.songsAlt || [];
      const asked = Array.from({ length: Math.max(cue.songs.length, alts.length) }, (_, i) => cue.songs[i] || alts[i] || "");
      for (const k of praiseKeys()) { f[k] = ""; f[k + "Title"] = ""; }
      setSongCount(asked.length);
      praiseKeys().forEach((k, i) => putSong(k, `찬양 ${i + 1}`, asked[i], alts[i]));
      putSong("closing", "결단 찬양", cue.closing, cue.closingAlt);
      if (cue.prayer) {
        //  글자 하나를 잘못 읽은 이름(«최시워»)은 교적부에 있는 이름(«최시원»)으로 바로잡습니다
        const fixed = nearName(cue.prayer.name);
        put("prayerName", fixed);
        if (ROLES.includes(cue.prayer.role)) put("prayerRole", cue.prayer.role);
        notes.push({ text: `예배를 위한 기도: ${fixed} ${cue.prayer.role}`.trim()
          + (fixed !== cue.prayer.name ? ` (큐시트에서 «${cue.prayer.name}» 로 읽힌 것을 교적부 이름으로 고쳤습니다)` : "") });
      } else notes.push({ bad: true, text: "예배를 위한 기도: 이름을 찾지 못했습니다." });
      if (cue.leader) {
        //  찬양 인도자 — 경배와 찬양 위 «기도» 줄의 이름. 교적부에 있으면 그 직분으로 부릅니다 (교사 → 선생님)
        const who = leaderLabel(cue.leader.name, cue.leader.role);
        put("leader", who);
        notes.push({ text: `찬양 인도자: ${who}` });
      } else { put("leader", ""); notes.push({ bad: true, text: "찬양 인도자: 경배와 찬양 위 «기도» 줄에서 이름을 찾지 못했습니다." }); }
      put("sermonTitle", cue.sermon); put("sermonPassage", cue.passage);
      notes.push(cue.sermon || cue.passage
        ? { text: `설교: ${cue.sermon || "(제목 없음)"} · ${cue.passage || "(본문 없음)"}` }
        : { bad: true, text: "설교: 제목과 본문을 찾지 못했습니다." });
      put("ads", cue.ads || "");
      notes.push(cue.ads ? { text: `광고: ${adsNote(cue.ads)}` } : { bad: true, text: "광고: 찾지 못했습니다." });
      if (cue.date) put("date", cue.date);
      saveForm(); sync();
      const report = `
        <div class="card card-pad sub-result">
          <b>큐시트에서 읽은 내용으로 채웠습니다.</b>
          <ul class="sub-cue">${notes.map((n) => `<li${n.bad ? ' class="bad"' : ""}>${esc(n.text)}</li>`).join("")}</ul>
          <div class="form-note warn-note" style="margin:10px 0 0">그림에서 글자를 읽은 것이라 <b>틀린 글자가 섞여 있을 수 있습니다.</b>
            특히 광고 문장과 이름·성경 본문은 큐시트와 한 번 맞춰 보고 PPT 를 만드세요.</div>
        </div>`;
      if (songCount() !== before) {            // 칸 수가 달라졌으면 화면을 새로 그립니다
        cueDone = { html: report, file };
        rerender();
        document.getElementById("subResult")?.scrollIntoView({ block: "nearest" });
        return;
      }
      out.innerHTML = report;
      out.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (err) {
      console.error(err);
      out.innerHTML = "";
      toast(err.message || "큐시트를 읽지 못했습니다.", "err");
    } finally {
      cueBtn.disabled = false; cueBtn.textContent = label;
      showCue(null, "");
    }
  }

  const btn = root.querySelector("#subMake");
  btn.addEventListener("click", async () => {
    const label = btn.textContent;
    //  저장 위치는 «누르자마자» 물어야 합니다 (파일을 다 만든 뒤에 물으면 브라우저가 창을 막습니다)
    let target;
    try { target = await pickSaveTarget(fileName(f)); }
    catch (err) { if (err?.name === "AbortError") return; target = null; }   // 취소 → 아무것도 안 함
    btn.disabled = true; btn.textContent = "만드는 중…";
    try {
      const result = await make(f, target);
      showResult(root.querySelector("#subResult"), result);
    } catch (err) {
      console.error(err);
      toast(err.message || "자막을 만들지 못했습니다.", "err");
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  });
}

// ── 악보 그림 ──────────────────────────────────────────
/** 올릴 악보 그림 — 작으면 그대로, 크면(4MB 넘게) 긴 쪽 2800px 의 JPEG 로 줄입니다 (투명한 곳은 흰색) */
export async function sheetBlob(file) {
  if (file.size <= 4 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("그림을 열지 못했습니다.")); i.src = url; });
    const k = Math.min(1, 2800 / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
    const g = cv.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise((res, rej) => cv.toBlob((b) => b ? res(b) : rej(new Error("그림을 줄이지 못했습니다.")), "image/jpeg", 0.9));
  } finally { URL.revokeObjectURL(url); }
}

//  악보 파일 — 한 번 받아 두면 다시 씁니다 (휴대폰 «공유» 는 누른 그 순간에 파일이 준비돼 있어야 해서 미리 받아 둡니다)
const sheetFiles = new Map();     // path → File (받아 둔 것)
const sheetLoads = new Map();     // path → Promise<File>
const sheetName = (x, title, i, total) => {
  const ext = (/\.(\w+)(?:\?|$)/.exec(x.path) || [])[1] || "jpg";
  return `${String(title || "악보").replace(/[\\/:*?"<>|]/g, " ").trim() || "악보"}${total > 1 ? ` 악보 ${i + 1}` : " 악보"}.${ext}`;
};
function sheetFile(x, title, i, total) {
  if (!sheetLoads.has(x.path)) {
    sheetLoads.set(x.path, fetch(x.url).then(async (res) => {
      if (!res.ok) throw new Error("악보를 내려받지 못했습니다.");
      const blob = await res.blob();
      const f = new File([blob], sheetName(x, title, i, total), { type: blob.type || "image/jpeg" });
      sheetFiles.set(x.path, f);
      return f;
    }).catch((err) => { sheetLoads.delete(x.path); throw err; }));
  }
  return sheetLoads.get(x.path);
}
export const preloadSheets = (list, title) => list.forEach((x, i) => sheetFile(x, title, i, list.length).catch(() => {}));
//  휴대폰 · 태블릿 — «공유» 창을 띄워 «이미지 저장»(사진 앱/갤러리)으로 넣게 합니다
export const isTouch = () => matchMedia("(pointer: coarse)").matches;

/** 악보 내려받기 (여러 장도) — 휴대폰은 공유 창(«이미지 저장» → 사진 앱), 컴퓨터는 다운로드 폴더로 */
export async function saveSheets(picked, title, total) {
  picked = picked.filter(Boolean);
  if (!picked.length) return;
  const ready = picked.map(({ x }) => sheetFiles.get(x.path));
  if (isTouch() && ready.every(Boolean) && navigator.canShare?.({ files: ready })) {
    try { await navigator.share({ files: ready, title: title || "악보" }); return; }
    catch (err) { if (err?.name === "AbortError") return; }      // 닫았으면 그만, 안 되면 아래 다운로드로
  }
  for (const { x, i } of picked) {
    const f = await sheetFile(x, title, i, total);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  if (isTouch()) toast("다운로드 폴더에 저장했습니다. (사진 앱에 넣으려면 그림을 길게 눌러 «이미지 저장» 을 누르세요)");
}
const saveSheet = (x, title, i, total) => saveSheets([x && { x, i }], title, total);

/** 악보 크게 보기 — ← → 로 넘기고, ✕ · Esc · 바깥을 누르면 닫힙니다 */
export function sheetViewer(list, at, title) {
  if (!list.length) return;
  const el = document.createElement("div");
  el.className = "sheet-view";
  el.innerHTML = `
    <button class="pv-x" type="button" aria-label="닫기">✕</button>
    <button class="sv-nav sv-prev" type="button" aria-label="앞 장">‹</button>
    <img alt="">
    <button class="sv-nav sv-next" type="button" aria-label="다음 장">›</button>
    <div class="sv-cap"><b></b> <span></span> <button type="button" class="sv-dl">⬇ 내려받기</button> <a target="_blank" rel="noopener">새 창에서 열기</a></div>`;
  const img = el.querySelector("img");
  const go = (i) => {
    at = (i + list.length) % list.length;
    img.src = list[at].url; img.alt = `${title} 악보 ${at + 1}`;
    el.querySelector(".sv-cap b").textContent = title;
    el.querySelector(".sv-cap span").textContent = list.length > 1 ? `${at + 1} / ${list.length}` : "";
    el.querySelector(".sv-cap a").href = list[at].url;
    el.querySelectorAll(".sv-nav").forEach((b) => { b.hidden = list.length < 2; });
  };
  const off = () => { el.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); off(); }
    else if (e.key === "ArrowLeft") go(at - 1);
    else if (e.key === "ArrowRight") go(at + 1);
  };
  el.addEventListener("click", (e) => {
    if (e.target.closest(".sv-dl")) saveSheet(list[at], title, at, list.length).catch((err) => toast(err.message, "err"));
    else if (e.target.closest(".sv-prev")) go(at - 1);
    else if (e.target.closest(".sv-next")) go(at + 1);
    else if (!e.target.closest("img, a")) off();
  });
  //  손가락으로 옆으로 밀어서 넘기기
  let sx = null, sy = 0;
  el.addEventListener("touchstart", (e) => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } else sx = null; }, { passive: true });
  el.addEventListener("touchend", (e) => {
    if (sx == null || list.length < 2) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { e.preventDefault(); go(at + (dx < 0 ? 1 : -1)); }
  });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(el);
  preloadSheets(list, title);
  go(at);
}

// ── 찬양 모음 창 ─────────────────────────────────────────
//  왼쪽: 찾기 + 곡 목록 / 오른쪽: 고른 곡의 제목·가사 (고쳐서 저장 · 삭제 · 이번 주 칸에 넣기)
export function openLibrary({ reload, onSaved = () => {}, put = putIntoWeek, startId = null, onClose }) {
  let cur = null;           // 고른 곡 (null = 새 곡)
  let query = "";
  const body = `
    <div class="lib">
      <div class="lib-side">
        <div class="s-box"><input type="search" class="lib-q" placeholder="제목·가사로 찾기" aria-label="찬양 찾기"></div>
        <div class="lib-qbar">
          <span class="lib-count"></span>
          <label class="lib-only"><input type="checkbox" class="lib-titleonly"${titleOnly() ? " checked" : ""}> 제목으로만 찾기</label>
        </div>
        <ul class="lib-list" role="listbox" aria-label="찬양 목록"></ul>
        <button class="btn btn-sm" type="button" data-new>＋ 새 찬양</button>
      </div>
      <div class="lib-main">
        <div class="lib-trow">
          <input type="text" class="lib-title" placeholder="찬양 제목" aria-label="찬양 제목">
          <div class="sg-tempo-seg lib-tempo" role="group" aria-label="분류 (빠른 · 느린)">
            <button type="button" data-ltempo="fast">빠른</button>
            <button type="button" data-ltempo="slow">느린</button>
          </div>
        </div>
        <textarea class="lib-lyrics" spellcheck="false" aria-label="가사"
          placeholder="가사를 적으세요.&#10;빈 줄을 넣으면 거기서 다음 장으로 넘어갑니다."></textarea>
        <div class="lib-note hint"></div>
        <div class="lib-sheets">
          <div class="lib-sh-head">
            <b>악보</b><span class="lib-sh-msg hint"></span>
            <span class="lib-gap"></span>
            <button class="btn btn-sm" type="button" data-sheet-all hidden title="이 곡의 악보를 모두 내려받습니다">⬇ 모두 받기</button>
            <button class="btn btn-sm" type="button" data-sheet-paste title="복사해 둔 그림을 악보로 넣습니다 (Ctrl+V 도 됩니다)">📋 붙여넣기</button>
            <button class="btn btn-sm" type="button" data-sheet-add>＋ 악보 넣기</button>
            <input type="file" accept="image/*" multiple hidden data-sheet-file>
          </div>
          <div class="lib-sh-row"></div>
        </div>
        <div class="lib-foot">
          <button class="btn btn-sm btn-danger" type="button" data-del>삭제</button>
          <span class="lib-gap"></span>
          <select class="lib-to" aria-label="이번 주 칸에 넣기">
            <option value="">이번 주 칸에 넣기…</option>
            ${songList().map(([k, label]) => `<option value="${k}">${label} 에 넣기</option>`).join("")}
          </select>
          <button class="btn btn-sm btn-primary" type="button" data-save>저장</button>
        </div>
      </div>
    </div>`;
  modal({
    title: "찬양 모음", wide: true, xOnly: true, body, onClose,
    onMount(box) {
      box.closest(".modal")?.classList.add("lib-modal");
      const $ = (s) => box.querySelector(s);
      const list = $(".lib-list"), title = $(".lib-title"), lyrics = $(".lib-lyrics");
      let tempo = null;                         // 고른 분류 — "fast" · "slow" · null(미분류)
      const paintTempo = () => box.querySelectorAll("[data-ltempo]").forEach((b) => {
        const on = b.dataset.ltempo === tempo;
        b.classList.toggle("on", on);
        b.title = on ? "한 번 더 누르면 미분류" : `«${b.textContent}» 으로 분류`;
      });
      const dirty = () => title.value.trim() !== (cur?.title || "") || lyrics.value.trim() !== (cur?.lyrics || "").trim()
        || (tempo || null) !== (cur?.tempo || null);
      const hit = (x) => {
        if (!query) return true;
        const q = squashName(query).toLowerCase();
        return squashName(x.title).toLowerCase().includes(q) || (!titleOnly() && squashName(x.lyrics).toLowerCase().includes(q));
      };
      const paintList = () => {
        const shown = songs.filter(hit);
        $(".lib-count").textContent = query ? `${shown.length}곡 찾음 (모두 ${songs.length}곡)` : `모두 ${songs.length}곡`;
        list.innerHTML = shown.map((x) => `<li role="option" tabindex="0" data-id="${esc(x.id)}"${cur?.id === x.id ? ' class="on" aria-selected="true"' : ""}>${esc(x.title)}</li>`).join("")
          || '<li class="lib-empty">찾는 곡이 없습니다.</li>';
      };
      const paintNote = () => {
        const n = splitLyrics(lyrics.value, +loadForm().perSlide || 2).length;
        $(".lib-note").textContent = (cur ? "" : "새 찬양 — ") + (n ? `한 장에 ${+loadForm().perSlide || 2}줄씩 ${n}장` : "가사가 비어 있습니다.");
        $("[data-del]").hidden = !cur;
        $(".lib-to").disabled = !lyrics.value.trim();
      };
      // ── 악보 (한 곡에 그림 여러 장) ──
      const shRow = $(".lib-sh-row"), shMsg = $(".lib-sh-msg"), shAdd = $("[data-sheet-add]");
      let sheets = [], shTurn = 0, busy = false;
      const shSee = () => !!cur?.id && !songsLocal;          // 볼 수 있나 (누구나)
      const shOk = () => shSee() && isLoggedIn();             // 넣고 지울 수 있나 (교사진만)
      const paintSheets = () => {
        shAdd.disabled = $("[data-sheet-paste]").disabled = !shOk() || busy;
        shAdd.hidden = $("[data-sheet-paste]").hidden = !isLoggedIn();
        $("[data-sheet-all]").hidden = sheets.length < 2;
        shMsg.textContent = songsLocal ? "— 찬양 모음을 서버에 저장할 때만 넣을 수 있습니다."
          : !cur ? (isLoggedIn() ? "— 먼저 곡을 저장하면 넣을 수 있습니다." : "— 곡을 고르면 악보가 보입니다.")
          : !isLoggedIn() ? (sheets.length ? `${sheets.length}장 · 누르면 크게 봅니다` : "— 아직 없습니다.")
          : busy ? "— 올리는 중…"
          : sheets.length ? `${sheets.length}장 · 누르면 크게 봅니다` : "— 아직 없습니다. 그림을 넣거나 끌어다 놓거나 Ctrl+V 로 붙여 넣으세요.";
        shRow.innerHTML = sheets.map((x, i) => `
          <div class="lib-sh" data-i="${i}">
            <img src="${esc(x.url)}" alt="악보 ${i + 1}" loading="lazy">
            <button type="button" class="lib-sh-b lib-sh-dl" data-sheet-dl="${i}" aria-label="악보 ${i + 1} 내려받기" title="이 악보 내려받기">⬇</button>
            ${isLoggedIn() ? `<button type="button" class="lib-sh-b lib-sh-x" data-sheet-del="${i}" aria-label="악보 ${i + 1} 지우기" title="이 악보 지우기">✕</button>` : ""}
          </div>`).join("");
        shRow.hidden = !sheets.length;
      };
      const loadSheets = async () => {
        const turn = ++shTurn;
        sheets = [];
        paintSheets();
        if (!shSee()) return;
        try {
          const l = await api.listSheets(cur.id);
          if (turn === shTurn) { sheets = l; paintSheets(); if (isTouch()) preloadSheets(l, cur?.title); }
        } catch (err) { if (turn === shTurn) shMsg.textContent = "— " + err.message; }
      };
      const addSheets = async (files) => {
        files = [...files].filter((f) => /^image\//.test(f.type));
        if (!files.length) { toast("그림 파일만 넣을 수 있습니다.", "err"); return; }
        if (!shOk() || busy) return;
        const id = cur.id;
        busy = true; paintSheets();
        let n = 0;
        try {
          for (const f of files) { await api.addSheet(id, await sheetBlob(f)); n++; }
          toast(`악보 ${n}장을 넣었습니다.`);
        } catch (err) { toast(err.message, "err"); }
        busy = false;
        if (cur?.id === id) await loadSheets(); else paintSheets();
      };
      shAdd.addEventListener("click", () => $("[data-sheet-file]").click());
      $("[data-sheet-file]").addEventListener("change", (e) => { addSheets(e.target.files); e.target.value = ""; });
      $("[data-sheet-all]").addEventListener("click", async (e) => {
        e.target.disabled = true;
        try { await saveSheets(sheets.map((x, i) => ({ x, i })), cur?.title, sheets.length); }
        catch (err) { toast(err.message, "err"); }
        e.target.disabled = false;
      });
      shRow.addEventListener("click", async (e) => {
        const dl = e.target.closest("[data-sheet-dl]");
        if (dl) {
          try { await saveSheet(sheets[+dl.dataset.sheetDl], cur?.title, +dl.dataset.sheetDl, sheets.length); }
          catch (err) { toast(err.message, "err"); }
          return;
        }
        const del = e.target.closest("[data-sheet-del]");
        if (del) {
          const x = sheets[+del.dataset.sheetDel];
          if (!x || !(await confirmDialog("이 악보를 지울까요?"))) return;
          try { await api.removeSheet(x.path); toast("악보를 지웠습니다."); await loadSheets(); }
          catch (err) { toast(err.message, "err"); }
          return;
        }
        const card = e.target.closest(".lib-sh");
        if (card) sheetViewer(sheets, +card.dataset.i, cur?.title || "");
      });
      const sheetsBox = $(".lib-sheets");
      sheetsBox.addEventListener("dragover", (e) => { if (shOk()) { e.preventDefault(); sheetsBox.classList.add("drop"); } });
      sheetsBox.addEventListener("dragleave", () => sheetsBox.classList.remove("drop"));
      sheetsBox.addEventListener("drop", (e) => {
        sheetsBox.classList.remove("drop");
        if (!shOk()) return;
        e.preventDefault();
        addSheets(e.dataTransfer?.files || []);
      });
      //  이 창이 열려 있는 동안 붙여 넣은 그림은 악보로 넣습니다 — 창 안 어디를 눌러 두었든 (큐시트 읽기로 가지 않게 막습니다)
      const onPaste = (e) => {
        if (!box.isConnected) { document.removeEventListener("paste", onPaste, true); return; }
        if (document.querySelector(".sheet-view") || box.closest(".overlay")?.nextElementSibling) return;   // 위에 다른 창이 떠 있으면 넘어갑니다
        const files = [...(e.clipboardData?.items || [])].filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile());
        if (!files.length) return;
        e.preventDefault(); e.stopPropagation();
        if (!shOk()) { toast(!isLoggedIn() ? "악보를 넣으려면 로그인해 주세요." : songsLocal ? "악보는 찬양 모음을 서버에 저장할 때만 넣을 수 있습니다." : "먼저 곡을 저장하면 악보를 넣을 수 있습니다.", "err"); return; }
        addSheets(files);
      };
      document.addEventListener("paste", onPaste, true);
      //  휴대폰처럼 Ctrl+V 가 없는 곳에서는 단추로
      $("[data-sheet-paste]").addEventListener("click", async () => {
        try {
          if (!navigator.clipboard?.read) throw new Error("no-api");
          const got = [];
          for (const item of await navigator.clipboard.read()) {
            const type = item.types.find((t) => t.startsWith("image/"));
            if (type) { const b = await item.getType(type); got.push(new File([b], `악보.${type.split("/")[1] || "png"}`, { type })); }
          }
          if (got.length) addSheets(got); else toast("복사해 둔 그림이 없습니다. 악보 그림을 먼저 복사해 주세요.", "err");
        } catch {
          toast("이 브라우저에서는 단추로 붙여 넣을 수 없습니다. Ctrl+V 를 누르거나 «＋ 악보 넣기» 를 써 주세요.", "err");
        }
      });

      const show = (song) => {
        cur = song;
        title.value = song?.title || ""; lyrics.value = song?.lyrics || "";
        tempo = song?.tempo || null; paintTempo();
        lyrics.scrollTop = 0;
        paintList(); paintNote();
        loadSheets();
      };
      const leave = async () => !dirty()
        || confirmDialog("고친 내용을 저장하지 않았습니다. 버리고 넘어갈까요?", { danger: false, okText: "버리기" });

      list.addEventListener("click", async (e) => {
        const li = e.target.closest("li[data-id]");
        if (!li || li.dataset.id === cur?.id || !(await leave())) return;
        show(songs.find((x) => String(x.id) === li.dataset.id) || null);
      });
      list.addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.closest("li[data-id]")?.click(); });
      $(".lib-titleonly").addEventListener("change", (e) => { setTitleOnly(e.target.checked); paintList(); });
      $(".lib-q").addEventListener("input", (e) => { query = e.target.value.trim(); paintList(); });
      lyrics.addEventListener("input", paintNote);
      title.addEventListener("input", paintNote);
      $("[data-new]").addEventListener("click", async () => { if (await leave()) { show(null); title.focus(); } });

      $("[data-save]").addEventListener("click", async (e) => {
        const t = title.value.trim(), l = lyrics.value.trim();
        if (!t) { toast("찬양 제목을 적어 주세요.", "err"); title.focus(); return; }
        if (!l) { toast("가사를 적어 주세요.", "err"); lyrics.focus(); return; }
        if (cur && !dirty()) { toast("바뀐 것이 없습니다."); return; }
        const other = songs.find((x) => x.title === t && x.id !== cur?.id);
        if (other) { toast(`«${t}» 은(는) 이미 있는 제목입니다. 다른 제목을 적어 주세요.`, "err"); return; }
        e.target.disabled = true;
        try {
          const before = cur && { ...cur };
          await store.update({ id: cur?.id, title: t, lyrics: l, tempo });
          await reload();
          //  분류 — 새 곡은 저장한 뒤에야 id 가 생겨서 따로 맞춥니다
          const saved = songs.find((x) => x.title === t);
          if (saved && !songsLocal && (saved.tempo || null) !== (tempo || null)) {
            try { await api.setSongTempo(saved.id, tempo); saved.tempo = tempo; }
            catch (err) { toast(`곡은 저장했지만 분류는 저장하지 못했습니다 — ${err.message}`, "err"); }
          }
          onSaved(before, { title: t, lyrics: l });
          show(songs.find((x) => x.title === t) || null);
          list.querySelector("li.on")?.scrollIntoView({ block: "nearest" });
          toast(`«${t}» 을(를) 저장했습니다.`);
        } catch (err) { toast(err.message, "err"); }
        e.target.disabled = false;
      });
      box.querySelector(".lib-tempo").addEventListener("click", (e) => {
        const b = e.target.closest("[data-ltempo]");
        if (!b) return;
        tempo = tempo === b.dataset.ltempo ? null : b.dataset.ltempo;
        paintTempo();
      });
      $("[data-del]").addEventListener("click", async () => {
        if (!cur || !(await confirmDialog(`«${cur.title}» 을(를) 찬양 모음에서 지울까요?`))) return;
        try {
          await store.remove(cur.id);
          await reload();
          toast("찬양 모음에서 지웠습니다.");
          show(null);
        } catch (err) { toast(err.message, "err"); }
      });
      $(".lib-to").addEventListener("change", (e) => {
        const key = e.target.value;
        e.target.value = "";
        if (!key || !lyrics.value.trim()) return;
        put(key, { title: title.value.trim(), lyrics: lyrics.value.trim() });
        toast(`«${title.value.trim() || "제목 없음"}» 을(를) ${songList().find(([k]) => k === key)?.[1]} 칸에 넣었습니다.`);
      });

      const first = startId != null && songs.find((x) => String(x.id) === String(startId));
      show(first || null);
      if (first) list.querySelector("li.on")?.scrollIntoView({ block: "nearest" });
      else $(".lib-q").focus();
    },
  });
}

/**
 * 교적부(선생님·학생)에 같은 이름이 없으면, 글자 수가 같고 비슷한 이름을 찾아 줍니다.
 * 글자를 자모(ㅊ·ㅣ·ㅇ·ㅝ·ㄴ)로 나눠 몇 개가 다른지 셉니다 — «최시워»와 «최시원»은 받침 ㄴ 하나 차이(1),
 * «최시우»는 ㅝ·ㅜ 차이(1)지만 «최시웅»은 2. 가장 가까운 이름이 딱 하나일 때만 바꿉니다.
 */
/** 인도자로 고를 이름 — 간사 먼저, 다음 선생님, 그 밖의 분들 («이름 간사» 꼴) */
const LEAD_CALL = { 교사: "선생님", 사모: "사모님", 담임목사: "목사님" };
const leadRank = (r) => (r === "간사" ? 0 : r === "교사" ? 1 : 2);
function leaderNames() {
  return [...new Set([...(state.teachers || [])].filter((t) => t?.name)
    .sort((a, b) => leadRank(a.role) - leadRank(b.role) || a.name.localeCompare(b.name, "ko"))
    .map((t) => `${t.name}${t.role ? " " + (LEAD_CALL[t.role] || t.role) : ""}`))];
}
/** 큐시트에서 읽은 «이름 (직분)» → «정희주 간사». 교적부에 있는 분이면 교적부 직분으로 */
function leaderLabel(name, role) {
  const fixed = nearName(name);
  const t = (state.teachers || []).find((x) => String(x.name || "").replace(/\s+/g, "") === fixed);
  const call = t?.role ? (LEAD_CALL[t.role] || t.role) : role || "";
  return `${fixed}${call ? " " + call : ""}`;
}

function nearName(name) {
  name = String(name || "").replace(/\s+/g, "");
  const all = [...new Set([...state.teachers, ...state.students].map((p) => String(p?.name || "").replace(/\s+/g, "")).filter(Boolean))];
  if (!name || all.includes(name)) return name;
  const scored = all
    .filter((n) => n.length === name.length)
    .map((n) => ({ n, d: jamoDiff(n, name) }))
    .filter((x) => x.d <= 2 && [...x.n].filter((ch, i) => ch !== name[i]).length === 1);
  if (!scored.length) return name;
  const best = Math.min(...scored.map((x) => x.d));
  const top = scored.filter((x) => x.d === best);
  return top.length === 1 ? top[0].n : name;
}

/** 두 이름(글자 수가 같은)에서 서로 다른 자모 개수 */
function jamoDiff(a, b) {
  const parts = (ch) => {
    const c = ch.charCodeAt(0) - 0xac00;
    if (c < 0 || c > 11171) return [ch, "", ""];
    return [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28];
  };
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    const x = parts(a[i]), y = parts(b[i]);
    for (let k = 0; k < 3; k++) if (x[k] !== y[k]) d++;
  }
  return d;
}

/** 261213.pptx — 예배 날짜로 지은 파일 이름 */
function fileName(f) {
  const m = /^(\d{2})(\d{2})-(\d{2})-(\d{2})$/.exec(f.date || "");
  return `${m ? m[2] + m[3] + m[4] : "자막"}.pptx`;
}

/**
 * 저장 위치를 고르는 창 (컴퓨터의 크롬·엣지). 마지막에 고른 폴더는 브라우저가 기억해 둡니다.
 * 이 창이 없는 브라우저(아이폰·사파리·파이어폭스)에서는 null → 늘 받던 다운로드 폴더로 받습니다.
 */
async function pickSaveTarget(name) {
  if (typeof window.showSaveFilePicker !== "function") return null;
  return window.showSaveFilePicker({
    id: "kkumttang-subtitle", suggestedName: name,
    types: [{ description: "파워포인트 파일", accept: { [PPTX_MIME]: [".pptx"] } }],
  });
}

async function make(f, target = null) {
  const JSZip = await loadJSZip();
  const data = await templateData();
  const result = await buildSubtitle(JSZip, data, {
    omit: f.omit || [], order: f.order || [],
    songs: praiseKeys().map((k) => f[k]), closing: f.closing, perSlide: +f.perSlide || 2,
    prayer: { name: f.prayerName, role: f.prayerRole },
    ads: f.ads,
    sermon: { title: f.sermonTitle, passage: f.sermonPassage },
    //  «찬양 N» 구역 → 그 곡 제목 (가사를 넣은 곡만)
    sectionNames: f.secTitles ? Object.fromEntries(praiseKeys().map((k, i) => [`찬양${i + 1}`,
      String(f[k] || "").trim() ? String(f[k + "Title"] || "").trim() : ""])) : {},
  });
  await recordPlays(f);

  if (target) {
    const w = await target.createWritable();
    await w.write(result.file);
    await w.close();
    return { ...result, name: target.name, saved: true };
  }
  const name = fileName(f);
  download(result.file, name);
  return { ...result, name };
}

/** 부른 기록 — 예배 날짜 · 몇 번째 찬양 · 곡. 뺀 구역의 곡은 넣지 않습니다.
 *  기록이 안 돼도(15_song_tempo_plays.sql 전이거나 로그인 전) PPT 만들기는 그대로 끝냅니다. */
async function recordPlays(f) {
  if (!isLoggedIn() || !/^\d{4}-\d{2}-\d{2}$/.test(String(f.date || ""))) return;
  const off = new Set((f.omit || []).map(squashName));
  const rows = songList()
    .filter(([key, label]) => String(f[key] || "").trim() && String(f[key + "Title"] || "").trim() && !off.has(squashName(label)))
    .map(([key, label]) => {
      const title = String(f[key + "Title"]).trim();
      return { slot: label, title, song_id: (!songsLocal && songByTitle(title)?.id) || null };
    });
  //  인도자를 비워 두면 지난 송리스트에 따로 적어 둔 인도자를 그대로 둡니다
  const leader = String(f.leader || "").trim();
  try { await api.savePlays(f.date, rows, leader ? { leader } : undefined); }
  catch (err) { console.warn("부른 기록을 남기지 못했습니다:", err.message); }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function showResult(el, r) {
  toast(r.saved ? `${r.name} 을 고른 곳에 저장했습니다.` : `${r.name} 을 내려받았습니다.`);
  el.innerHTML = `
    <div class="card card-pad sub-result">
      <b>${esc(r.name)}</b> — 모두 ${r.total}장
      ${r.done.length
        ? `<div class="sub-done">바꾼 곳: ${r.done.map((d) => `${esc(d.name)}${d.slides > 1 ? ` ${d.slides}장` : ""}`).join(" · ")}</div>`
        : `<div class="sub-done">적은 내용이 없어 내용은 틀 파일 그대로입니다.</div>`}
      ${r.omitted?.length ? `<div class="sub-done">뺀 구역: ${r.omitted.map(esc).join(" · ")}</div>` : ""}
      ${r.skipped.map((s) => `<div class="form-error" style="margin:8px 0 0">
        <b>${esc(s.name)}</b> 은(는) 바꾸지 못했습니다 — ${esc(s.why)}</div>`).join("")}
      <div class="sub-done">파워포인트에서 열어 줄이 넘치는 곳이 없는지 한 번 넘겨 보세요.</div>
    </div>`;
}
