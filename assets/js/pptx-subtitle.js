// ============================================================
//  예배 자막(.pptx) 만들기
//  · 틀 파일(assets/templates/subtitle-template.pptx)을 zip 그대로 열어(JSZip)
//    «구역(섹션) 이름» 으로 바꿀 자리를 찾고, 글자만 갈아 끼웁니다.
//    글꼴·색·위치는 틀 파일에 있는 것을 그대로 물려받습니다.
//  · 구역 이름은 띄어쓰기를 무시하고 찾습니다.
//      찬양1 · 찬양2 · 찬양3 · 결단찬양  → 가사 장을 통째로 새로 만듭니다
//      예배를 위한 기도                  → 둘째 줄(이름 + 리더/헬퍼/학생)만 바꿉니다
//      광고                              → «◆» 가 있는 장을 통째로 새로 만듭니다
//      설교…                             → 첫째 줄(제목)·둘째 줄(본문)을 바꿉니다
//  · 화면(DOM)을 쓰지 않아서 브라우저 밖에서도 그대로 돕니다.
// ============================================================

const CT_SLIDE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
const REL_SLIDE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide";
export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const norm = (s) => String(s ?? "").replace(/\s+/g, "");
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlUnesc = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const attr = (tag, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) || [])[1];

// ── 입력 글 → 장(슬라이드) 나누기 ─────────────────────────

/** 가사: 빈 줄(또는 «//» 만 있는 줄)에서 장을 나누고, 한 덩어리가 길면 perSlide 줄씩 다시 나눕니다.
 *  자막 프로그램에서 쓰던 가사 파일의 맨 위 «<>» 줄은 가사가 아니라서 버립니다. */
export function splitLyrics(text, perSlide = 2) {
  const n = Math.max(1, Number(perSlide) || 2);
  const slides = [];
  let block = [];
  const flush = () => {
    for (let i = 0; i < block.length; i += n) slides.push(block.slice(i, i + n));
    block = [];
  };
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    // 눈에 안 보이는 글자(폭 없는 공백 등)가 섞여 있어도 알아보도록 먼저 걷어 냅니다
    const line = raw.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "").trim();
    if (/^[<＜]\s*[>＞]$/.test(line)) continue;
    if (line && !/^[\/／]{2,}$/.test(line)) block.push(line); else flush();
  }
  flush();
  return slides;
}

/** 글자 너비 어림 (한글 한 자 = 1). 줄이 넘칠지 미리 알려 주는 데만 씁니다. */
export function textEm(s) {
  let w = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === " ") w += 0.3;
    else if (c < 0x2000) w += 0.56;      // 영문·숫자·문장부호
    else w += 1;                         // 한글·전각 기호
  }
  return w;
}

export const LYRIC_LINE_EM = 23;         // 가사 한 줄에 들어가는 글자 수(어림)
const AD_LINE_EM = 27;                   // 광고 한 줄에 들어가는 글자 수(어림)
const AD_MAX_LINES = 8;                  // 광고 한 장에 들어가는 줄 수(어림) — 제목(36pt) 줄로 셌을 때
const AD_BODY = 0.83;                    // 내용(흰 글씨)은 제목의 83% 크기(30pt)라 한 줄이 그만큼 덜 차지합니다 (fillAds 와 맞춤)

/**
 * 광고: 항목마다 첫 줄이 제목(주황색 ◆), 나머지 줄이 내용입니다.
 *  · 새 항목은 «빈 줄 다음 줄», «◆ 로 시작하는 줄», «1. 2. 3. 처럼 번호로 시작하는 줄» 에서 시작합니다.
 *    번호는 ◆ 로 바꿔 넣습니다 (틀 파일의 모양에 맞춥니다).
 *  · 내용 줄이 «-» 없이 맨글자로 시작하면 «- » 를 붙여 줍니다.
 *  · «---» 만 있는 줄은 «여기서 다음 장으로». 한 장이 차면 알아서 다음 장으로 넘깁니다.
 * 돌려주는 값: 장마다 [{ head: true|false, text }] — 빈 줄은 text 가 "" 입니다.
 */
