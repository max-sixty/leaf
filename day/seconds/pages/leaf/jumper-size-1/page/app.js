// Row counter. The steps in the page are the pattern; this walks through them.
const $ = (id) => document.getElementById(id);
const KEY = "orla-jumper-counter";
const ORDER = ["back", "front", "sleeve1", "sleeve2"];
const NAMES = { back: "Back", front: "Front", sleeve1: "Sleeve 1", sleeve2: "Sleeve 2" };
let saved = { piece: "back", at: {} };
try { saved = { ...saved, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {} };

const listOf = (piece) => $(piece.startsWith("sleeve") ? "sleeve" : piece);
const small = (s) => s[0].toLowerCase() + s.slice(1);

// One entry per press: a cast on, a cast off, or a row.
function presses(piece) {
  const out = [];
  for (const li of listOf(piece).querySelectorAll(".steps > li")) {
    const d = li.dataset, sts = +d.sts;
    if ("once" in d) { out.push({ li, big: d.title.replace(/( all)? \d+$/, "$1"), num: d.title.match(/\d+/)[0], once: true }); continue; }
    const [from, to] = d.rows.split("-").map(Number);
    const incs = (d.inc ?? "").split(",").filter(Boolean).map(Number);
    for (let row = from; row <= to; row++) {
      const knit = row % 2 === 1;
      const p = { li, row, sts, left: to - row, side: d.side, big: knit ? "Knit" : "Purl" };
      if (d.do === "rib") p.big = "Rib";
      if (d.first && row === from) p.sub = d.first;
      if (d.do === "arm") {
        p.big = `Cast off 4, then ${knit ? "knit" : "purl"} to the end`;
        p.sts = sts - 4 * (row - from + 1); p.shaping = true;
        if (row < to) p.sub = "Same again on the next row.";
      }
      if (d.do === "split") {
        p.big = d.title; p.shaping = true;
        p.sub = "Next 16 on a holder, last 22 on a spare needle.";
      }
      if (d.do === "inc") {
        p.sts = sts + 2 * incs.filter((r) => r <= row).length;
        p.nextInc = incs.find((r) => r > row);
        if (incs.includes(row)) { p.big = "Knit, increase 1 at each end"; p.shaping = true; }
      }
      out.push(p);
    }
  }
  return out;
}

const span = (cls, text) => {
  const p = document.createElement("p"); p.className = cls; p.textContent = text; return p;
};
const rows = (n) => `${n} more row${n === 1 ? "" : "s"}`;

function whatNext(list, i) {
  const p = list[i];
  if (p.sub) return p.sub;
  if (p.nextInc) return `Next increase on row ${p.nextInc}.`;
  const after = list.slice(i + 1).find((q) => q.li !== p.li);
  if (!after) return "That’s the last of this piece.";
  const then = after.li.dataset.next ?? small(after.li.dataset.title);
  return p.left ? `${rows(p.left)} after this, then ${then}.` : `Next: ${then}.`;
}

function drawShape(piece, list, i) {
  const sleeve = piece.startsWith("sleeve");
  const H = sleeve ? 74 : 104, h = sleeve ? 26.4 : 37.1;
  const y = (r) => h - (r / H) * h;
  const path = sleeve
    ? `M5 ${h}V${y(12)}L0 ${y(67)}V0H27V${y(67)}L22 ${y(12)}V${h}Z`
    : piece === "front"
      ? `M0 ${h}V15H2V0H13V5H21V0H32V15H34V${h}Z`
      : `M0 ${h}V15H2V0H32V15H34V${h}Z`;
  const cur = list[i];
  // Rows finished, and for the front the two sides above the split.
  let body = 0, one = 0, two = 0;
  list.slice(0, i).forEach((p) => {
    if (!p.row) return;
    if (piece === "front" && p.row > 90) { if (p.side === "2") two = p.row; else one = p.row; }
    else body = p.row;
  });
  const fill = (x, w, r) => r ? `<rect x="${x}" width="${w}" y="${y(r)}" height="${h - y(r)}"/>` : "";
  const W = sleeve ? 27 : 34;
  const s = $("shape");
  s.setAttribute("viewBox", `-1 -1 ${W + 2} ${h + 2}`);
  s.innerHTML = `<clipPath id="shape-clip"><path d="${path}"/></clipPath>
    <g clip-path="url(#shape-clip)" fill="#fff" fill-opacity=".85">${fill(0, W, body)}${one ? `<rect x="17" width="17" y="${y(one)}" height="${y(90) - y(one)}"/>` : ""}${two ? `<rect x="0" width="17" y="${y(two)}" height="${y(90) - y(two)}"/>` : ""}</g>
    <path d="${path}" fill="none" stroke="#fff" stroke-width=".7" stroke-linejoin="round"/>`;
}

function draw() {
  const piece = saved.piece, list = presses(piece);
  const i = Math.min(saved.at[piece] ?? 0, list.length), p = list[i];
  const total = piece.startsWith("sleeve") ? 74 : 104;
  const where = $("where"), now = $("now");
  $("counter").classList.toggle("shaping", !!p?.shaping);
  $("undo").disabled = i === 0;
  $("jump-row").max = total;
  if (!p) {
    where.replaceChildren(span("lab", NAMES[piece]), span("num word", "Finished"));
    const next = ORDER.find((o) => (saved.at[o] ?? 0) < presses(o).length);
    now.replaceChildren(span("big", next ? `Next piece: ${NAMES[next].toLowerCase()}` : "All four pieces knitted"),
      span("next", next ? "" : "Check the neck and sleeve notes below before you sew up."));
    $("done").textContent = next ? `Go to ${NAMES[next].toLowerCase()}` : "All done";
    $("done").disabled = !next;
  } else {
    const side = p.side ? `Side ${p.side}, row` : "Row";
    where.replaceChildren(
      span("lab", p.row ? `${side} (of ${total})` : `${NAMES[piece]}, stitches`),
      span("num", p.row ?? p.num));
    const count = p.once ? "" : `${p.sts} sts${p.shaping ? " after this row" : ""}. `;
    now.replaceChildren(span("big", p.big), span("next", count + whatNext(list, i)));
    $("done").textContent = p.row ? "Row done" : "Done";
    $("done").disabled = false;
  }
  drawShape(piece, list, i);
  for (const li of document.querySelectorAll(".steps > li")) li.classList.remove("on", "past");
  const lis = [...listOf(piece).querySelectorAll(".steps > li")];
  const cur = p ? lis.indexOf(p.li) : lis.length;
  lis.forEach((li, n) => { li.classList.toggle("on", n === cur); li.classList.toggle("past", n < cur); });
  if (!$("screen").textContent) $("screen").textContent = lockText;
}
function go(i) { saved.at[saved.piece] = Math.max(0, i); save(); draw(); }
function pick(piece) { saved.piece = piece; save(); $(`pick-${piece}`).checked = true; draw(); }

// Keep the phone awake where the browser allows it.
let lock, lockText = "Phone going to sleep? Turn off its auto-lock.";
async function awake() {
  if (!navigator.wakeLock || (lock && !lock.released) || document.hidden) return;
  try {
    lock = await navigator.wakeLock.request("screen");
    lockText = "The screen stays on while this is open.";
  } catch { return; }
  $("screen").textContent = lockText;
}
document.addEventListener("visibilitychange", () => { if (lock) awake(); });

document.body.addEventListener("click", (e) => {
  const at = saved.at[saved.piece] ?? 0;
  if (e.target.closest("#done")) {
    awake();
    const list = presses(saved.piece);
    if (at >= list.length) {
      const next = ORDER.find((o) => (saved.at[o] ?? 0) < presses(o).length);
      if (next) pick(next);
    } else go(at + 1);
  } else if (e.target.closest("#undo")) go(at - 1);
  else if (e.target.closest(".here")) {
    const li = e.target.closest(".steps > li");
    go(presses(saved.piece).findIndex((p) => p.li === li));
    $("counter").scrollIntoView({ block: "start" });
  }
});
document.body.addEventListener("change", (e) => {
  if (e.target.name === "piece" && e.target.closest("#pieces")) pick(e.target.value);
});
document.body.addEventListener("submit", (e) => {
  if (e.target.id !== "jump") return;
  e.preventDefault();
  const want = +$("jump-row").value, list = presses(saved.piece);
  // On the front's second side, rows 91 to 104 mean that side.
  const side = list[saved.at[saved.piece] ?? 0]?.side;
  let i = side === "2" ? list.findIndex((p) => p.row === want && p.side === "2") : -1;
  if (i < 0) i = list.findIndex((p) => p.row === want);
  if (i < 0) return;
  $("jump-row").value = ""; $("jump-row").blur();
  go(i);
  $("counter").scrollIntoView({ block: "start" });
});
$(`pick-${saved.piece}`).checked = true;
draw();
document.addEventListener("lf-page-interface", draw);
