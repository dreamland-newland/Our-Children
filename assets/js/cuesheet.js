// ============================================================
//  큐시트 그림(PNG·JPG)에서 이번 주 순서를 읽어 냅니다
//  · 글자 인식은 Tesseract.js 가 «이 브라우저 안에서» 합니다. 그림은 어디로도 보내지 않습니다.
//    (인식기와 한글 자료는 처음 쓸 때 cdn.jsdelivr.net 에서 내려받습니다)
//  · 무료 인식기라 글자를 가끔 틀립니다 — 채워진 내용은 꼭 한 번 훑어봐야 합니다.
//  · 큐시트 표의 한 줄은 «번호 · 시간 · 내용(이름표) · 세부 · 비고» 순서입니다.
//    이름표(경배와 찬양 · 예배를 위한 기도 · 성경봉독 · 메시지 · 결단 찬양)를 찾아
//    바로 다음 칸(세부)의 글을 가져옵니다.
// ============================================================
import { loadScript } from "./ui.js";

const TESSERACT_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js";

const squash = (s) => String(s ?? "").replace(/\s+/g, "");
const median = (list) => { const a = [...list].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };

/** 인식 결과(blocks)를 줄 목록으로 폅니다. 줄의 글은 칸 사이가 «여러 칸 띄어쓰기» 로 벌어져 있습니다. */
export function linesOf(data) {
  const out = [];
  for (const b of data?.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const text = String(l.text || "").replace(/\s+$/, "");
    if (!text.trim()) continue;
    out.push({ text, cells: text.trim().split(/\s{3,}/), x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 });
  }
  return out.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
}

const ROLE_WORDS = ["리더", "헬퍼", "학생", "선생님", "사모님", "목사님", "간사", "목사", "사모", "교사", "전도사"];
const ROLE_AS = { 목사: "목사님", 사모: "사모님", 교사: "선생님" };

/**
 * 줄 목록에서 큐시트 내용을 뽑습니다.
 * @returns {{ date, songs:string[], prayer:{name,role}|null, passage, sermon, closing, adsBox, adsLines:string[] }}
 */