const AD_NUM = /^\s*(?:\d{1,2}[.)](?!\d)|[①-⑳])\s*/;
export function splitAds(text) {
  const items = [];                      // { lines:[{head,text}], breakBefore }
  let cur = null, breakNext = false;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (/^\s*-{3,}\s*$/.test(line)) { cur = null; breakNext = true; continue; }
    if (!line.trim()) { cur = null; continue; }
    if (!cur || /^\s*◆/.test(line) || AD_NUM.test(line)) {
      const t = line.replace(AD_NUM, "").trim().replace(/^◆\s*/, "");
      cur = { lines: [{ head: true, text: `◆ ${t}` }], breakBefore: breakNext };
      breakNext = false;
      items.push(cur);
    } else {
      cur.lines.push({ head: false, text: /^[\s\-–—•·*※(（]/.test(line) ? line : `- ${line}` });
    }
  }
  // 제목(36pt)은 한 줄에 27자 남짓, 내용(30pt)은 32자 남짓 들어갑니다.
  // 높이는 제목 줄을 1 로 셉니다 — 내용 줄(빈 줄 포함)은 글자가 작아서 0.83
  const rowsOf = (l) => l.head
    ? Math.max(1, Math.ceil(textEm(l.text) / (AD_LINE_EM + 0.5)))
    : Math.max(1, Math.ceil(textEm(l.text) / (AD_LINE_EM + 5))) * AD_BODY;
  const slides = [];
  let page = null, used = 0;
  const newPage = () => { page = []; used = 0; slides.push(page); };
  for (const it of items) {
    const need = it.lines.reduce((a, l) => a + rowsOf(l), 0);
    if (!page || it.breakBefore || (used && used + AD_BODY + need > AD_MAX_LINES + 0.01)) newPage();
    else if (used) { page.push({ head: false, text: "" }); used += AD_BODY; }
    for (const l of it.lines) {
      // 항목 하나가 한 장보다 길면 줄 단위로 다음 장에 이어 씁니다
      if (used && used + rowsOf(l) > AD_MAX_LINES + 0.01) newPage();
      page.push(l); used += rowsOf(l);
    }
  }
  return slides;
}

// ── 문단(<a:p>) 다루기 ────────────────────────────────────

/** xml 안의 첫 <tag …>…</tag> (또는 <tag …/>) 를 통째로 돌려줍니다. 없으면 "". */
function elem(xml, tag) {
  const m = new RegExp(`<${tag}(?=[\\s/>])[^>]*>`).exec(xml);
  if (!m) return "";
  if (m[0].endsWith("/>")) return m[0];
  const end = xml.indexOf(`</${tag}>`, m.index);
  return end < 0 ? "" : xml.slice(m.index, end + tag.length + 3);
}
const retag = (xml, from, to) => xml
  ? xml.replace(new RegExp(`^<${from}`), `<${to}`).replace(new RegExp(`</${from}>$`), `</${to}>`) : "";

const paras = (xml) => xml.match(/<a:p>[\s\S]*?<\/a:p>|<a:p\/>/g) || [];
const paraText = (p) => xmlUnesc((p.match(/<a:t>[^<]*<\/a:t>/g) || []).map((t) => t.slice(5, -6)).join(""));

/** 문단 하나에서 «모양» 만 떼어 냅니다 (문단 속성 + 첫 글자 조각의 글자 속성). */
function styleOf(p) {
  const run = (/<a:r>[\s\S]*?<\/a:r>/.exec(p) || [""])[0];
  const end = elem(p, "a:endParaRPr");
  const rPr = elem(run, "a:rPr") || retag(end, "a:endParaRPr", "a:rPr") || '<a:rPr lang="ko-KR" altLang="en-US"/>';
  return { pPr: elem(p, "a:pPr"), rPr, end: end || retag(rPr, "a:rPr", "a:endParaRPr") };
}
const makePara = (st, text) => text
  ? `<a:p>${st.pPr}<a:r>${st.rPr}<a:t>${xmlEsc(text)}</a:t></a:r></a:p>`
  : `<a:p>${st.pPr}${st.end}</a:p>`;

/** 장에서 글이 들어 있는 첫 글상자의 문단들을 찾습니다. */
function textBody(xml) {
  const re = /<p:txBody>[\s\S]*?<\/p:txBody>/g;
  let m;
  while ((m = re.exec(xml))) {
    if (!m[0].includes("<a:t>")) continue;
    const body = m[0];
    const first = body.search(/<a:p>|<a:p\/>/);
    const lastEnd = Math.max(body.lastIndexOf("</a:p>") + 6, body.lastIndexOf("<a:p/>") + 6);
    return { start: m.index + first, end: m.index + lastEnd, paras: paras(body) };
  }
  return null;
}
const withParas = (xml, tb, list) => xml.slice(0, tb.start) + list.join("") + xml.slice(tb.end);
const hasText = (xml) => /<a:t>[^<]*\S[^<]*<\/a:t>/.test(xml);

