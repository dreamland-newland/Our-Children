// ── 찬양 ─────────────────────────────────────────────────
//   찬양 모음(자막 화면과 같은 것)을 휴대폰에서도 보기 편하게 — 찾기 · 악보 · 가사.
//   고치기는 자막 화면의 «찬양 모음» 창을 그 곡으로 바로 엽니다.
import { api } from "../data.js";
import { esc, toast, modal } from "../ui.js";
import { loadSongs, openLibrary, sheetViewer, saveSheets, preloadSheets, isTouch, titleOnly, setTitleOnly, sheetBlob, songsAreLocal } from "./subtitle.js";

let query = "";
let openId = null;          // 열어 둔 곡 (다른 화면에 다녀와도 기억)
let songs = [];
let withSheets = new Set(); // 악보가 있는 곡 id
let loaded = false;
let tab = "sheets";         // 곡을 열면 늘 «악보» 탭부터
let tempoF = "all";         // 분류로 거르기: all · fast · slow · none
let plays = [];             // 부른 기록 [{worship_date, slot, song_id, title}] — 최근 것부터
let playsErr = "";

const TEMPO = { fast: "빠른", slow: "느린" };
const thisYear = new Date().getFullYear();
const fmtDate = (d, withYear = false) => {
  const [y, m, dd] = String(d).split("-").map(Number);
  return `${withYear || y !== thisYear ? `${y}년 ` : ""}${m}월 ${dd}일`;
};
/** 이 곡의 부른 기록 (곡 id 로, 모음에 없던 때 부른 것은 제목으로) — 최근 것부터 */
const playsOf = (song) => plays.filter((p) => (p.song_id ? String(p.song_id) === String(song.id) : p.title === song.title));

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
      <button class="btn btn-sm" type="button" id="sgPast">🗓 지난 송리스트</button>
      <button class="btn btn-sm" type="button" id="sgNew">＋ 새 찬양</button>
    </div>
  </div>
  <div class="sg${openId ? " open" : ""}" id="sg">
    <section class="card sg-side">
      <input type="search" id="sgQ" placeholder="제목·가사로 찾기" aria-label="찬양 찾기" value="${esc(query)}">
      <div class="sg-filters">
        <div class="sg-chips" role="group" aria-label="분류">
          ${[["all", "전체"], ["fast", "빠른"], ["slow", "느린"], ["none", "미분류"]].map(([k, l]) =>
            `<button type="button" data-tempo-f="${k}"${tempoF === k ? ' class="on"' : ""}>${l}</button>`).join("")}
        </div>
      </div>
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
  let sheets = [], turn = 0, busy = false;

  const hit = (x) => !query || squash(x.title).includes(squash(query)) || (!titleOnly() && squash(x.lyrics).includes(squash(query)));
  const tempoHit = (x) => tempoF === "all" || (tempoF === "none" ? !x.tempo : x.tempo === tempoF);
  const lastOf = new Map();       // 곡 id → 마지막으로 부른 날짜
  const countOf = new Map();
  const indexPlays = () => {
    lastOf.clear(); countOf.clear();
    for (const x of songs) {
      const l = playsOf(x);
      if (l.length) { lastOf.set(String(x.id), l[0].worship_date); countOf.set(String(x.id), l.length); }
    }
  };
  const paintList = () => {
    const shown = songs.filter((x) => hit(x) && tempoHit(x));
    root.querySelectorAll("[data-tempo-f]").forEach((b) => b.classList.toggle("on", b.dataset.tempoF === tempoF));
    $("#sgStat").textContent = loaded ? `모두 ${songs.length}곡 · 🎼 악보 있는 곡 ${songs.filter((x) => withSheets.has(String(x.id))).length}곡` : "불러오는 중…";
    $("#sgCount").textContent = query || tempoF !== "all" ? `${shown.length}곡` : "";
    list.innerHTML = shown.map((x) => `
      <li><button type="button" data-id="${esc(x.id)}"${String(x.id) === String(openId) ? ' class="on" aria-current="true"' : ""}>
        <span class="sg-t">${esc(x.title)}</span>
        ${lastOf.has(String(x.id)) ? `<span class="sg-last" title="마지막으로 부른 날">${esc(fmtDate(lastOf.get(String(x.id))).replace(/^\d+년 /, (m) => m.slice(2)))}</span>` : ""}
        ${x.tempo ? `<span class="sg-tempo ${x.tempo}">${TEMPO[x.tempo]}</span>` : ""}
        ${withSheets.has(String(x.id)) ? '<span class="sg-tag" title="악보 있음">🎼</span>' : ""}
      </button></li>`).join("")
      || `<li class="sg-empty">${loaded ? (query ? "찾는 곡이 없습니다." : "아직 저장된 찬양이 없습니다. «＋ 새 찬양» 을 눌러 넣어 보세요.") : "불러오는 중…"}</li>`;
  };

  /** 가사 — 빈 줄로 나뉜 덩어리마다 한 문단 */
  const lyricsHtml = (text) => String(text || "").trim().split(/\n\s*\n/)
    .map((p) => `<p>${esc(p.trim())}</p>`).join("") || '<p class="sg-none">가사가 없습니다.</p>';

  const playsHtml = (song) => {
    if (playsErr) return `<div class="sg-none">${esc(playsErr)}</div>`;
    const l = playsOf(song);
    if (!l.length) return '<div class="sg-none">아직 부른 기록이 없습니다. 자막 PPT 를 만들 때 들어간 곡이 예배 날짜와 함께 여기에 쌓입니다.</div>';
    return `<div class="sg-plays-sum">모두 <b>${l.length}번</b> · 마지막 <b>${esc(fmtDate(l[0].worship_date, true))}</b></div>
      <ul class="sg-plays">${l.map((p) => `<li><span>${esc(fmtDate(p.worship_date, true))}</span><small>${esc(p.slot)}</small></li>`).join("")}</ul>`;
  };

  const curSong = () => songs.find((x) => String(x.id) === String(openId));

  const paintMain = () => {
    const song = curSong();
    box.classList.toggle("open", !!song);
    if (!song) {
      main.innerHTML = `<div class="sg-pick">${loaded ? "곡을 고르면 악보와 가사가 여기에 나옵니다." : "불러오는 중…"}</div>`;
      return;
    }
    main.innerHTML = `
      <div class="sg-head">
        <button class="btn btn-sm sg-back" type="button" data-back>← 목록</button>
        <h2>${esc(song.title)}</h2>
        <div class="sg-tempo-seg" role="group" aria-label="분류">
          ${Object.entries(TEMPO).map(([k, l]) => `<button type="button" data-tempo="${k}"${song.tempo === k ? ' class="on"' : ""} title="${song.tempo === k ? "한 번 더 누르면 미분류" : `«${l}» 으로 분류`}">${l}</button>`).join("")}
        </div>
        <div class="sg-acts">
          <button class="btn btn-sm" type="button" data-save-all hidden>⬇ ${isTouch() ? "앨범에 저장" : "악보 받기"}</button>
          <button class="btn btn-sm" type="button" data-edit>✏️ 고치기</button>
        </div>
      </div>
      <div class="sg-tabs" role="tablist">
        <button type="button" role="tab" data-tab="sheets">악보<span class="sg-tab-n" data-sheet-n></span></button>
        <button type="button" role="tab" data-tab="lyrics">가사</button>
        <button type="button" role="tab" data-tab="plays">부른 기록${playsOf(song).length ? `<span class="sg-tab-n">${playsOf(song).length}</span>` : ""}</button>
      </div>
      <div class="sg-pane" data-pane="sheets">
        <div class="sg-sheets" data-sheets></div>
        <div class="sg-add" data-drop>
          <div class="sg-add-msg" data-add-msg>${isTouch()
            ? "복사해 둔 악보 그림을 «붙여넣기» 로 넣거나, «그림 고르기» 로 앨범에서 고르세요."
            : "악보 그림을 <b>Ctrl+V</b> 로 붙여 넣거나, 여기에 끌어다 놓거나, «그림 고르기» 로 고르세요."}</div>
          <div class="sg-add-btns">
            <button class="btn btn-sm" type="button" data-paste>📋 붙여넣기</button>
            <button class="btn btn-sm" type="button" data-pick>＋ 그림 고르기</button>
            <input type="file" accept="image/*" multiple hidden data-file>
          </div>
        </div>
      </div>
      <div class="sg-pane sg-lyrics" data-pane="lyrics">${lyricsHtml(song.lyrics)}</div>
      <div class="sg-pane" data-pane="plays">${playsHtml(song)}</div>`;
    paintTab();
    loadSheetsOf(song);
  };

  const paintTab = () => {
    main.querySelectorAll("[data-tab]").forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle("on", on); b.setAttribute("aria-selected", on ? "true" : "false");
    });
    main.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== tab; });
  };

  const paintSheets = (song, msg) => {
    const holder = main.querySelector("[data-sheets]");
    if (!holder) return;
    holder.innerHTML = msg ? `<div class="sg-none">${msg}</div>` : sheets.map((x, i) => `
      <button type="button" class="sg-sheet" data-i="${i}" aria-label="악보 ${i + 1} 크게 보기">
        <img src="${esc(x.url)}" alt="${esc(song.title)} 악보 ${i + 1}" loading="lazy">
        ${sheets.length > 1 ? `<span class="sg-n">${i + 1} / ${sheets.length}</span>` : ""}
      </button>`).join("") || '<div class="sg-none">아직 악보가 없습니다.</div>';
    const all = main.querySelector("[data-save-all]");
    if (all) all.hidden = !sheets.length;
    const n = main.querySelector("[data-sheet-n]");
    if (n) n.textContent = sheets.length ? ` ${sheets.length}` : "";
  };

  const loadSheetsOf = async (song) => {
    const my = ++turn;
    sheets = [];
    if (!withSheets.has(String(song.id))) { paintSheets(song); return; }
    paintSheets(song, "악보 불러오는 중…");
    try {
      const l = await api.listSheets(song.id);
      if (my !== turn) return;
      sheets = l;
      paintSheets(song);
      if (isTouch()) preloadSheets(l, song.title);
    } catch (err) {
      if (my === turn) paintSheets(song, `악보를 불러오지 못했습니다 — ${esc(err.message)}`);
    }
  };

  /** 악보 넣기 (여러 장) — 넣은 뒤 이 곡의 악보를 다시 불러옵니다 */
  const addFiles = async (files) => {
    files = [...files].filter((f) => f && /^image\//.test(f.type));
    const song = curSong();
    if (!song || busy) return;
    if (!files.length) { toast("그림 파일만 넣을 수 있습니다.", "err"); return; }
    if (songsAreLocal()) { toast("악보는 찬양 모음을 서버에 저장할 때만 넣을 수 있습니다.", "err"); return; }
    busy = true;
    const msg = main.querySelector("[data-add-msg]"), was = msg?.innerHTML;
    if (msg) msg.textContent = "올리는 중…";
    let n = 0;
    try {
      for (const f of files) { await api.addSheet(song.id, await sheetBlob(f)); n++; }
      toast(`«${song.title}» 에 악보 ${n}장을 넣었습니다.`);
    } catch (err) { toast(err.message, "err"); }
    busy = false;
    if (n) { withSheets.add(String(song.id)); paintList(); }
    if (String(curSong()?.id) === String(song.id) && root.isConnected) {
      if (msg && msg.isConnected) msg.innerHTML = was;
      await loadSheetsOf(song);
    }
  };

  const open = (id, { push = true } = {}) => {
    if (String(id) !== String(openId)) tab = "sheets";
    openId = id;
    paintList(); paintMain();
    if (id && isNarrow()) {
      //  휴대폰의 «뒤로» 를 누르면 목록으로 돌아오게
      if (push) history.pushState({ sgSong: id }, "");
      window.scrollTo({ top: 0 });
    }
  };

  const refresh = async () => {
    const [l, ids, pl] = await Promise.all([
      loadSongs().catch((err) => { toast(err.message, "err"); return songs; }),
      api.sheetSongIds(),
      api.listPlays().then((r) => { playsErr = ""; return r; }, (err) => { playsErr = err.message; return []; }),
    ]);
    songs = l; withSheets = new Set([...ids].map(String)); plays = pl; loaded = true;
    indexPlays();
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
    const tp = e.target.closest("[data-tempo]");
    if (tp) { setTempo(tp.dataset.tempo); return; }
    const tb = e.target.closest("[data-tab]");
    if (tb) { tab = tb.dataset.tab; paintTab(); return; }
    if (e.target.closest("[data-pick]")) { main.querySelector("[data-file]")?.click(); return; }
    if (e.target.closest("[data-paste]")) { pasteButton(); return; }
    const song = curSong();
    if (e.target.closest("[data-save-all]")) {
      saveSheets(sheets.map((x, i) => ({ x, i })), song?.title, sheets.length).catch((err) => toast(err.message, "err"));
      return;
    }
    const card = e.target.closest(".sg-sheet");
    if (card && sheets.length) sheetViewer(sheets, +card.dataset.i, song?.title || "");
  });
  main.addEventListener("change", (e) => {
    if (e.target.matches("[data-file]")) { addFiles(e.target.files); e.target.value = ""; }
  });
  main.addEventListener("dragover", (e) => {
    const z = e.target.closest("[data-drop]");
    if (z) { e.preventDefault(); z.classList.add("drop"); }
  });
  main.addEventListener("dragleave", (e) => e.target.closest("[data-drop]")?.classList.remove("drop"));
  main.addEventListener("drop", (e) => {
    const z = e.target.closest("[data-drop]");
    if (!z) return;
    e.preventDefault(); z.classList.remove("drop");
    addFiles(e.dataTransfer?.files || []);
  });
  //  분류 — 고른 것을 한 번 더 누르면 미분류로
  const setTempo = async (k) => {
    const song = curSong();
    if (!song) return;
    const next = song.tempo === k ? null : k, before = song.tempo || null;
    song.tempo = next;
    paintList(); paintMain();
    try { await api.setSongTempo(song.id, next); }
    catch (err) { song.tempo = before; paintList(); paintMain(); toast(err.message, "err"); }
  };
  root.querySelector(".sg-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tempo-f]");
    if (b) { tempoF = b.dataset.tempoF; paintList(); }
  });
  $("#sgPast").addEventListener("click", () => showPast());

  /** 지난 송리스트 — 예배 날짜마다 그날 부른 곡 (최근 것부터). 곡을 누르면 그 곡을 엽니다. */
  const slotRank = (slot) => (/결단/.test(slot) ? 99 : +(/\d+/.exec(slot) || [50])[0]);
  const showPast = () => {
    const byDate = new Map();
    for (const p of plays) {
      if (!byDate.has(p.worship_date)) byDate.set(p.worship_date, []);
      byDate.get(p.worship_date).push(p);
    }
    const songOf = (p) => songs.find((x) => (p.song_id ? String(x.id) === String(p.song_id) : x.title === p.title));
    const body = playsErr ? `<div class="sg-none">${esc(playsErr)}</div>`
      : !byDate.size ? '<div class="sg-none">아직 기록이 없습니다. 자막 PPT 를 만들면 그날 예배 날짜와 찬양이 여기에 쌓입니다.</div>'
      : `<div class="sg-past">${[...byDate].map(([d, l]) => `
          <section>
            <h4>${esc(fmtDate(d, true))}</h4>
            <ol>${l.sort((a, b) => slotRank(a.slot) - slotRank(b.slot)).map((p) => {
              const song = songOf(p);
              return `<li><small>${esc(p.slot)}</small>${song
                ? `<button type="button" data-past="${esc(song.id)}">${esc(p.title)}</button>`
                : `<span>${esc(p.title)}</span>`}</li>`;
            }).join("")}</ol>
          </section>`).join("")}</div>`;
    const close = modal({
      title: "지난 송리스트", body,
      onMount(el) {
        el.addEventListener("click", (e) => {
          const b = e.target.closest("[data-past]");
          if (!b) return;
          close();
          tempoF = "all"; query = ""; $("#sgQ").value = "";
          open(b.dataset.past);
          list.querySelector("button.on")?.scrollIntoView({ block: "nearest" });
        });
      },
    });
  };

  //  휴대폰처럼 Ctrl+V 가 없는 곳에서는 단추로
  const pasteButton = async () => {
    try {
      if (!navigator.clipboard?.read) throw new Error("no-api");
      const got = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) { const b = await item.getType(type); got.push(new File([b], `악보.${type.split("/")[1] || "png"}`, { type })); }
      }
      if (got.length) addFiles(got); else toast("복사해 둔 그림이 없습니다. 악보 그림을 먼저 복사해 주세요.", "err");
    } catch {
      toast("이 브라우저에서는 단추로 붙여 넣을 수 없습니다. «그림 고르기» 를 써 주세요.", "err");
    }
  };
  //  Ctrl+V — 곡을 열어 «악보» 탭을 보고 있을 때만 (다른 창이 떠 있으면 그쪽이 받습니다)
  onPaste = (e) => {
    if (!root.isConnected || !curSong() || tab !== "sheets" || document.querySelector(".overlay, .sheet-view")) return;
    const files = [...(e.clipboardData?.items || [])].filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile());
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };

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
let onPaste = null;
document.addEventListener("paste", (e) => onPaste?.(e));
