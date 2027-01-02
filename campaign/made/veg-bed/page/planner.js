import { Focus } from "/runtime/leaf.js";
import { CROPS } from "./crops.js";
import { defs } from "./plants.js";
import { W, H, CELL, fit, season } from "./fit.js";

const $ = (id) => document.getElementById(id);
const host = () => $("bed-plan");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const when = (b) => `${b % 2 ? "late" : "early"} ${MON[(b >> 1) % 12]}`;
const MAY = 9, AUG = 15, FIRST = 3;
const BED = W * H;
const SHIFT = { "early-april": -2, "late-april": -1, "early-may": 0, "late-may": 1 };
const field = (n) => host().getAttribute(`data-lf-playground-field-${n}`);
const label = (c) => (c.short || c.name);
const low = (s) => s[0].toLowerCase() + s.slice(1);
const list = (a) => a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`;
// A name agrees with its number: "1 courgette", "2 courgettes".
const count = (n, c) => {
  const name = low(label(c));
  if (/leaves$/.test(name) || name === "peas") return `${n} ${name.replace(/leaves$/, "leaf").replace("peas", "pea")} plant${n === 1 ? "" : "s"}`;
  return `${n} ${n === 1 ? name.replace(/ies$/, "y").replace(/(o|sh)es$/, "$1").replace(/([^s])s$/, "$1") : name}`;
};

function read() {
  const shift = SHIFT[field("last-frost")] ?? 0;
  const plan = CROPS.filter((c) => field(c.id) === "true").map((crop) => ({
    crop,
    n: Math.min(300, Math.max(0, Math.floor(+field(`${crop.id}-n`) || 0))),
    s: Math.min(150, Math.max(3, +field(`${crop.id}-s`) || crop.s)),
    t: season(crop, shift),
  })).filter((p) => p.n);
  return { shift, plan };
}

function plants(b, bin, when) {
  const { p } = b, { crop, t, s } = p;
  const grown = Math.min(1, (bin - t.in + 1) / (t.full - t.in + 1));
  const r = (crop.spread / 2) * (0.3 + 0.7 * grown);
  const ready = bin >= t.from && bin <= t.to ? "-ready" : "";
  const dx = (b.w * CELL) / b.cols, dy = (b.h * CELL) / b.rows;
  let out = "";
  for (let i = 0; i < b.k; i++) {
    const c = i % b.cols, q = Math.floor(i / b.cols);
    const x = b.x * CELL + (c + 0.5) * dx, y = b.y * CELL + (q + 0.5) * dy;
    out += `<use href="#${when}-art-${crop.glyph}${ready}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(i * 67) % 360}) scale(${(r / 50).toFixed(3)})"/>`;
  }
  return out;
}

function drawBed(id, bin, blocks) {
  const here = blocks.filter((b) => b.p.t.in <= bin && b.p.t.out >= bin);
  const biggest = new Map();
  for (const b of here) if (!biggest.has(b.p.crop.id) || biggest.get(b.p.crop.id).w * biggest.get(b.p.crop.id).h < b.w * b.h) biggest.set(b.p.crop.id, b);
  const order = [...here].sort((a, b) => a.p.crop.spread - b.p.crop.spread);
  const plots = new Map();
  order.forEach((b) => plots.set(b.p.crop.id, [...(plots.get(b.p.crop.id) || []), b]));
  const groups = [...plots].map(([k, bs]) => {
    const p = bs[0].p;
    return `<g id="${id}-${k}"><title>${count(bs.reduce((a, b) => a + b.k, 0), p.crop)}, ${p.s} cm apart. In ${when(p.t.in)}, out ${when(p.t.out)}.</title>` +
      bs.map((b) => `<rect class="plot" x="${b.x * CELL + 0.7}" y="${b.y * CELL + 0.7}" width="${b.w * CELL - 1.4}" height="${b.h * CELL - 1.4}" rx="3"/>` + plants(b, bin, id)).join("") + "</g>";
  }).join("");
  const placed = [];
  const names = [...biggest.values()].map((b) => {
    const text = label(b.p.crop), half = text.length * 2.75 + 2;
    const cx = (b.x + b.w / 2) * CELL, cy = (b.y + b.h / 2) * CELL;
    const turn = half * 2 > b.w * CELL + 6 && b.h > b.w;
    const x = turn ? cx : Math.max(half, Math.min(W - half, cx));
    const box = (y) => turn ? [x - 5.5, y - half, x + 5.5, y + half] : [x - half, y - 5.5, x + half, y + 5.5];
    const hits = (y) => { const q = box(y); return placed.some((o) => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]); };
    let y = turn ? Math.max(half, Math.min(H - half, cy)) : cy;
    for (const d of [0, 11, -11, 22, -22, 33, -33]) if (!hits(y + d) && y + d > 5 && y + d < H - 5) { y += d; break; }
    placed.push(box(y));
    return `<text ${turn ? `transform="translate(${x} ${y}) rotate(-90)"` : `x="${x}" y="${y}"`}>${text}</text>`;
  }).join("");
  $(`${id}-plants`).innerHTML = `<defs>${defs(id)}</defs>${groups}<g class="names">${names}</g>`;
  return here.reduce((a, b) => a + b.k * b.p.s * b.p.s, 0) / BED;
}

// Plants closer than usual share the same light and water, so each gives less.
const yieldEach = ({ crop, s }) => crop.one ? 1 : crop.y * Math.min(1, (s / crop.s) ** 2);
const num = (v, kg) => kg ? (v < 0.05 ? "<0.1" : v < 9.95 ? v.toFixed(1) : String(Math.round(v))) : v < 0.5 ? "<1" : String(Math.round(v));

function drawPicking(plan, left) {
  const now = (m, k) => `${m}-${k}`;
  const load = Array.from({ length: 12 }, (_, m) => Math.max(...[0, 1].map((h) => {
    const b = (m + FIRST) * 2 + h;
    return plan.reduce((a, p) => a + (p.t.in <= b && p.t.out >= b ? p.n * p.s * p.s : 0), 0) / BED;
  })));
  const rows = plan.filter((p) => p.n > left.get(p.crop.id)).sort((a, b) => a.t.from - b.t.from || a.t.to - b.t.to).map((p) => {
    const { crop, t } = p, total = (p.n - left.get(crop.id)) * yieldEach(p), bins = t.to - t.from + 1;
    const per = Array.from({ length: 12 }, (_, m) => [0, 1].reduce((a, h) => { const b = (m + FIRST) * 2 + h; return a + (b >= t.from && b <= t.to ? total / bins : 0); }, 0));
    // Whole heads and roots: share the rounding out so the months add up to what was planted.
    if (!crop.unit) { let run = 0, said = 0; per.forEach((v, m) => { if (!v) return; run += v; const r = Math.round(run + 1e-6) - said; said += r; per[m] = r || 0.3; }); }
    const top = Math.max(...per);
    const unit = crop.unit || crop.item || "";
    return `<tr id="pick-${crop.id}"><th scope="row">${crop.name}${unit ? ` <small>${unit}</small>` : ""}</th>${per.map((v) =>
      v ? `<td class="has" style="--k:${Math.round(18 + (v / top) * 42)}%">${num(v, crop.unit)}</td>` : "<td></td>").join("")}</tr>`;
  });
  $("picking-rows").innerHTML = rows.join("") || `<tr id="pick-none"><td colspan="13" class="none">Nothing planted yet.</td></tr>`;
  $("bed-use").innerHTML = `<th scope="row">Bed used</th>` + load.map((v) => `<td class="${v > 1.0001 ? "over" : ""}"><i style="--h:${Math.min(1, v) * 100}%"></i><span>${Math.round(v * 100)}</span></td>`).join("");
  return load;
}

const pct = (v) => Math.round(v * 100);
function draw() {
  if (!host() || field("tomato") === null) return;
  const { shift, plan } = read();
  const { blocks, left } = fit(plan, recent);
  const may = drawBed("may", MAY, blocks), aug = drawBed("aug", AUG, blocks);
  const load = drawPicking(plan, left);
  const peak = Math.max(...load), at = load.indexOf(peak);

  const waiting = (b) => plan.filter((p) => p.t.in > b && p.n > left.get(p.crop.id)).map((p) => `${low(label(p.crop))} (${when(p.t.in)})`);
  const gone = plan.filter((p) => p.t.out < AUG && p.n > left.get(p.crop.id)).map((p) => low(label(p.crop)));
  const sentence = (a, b) => (a.length ? `${b}: ${a.join(", ")}.` : "");
  $("may-says").textContent = [`${pct(may)}% taken.`, sentence(waiting(MAY), "Still to go in")].join(" ");
  $("aug-says").textContent = [`${pct(aug)}% taken.`, sentence(gone, "Been and gone"), sentence(waiting(AUG), "Still to go in")].join(" ");

  // What to take out so that the rest fits. A smaller plan is arranged afresh, so check it too.
  const cut = new Map(left);
  for (let i = 0; i < 12 && [...left.values()].some(Boolean); i++) {
    const again = fit(plan.map((p) => ({ ...p, n: p.n - cut.get(p.crop.id) })).filter((p) => p.n), recent).left;
    if (![...again.values()].some(Boolean)) break;
    again.forEach((n, id) => cut.set(id, cut.get(id) + n));
  }
  const out = plan.filter((p) => cut.get(p.crop.id));
  const extra = out.reduce((a, p) => a + cut.get(p.crop.id), 0);
  const v = $("verdict"), box = $("verdict-box");
  box.dataset.state = extra ? "over" : plan.length ? "fits" : "empty";
  v.textContent = extra ? `Too much: ${extra} ${extra === 1 ? "plant has" : "plants have"} nowhere to go`
    : plan.length ? "It all fits" : "The bed is empty";
  document.querySelectorAll("#beds .short").forEach((s) => { s.textContent = extra ? ` ${extra} won’t fit` : ""; });
  const tight = plan.filter((p) => p.s < p.crop.min);
  const words = [];
  if (!plan.length) words.push("Tick a crop to plant it.");
  else if (extra && peak <= 1) words.push("There is bare soil left, but not in gaps big enough.");
  else words.push(`Fullest in ${LONG[(at + FIRST) % 12]}, when the plan takes ${pct(peak)}% of the bed.`);
  if (tight.length) words.push(`${tight.map((p) => `${label(p.crop)} want ${p.crop.min} cm or more`).join("; ")}, so expect ${tight.every((p) => p.crop.one) ? "small ones" : "less from each"}.`);
  $("verdict-why").textContent = words.join(" ");
  const fixes = out.map((p) => `<button type="button" id="drop-${p.crop.id}" data-drop="${p.crop.id}" data-to="${p.n - cut.get(p.crop.id)}">Take out ${count(cut.get(p.crop.id), p.crop)}</button>`).join("");
  if ($("fixes").innerHTML !== fixes) $("fixes").innerHTML = fixes;

  CROPS.forEach((c) => {
    const p = plan.find((q) => q.crop === c), row = $(`row-${c.id}`);
    row.toggleAttribute("data-tight", !!p && p.s < c.min);
    row.toggleAttribute("data-out", !!p && left.get(c.id) > 0);
  });
  const sum = plan.map((p) => `${count(p.n, p.crop)} at ${p.s} cm${left.get(p.crop.id) ? ` (${left.get(p.crop.id)} don't fit)` : ""}`).join("; ");
  const o = document.querySelector("#bed-plan output[name=summary]");
  if (o.textContent !== sum) o.textContent = sum || "Nothing planted";

  $("workings-rows").innerHTML = CROPS.map((c) => {
    const t = season(c, shift);
    return `<tr><th scope="row">${c.name}</th><td>${when(t.in)}</td><td>${t.from === t.to ? when(t.from) : `${when(t.from)} to ${when(t.to)}`}</td><td>${c.s} cm</td><td>${c.min} cm</td><td>${c.unit ? `${c.y} kg` : c.y}</td></tr>`;
  }).join("");
}

let stepping = false;
// The − and + beside each number, and "Take out".
document.body.addEventListener("click", (e) => {
  const b = e.target.closest?.("#bed-plan button[data-for], #fixes button[data-drop]");
  if (!b) return;
  const input = $(b.dataset.for || `${b.dataset.drop}-n`);
  const step = +b.dataset.by || 0, v = +input.value || 0;
  const next = b.dataset.drop ? +b.dataset.to : step > 0 ? Math.floor(v / step + 1) * step : Math.ceil(v / -step - 1) * -step;
  const to = Math.max(b.dataset.drop ? 0 : +input.min, Math.min(+input.max, next));
  if (b.dataset.drop && to === 0) {
    const tick = $(b.dataset.drop);
    tick.checked = false;
    tick.dispatchEvent(new Event("input", { bubbles: true }));
    tick.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    stepping = !b.dataset.drop;
    input.value = to;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    stepping = false;
  }
  if (b.dataset.drop) Focus.to($("verdict"), "move");
});

// Which crops were touched last, kept for this tab so a reload draws the same bed.
const KEY = "bed-plan-recent";
let recent = [];
try { recent = JSON.parse(sessionStorage.getItem(KEY)) || []; } catch {}
const keep = (a) => { recent = a; try { sessionStorage.setItem(KEY, JSON.stringify(a)); } catch {} };
document.body.addEventListener("input", (e) => {
  const row = e.isTrusted || stepping ? e.target.closest?.("#bed-plan .crop") : null;
  if (!row) return;
  const id = row.id.slice(4);
  keep([...recent.filter((r) => r !== id), id]);
}, true);
document.body.addEventListener("click", (e) => {
  if (e.target.closest?.("#empty-bed, #bed-plan button[type=reset]")) keep([]);
}, true);

let queued = false;
const soon = () => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; draw(); }); } };
const observer = new MutationObserver(soon);
document.addEventListener("lf-page-interface", () => { observer.observe(host(), { attributes: true }); draw(); });
