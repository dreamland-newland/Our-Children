// ── 예배 자막 만들기 ───────────────────────────────────────
//   매주 바뀌는 것(찬양 1·2·3, 기도 순서, 광고, 설교, 결단 찬양)만 적으면
//   틀 파일에 끼워 넣어 .pptx 로 내려받습니다. 서버로는 아무것도 보내지 않습니다.
//   실제로 파일을 고치는 일은 ../pptx-subtitle.js 가 합니다.
import { state, isActive, api } from "../data.js";
import { esc, toast, confirmDialog, modal } from "../ui.js";
import { loadJSZip } from "../xlsx-photos.js";
import { readCueSheet, findMedley, pickTitle } from "../cuesheet.js";
import { buildSubtitle, splitLyrics, splitAds, textEm, LYRIC_LINE_EM } from "../pptx-subtitle.js";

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
  ads: "", sermonTitle: "", sermonPassage: "",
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
const saveForm = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(form)); } catch { /* 꽉 찼으면 넘어갑니다 */ } };

//  찬양 모음 — 저장해 둔 가사. 이 화면에 들어올 때 서버에서 불러옵니다.
//  서버에 찬양 모음 표가 없으면(12_songs.sql 을 아직 안 돌렸으면) 이 브라우저에만 저장합니다.
//  나중에 표가 생기면 그때부터는 서버에 저장해 교사진이 함께 씁니다.
const LOCAL_SONGS = "kkumttang.songs";
let songs = [];
let songsLocal = false;     // true = 지금은 이 브라우저에만 저장하는 중
const songByTitle = (t) => songs.find((x) => x.title === String(t || "").trim());
const readLocal = () => {
  try { const l = JSON.parse(localStorage.getItem(LOCAL_SONGS) || "[]"); return Array.isArray(l) ? l : []; }
  catch { return []; }
};
const writeLocal = (list) => localStorage.setItem(LOCAL_SONGS, JSON.stringify(list));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `s${Date.now()}${Math.random()}`);
const store = {
  async list() {
    try { const l = await api.listSongs(); songsLocal = false; return l; }
    catch { songsLocal = true; return readLocal().sort((a, b) => a.title.localeCompare(b.title, "ko")); }
  },
  async save({ title, lyrics }) {
    const old = songByTitle(title);
    if (!songsLocal) return api.saveSong({ id: old?.id, title, lyrics });
    const list = readLocal();
    const cur = list.find((x) => x.title === title);
    if (cur) cur.lyrics = lyrics; else list.push({ id: newId(), title, lyrics });
    writeLocal(list);
  },
  async remove(id) {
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

//  찬양은 보통 세 곡이지만 더 부르는 주도 있어서, 곡 수(songCount)만큼 칸을 그립니다.
const MIN_SONGS = 3, MAX_SONGS = 9;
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
        <label class="sub-per">한 장에
          <select id="sub-per" data-k="perSlide">
            ${[1, 2, 3, 4].map((n) => `<option value="${n}"${+f.perSlide === n ? " selected" : ""}>${n}줄</option>`).join("")}
          </select>씩
        </label>
      </div>
      <div class="sub-songbar">
        <span class="sub-songstat" id="subSongStat"></span>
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
      <h2 class="sub-h">광고</h2>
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
  };
  const syncSongs = () => {
    root.querySelector("#subSongs").innerHTML = songs.map((x) => `<option value="${esc(x.title)}">`).join("");
    const where = songsLocal ? " (이 브라우저에만 저장됩니다 — 다른 기기에서는 «내보내기 → 가져오기» 로 옮기세요)" : "";
    root.querySelector("#subSongStat").textContent = (songs.length
      ? `찬양 모음에 ${songs.length}곡이 있습니다. 제목 칸에서 찾아 고르면 가사가 채워집니다.`
      : "가사를 적고 제목을 붙여 «저장» 해 두면, 다음부터는 제목만 골라 불러올 수 있습니다.") + where;
    root.querySelector("#subSongExport").disabled = !songs.length;
    // 서버 모음이 켜졌는데 이 브라우저에 따로 모아 둔 곡이 남아 있으면 올릴 수 있게 합니다
    const left = songsLocal ? [] : readLocal().filter((x) => !songByTitle(x.title));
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

  // 틀 파일 고르기
  const fileEl = root.querySelector("#sub-file");
  const showFile = () => {
    root.querySelector("#subFileName").textContent = customFile ? customFile.name : "기본 틀";
    root.querySelector("#subUnpick").hidden = !customFile;
  };
  root.querySelector("#subPick").addEventListener("click", () => fileEl.click());
  fileEl.addEventListener("change", () => { customFile = fileEl.files[0] || null; fileEl.value = ""; showFile(); });
  root.querySelector("#subUnpick").addEventListener("click", () => { customFile = null; showFile(); });

  root.querySelector("#subClear").addEventListener("click", () => {
    const keep = { date: f.date, perSlide: f.perSlide };
    for (const k of Object.keys(f)) delete f[k];
    Object.assign(f, blank(), keep);
    saveForm();
    rerender();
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
        put("prayerName", cue.prayer.name);
        if (ROLES.includes(cue.prayer.role)) put("prayerRole", cue.prayer.role);
        notes.push({ text: `예배를 위한 기도: ${cue.prayer.name} ${cue.prayer.role}`.trim() });
      } else notes.push({ bad: true, text: "예배를 위한 기도: 이름을 찾지 못했습니다." });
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
    btn.disabled = true; btn.textContent = "만드는 중…";
    try {
      const result = await make(f);
      showResult(root.querySelector("#subResult"), result);
    } catch (err) {
      console.error(err);
      toast(err.message || "자막을 만들지 못했습니다.", "err");
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  });
}

async function make(f) {
  const JSZip = await loadJSZip();
  let data = customFile;
  if (!data) {
    const res = await fetch(TEMPLATE_FILE, { cache: "no-cache" });
    if (!res.ok) throw new Error("틀 파일을 불러오지 못했습니다.");
    data = await res.arrayBuffer();
  }
  const result = await buildSubtitle(JSZip, data, {
    songs: praiseKeys().map((k) => f[k]), closing: f.closing, perSlide: +f.perSlide || 2,
    prayer: { name: f.prayerName, role: f.prayerRole },
    ads: f.ads,
    sermon: { title: f.sermonTitle, passage: f.sermonPassage },
  });

  const m = /^(\d{2})(\d{2})-(\d{2})-(\d{2})$/.exec(f.date || "");
  const name = `${m ? m[2] + m[3] + m[4] : "자막"}.pptx`;
  download(result.file, name);
  return { ...result, name };
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function showResult(el, r) {
  toast(`${r.name} 을 내려받았습니다.`);
  el.innerHTML = `
    <div class="card card-pad sub-result">
      <b>${esc(r.name)}</b> — 모두 ${r.total}장
      ${r.done.length
        ? `<div class="sub-done">바꾼 곳: ${r.done.map((d) => `${esc(d.name)}${d.slides > 1 ? ` ${d.slides}장` : ""}`).join(" · ")}</div>`
        : `<div class="sub-done">적은 내용이 없어 틀 파일 그대로 내려받았습니다.</div>`}
      ${r.skipped.map((s) => `<div class="form-error" style="margin:8px 0 0">
        <b>${esc(s.name)}</b> 은(는) 바꾸지 못했습니다 — ${esc(s.why)}</div>`).join("")}
      <div class="sub-done">파워포인트에서 열어 줄이 넘치는 곳이 없는지 한 번 넘겨 보세요.</div>
    </div>`;
}