// ── 묶음(.pptx) 열고 고치기 ───────────────────────────────

class Deck {
  static async open(JSZip, data) {
    const d = new Deck();
    d.zip = await JSZip.loadAsync(data);
    d.cache = new Map();
    d.pres = await d.read("ppt/presentation.xml");
    d.rels = await d.read("ppt/_rels/presentation.xml.rels");
    d.types = await d.read("[Content_Types].xml");
    if (!d.pres || !d.rels) throw new Error("파워포인트(.pptx) 파일이 아닙니다.");

    const target = new Map();
    for (const r of d.rels.match(/<Relationship\b[^>]*\/>/g) || []) target.set(attr(r, "Id"), attr(r, "Target"));
    const lst = /<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/.exec(d.pres);
    d.slides = (lst ? lst[1].match(/<p:sldId\b[^>]*\/>/g) || [] : []).map((tag) => {
      const rid = attr(tag, "r:id");
      return { id: attr(tag, "id"), rid, tag, path: "ppt/" + String(target.get(rid) || "").replace(/^\//, "").replace(/^ppt\//, "") };
    });
    d.sections = [];
    const sec = /<p14:section\b([^>]*?)(?:\/>|>([\s\S]*?)<\/p14:section>)/g;
    let m;
    while ((m = sec.exec(d.pres))) {
      d.sections.push({
        attrs: m[1], name: xmlUnesc(attr(m[1], "name") || ""),
        ids: ((m[2] || "").match(/<p14:sldId\b[^>]*\/>/g) || []).map((t) => attr(t, "id")),
      });
    }
    d.nextNum = 1 + Math.max(0, ...Object.keys(d.zip.files)
      .map((f) => +(/^ppt\/slides\/slide(\d+)\.xml$/.exec(f) || [])[1] || 0));
    d.nextRid = 1 + Math.max(0, ...[...target.keys()].map((k) => +(/^rId(\d+)$/.exec(k) || [])[1] || 0));
    d.nextId = 1 + Math.max(255, ...d.slides.map((s) => +s.id || 0));
    return d;
  }

  async read(path) {
    if (!this.cache.has(path)) {
      const f = this.zip.file(path);
      this.cache.set(path, f ? await f.async("string") : "");
    }
    return this.cache.get(path);
  }
  write(path, text) { this.cache.set(path, text); this.zip.file(path, text); }
  drop(path) {
    this.cache.delete(path);
    this.zip.remove(path);
    this.types = this.types.replace(new RegExp(`<Override\\b[^>]*PartName="/${path.replace(/[.[\]]/g, "\\$&")}"[^>]*/>`), "");
  }

  section(...names) {
    const want = names.map(norm);
    return this.sections.find((s) => want.includes(norm(s.name)))
      || this.sections.find((s) => want.some((w) => norm(s.name).startsWith(w)));
  }
  slidesOf(section) { return section.ids.map((id) => this.slides.find((s) => s.id === id)).filter(Boolean); }
  relsPath(path) { return path.replace(/([^/]+)$/, "_rels/$1.rels"); }

  /** 장 하나를 (딸린 발표자 노트까지) 지웁니다. */
  async remove(slide) {
    const relsPath = this.relsPath(slide.path);
    const rels = await this.read(relsPath);
    for (const r of rels.match(/<Relationship\b[^>]*\/>/g) || []) {
      if (!/\/notesSlide"/.test(r)) continue;
      const notes = "ppt/" + attr(r, "Target").replace(/^\.\.\//, "");
      this.drop(this.relsPath(notes));
      this.drop(notes);
    }
    this.drop(relsPath);
    this.drop(slide.path);
    this.rels = this.rels.replace(new RegExp(`<Relationship\\b[^>]*Id="${slide.rid}"[^>]*/>`), "");
    this.slides = this.slides.filter((s) => s !== slide);
    for (const sec of this.sections) sec.ids = sec.ids.filter((id) => id !== slide.id);
  }

  /** 본보기 장(proto)을 베껴 새 장을 만들고, anchor 장 «앞» 에 끼워 넣습니다. */
  async insertBefore(anchor, section, proto, xml) {
    const slide = await this.make(proto, xml);
    this.slides.splice(this.slides.indexOf(anchor), 0, slide);
    section.ids.splice(section.ids.indexOf(anchor.id), 0, slide.id);
    return slide;
  }

  /** 새 장을 만들어 anchor 장 «뒤» 에 넣고, section 의 맨 끝 장으로 올립니다. */
  async insertAfter(anchor, section, proto, xml) {
    const slide = await this.make(proto, xml);
    this.slides.splice(this.slides.indexOf(anchor) + 1, 0, slide);
    section.ids.push(slide.id);
    return slide;
  }

  /** prev 구역 바로 뒤에 빈 구역을 하나 만듭니다. */
  addSectionAfter(prev, name) {
    const hex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("").toUpperCase();
    const guid = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
    const section = { attrs: ` name="${xmlEsc(name).replace(/"/g, "&quot;")}" id="{${guid}}"`, name, ids: [] };
    this.sections.splice(this.sections.indexOf(prev) + 1, 0, section);
    return section;
  }

  /** 본보기 장(proto)을 베낀 새 장 파일을 만듭니다 (아직 순서에는 넣지 않습니다). */
  async make(proto, xml) {
    const n = this.nextNum++, rid = `rId${this.nextRid++}`, id = String(this.nextId++);
    const path = `ppt/slides/slide${n}.xml`;
    const stamp = String(Math.floor(Math.random() * 4294967295));
    this.write(path, xml.replace(/(<p14:creationId\b[^>]*\sval=")\d+(")/, `$1${stamp}$2`));
    // 발표자 노트는 한 장에만 딸릴 수 있어서 새 장에는 잇지 않습니다
    const rels = (await this.read(this.relsPath(proto.path))).replace(/<Relationship\b[^>]*\/notesSlide"[^>]*\/>/g, "");
    this.write(this.relsPath(path), rels);
    this.types = this.types.replace("</Types>", `<Override PartName="/${path}" ContentType="${CT_SLIDE}"/></Types>`);
    this.rels = this.rels.replace("</Relationships>",
      `<Relationship Id="${rid}" Type="${REL_SLIDE}" Target="slides/slide${n}.xml"/></Relationships>`);
    return { id, rid, path, tag: `<p:sldId id="${id}" r:id="${rid}"/>` };
  }

  /** 구역 안의 old 장들을 새 장들로 바꿉니다. (본보기는 old 의 첫 장) */
  async replaceRun(section, old, xmls) {
    const proto = old[0];
    for (const xml of xmls) await this.insertBefore(proto, section, proto, xml);
    for (const s of old) await this.remove(s);
  }

  async save(type) {
    this.pres = this.pres
      .replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/, `<p:sldIdLst>${this.slides.map((s) => s.tag).join("")}</p:sldIdLst>`)
      .replace(/<p14:sectionLst\b([^>]*)>[\s\S]*?<\/p14:sectionLst>/, (_, a) =>
        `<p14:sectionLst${a}>${this.sections.map((s) => `<p14:section${s.attrs}>`
          + (s.ids.length ? `<p14:sldIdLst>${s.ids.map((id) => `<p14:sldId id="${id}"/>`).join("")}</p14:sldIdLst>` : "<p14:sldIdLst/>")
          + "</p14:section>").join("")}</p14:sectionLst>`);
    this.zip.file("ppt/presentation.xml", this.pres);
    this.zip.file("ppt/_rels/presentation.xml.rels", this.rels);
    this.zip.file("[Content_Types].xml", this.types);
    // 장 수·제목 목록(파일 속성)은 옛 값이 남지 않게 맞춰 둡니다
    const app = await this.read("docProps/app.xml");
    if (app) {
      this.zip.file("docProps/app.xml", app
        .replace(/<Slides>\d+<\/Slides>/, `<Slides>${this.slides.length}</Slides>`)
        .replace(/<Notes>\d+<\/Notes>/, "")
        .replace(/<HeadingPairs>[\s\S]*?<\/HeadingPairs>/, "")
        .replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/, ""));
    }
    return this.zip.generateAsync({ type, mimeType: PPTX_MIME, compression: "DEFLATE" });
  }
}

// ── 구역별로 채우기 ───────────────────────────────────────

async function textSlides(deck, section) {
  const out = [];
  for (const s of deck.slidesOf(section)) {
    const xml = await deck.read(s.path);
    if (hasText(xml)) out.push({ slide: s, xml });
  }
  return out;
}

/** 글도 그림도 영상도 없는 장인가 (구역 끝의 까만 장) */
const isBlank = (xml) => !hasText(xml) && !/<p:pic\b|<p:graphicFrame\b|<p:oleObj\b|<a:videoFile\b|<p14:media\b/.test(xml);
/** 모든 구역의 맨 끝이 빈 장이 되게 합니다. 본보기는 다른 구역 끝에 있는 빈 장. */
async function endWithBlank(deck) {
  let proto = null, protoXml = "";
  for (const sec of deck.sections) {
    const last = deck.slidesOf(sec).at(-1);
    const xml = last && await deck.read(last.path);
    if (xml && isBlank(xml)) { proto = last; protoXml = xml; break; }
  }
  if (!proto) return;                          // 빈 장이 하나도 없는 틀이면 그대로 둡니다
  for (const sec of deck.sections) {
    const last = deck.slidesOf(sec).at(-1);
    if (!last || isBlank(await deck.read(last.path))) continue;
    await deck.insertAfter(last, sec, proto, protoXml);
  }
}

/** 첫 글 있는 장 ~ 마지막 글 있는 장 (사이에 낀 빈 장 포함) */
function spanOf(deck, section, picked) {
  const all = deck.slidesOf(section);
  const a = all.indexOf(picked[0].slide), b = all.indexOf(picked[picked.length - 1].slide);
  return all.slice(a, b + 1);
}

/** 구역의 첫 가사 장을 본보기로, 가사 장들의 XML 을 만듭니다. */
async function lyricSlides(deck, section, slides) {
  const texts = await textSlides(deck, section);
  if (!texts.length) throw new Error("본보기로 삼을 가사 장이 없습니다.");
  const proto = texts[0];
  const tb = textBody(proto.xml);
  const st = styleOf(tb.paras.find((p) => p.includes("<a:r>")));
  return { texts, proto, xmls: slides.map((lines) => withParas(proto.xml, tb, lines.map((l) => makePara(st, l)))) };
}

async function fillLyrics(deck, section, slides) {
  const { texts, xmls } = await lyricSlides(deck, section, slides);
  await deck.replaceRun(section, spanOf(deck, section, texts), xmls);
}

/**
 * 찬양이 틀보다 많을 때: 앞 찬양 구역(prev) 바로 뒤에 새 구역을 만들고,
 * 앞 구역과 같은 모양의 가사 장 + 끝의 빈 장(곡 사이에 쉬는 검은 화면)을 넣습니다.
 */
async function addSongSection(deck, prev, name, slides) {
  const { texts, proto, xmls } = await lyricSlides(deck, prev, slides);
  const all = deck.slidesOf(prev);
  const tail = all.slice(all.indexOf(texts[texts.length - 1].slide) + 1);     // 가사 뒤의 빈 장들
  const section = deck.addSectionAfter(prev, name);
  let after = all[all.length - 1];
  for (const xml of xmls) after = await deck.insertAfter(after, section, proto.slide, xml);
  for (const b of tail) after = await deck.insertAfter(after, section, b, await deck.read(b.path));
  return section;
}

async function fillAds(deck, section, slides) {
  const texts = (await textSlides(deck, section)).filter((t) => t.xml.includes("◆"));
  if (!texts.length) throw new Error("«◆» 로 시작하는 광고 장이 없어 본보기를 찾지 못했습니다.");
  const proto = texts[0];
  const tb = textBody(proto.xml);
  const withRun = tb.paras.filter((p) => p.includes("<a:r>"));
  const head = styleOf(withRun.find((p) => paraText(p).includes("◆")) || withRun[0]);
  const body = styleOf(withRun.find((p) => !paraText(p).includes("◆") && paraText(p).trim()) || withRun[0]);
  //  내용(흰 글씨)은 제목(◆ 줄)보다 한 단계 작게 — 제목 크기의 83% (36 → 30)
  const headSz = +(/\bsz="(\d+)"/.exec(head.rPr) || [])[1];
  if (headSz) {
    const small = Math.round(headSz * 0.83 / 100) * 100;
    const shrink = (x) => x.replace(/\bsz="(\d+)"/, (m, n) => (+n > small ? `sz="${small}"` : m));
    body.rPr = shrink(body.rPr); body.end = shrink(body.end);
  }
  const xmls = slides.map((lines) =>
    withParas(proto.xml, tb, lines.map((l) => makePara(l.head ? head : body, l.text))));
  await deck.replaceRun(section, spanOf(deck, section, texts), xmls);
}

/** 장 하나에서 n 번째 문단의 글자만 바꿉니다. */
function setLine(xml, n, text) {
  const tb = textBody(xml);
  if (!tb || !tb.paras[n]) return null;
  const list = tb.paras.slice();
  list[n] = makePara(styleOf(list[n]), text);
  return withParas(xml, tb, list);
}

async function fillPrayer(deck, section, who) {
  const texts = await textSlides(deck, section);
  const two = texts.filter((t) => (textBody(t.xml)?.paras.length || 0) >= 2);
  // 이름이 적혀 있던 장을 먼저, 없으면 «예배를 위한 기도» 라고 적힌 첫 장
  const pick = two.find((t) => paraText(textBody(t.xml).paras[1]).trim())
    || two.find((t) => norm(paraText(textBody(t.xml).paras[0])) === norm(section.name)) || two[0];
  if (!pick) throw new Error("이름을 적을 둘째 줄이 있는 장을 찾지 못했습니다.");
  deck.write(pick.slide.path, setLine(pick.xml, 1, who));
}

async function fillSermon(deck, section, { title, passage }) {
  const texts = await textSlides(deck, section);
  if (!texts.length) throw new Error("제목이 적힌 장을 찾지 못했습니다.");
  let xml = texts[0].xml;
  if (title) xml = setLine(xml, 0, title) || xml;
  if (passage) xml = setLine(xml, 1, passage) || xml;
  deck.write(texts[0].slide.path, xml);
}

/**
 * 틀 파일에 이번 주 내용을 채워 새 .pptx 를 만듭니다.
 * 비워 둔 칸은 틀 파일에 있던 내용이 그대로 남습니다.
 * @param JSZip   JSZip 생성자
 * @param data    틀 파일 (ArrayBuffer · Blob · Buffer)
 * @param input   { songs:[가사,가사,가사], closing, perSlide, prayer:{name,role}, ads, sermon:{title,passage},
 *                  omit:[구역 이름…] — 이 구역들은 통째로 빼고 만듭니다,
 *                  order:[구역 이름…] — 이 순서로 구역을 늘어놓습니다 }
 * @returns {{ file, done: [{name, slides}], skipped: [{name, why}], omitted: [구역 이름] }}
 */
export async function buildSubtitle(JSZip, data, input, { type = "blob" } = {}) {
  const deck = await Deck.open(JSZip, data);
  if (!deck.sections.length) throw new Error("이 파일에는 구역이 없습니다. 파워포인트에서 «구역 추가» 로 나눠 둔 파일이어야 합니다.");

  const omit = new Set((input.omit || []).map(norm));
  const done = [], skipped = [];
  const run = async (label, names, hasInput, fn) => {
    if (!hasInput) return;
    const section = deck.section(...names);
    if (!section) { skipped.push({ name: label, why: `«${names[0]}» 구역이 틀 파일에 없습니다.` }); return; }
    if (omit.has(norm(section.name))) return;              // 뺄 구역은 채우지 않습니다
    try {
      const n = await fn(section);
      done.push({ name: label, slides: n });
    } catch (err) {
      skipped.push({ name: label, why: err.message });
    }
  };

  const per = input.perSlide || 2;
  const lyric = (label, names, text) => {
    const slides = splitLyrics(text, per);
    return run(label, names, slides.length > 0, async (sec) => { await fillLyrics(deck, sec, slides); return slides.length; });
  };
  // 찬양은 몇 곡이든 받습니다. 틀에 «찬양 N» 구역이 없으면 앞 찬양 구역 뒤에 새로 만듭니다.
  const list = input.songs || [];
  let lastSong = null;
  for (let i = 0; i < Math.max(3, list.length); i++) {
    const n = i + 1, label = `찬양 ${n}`;
    const section = deck.sections.find((x) => norm(x.name) === `찬양${n}`);
    if (section) { lastSong = section; if (!omit.has(norm(section.name))) await lyric(label, [`찬양${n}`], list[i]); continue; }
    const slides = splitLyrics(list[i], per);
    if (!slides.length) continue;
    if (!lastSong) { skipped.push({ name: label, why: `«찬양${n}» 구역이 틀 파일에 없습니다.` }); continue; }
    try {
      lastSong = await addSongSection(deck, lastSong, lastSong.name.replace(/\d+(?!.*\d)/, String(n)), slides);
      done.push({ name: `${label} (구역을 새로 만들었습니다)`, slides: slides.length });
    } catch (err) {
      skipped.push({ name: label, why: err.message });
    }
  }

  const who = [input.prayer?.name, input.prayer?.role].map((v) => String(v || "").trim()).filter(Boolean).join(" ");
  await run("예배를 위한 기도", ["예배를위한기도"], !!String(input.prayer?.name || "").trim(),
    async (sec) => { await fillPrayer(deck, sec, who); return 1; });

  const ads = splitAds(input.ads);
  await run("광고", ["광고"], ads.length > 0, async (sec) => { await fillAds(deck, sec, ads); return ads.length; });

  const sermon = { title: String(input.sermon?.title || "").trim(), passage: String(input.sermon?.passage || "").trim() };
  await run("설교", ["설교/성경봉독", "설교"], !!(sermon.title || sermon.passage),
    async (sec) => { await fillSermon(deck, sec, sermon); return 1; });

  await lyric("결단 찬양", ["결단찬양"], input.closing);

  //  구역마다 맨 끝에는 아무것도 없는 (까만) 장 — 없으면 하나 붙입니다
  await endWithBlank(deck);

  //  체크를 끈 구역은 장까지 통째로 뺍니다
  const omitted = [];
  for (const sec of [...deck.sections]) {
    if (!omit.has(norm(sec.name))) continue;
    for (const s of deck.slidesOf(sec)) await deck.remove(s);
    deck.sections.splice(deck.sections.indexOf(sec), 1);
    omitted.push(sec.name);
  }
  if (!deck.slides.length) throw new Error("모든 구역을 빼면 남는 장이 없습니다. 구역을 하나 이상 남겨 주세요.");

  //  구역 순서 바꾸기 — 구역 목록과 장 순서를 함께 맞춥니다 (둘이 어긋나면 파워포인트가 파일을 고치려 듭니다)
  if (input.order?.length) {
    const arranged = arrange(deck.sections, input.order, (s) => s.name);
    const inSection = new Set(arranged.flatMap((s) => s.ids));
    deck.slides = [...deck.slides.filter((s) => !inSection.has(s.id)), ...arranged.flatMap((s) => deck.slidesOf(s))];
    deck.sections = arranged;
  }

  //  구역 이름을 곡 제목으로 — «찬양 1» → «나는 보기 원하네» (순서 맞추기 · 빼기는 원래 이름으로 끝낸 뒤에)
  const rename = input.sectionNames || {};
  for (const sec of deck.sections) {
    const t = String(rename[norm(sec.name)] || "").trim();
    if (!t) continue;
    sec.name = t;
    const v = xmlEsc(t).replace(/"/g, "&quot;");
    sec.attrs = /\bname="[^"]*"/.test(sec.attrs) ? sec.attrs.replace(/\bname="[^"]*"/, () => `name="${v}"`) : ` name="${v}"` + sec.attrs;
  }

  return { file: await deck.save(type), done, skipped, omitted, total: deck.slides.length };
}

/**
 * items 를 order(이름 목록) 순서로 늘어놓습니다.
 * order 에 없는 것(예: 새로 만든 «찬양 4»)은 바로 앞 구역에 붙어 함께 움직이고, 맨 앞에 있던 것은 맨 앞에 남습니다.
 */
export function arrange(items, order, nameOf = (x) => x) {
  const rank = new Map((order || []).map((n, i) => [norm(n), i]));
  let cur = { r: -1, items: [] };
  const groups = [cur];
  for (const it of items) {
    const r = rank.get(norm(nameOf(it)));
    if (r == null) cur.items.push(it);
    else groups.push(cur = { r, items: [it] });
  }
  return groups.sort((a, b) => a.r - b.r).flatMap((g) => g.items);
}

/** 틀 파일에 어떤 구역이 있는지 — [{ name, slides }] (파일 순서대로) */
export async function listSections(JSZip, data) {
  const deck = await Deck.open(JSZip, data);
  return deck.sections.map((s) => ({ name: s.name, slides: deck.slidesOf(s).length }));
}

// 틀 파일을 다듬는 도구에서 쓰려고 열어 둡니다
export { Deck as _Deck, paraText as _paraText, textBody as _textBody };
