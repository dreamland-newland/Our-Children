// ── 찬양 ─────────────────────────────────────────────────
//   찬양 모음(자막 화면과 같은 것)을 휴대폰에서도 보기 편하게 — 찾기 · 악보 · 가사.
//   고치기는 자막 화면의 «찬양 모음» 창을 그 곡으로 바로 엽니다.
import { api, state } from "../data.js";
import { esc, toast, modal, confirmDialog } from "../ui.js";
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
let pastOld = false;        // 지난 송리스트 순서 — false: 최신순, true: 오래된순 (다시 열어도 기억)

const TEMPO = { fast: "빠른", slow: "느린" };
const thisYear = new Date().getFullYear();
const WEEK = "일월화수목금토";
const fmtDate = (d, withYear = false, withDay = false) => {
  const [y, m, dd] = String(d).split("-").map(Number);
  return `${withYear || y !== thisYear ? `${y}년 ` : ""}${m}월 ${dd}일`
    + (withDay ? ` (${WEEK[new Date(y, m - 1, dd).getDay()]})` : "");
};
const squash = (s) => String(s ?? "").replace(/\s+/g, "").toLowerCase();
/** 제목이 같은가 — 띄어쓰기는 따지지 않습니다 («나는보기원하네» = «나는 보기 원하네») */
const sameTitle = (a, b) => squash(a) === squash(b);
/** 이 곡의 부른 기록 (곡 id 로, 모음에 없던 때 부른 것은 제목으로) — 최근 것부터 */
const playsOf = (song) => plays.filter((p) => (p.song_id ? String(p.song_id) === String(song.id) : sameTitle(p.title, song.title)));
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
      <div class="s-box"><input type="search" id="sgQ" placeholder="제목·가사로 찾기" aria-label="찬양 찾기" value="${esc(query)}"></div>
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
    return `<div class="sg-plays-sum">모두 <b>${l.length}번</b> · 마지막 <b>${esc(fmtDate(l[0].worship_date, true, true))}</b></div>
      <ul class="sg-plays">${l.map((p) => `<li><span>${esc(fmtDate(p.worship_date, true, true))}</span><small>${esc(p.slot)}</small></li>`).join("")}</ul>`;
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
  const songOfPlay = (p) => songs.find((x) => (p.song_id ? String(x.id) === String(p.song_id) : sameTitle(x.title, p.title)));
  const playsByDate = () => {
    const byDate = new Map();
    for (const p of plays) {
      if (!byDate.has(p.worship_date)) byDate.set(p.worship_date, []);
      byDate.get(p.worship_date).push(p);
    }
    for (const l of byDate.values()) l.sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
    return byDate;
  };
  /** 지난 주일 (오늘이 주일이면 오늘) */
  const lastSunday = () => {
    const d = new Date(); d.setDate(d.getDate() - d.getDay());
    const p2 = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  };
  //  찬양 칸 — 처음엔 3칸, «＋ 찬양 추가» 로 찬양 4 · 5 · 6 … 늘립니다 (결단 찬양은 늘 맨 끝)
  //  인도자 — 교사진 명단에서 고릅니다 (간사 먼저, 다음 선생님, 그 밖의 분들). 부를 때처럼 «이름 간사» 로 남깁니다
  const CALL = { 교사: "선생님", 사모: "사모님", 담임목사: "목사님" };
  const ROLE_RANK = (r) => (r === "간사" ? 0 : r === "교사" ? 1 : 2);
  const leaderOptions = () => [...(state.teachers || [])]
    .filter((t) => t?.name)
    .sort((a, b) => ROLE_RANK(a.role) - ROLE_RANK(b.role) || a.name.localeCompare(b.name, "ko"))
    .map((t) => `${t.name}${t.role ? " " + (CALL[t.role] || t.role) : ""}`)
    .filter((v, i, a) => a.indexOf(v) === i);
  const leaderOf = (l) => l.find((p) => p.leader)?.leader || "";
  const noteOf = (l) => l.find((p) => p.note)?.note || "";
  const slotsOf = (n) => [...Array.from({ length: n }, (_, i) => `찬양 ${i + 1}`), "결단 찬양"];

  const showPast = () => {
    let mode = "list", editDate = null;      // list · edit
    let nPraise = 3;                         // 고치는 화면의 찬양 칸 수
    let pastQ = "";
    /** 날짜를 여러 모양으로 — «12/20», «12.20», «12월 20일», «2026-12-20», «12월» 어느 것으로 찾아도 */
    const dateKeys = (d) => {
      const [y, m, dd] = d.split("-").map(Number);
      const p2 = (n) => String(n).padStart(2, "0");
      return [d, `${y}.${m}.${dd}`, `${y}.${p2(m)}.${p2(dd)}`, `${m}/${dd}`, `${p2(m)}/${p2(dd)}`, `${m}.${dd}`, `${m}-${dd}`,
        `${y}년${m}월${dd}일`, `${p2(m)}${p2(dd)}`, `${String(y).slice(2)}${p2(m)}${p2(dd)}`, `${WEEK[new Date(y, m - 1, dd).getDay()]}요일`];
    };
    const listHtml = () => playsErr ? `<div class="sg-none">${esc(playsErr)}</div>` : `
      <div class="sg-past-top">
        <div class="s-box"><input type="search" data-pq placeholder="날짜 · 찬양 제목 · 가사 · 인도자 · 설명으로 찾기 (예: 12/20, 은혜)" value="${esc(pastQ)}" aria-label="지난 송리스트 찾기"></div>
        <select data-psort aria-label="순서">
          <option value="new"${pastOld ? "" : " selected"}>최신순</option>
          <option value="old"${pastOld ? " selected" : ""}>오래된순</option>
        </select>
        <button class="btn btn-sm btn-primary" type="button" data-add>＋ 기록 추가</button>
      </div>
      <div data-past-res></div>`;
    const resHtml = () => {
      const byDate = playsByDate();
      if (!byDate.size) return '<div class="sg-none">아직 기록이 없습니다. 자막 PPT 를 만들면 그날 예배 날짜와 찬양이 여기에 쌓이고, «＋ 기록 추가» 로 지난 기록을 직접 넣을 수도 있습니다.</div>';
      const q = squash(pastQ);
      const shown = [];
      const dates = [...byDate].sort(([a], [b]) => (pastOld ? a.localeCompare(b) : b.localeCompare(a)));
      for (const [d, l] of dates) {
        if (!q) { shown.push([d, l, null]); continue; }
        if (dateKeys(d).some((k) => squash(k).includes(q)) || squash(leaderOf(l)).includes(q) || squash(noteOf(l)).includes(q)) { shown.push([d, l, null]); continue; }
        //  제목 · 가사로 맞는 곡이 있는 날만, 맞는 곡에 표시
        const hits = new Set(l.filter((p) => squash(p.title).includes(q) || squash(songOfPlay(p)?.lyrics).includes(q)));
        if (hits.size) shown.push([d, l, hits]);
      }
      if (!shown.length) return '<div class="sg-none">찾는 기록이 없습니다.</div>';
      return (q ? `<div class="sg-count">${shown.length}번의 예배</div>` : "") + `<div class="sg-past">${shown.map(([d, l, hits]) => `
          <section>
            <div class="sg-past-h"><h4>${esc(fmtDate(d, true, true))}${leaderOf(l) ? ` <span class="sg-leader">· 인도 ${esc(leaderOf(l))}</span>` : ""}</h4>
              <button class="btn btn-sm" type="button" data-edit-date="${esc(d)}">고치기</button></div>
            ${noteOf(l) ? `<p class="sg-note">${esc(noteOf(l))}</p>` : ""}
            <ol>${l.map((p) => {
              const song = songOfPlay(p);
              return `<li${hits?.has(p) ? ' class="hit"' : ""}><small>${esc(p.slot)}</small>${song
                ? `<button type="button" data-past="${esc(song.id)}">${esc(p.title)}</button>`
                : `<span>${esc(p.title)}</span>`}</li>`;
            }).join("")}</ol>
          </section>`).join("")}</div>`;
    };
    const paintRes = () => { const r = host.querySelector("[data-past-res]"); if (r) r.innerHTML = resHtml(); };
    const editHtml = (keep = null) => {
      const old = editDate ? playsByDate().get(editDate) || [] : [];
      const val = (slot) => (keep ? keep[slot] : old.find((p) => p.slot === slot)?.title) || "";
      return `
        <div class="sg-pform">
          <div class="sg-plabel">
            <span>예배 날짜</span>
            <div class="sg-datebox">
              <input type="hidden" data-pdate value="${esc(keep?.date || editDate || lastSunday())}">
              <button type="button" class="sg-datebtn" data-cal-toggle>${esc(fmtDate(keep?.date || editDate || lastSunday(), true, true))} 📅</button>
              <div class="sg-cal" data-cal hidden></div>
            </div>
          </div>
          <div class="sg-pwarn hint" data-pwarn></div>
          ${(() => {
            const cur = keep ? keep.leader : leaderOf(old);
            const opts = leaderOptions();
            const custom = !!cur && !opts.includes(cur);
            return `<div class="sg-plabel sg-pleader">
              <span>인도자</span>
              <div>
                <select data-plead aria-label="인도자">
                  <option value=""${cur ? "" : " selected"}>— 고르지 않음 —</option>
                  ${opts.map((o) => `<option value="${esc(o)}"${o === cur ? " selected" : ""}>${esc(o)}</option>`).join("")}
                  <option value="*"${custom ? " selected" : ""}>직접 적기…</option>
                </select>
                <input type="text" data-plead-text placeholder="인도자 이름" value="${custom ? esc(cur) : ""}"${custom ? "" : " hidden"}>
              </div>
            </div>
            <div class="sg-plabel sg-pnote">
              <span>설명</span>
              <textarea data-pnote rows="2" placeholder="예: 성탄 예배, 수련회 둘째 날, 특송 있음 (비워 두어도 됩니다)">${esc(keep ? keep.note : noteOf(old))}</textarea>
            </div>`;
          })()}
          ${slotsOf(nPraise).map((sl) => `${sl === "결단 찬양" ? `<button class="btn btn-sm sg-padd" type="button" data-padd>＋ 찬양 추가 (찬양 ${nPraise + 1})</button>` : ""}
            <label>${sl} <input type="text" list="sgPastSongs" data-slot="${esc(sl)}" value="${esc(val(sl))}" placeholder="곡 제목 (비워 두면 없음)"></label>`).join("")}
          <datalist id="sgPastSongs">${songs.map((x) => `<option value="${esc(x.title)}">`).join("")}</datalist>
          <div class="sg-pfoot">
            ${editDate ? '<button class="btn btn-sm btn-danger" type="button" data-pdel>이 날짜 지우기</button>' : ""}
            <span class="lib-gap"></span>
            <button class="btn btn-sm" type="button" data-pcancel>취소</button>
            <button class="btn btn-sm btn-primary" type="button" data-psave>저장</button>
          </div>
        </div>`;
    };
    let host = null, keep = null;
    const leaderVal = () => {
      const v = host.querySelector("[data-plead]")?.value || "";
      return v === "*" ? (host.querySelector("[data-plead-text]")?.value || "").trim() : v;
    };
    /** 고치는 화면에 적어 둔 것 (칸을 늘릴 때 그대로 두려고) */
    const grab = () => {
      const o = { date: host.querySelector("[data-pdate]")?.value || "" };
      host.querySelectorAll("[data-slot]").forEach((i) => { o[i.dataset.slot] = i.value; });
      o.leader = leaderVal();
      o.note = host.querySelector("[data-pnote]")?.value || "";
      return o;
    };
    //  고칠 날짜에 찬양이 몇 번까지 있었는지에 맞춰 칸 수를 정합니다
    const startEdit = (date) => {
      mode = "edit"; editDate = date;
      const nums = (date ? playsByDate().get(date) || [] : []).map((p) => +(/^찬양\s*(\d+)/.exec(p.slot) || [])[1] || 0);
      nPraise = Math.max(3, ...nums);
      paint();
    };
    const paint = () => {
      host.innerHTML = mode === "list" ? listHtml() : editHtml(keep);
      keep = null;
      if (mode === "edit") checkDate(); else paintRes();
    };
    //  한국어 달력 — 일요일부터, 주일은 빨간 글씨
    let calMonth = null;                     // "yyyy-mm" 보고 있는 달
    const paintCal = () => {
      const box = host.querySelector("[data-cal]");
      if (!box) return;
      const sel = host.querySelector("[data-pdate]").value;
      const [y, m] = calMonth.split("-").map(Number);
      const first = new Date(y, m - 1, 1).getDay(), days = new Date(y, m, 0).getDate();
      const p2 = (n) => String(n).padStart(2, "0");
      const today = (() => { const t = new Date(); return `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`; })();
      const has = playsByDate();
      let cells = "";
      for (let i = 0; i < first; i++) cells += "<span></span>";
      for (let d = 1; d <= days; d++) {
        const v = `${y}-${p2(m)}-${p2(d)}`;
        const cls = [(first + d - 1) % 7 === 0 ? "sun" : (first + d - 1) % 7 === 6 ? "sat" : "", v === sel ? "on" : "", v === today ? "today" : "", has.has(v) ? "has" : ""].filter(Boolean).join(" ");
        cells += `<button type="button" data-cal-day="${v}"${cls ? ` class="${cls}"` : ""}>${d}</button>`;
      }
      box.innerHTML = `
        <div class="sg-cal-h">
          <button type="button" data-cal-move="-1" aria-label="지난달">‹</button>
          <b>${y}년 ${m}월</b>
          <button type="button" data-cal-move="1" aria-label="다음 달">›</button>
        </div>
        <div class="sg-cal-w">${[...WEEK].map((w, i) => `<span${i === 0 ? ' class="sun"' : i === 6 ? ' class="sat"' : ""}>${w}</span>`).join("")}</div>
        <div class="sg-cal-g">${cells}</div>
        <div class="sg-cal-f">● 기록이 있는 날</div>`;
    };
    //  이미 기록이 있는 날짜를 새로 고르면 덮어쓴다고 알려 줍니다
    const checkDate = () => {
      const d = host.querySelector("[data-pdate]")?.value;
      const w = host.querySelector("[data-pwarn]");
      if (w) w.textContent = d && d !== editDate && playsByDate().has(d) ? "이 날짜에는 이미 기록이 있습니다. 저장하면 그날 기록을 이 내용으로 바꿉니다." : "";
    };
    const reloadPlays = async () => {
      plays = await api.listPlays();
      indexPlays(); paintList(); paintMain();
    };
    const close = modal({
      title: "지난 송리스트", xOnly: true, body: '<div data-past-host></div>',
      onMount(el) {
        host = el.querySelector("[data-past-host]");
        paint();
        el.addEventListener("input", (e) => {
          if (e.target.matches("[data-pq]")) { pastQ = e.target.value.trim(); paintRes(); }
          if (e.target.matches("[data-psort]")) { pastOld = e.target.value === "old"; paintRes(); }
          if (e.target.matches("[data-plead]")) {
            const t = host.querySelector("[data-plead-text]");
            t.hidden = e.target.value !== "*";
            if (!t.hidden) t.focus();
          }
        });
        el.addEventListener("click", async (e) => {
          const b = e.target.closest("[data-past]");
          if (b) {
            close();
            tempoF = "all"; query = ""; $("#sgQ").value = "";
            open(b.dataset.past);
            list.querySelector("button.on")?.scrollIntoView({ block: "nearest" });
            return;
          }
          if (e.target.closest("[data-cal-toggle]")) {
            const cal = host.querySelector("[data-cal]");
            cal.hidden = !cal.hidden;
            if (!cal.hidden) { calMonth = host.querySelector("[data-pdate]").value.slice(0, 7); paintCal(); }
            return;
          }
          const mv = e.target.closest("[data-cal-move]");
          if (mv) {
            const [y, m] = calMonth.split("-").map(Number);
            const t = new Date(y, m - 1 + +mv.dataset.calMove, 1);
            calMonth = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`;
            paintCal(); return;
          }
          const day = e.target.closest("[data-cal-day]");
          if (day) {
            host.querySelector("[data-pdate]").value = day.dataset.calDay;
            host.querySelector("[data-cal-toggle]").textContent = `${fmtDate(day.dataset.calDay, true, true)} 📅`;
            host.querySelector("[data-cal]").hidden = true;
            checkDate(); return;
          }
          if (e.target.closest("[data-add]")) { startEdit(null); return; }
          const ed = e.target.closest("[data-edit-date]");
          if (ed) { startEdit(ed.dataset.editDate); return; }
          if (e.target.closest("[data-padd]")) {
            keep = grab(); nPraise++; paint();
            host.querySelector(`[data-slot="찬양 ${nPraise}"]`)?.focus();
            return;
          }
          if (e.target.closest("[data-pcancel]")) { mode = "list"; paint(); return; }
          if (e.target.closest("[data-pdel]")) {
            if (!(await confirmDialog(`${fmtDate(editDate, true, true)} 기록을 지울까요?`))) return;
            try { await api.savePlays(editDate, []); await reloadPlays(); toast("기록을 지웠습니다."); mode = "list"; paint(); }
            catch (err) { toast(err.message, "err"); }
            return;
          }
          const sv = e.target.closest("[data-psave]");
          if (sv) {
            const date = host.querySelector("[data-pdate]").value;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast("예배 날짜를 골라 주세요.", "err"); return; }
            const rows = [...host.querySelectorAll("[data-slot]")]
              .map((i) => ({ slot: i.dataset.slot, title: i.value.trim() }))
              .filter((r) => r.title)
              .map((r) => {
                const song = songs.find((x) => sameTitle(x.title, r.title));
                //  모음에 있는 곡이면 모음의 제목(띄어쓰기까지)으로 맞춰 둡니다
                return song ? { ...r, title: song.title, song_id: songsAreLocal() ? null : song.id } : { ...r, song_id: null };
              });
            if (!rows.length) { toast("곡을 하나 이상 적어 주세요.", "err"); return; }
            sv.disabled = true;
            try {
              if (editDate && editDate !== date) await api.savePlays(editDate, []);   // 날짜를 바꿨으면 예전 날짜 기록은 옮김
              await api.savePlays(date, rows, { leader: leaderVal() || null, note: host.querySelector("[data-pnote]").value.trim() || null });
              await reloadPlays();
              const miss = rows.filter((r) => !r.song_id).length;
              toast(`${fmtDate(date, true, true)} 기록을 저장했습니다.` + (miss ? ` (찬양 모음에 없는 곡 ${miss}개는 제목만 남깁니다)` : ""));
              mode = "list"; paint();
            } catch (err) { toast(err.message, "err"); sv.disabled = false; }
          }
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
