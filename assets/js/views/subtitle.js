// ── 예배 자막 만들기 ───────────────────────────────────────
//   매주 바뀌는 것(찬양 1·2·3, 기도 순서, 광고, 설교, 결단 찬양)만 적으면
//   틀 파일에 끼워 넣어 .pptx 로 내려받습니다. 서버로는 아무것도 보내지 않습니다.
//   실제로 파일을 고치는 일은 ../pptx-subtitle.js 가 합니다.
import { state, isActive, api } from "../data.js";
import { esc, toast, confirmDialog } from "../ui.js";
import { loadJSZip } from "../xlsx-photos.js";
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
  date: nextSunday(), perSlide: 2,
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
let songs = [];
let songsError = "";        // 불러오지 못했을 때의 까닭 (12_songs.sql 을 아직 안 돌렸을 때 등)
const songByTitle = (t) => songs.find((x) => x.title === String(t || "").trim());

let customFile = null;      // 다른 틀 파일을 골랐을 때 (이 화면을 떠나면 잊습니다)

const SONGS = [
  ["song1", "찬양 1"], ["song2", "찬양 2"], ["song3", "찬양 3"], ["closing", "결단 찬양"],
];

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
      <h2 class="sub-h">예배 날짜 · 틀</h2>
      <div class="grid grid-2">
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
      <p class="sub-songstat" id="subSongStat"></p>
      <datalist id="subSongs"></datalist>
      <div class="grid grid-2">${SONGS.map(songField).join("")}</div>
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
          placeholder="◆ 광고 제목&#10;- 자세한 내용&#10;- 자세한 내용&#10;&#10;◆ 다음 광고 제목">${esc(f.ads)}</textarea>
        <span class="hint" data-note="ads">${adsNote(f.ads)}</span>
        <span class="hint">광고 사이에는 빈 줄을 넣으세요. 각 광고의 첫 줄이 제목(주황색)이 되고, ◆ 는 없으면 붙여 줍니다.
          한 장이 차면 알아서 다음 장으로 넘기며, 직접 넘기려면 <code>---</code> 만 적은 줄을 넣으세요.</span>
      </div>
    </section>

    <div id="subResult"></div>
  </div>`;
}

export function mount(root) {
  const f = loadForm();
  const note = (key, htmlText) => { const el = root.querySelector(`[data-note="${key}"]`); if (el) el.innerHTML = htmlText; };
  const sync = () => {
    for (const [key] of SONGS) note(key, lyricNote(f[key], f.perSlide));
    note("ads", adsNote(f.ads));
    note("prayer", f.prayerName.trim()
      ? `«${esc(f.prayerName.trim())} ${esc(f.prayerRole)}» 로 들어갑니다.`
      : "비워 두면 틀 파일에 있는 이름이 그대로 남습니다.");
    // 찬양 모음: 제목이 저장된 곡과 같을 때만 «삭제» 를 보여 줍니다
    for (const [key] of SONGS) {
      const del = root.querySelector(`[data-del="${key}"]`);
      if (del) del.hidden = !songByTitle(f[key + "Title"]);
    }
  };
  const syncSongs = () => {
    root.querySelector("#subSongs").innerHTML = songs.map((x) => `<option value="${esc(x.title)}">`).join("");
    const stat = root.querySelector("#subSongStat");
    stat.classList.toggle("err", !!songsError);
    stat.textContent = songsError
      || (songs.length
        ? `찬양 모음에 ${songs.length}곡이 있습니다. 제목 칸에서 찾아 고르면 가사가 채워집니다.`
        : "가사를 적고 제목을 붙여 «저장» 해 두면, 다음부터는 제목만 골라 불러올 수 있습니다.");
    root.querySelectorAll("[data-save]").forEach((b) => { b.disabled = !!songsError; });
    sync();
  };
  const reloadSongs = async () => {
    try { songs = await api.listSongs(); songsError = ""; }
    catch (err) { songs = []; songsError = err.message || "찬양 모음을 불러오지 못했습니다."; }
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
      await api.saveSong({ id: old?.id, title, lyrics });
      toast(`«${title}» 을(를) 찬양 모음에 저장했습니다.`);
    } catch (err) { toast(err.message, "err"); }
    await reloadSongs();
  }));

  root.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    const song = songByTitle(f[b.dataset.del + "Title"]);
    if (!song) return;
    if (!(await confirmDialog(`«${song.title}» 을(를) 찬양 모음에서 지울까요? 지금 적혀 있는 가사는 그대로 둡니다.`))) return;
    try { await api.deleteSong(song.id); toast("찬양 모음에서 지웠습니다."); }
    catch (err) { toast(err.message, "err"); }
    await reloadSongs();
  }));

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
    Object.assign(f, blank(), { date: f.date, perSlide: f.perSlide });
    saveForm();
    root.querySelectorAll("[data-k]").forEach((el) => { el.value = f[el.dataset.k]; });
    root.querySelector("#subResult").innerHTML = "";
    sync();
  });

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
    songs: [f.song1, f.song2, f.song3], closing: f.closing, perSlide: +f.perSlide || 2,
    prayer: { name: f.prayerName, role: f.prayerRole },
    ads: f.ads,
    sermon: { title: f.sermonTitle, passage: f.sermonPassage },
  });

  const m = /^(\d{2})(\d{2})-(\d{2})-(\d{2})$/.exec(f.date || "");
  const name = `${m ? m[2] + m[3] + m[4] : "자막"}.pptx`;
  const url = URL.createObjectURL(result.file);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return { ...result, name };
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
