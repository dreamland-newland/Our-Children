// ── 찬양 ─────────────────────────────────────────────────
//   찬양 모음(자막 화면과 같은 것)을 휴대폰에서도 보기 편하게 — 찾기 · 악보 · 가사.
//   고치기는 자막 화면의 «찬양 모음» 창을 그 곡으로 바로 엽니다.
import { api } from "../data.js";
import { esc, toast } from "../ui.js";
import { loadSongs, openLibrary, sheetViewer, saveSheets, preloadSheets, isTouch, titleOnly, setTitleOnly } from "./subtitle.js";

let query = "";
let openId = null;          // 열어 둔 곡 (다른 화면에 다녀와도 기억)
let songs = [];
let withSheets = new Set(); // 악보가 있는 곡 id
let loaded = false;

const squash = (s) => String(s ?? "").replace(/\s+/g, "").toLowerCase();
const isNarrow = () => matchMedia("(max-width: 760px)").matches;

export function html() {
  return `
  <div class="page-head">
    <div>
      <h1>찬양</h1>
      <p id="sgStat">${loaded ? `모두 ${songs.length}곡` : "불러오는 중…"}</p>
    </div>
    <div class="page-actions">
      <button class="btn btn-sm" type="button" id="sgNew">＋ 새 찬양</button>
    </div>
  </div>
  <div class="sg${openId ? " open" : ""}" id="sg">
    <section class="card sg-side">
      <input type="search" id="sgQ" placeholder="제목·가사로 찾기" aria-label="찬양 찾기" value="${esc(query)}">
      <div class="lib-qbar">
        <span class="sg-count" id="sgCount"></span>
        <label class="lib-only"><input type="checkbox" id="sgTitleOnly"${titleOnly() ? " checked" : ""}> 제목으로만 찾기</label>
      </div>
      <ul class="sg-list" id="sgList" aria-label="찬양 목록"></ul>
    </section>
    <section class="card sg-main" id="sgMain" aria-live="polite"></section>
  </div>`;
}