export function parseCueSheet(lines) {
  const H = median(lines.map((l) => l.y1 - l.y0)) || 30;
  const cy = (l) => (l.y0 + l.y1) / 2;

  /** 이름표 칸이 있는 줄 → { line, text: 그 다음 칸(세부) } */
  const row = (test, after = -Infinity) => {
    for (const line of lines) {
      if (cy(line) <= after) continue;
      const i = line.cells.findIndex((c) => test(squash(c)));
      if (i >= 0) return { line, text: (line.cells[i + 1] || "").trim() };
    }
    return null;
  };

  //  ★ 기도 순서는 반드시 «예배를 위한 기도» 줄에서만 가져옵니다 (맨 위 «기도» 줄이 아닙니다)
  //  이름표 글자가 조금 틀리게 읽혀도(«배를 위ㅎ» 등) 찾도록 조각으로도 봅니다 — 맨 위 «기도» 하나만으로는 걸리지 않습니다
  const prayer = row((t) => /위한기?도?|배를위|예배를/.test(t) && !t.includes("총괄"));
  const praise = row((t) => t.includes("경배"));
  //  맨 위 «기도» 줄 (찬양은 이 줄과 «예배를 위한 기도» 줄 사이에 있습니다)
  const opening = prayer && [...lines].reverse().find((l) => cy(l) < prayer.line.y0 - H && l.cells.some((c) => squash(c) === "기도"));
  //  찬양 인도자 — «경배와 찬양» 바로 위 «기도» 줄의 이름 (예: «정희주 간사»)
  const leadY = praise ? cy(praise.line) : prayer ? prayer.line.y0 : null;
  const leadLine = leadY != null && [...lines].reverse().find((l) => cy(l) < leadY - H * 0.5 && l.cells.some((c) => squash(c) === "기도"));
  const leadText = leadLine ? (leadLine.cells[leadLine.cells.findIndex((c) => squash(c) === "기도") + 1] || "").trim() : "";
  const top = (praise ? cy(praise.line) : prayer ? cy(prayer.line) : 0) - H * 6;
  const bless = row((t) => t === "축복", prayer ? cy(prayer.line) : top);
  const passage = row((t) => t.includes("봉독"), top);
  const sermon = row((t) => t === "메시지" || t === "설교" || t === "말씀", top);
  const closing = row((t) => t.includes("결단"), top);

  // ── 찬양 1·2·3 — «경배와 찬양» 줄 둘레의 «1. 제목» 꼴 ──
  const songs = [];
  let songsY = null;
  if (prayer || praise) {
    const y1 = prayer ? prayer.line.y0 : cy(praise.line) + H * 3.5;
    const y0 = opening ? opening.y1 : praise ? cy(praise.line) - H * 3.5 : y1 - H * 6;
    songsY = { top: y0, bottom: y1 };
    for (const l of lines) {
      if (cy(l) < y0 || cy(l) > y1) continue;
      for (const c of l.cells) {
        const m = /^([1-9]\d?)\s*[.,)]\s*(?=[가-힣A-Za-z])(.+)$/.exec(c.trim());
        if (m) songs[+m[1] - 1] = m[2].trim();
      }
    }
  }

  // ── 예배를 위한 기도 — «이름 직분» ──
  let who = null;
  if (prayer?.text) {
    const m = new RegExp(`^([가-힣]{2,4})\\s*(${ROLE_WORDS.join("|")})?`).exec(prayer.text);
    if (m) who = { name: m[1], role: ROLE_AS[m[2]] || m[2] || "" };
  }

  // ── 광고 — «축복» 줄 아래부터 «성경봉독» 줄 위까지, «1.» 로 시작하는 줄부터 ──
  let adsBox = null, adsLines = [];
  const adsTop = (bless || prayer)?.line.y1, adsBottom = passage?.line.y0;
  if (adsTop != null && adsBottom != null) {
    let body = lines.filter((l) => l.y0 > adsTop - H * 0.2 && l.y1 < adsBottom + H * 0.2);
    const first = body.findIndex((l) => l.cells.some((c) => /^1\s*[.,)]\s*[가-힣]/.test(c.trim())));
    if (first >= 0) body = body.slice(first);
    const leftOf = (list) => { const mid = median(list.map((l) => l.x0)); return Math.min(...list.map((l) => l.x0).filter((x) => x >= mid - H * 4)); };
    if (body.length) {
      //  시간 칸만 읽힌 줄(«9:33-9:35»)은 광고가 아닙니다 — 두면 광고 자리가 다음 줄(성경봉독)까지 늘어납니다
      const edge = leftOf(body);
      body = body.filter((l) => l.x0 >= edge - H || (l.cells.length > 1 && /[가-힣]{2}/.test(l.cells[l.cells.length - 1])));
    }
    if (body.length) {
      // 광고 칸의 왼쪽 끝 — 시간·내용 칸과 한 줄로 읽힌 줄(훨씬 왼쪽에서 시작)은 빼고 가장 왼쪽
      const left = leftOf(body);
      adsLines = body.map((l) => (l.x0 >= left - H ? l.text.trim() : l.cells[l.cells.length - 1]).replace(/\s+/g, " "));
      adsBox = {
        left: Math.max(0, Math.floor(left - H * 1.2)), top: Math.max(0, Math.floor(body[0].y0 - H * 0.5)),
        // 광고는 비고 칸까지 이어 쓰므로 오른쪽은 표의 끝(쪽에서 가장 오른쪽 글자)까지 잡습니다
        right: Math.ceil(Math.max(...lines.map((l) => l.x1)) + H * 0.3),
        bottom: Math.ceil(body[body.length - 1].y1 + H * 0.5),
      };
    }
  }

  // ── 날짜 — 맨 위의 «26. 12. 6» ──
  let date = "";
  for (const l of lines.slice(0, 8)) {
    const m = /(\d{2})\s*[.,]\s*(\d{1,2})\s*[.,]\s*(\d{1,2})\s*$/.exec(l.text);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) {
      date = `20${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
      break;
    }
  }

  return {
    date, songs, prayer: who, leader: whoOf(leadText),
    passage: passage?.text || "", sermon: sermon?.text || "", closing: closing?.text || "",
    adsBox, adsLines,
    // 다시 읽을 자리 (세로 범위) — 가로 범위는 광고 칸에서 가져옵니다
    at: {
      songs: songsY,
      prayer: prayer && { top: prayer.line.y0, bottom: prayer.line.y1 },
      leader: leadLine ? { top: leadLine.y0, bottom: leadLine.y1 } : null,
      passage: passage && { top: passage.line.y0, bottom: passage.line.y1 },
      sermon: sermon && { top: sermon.line.y0, bottom: sermon.line.y1 },
      closing: closing && { top: closing.line.y0, bottom: closing.line.y1 },
      H,
    },
  };
}

/** «박준희 리더» → { name, role } */
function whoOf(text) {
  const m = new RegExp(`^([가-힣]{2,4})\\s*(${ROLE_WORDS.join("|")})?`).exec(String(text || "").trim());
  return m ? { name: m[1], role: ROLE_AS[m[2]] || m[2] || "" } : null;
}

/** «1. 제목» 줄들 → [제목, 제목, …] */
function songsOf(textLines) {
  const out = [];
  for (const raw of textLines) {
    const m = /^\D{0,3}?([1-9]\d?)\s*[.,)]\s*(?=[가-힣A-Za-z])(.+)$/.exec(raw.trim());
    if (m) out[+m[1] - 1] = m[2].trim();
  }
  return out;
}

// ── 찬양 모음에서 제목 찾기 ───────────────────────────────

const keyOf = (s) => String(s ?? "").toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
function dice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = new Map();
  for (let i = 0; i < a.length - 1; i++) grams.set(a.slice(i, i + 2), (grams.get(a.slice(i, i + 2)) || 0) + 1);
  let hit = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2), n = grams.get(g) || 0;
    if (n) { hit++; grams.set(g, n - 1); }
  }
  return (2 * hit) / (a.length + b.length - 2);
}

/** 큐시트에 적힌 제목과 가장 가까운 곡. 글자 인식이 조금 틀려도 찾도록 비슷한 정도로 고릅니다. */
export function findSong(title, songs) {
  const k = keyOf(title);
  if (!k) return null;
  let best = null, score = 0;
  for (const s of songs) {
    const t = keyOf(s.title);
    if (!t) continue;
    let sc = t === k ? 1 : dice(k, t);
    if (sc < 1 && (t.includes(k) || k.includes(t)) && Math.min(t.length, k.length) >= 4) sc = Math.max(sc, 0.9);
    if (sc > score) { best = s; score = sc; }
  }
  return score >= 0.72 ? { song: best, exact: score === 1 } : null;
}

/** «주님의 선하심 + Majesty» 처럼 이어 부르는 곡은 하나씩 찾아 가사를 이어 붙입니다. */
export function findMedley(title, songs) {
  const parts = String(title).split(/\s*\+\s*/).map((t) => t.trim()).filter(Boolean);
  const found = parts.map((t) => ({ asked: t, hit: findSong(t, songs) }));
  return {
    title: found.map((f) => f.hit?.song.title || f.asked).join(" + "),
    lyrics: found.filter((f) => f.hit).map((f) => f.hit.song.lyrics.trim()).join("\n\n"),
    missing: found.filter((f) => !f.hit).map((f) => f.asked),
    single: found.length === 1 ? found[0].hit?.song || null : null,
  };
}

/**
 * 같은 제목을 두 가지로 읽은 것(a: 한글+영어, b: 한글만) 가운데 찬양 모음에 있는 쪽을 고릅니다.
 * «A + B» 처럼 이어 부르는 곡은 곡마다 따로 고릅니다.
 */
export function pickTitle(a, b, songs) {
  if (!a || !b || a === b) return a || b || "";
  const pa = String(a).split(/\s*\+\s*/), pb = String(b).split(/\s*\+\s*/);
  if (pa.length !== pb.length) return findMedley(b, songs).missing.length < findMedley(a, songs).missing.length ? b : a;
  //  모음에 둘 다 없을 때: 한쪽에 영문자가 끼어 있고 다른 쪽은 온전히 한글이면 한글 쪽이 맞습니다
  const hangulOnly = (t) => /^[가-힣\s,.!?'’()0-9]+$/.test(t) && /[가-힣]{2}/.test(t);
  return pa.map((t, i) => {
    if (findSong(t, songs)) return t;
    if (findSong(pb[i], songs)) return pb[i];
    return /[A-Za-z]/.test(t) && hangulOnly(pb[i]) ? pb[i] : t;
  }).join(" + ");
}

// ── 글자 인식 ─────────────────────────────────────────────

/** 큐시트에서 칸이 좁아 다음 줄로 넘어간 문장을 한 줄로 다시 잇습니다. */
export function joinWrapped(lines) {
  // 첫 광고(«1.») 앞의 잡티와, 빈 자리를 잘못 읽은 짧은 부스러기 줄은 버립니다
  const first = lines.findIndex((l) => /^1\s*[.,)]/.test(l));
  const clean = (first > 0 ? lines.slice(first) : lines)
    .filter((l) => !/^\d{1,2}\s*[.,)]?$/.test(l.trim()))
    .filter((l) => squash(l).length > 7|| /\d/.test(l) || /[.!?)|:]$/.test(l))
    .map((l) => l.replace(/\s+[|ㅣ_]+\s*$/, "").trim());
  const out = [];
  for (const line of clean) {
    const prev = out[out.length - 1];
    const fresh = /^(\d{1,2}\s*[.,)]|[-–—•·*※◆(（]|[^\s:|]{1,6}\s?[:|])/.test(line);   // 번호 · 줄표 · «주제:» «혜택|» 꼴은 새 줄
    if (prev && !fresh && !/[.!?)”"]$/.test(prev)) out[out.length - 1] = `${prev} ${line}`;
    else out.push(line);
  }
  return out;
}

const WELCOME = "오늘도꿈땅새땅예배에나온친구들모두환영하고축복합니다";
/** 매주 맨 앞에 붙는 환영 인사(«… 모두 환영하고 축복합니다. …»)는 자막에 넣지 않으므로 뺍니다. 문구가 조금 달라도 «환영» 이 있으면 뺍니다. */
export function dropWelcome(lines) {
  const numbered = (l) => /^\d{1,2}\s*[.,:)]/.test(l);
  const head = lines.findIndex(numbered);
  if (head < 0) return lines;
  const text = squash(lines[head].replace(/^\d{1,2}\s*[.,:)]/, ""));
  if (!text.includes("환영") && dice(keyOf(text), WELCOME) < 0.6) return lines;
  let end = head + 1;
  while (end < lines.length && !numbered(lines[end])) end++;
  //  하나가 빠졌으니 뒤 광고 번호(«2.» «3.» …)를 하나씩 당깁니다 («1)» 같은 작은 번호는 그대로)
  const rest = lines.slice(end).map((l) => l.replace(/^(\d{1,2})(\s*\.)/, (m, n, dot) => (+n > 1 ? `${+n - 1}${dot}` : m)));
  return [...lines.slice(0, head), ...rest];
}

/**
 * 큐시트 그림을 읽습니다. 두 번 읽습니다 —
 * ① 전체를 읽어 줄·칸을 잡고, ② 광고 칸만 잘라 한글만으로 다시 읽습니다 (더 정확합니다).
 * @param image     File · Blob · 경로
 * @param onStep    진행 알림 (글)
 * @param Tesseract 시험할 때 바깥에서 넣어 줍니다. 비우면 CDN 에서 불러옵니다.
 */
export async function readCueSheet(image, onStep = () => {}, Tesseract = null) {
  if (!Tesseract) {
    onStep("글자 인식기를 불러오는 중…");
    if (!globalThis.Tesseract) await loadScript(TESSERACT_SRC);
    Tesseract = globalThis.Tesseract;
  }
  onStep("한글 자료를 준비하는 중… (처음 한 번은 조금 걸립니다)");
  const worker = await Tesseract.createWorker(["kor", "eng"], 1, {
    logger: (m) => { if (m.status === "recognizing text") onStep(`큐시트를 읽는 중… ${Math.round(m.progress * 100)}%`); },
  });
  try {
    const page = await worker.recognize(image, {}, { text: true, blocks: true });
    const lines = linesOf(page.data);
    if (!lines.length) throw new Error("그림에서 글자를 찾지 못했습니다.");
    const cue = parseCueSheet(lines);
    if (cue.adsBox) {
      //  표 전체를 한 번에 읽으면 선과 옆 칸에 휘둘려 자주 틀립니다.
      //  광고 칸에서 «세부» 칸의 가로 범위를 알아내, 필요한 칸만 잘라 다시 읽습니다.
      const b = cue.adsBox, { H } = cue.at;
      const left = b.left, right = Math.round(b.left + (b.right - b.left) * 0.57);   // 세부 칸 (그 오른쪽은 비고)
      const read = async (box, psm) => {
        if (!box || box.bottom - box.top < 8) return [];
        const top = Math.max(0, Math.round(box.top)), height = Math.round(box.bottom - box.top);
        await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: "1" });
        const r = await worker.recognize(image, { rectangle: { left: box.left ?? left, top, width: (box.right ?? right) - (box.left ?? left), height } });
        return String(r.data.text || "").split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
      };
      const pad = (y, k = 0.3) => y && { top: y.top - H * k, bottom: y.bottom + H * k };

      onStep("찬양·기도·설교 칸을 다시 읽는 중…");
      const songBox = cue.at.songs && { top: cue.at.songs.top + H * 0.1, bottom: cue.at.songs.bottom - H * 0.1 };
      if (songBox) {
        //  다시 읽은 쪽을 먼저 쓰되, 거기서 빠진 곡은 처음 읽은 것으로 메웁니다
        const again = songsOf(await read(songBox, "6"));
        const n = Math.max(again.length, cue.songs.length);
        cue.songs = Array.from({ length: n }, (_, i) => again[i] || cue.songs[i] || "");
      }
      //  결단 찬양 — 영어 제목일 때를 위해 영어를 섞은 읽기도 하나 받아 둡니다
      const one2 = async (y) => ((await read(y && { ...pad(y), left: left + Math.round(H * 1.1) }, "7"))[0] || "").replace(/^[|ㅣ\s]+/, "");
      cue.closingAlt = await one2(cue.at.closing);

      // 영어를 섞어 읽으면 한글을 영문자로 잘못 읽는 일이 잦아서, 나머지는 한글만으로 읽습니다
      await worker.reinitialize(["kor"]);
      //  찬양 제목도 한글만으로 한 번 더 — 영어를 섞으면 «선하심» 을 «etd» 처럼 읽는 일이 있습니다.
      //  어느 쪽이 맞는지는 찬양 모음에 있는 제목과 맞춰 보고 고릅니다 (화면 쪽에서).
      cue.songsAlt = songBox ? songsOf(await read(songBox, "6")) : [];
      //  한 줄짜리 칸 — 칸 왼쪽 세로선이 «|» 로 읽히지 않게 조금 안쪽부터
      const one = async (y) => ((await read(y && { ...pad(y), left: left + Math.round(H * 1.1) }, "7"))[0] || "").replace(/^[|ㅣ\s]+/, "");
      const who = whoOf(await one(cue.at.prayer));
      if (who) cue.prayer = who;
      const lead = whoOf(await one(cue.at.leader));
      if (lead) cue.leader = lead;
      cue.passage = (await one(cue.at.passage)) || cue.passage;
      cue.sermon = (await one(cue.at.sermon)) || cue.sermon;
      cue.closing = (await one(cue.at.closing)) || cue.closing;

      onStep("광고를 다시 읽는 중…");
      const again = await read(b, "6");   // «한 덩어리» 로 읽어야 줄 앞의 번호·줄표가 살아남습니다
      if (again.length >= cue.adsLines.length * 0.7) cue.adsLines = again;
    }
    cue.ads = dropWelcome(joinWrapped(cue.adsLines)).join("\n");
    return cue;
  } finally {
    await worker.terminate();
  }
}
