import { LEAD, SMALL } from "./stories.js";
import { picture } from "./picture.js";

// Points, which are also the sheet's pixels before it is scaled.
const W = 794, H = 1106, EDGE = 28, GAP = 14, LINE = 14, LIVE = W - EDGE * 2;
const LEAST_WORDS = 90; // fewer than this on the front and the lead hardly starts
const TOTAL = LEAD.text.join(" ").split(" ").length;
const host = () => document.getElementById("front");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`);

function make(parent, tag, { cls, id, text, at } = {}) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (id) node.id = id;
  if (text) node.textContent = text;
  if (at) for (const [k, v] of Object.entries(at)) node.style[k] = `${v}px`;
  return parent.appendChild(node);
}

// Shares the columns between the stories in a row, the first ones widest.
const shares = (n, cols) => Array.from({ length: n }, (_, i) => Math.floor(cols / n) + (i < cols % n ? 1 : 0));

function smallRow(parent, stories, cols, colW) {
  const spans = shares(stories.length, cols);
  let c = 0;
  const cells = stories.map((story, i) => {
    const span = spans[i];
    const box = make(parent, "section", { cls: `small${span > 1 ? " wide" : ""}`, id: `story-${story.id}`,
      at: { left: EDGE + c * (colW + GAP), width: span * colW + (span - 1) * GAP } });
    c += span;
    make(box, "h3", { text: story.head });
    const text = make(box, "p", { cls: "text" });
    text.style.columnCount = span;
    const sentences = story.text.match(/[^.]+\.(?:”[^.]*?said\.)?\s*/g).map((s) => s);
    const least = span === 1 ? 48 : span === 2 ? 80 : 110;
    let used = 0;
    const set = (k) => (text.textContent = sentences.slice(0, k).join("").trim());
    while (used < sentences.length && set(used).split(" ").length < least) used++;
    set(used);
    return { box, sentences, set, used };
  });
  const height = Math.max(...cells.map(({ box }) => box.offsetHeight));
  for (const cell of cells) {
    while (cell.used < cell.sentences.length) {
      cell.set(cell.used + 1);
      if (cell.box.offsetHeight > height) { cell.set(cell.used); break; }
      cell.used++;
    }
  }
  return { height, boxes: cells.map(({ box }) => box) };
}

// Where the lead's lines break at a column width, measured once for each width. Every
// column is then a count of lines, so trying a layout needs no further measuring.
const broken = new Map();
function leadLines(sheet, colW) {
  if (broken.has(colW)) return broken.get(colW);
  const col = make(sheet, "div", { cls: "col", at: { left: 0, top: 0, width: colW } });
  const lines = [], range = document.createRange();
  LEAD.text.forEach((text, para) => {
    const node = make(col, "p", { text, cls: para ? "start" : "" }).firstChild;
    let from = 0, top = null, at = 0;
    const words = text.split(" ");
    words.forEach((word, i) => {
      range.setStart(node, at); range.setEnd(node, at + word.length);
      const y = range.getBoundingClientRect().top;
      if (top !== null && y - top > 2) { lines.push({ para, from, to: i }); from = i; }
      top = y; at += word.length + 1;
    });
    lines.push({ para, from, to: words.length });
  });
  col.remove();
  broken.set(colW, lines);
  return lines;
}

// Shares the lead's lines between the columns.
function plan(lines, boxes) {
  const rooms = boxes.map((box, i) => Math.floor(box.height / LINE) - (i ? 0 : 1));
  const all = rooms.reduce((a, b) => a + b, 0);
  if (lines.length > all) rooms[rooms.length - 1]--; // for "Continued on page 3"
  let next = 0;
  const parts = rooms.map((n) => lines.slice(next, (next += n)));
  const set = parts.flat().reduce((sum, line) => sum + line.to - line.from, 0);
  return { parts, set, spare: Math.max(0, all - lines.length) * LINE };
}

function pour(parent, boxes, { parts, set }) {
  boxes.forEach((box, i) => {
    const col = make(parent, "div", { cls: "col", id: `lead-column-${i + 1}`, at: { left: box.left, top: box.top, width: box.width } });
    if (!i) make(col, "p", { cls: "by", text: LEAD.by });
    for (const [para, text] of LEAD.text.entries()) {
      const own = parts[i].filter((line) => line.para === para);
      if (!own.length) continue;
      make(col, "p", { cls: para && !own[0].from ? "start" : "", text: text.split(" ").slice(own[0].from, own.at(-1).to).join(" ") });
    }
    if (i === boxes.length - 1 && set < TOTAL) make(col, "p", { cls: "turn", text: "Continued on page 3" });
  });
}

function lay(sheet, { size, cols, place, count, trial }) {
  sheet.replaceChildren();
  const colW = (LIVE - GAP * (cols - 1)) / cols;
  const mast = make(sheet, "header", { cls: "mast", id: "masthead" });
  make(mast, "p", { cls: "plate", text: "The Pennick Bay Courier" });
  const line = make(mast, "p", { cls: "dateline" });
  for (const t of ["Free, every week", "Week of 4 January 2027", "Every home in the bay"]) make(line, "span", { text: t });
  const foot = make(sheet, "footer", { cls: "foot", id: "inside" });
  for (const t of ["Inside", "Ferry, page 3", "Letters, page 6", "What’s on, page 9", "Sport, back page"]) make(foot, "span", { text: t });
  const top = mast.offsetTop + mast.offsetHeight + 12;
  let bottom = foot.offsetTop - 12;

  const perRow = Math.ceil(count / Math.ceil(count / cols));
  const rows = [];
  for (let i = 0; i < count; i += perRow) rows.push(smallRow(sheet, SMALL.slice(i, i + perRow), cols, colW));
  for (const row of rows.reverse()) {
    bottom -= row.height;
    for (const box of row.boxes) box.style.top = `${bottom}px`;
    bottom -= 14;
  }

  const head = make(sheet, "h2", { cls: "head", id: "main-headline", text: LEAD.head, at: { left: EDGE, width: LIVE, fontSize: size } });
  const deck = make(sheet, "p", { cls: "deck", id: "main-deck", text: LEAD.deck, at: { left: EDGE, width: LIVE } });
  const headed = head.offsetHeight + 8 + deck.offsetHeight + 12;
  const wide = place === "above" || place === "below";
  const span = wide ? cols : place === "middle" ? { 3: 1, 4: 2, 5: 3, 6: 4 }[cols] : Math.ceil(cols / 2);
  const first = wide || place === "left" ? 0 : place === "right" ? cols - span : (cols - span) / 2;
  const picW = span * colW + (span - 1) * GAP;
  // Heights are whole lines, so the columns share one baseline.
  const zone = Math.floor((bottom - top - headed) / LINE) * LINE;
  const tall = (ratio) => Math.round((picW * ratio) / LINE) * LINE;
  const pic = span === 1 ? [0.8, 1.2, 1.6] : wide ? [0.34, 0.42, 0.62] : [0.56, 0.72, 1.4];
  const least = tall(pic[0]), usual = tall(pic[1]), most = Math.min(tall(pic[2]), zone - LINE * 6);

  if (zone < least + LINE * 4) return { set: 0, spare: 0, ok: false };
  const lines = leadLines(sheet, colW);
  const columns = (picH) => {
    const taken = picH + LINE * 2; // the caption's line and one of space
    const textTop = top + headed + (place === "above" ? taken : 0);
    const boxes = [];
    for (let c = 0; c < cols; c++) {
      const under = !wide && c >= first && c < first + span;
      const height = zone - (wide || under ? taken : 0);
      if (height < LINE * 3) continue;
      boxes.push({ c, left: EDGE + c * (colW + GAP), top: textTop + (place === "below" || under ? taken : 0), width: colW, height });
    }
    return { boxes, textTop, taken, picH, ...(boxes.length ? plan(lines, boxes) : { set: 0, spare: 0, parts: [] }) };
  };
  let best = columns(Math.max(least, Math.min(usual, most)));
  if (best.set < LEAST_WORDS) best = columns(least);
  // With the whole lead in and room to spare, the picture takes the rest.
  while (best.set === TOTAL && best.spare > LINE * cols && best.picH + LINE <= most) best = columns(best.picH + LINE);
  const ok = best.set >= LEAST_WORDS;
  if (trial) return { ok };

  head.style.top = `${best.textTop - headed}px`;
  deck.style.top = `${best.textTop - headed + head.offsetHeight + 8}px`;
  const { picH } = best;
  const figure = make(sheet, "figure", { id: "main-picture", at: { left: EDGE + first * (colW + GAP), top: place === "above" ? top : best.textTop, width: picW } });
  // Shows all of the boat: wider crops take in more harbour, taller ones more sky and sea.
  const shape = picW / picH, vw = Math.min(1200, Math.max(640, 520 * shape)), vh = vw / shape;
  figure.innerHTML = `<svg role="img" aria-label="Drawing of a small ferry in a harbour at first light" viewBox="${Math.max(0, 604 - vw / 2)} ${455 - vh / 2} ${vw} ${vh}" style="block-size:${picH}px">${picture}</svg>`;
  make(figure, "figcaption", { text: LEAD.caption });
  for (const box of best.boxes) if (box.c) make(sheet, "div", { cls: "rule", at: { left: box.left - GAP / 2, top: box.top, height: box.height } });
  pour(sheet, best.boxes, best);
  // What is still empty at the foot of the last columns holds a quotation.
  const free = best.boxes.map((box, i) => Math.floor(box.height / LINE) - (i ? 0 : 1) - best.parts[i].length);
  let from = free.length;
  while (from > 0 && free[from - 1] >= 6 && (from === free.length || best.boxes[from].top === best.boxes[from - 1].top)) from--;
  if (from < free.length) {
    const rows = Math.min(...free.slice(from)) - 1, a = best.boxes[from], z = best.boxes.at(-1);
    const width = z.left + z.width - a.left, height = rows * LINE - 4;
    sheet.querySelectorAll(".rule").forEach((rule) => { if (rule.offsetLeft > a.left && rule.offsetLeft < z.left) rule.style.height = `${a.height - height - LINE}px`; });
    const quote = make(sheet, "p", { cls: "pull", id: "pull-quote", text: LEAD.quote, at: { left: a.left, top: a.top + a.height - height, width, height } });
    let type = 40;
    do { quote.style.fontSize = `${type}px`; quote.style.lineHeight = 1.1; type--; } while (type > 10 && (quote.scrollHeight > height || quote.scrollWidth > quote.clientWidth + 1));
    best.spare = 0;
  }
  return { ...best, ok };
}

let shown = "";
function draw() {
  const sheet = document.getElementById("sheet");
  if (!sheet || !field("size")) return;
  const want = { size: +field("size"), cols: +field("columns"), place: field("picture"), count: +field("stories") };
  const key = JSON.stringify(want);
  if (key !== shown || !sheet.childElementCount) {
    shown = key;
    let room = SMALL.length;
    while (room > 0 && !lay(sheet, { ...want, count: room, trial: true }).ok) room--;
    const count = Math.min(want.count, room);
    const result = lay(sheet, { ...want, count });
    const held = SMALL.slice(count, want.count).map((s) => `“${s.head}”`);
    const stories = held.length
      ? `Only ${count} of ${want.count} small stories fit. Left out: ${held.join(", ")}.`
      : count === SMALL.length ? "All 6 small stories fit."
      : room === count ? `${count === 1 ? "The small story fits" : `All ${count} small stories fit`}, with no room for more.`
      : `${count === 1 ? "The small story fits" : `All ${count} small stories fit`}. There is room for ${room}.`;
    const lead = result.set === TOTAL ? `The whole main story fits (${TOTAL} words).`
      : `Main story: ${result.set} of ${TOTAL} words here, the rest on page 3.`;
    for (const id of ["fit", "fit-sent"]) document.getElementById(id).textContent = `${stories} ${lead}`;
    Object.assign(sheet.dataset, { room, spare: result.spare, words: result.set });
  }
  scale();
}

function scale() {
  const desk = document.getElementById("desk"), bed = document.getElementById("bed");
  const box = desk.getBoundingClientRect(), style = getComputedStyle(desk);
  const wide = desk.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const narrow = innerWidth < 704;
  const tall = narrow ? innerHeight * 0.48 : innerHeight - Math.max(0, box.top + scrollY) - 28 - (document.getElementById("fit").offsetHeight + 8);
  const s = field("zoom") === "close" ? Math.max(1, Math.min(1.35, wide / W)) : Math.min(wide / W, Math.max(300, tall) / H);
  bed.style.inlineSize = `${W * s}px`;
  bed.style.blockSize = `${H * s}px`;
  document.getElementById("sheet").style.transform = `scale(${s})`;
}

const settings = new MutationObserver(draw);
const sizes = new ResizeObserver(() => scale());
document.addEventListener("lf-page-interface", () => {
  settings.observe(host(), { attributes: true });
  sizes.observe(document.getElementById("desk"));
  draw();
});
addEventListener("resize", scale);