export function mount(root) {
  const $ = (s) => root.querySelector(s);
  const box = $("#sg"), list = $("#sgList"), main = $("#sgMain");
  let sheets = [], turn = 0;

  const hit = (x) => !query || squash(x.title).includes(squash(query)) || (!titleOnly() && squash(x.lyrics).includes(squash(query)));
  const paintList = () => {
    const shown = songs.filter(hit);
    $("#sgStat").textContent = loaded ? `모두 ${songs.length}곡 · 🎼 악보 있는 곡 ${songs.filter((x) => withSheets.has(String(x.id))).length}곡` : "불러오는 중…";
    $("#sgCount").textContent = query ? `${shown.length}곡 찾음` : "";
    list.innerHTML = shown.map((x) => `
      <li><button type="button" data-id="${esc(x.id)}"${String(x.id) === String(openId) ? ' class="on" aria-current="true"' : ""}>
        <span class="sg-t">${esc(x.title)}</span>${withSheets.has(String(x.id)) ? '<span class="sg-tag" title="악보 있음">🎼</span>' : ""}
      </button></li>`).join("")
      || `<li class="sg-empty">${loaded ? (query ? "찾는 곡이 없습니다." : "아직 저장된 찬양이 없습니다. «＋ 새 찬양» 을 눌러 넣어 보세요.") : "불러오는 중…"}</li>`;
  };

  /** 가사 — 빈 줄로 나뉜 덩어리마다 한 문단 */
  const lyricsHtml = (text) => String(text || "").trim().split(/\n\s*\n/)
    .map((p) => `<p>${esc(p.trim())}</p>`).join("") || '<p class="sg-none">가사가 없습니다.</p>';

  const paintMain = () => {
    const song = songs.find((x) => String(x.id) === String(openId));
    box.classList.toggle("open", !!song);
    if (!song) {
      main.innerHTML = `<div class="sg-pick">${loaded ? "곡을 고르면 악보와 가사가 여기에 나옵니다." : "불러오는 중…"}</div>`;
      return;
    }
    main.innerHTML = `
      <div class="sg-head">
        <button class="btn btn-sm sg-back" type="button" data-back>← 목록</button>
        <h2>${esc(song.title)}</h2>
        <div class="sg-acts">
          <button class="btn btn-sm" type="button" data-save-all hidden>⬇ ${isTouch() ? "앨범에 저장" : "악보 받기"}</button>
          <button class="btn btn-sm" type="button" data-edit>✏️ 고치기</button>
        </div>
      </div>
      <div class="sg-sheets" data-sheets>${withSheets.has(String(song.id)) ? '<div class="sg-none">악보 불러오는 중…</div>' : ""}</div>
      <div class="sg-lyrics">${lyricsHtml(song.lyrics)}</div>`;
    loadSheetsOf(song);
  };

  const loadSheetsOf = async (song) => {
    const my = ++turn;
    sheets = [];
    const holder = main.querySelector("[data-sheets]");
    if (!withSheets.has(String(song.id))) return;
    try {
      const l = await api.listSheets(song.id);
      if (my !== turn) return;
      sheets = l;
      holder.innerHTML = l.map((x, i) => `
        <button type="button" class="sg-sheet" data-i="${i}" aria-label="악보 ${i + 1} 크게 보기">
          <img src="${esc(x.url)}" alt="${esc(song.title)} 악보 ${i + 1}" loading="lazy">
          ${l.length > 1 ? `<span class="sg-n">${i + 1} / ${l.length}</span>` : ""}
        </button>`).join("");
      const all = main.querySelector("[data-save-all]");
      if (all) all.hidden = !l.length;
      if (isTouch()) preloadSheets(l, song.title);
    } catch (err) {
      if (my === turn) holder.innerHTML = `<div class="sg-none">악보를 불러오지 못했습니다 — ${esc(err.message)}</div>`;
    }
  };

  const open = (id, { push = true } = {}) => {
    openId = id;
    paintList(); paintMain();
    if (id && isNarrow()) {
      //  휴대폰의 «뒤로» 를 누르면 목록으로 돌아오게
      if (push) history.pushState({ sgSong: id }, "");
      window.scrollTo({ top: 0 });
    }
  };

  const refresh = async () => {
    const [l, ids] = await Promise.all([
      loadSongs().catch((err) => { toast(err.message, "err"); return songs; }),
      api.sheetSongIds(),
    ]);
    songs = l; withSheets = new Set([...ids].map(String)); loaded = true;
    if (!root.isConnected) return;
    if (openId && !songs.some((x) => String(x.id) === String(openId))) openId = null;   // 지운 곡
    paintList(); paintMain();
  };

  list.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) open(b.dataset.id);
  });
  $("#sgTitleOnly").addEventListener("change", (e) => { setTitleOnly(e.target.checked); paintList(); });
  $("#sgQ").addEventListener("input", (e) => { query = e.target.value.trim(); paintList(); });
  main.addEventListener("click", (e) => {
    if (e.target.closest("[data-back]")) {
      if (history.state?.sgSong) history.back(); else open(null);
      return;
    }
    if (e.target.closest("[data-edit]")) {
      openLibrary({ reload: refresh, startId: openId, onClose: refresh });
      return;
    }
    const song = songs.find((x) => String(x.id) === String(openId));
    if (e.target.closest("[data-save-all]")) {
      saveSheets(sheets.map((x, i) => ({ x, i })), song?.title, sheets.length).catch((err) => toast(err.message, "err"));
      return;
    }
    const card = e.target.closest(".sg-sheet");
    if (card && sheets.length) sheetViewer(sheets, +card.dataset.i, song?.title || "");
  });
  $("#sgNew").addEventListener("click", () => openLibrary({ reload: refresh, onClose: refresh }));

  onPop = () => {
    if (!root.isConnected) return;
    const id = history.state?.sgSong || null;
    if (String(id) !== String(openId)) open(id, { push: false });
  };

  paintList(); paintMain();
  refresh();
}

//  휴대폰 «뒤로» — 이 화면이 떠 있을 때만 곡 ↔ 목록을 오갑니다
let onPop = null;
window.addEventListener("popstate", () => onPop?.());
