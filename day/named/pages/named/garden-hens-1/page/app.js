import { run, HORIZON_YEARS } from "./model.js";
const $ = (id) => document.getElementById(id);
const MONTHS = "January February March April May June July August September October November December".split(" ");
const WORDS = "no one two three four five six seven eight nine ten eleven twelve".split(" ");
const word = (n) => WORDS[n] ?? String(n);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const hensWord = (n) => `${word(n)} ${n === 1 ? "hen" : "hens"}`;
const gbp = (n, dp = 0) => {
  const s = Math.abs(n).toFixed(dp);
  return (n < 0 && Number(s) !== 0 ? "−" : "") + "£" + Number(s).toLocaleString("en-GB", { minimumFractionDigits: dp, maximumFractionDigits: dp });
};
const num = (n) => (Math.round(n * 10) / 10).toLocaleString("en-GB");
const when = (m, short) => `${short ? MONTHS[m.month].slice(0, 3) : MONTHS[m.month]} ${m.year}`;
const NAMES = ["hens", "summer", "winter", "gate", "eat", "sack", "coop", "hen", "shop", "grams", "bedding"];

const limits = (i) => [Number(i.min || i.dataset.min), Number(i.max || i.dataset.max)];
const value = (i) => { const t = i.value.replace(/[£,\s]/g, ""); return t === "" ? NaN : Number(t); };
const good = {}; // last usable value of each field
const setup = () => {
  for (const name of NAMES) {
    const input = $(name);
    good[name] ??= Number(input.defaultValue);
    if (input.dataset.ready) continue;
    input.dataset.ready = "1";
    const label = input.closest(".field").querySelector("label").textContent;
    for (const [dir, sign] of [[-1, "−"], [1, "+"]]) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "nudge"; b.textContent = sign; b.id = `${name}-${dir < 0 ? "less" : "more"}`;
      b.dataset.for = name; b.dataset.dir = dir;
      b.setAttribute("aria-label", `${label}: ${dir < 0 ? "less" : "more"}`);
      dir < 0 ? input.before(b) : input.after(b);
    }
  }
};

function read() {
  for (const name of NAMES) {
    const input = $(name), v = value(input), [min, max] = limits(input), field = input.closest(".field"), note = field.querySelector("small");
    const ok = Number.isFinite(v) && v >= min && v <= max && (name !== "hens" || Number.isInteger(v));
    if (ok) good[name] = v;
    field.classList.toggle("bad", !ok);
    input.setAttribute("aria-invalid", String(!ok));
    note.textContent = ok ? hint(name) : `Needs a ${name === "hens" ? "whole " : ""}number from ${min} to ${max}. Using ${good[name]} for now.`;
  }
  $("f-count").querySelector("small").textContent = `At the ${gbp(good.shop, 2)} for six you pay now`;
  return { ...good, count: $("count").checked };
}
const hint = (name) => name === "hens" ? `${gbp(good.hen, good.hen % 1 ? 2 : 0)} each` : name === "summer" ? "April to September" : name === "winter" ? "October to March" : "";

const straight = (r, short) =>
  r.outlay === 0 ? "From the start" : r.first >= 0 ? when(r.months[r.first], short) : r.never ? "Never" : `Not within ${HORIZON_YEARS} years`;
const yearly = (n) => Math.abs(n) < 0.5 ? "break even over a year" : `${n > 0 ? "make" : "lose"} ${gbp(Math.abs(n))} a year`;
const p = (t) => { const e = document.createElement("p"); e.textContent = t; return e; };

function verdict(f, r) {
  const summer = r.first >= 0 && r.first <= 5;
  $("answer").textContent =
    r.outlay === 0 ? "There is nothing to get back."
    : summer ? `Yes. You would be straight in ${when(r.months[r.first])}.`
    : r.first >= 0 ? `Not by the end of the summer. You would be straight in ${when(r.months[r.first])}.`
    : r.never ? "Not by the end of the summer, and not ever on these figures."
    : `Not by the end of the summer, nor within ${HORIZON_YEARS} years.`;

  const out = [];
  if (r.outlay > 0) {
    let s;
    if (r.back >= r.outlay) s = `By 30 September 2027 you would have made back all of the ${gbp(r.outlay)} for the coop and ${word(f.hens)} ${f.hens === 1 ? "hen" : "hens"}.`;
    else if (r.back < 0) s = `By 30 September 2027 you would be a further ${gbp(-r.back)} down, on top of the ${gbp(r.outlay)} for the coop and ${hensWord(f.hens)}.`;
    else s = `By 30 September 2027 you would have made back ${gbp(r.back)} of the ${gbp(r.outlay)} for the coop and ${hensWord(f.hens)}${r.back >= f.coop ? ". That covers the coop but not the hens" : ""}.`;
    if (r.back < r.outlay) {
      const price = r.summerSold > 0 ? ((r.outlay - (r.back - r.summerSales)) / r.summerSold) * 6 : 0;
      s += r.summerSold > 0 ? ` To be straight by then you would have to charge ${gbp(Math.ceil(price * 100 - 1e-6) / 100, 2)} for six at the gate, not ${gbp(f.gate, 2)}.` : " With no eggs left over to sell, no gate price would change that.";
    }
    out.push(s);
  }
  const o = run(f, !f.count);
  const end = o.outlay === 0 ? "" : o.first >= 0 ? `you would be straight in ${when(o.months[o.first])}` : o.never ? `you would never be straight` : `you would not be straight within ${HORIZON_YEARS} years`;
  out.push(`Once set up, the hens ${yearly(r.perYear)}${f.count ? " with the eggs you eat counted as a saving" : " with only gate money counted"}. ${f.count ? "Leave those eggs out" : "Count the eggs you eat as a saving"} and they ${yearly(o.perYear)}${end && `, so ${end}`}.`);
  let last = "";
  if (r.outlay > 0 && r.slips >= 0 && r.settled > r.slips) last = `The winter after ${when(r.months[r.first])} would put you back under, and you would be clear for good from ${when(r.months[r.settled])}. `;
  else if (r.outlay > 0 && r.slips >= 0 && r.settled < 0 && r.perYear <= 0) last = `It would not last: from ${when(r.months[r.slips])} you would be back under. `;
  if (r.first >= 36) last += `${when(r.months[r.first])} supposes the same hens lay just as well for ${word(Math.round((r.first + 1) / 12))} years. Hens lay less as they age, so count on it being later, if at all.`;
  if (last) out.push(last.trim());
  $("why").replaceChildren(...out.map(p));
}

const sizes = (f) => [...new Set([4, 6, 8, f.hens])].sort((a, b) => a - b);

function compare(f, all) {
  const three = [4, 6, 8].map((n) => ({ n, r: all.get(n) }));
  const key = ({ r }) => (r.outlay === 0 ? -1 : r.first >= 0 ? r.first : r.never ? 1e7 - r.perYear : 1e5 - r.perYear);
  const ranked = [...three].sort((a, b) => key(a) - key(b) || b.r.perYear - a.r.perYear);
  const [best, ...rest] = ranked;
  const tie = Math.abs(key(best) - key(rest[0])) < 1e-6 && Math.abs(best.r.perYear - rest[0].r.perYear) < 0.5;
  const phrase = ({ n, r }) => `${word(n)} ${r.first >= 0 ? `in ${when(r.months[r.first])}` : r.never ? "never" : `not within ${HORIZON_YEARS} years`}`;
  let s;
  if (tie) s = "On these figures there is nothing to choose between them.";
  else if (best.r.first >= 0) s = `${cap(word(best.n))} is the most sensible of the three. You would be straight ${best.r.outlay ? `in ${when(best.r.months[best.r.first])}` : "from the start"}; with ${phrase(rest[0])}, and with ${phrase(rest[1])}.`;
  else if (best.r.never) s = `None of the three ever pays. ${cap(word(best.n))} comes out least badly: they ${yearly(best.r.perYear)}, before counting what you spent to start.`;
  else s = `None of the three pays within ${HORIZON_YEARS} years. ${cap(word(best.n))} comes closest: they ${yearly(best.r.perYear)}.`;
  const each = (three[2].r.perYear - three[1].r.perYear) / 2;
  s += Math.abs(each) < 0.5 ? " Going from six to eight, each extra hen only just covers her own feed."
    : each > 0 ? ` Going from six to eight, each extra hen earns ${gbp(each)} a year over her feed, and the coop and bedding cost no more.`
    : ` Going from six to eight, each extra hen loses ${gbp(-each)} a year, because her eggs sell for less than her feed.`;
  if (best.n === 8 && best.r.soldSummer > 0) s += ` But you must find buyers for ${num(best.r.soldSummer)} eggs a week all summer, against ${num(three[1].r.soldSummer)} with six.`;
  $("compare-says").textContent = s;
  $("compare-table").tBodies[0].replaceChildren(...sizes(f).map((n) => {
    const r = all.get(n);
    return row(`hens-${n}`, [n, straight(r), gbp(r.outlay), `${num(r.soldSummer)} / ${num(r.soldWinter)}`, gbp(r.back), gbp(r.year1)], n === f.hens && "mine");
  }));
}
function row(id, cells, cls) {
  const tr = document.createElement("tr");
  tr.id = id; if (cls) tr.className = cls;
  cells.forEach((c, i) => { const e = document.createElement(i ? "td" : "th"); if (!i) e.scope = "row"; e.textContent = c; tr.append(e); });
  return tr;
}

function ledger(f, r) {
  const y = r.months.slice(0, 12), sum = (k) => y.reduce((a, m) => a + m[k], 0);
  const left = (b) => b >= 0 ? (b >= 0.005 ? `${gbp(b, 2)} up` : "Straight") : gbp(-b, 2);
  $("ledger-says").textContent = `For ${hensWord(f.hens)}, starting ${gbp(r.outlay)} down on 1 April 2027.`;
  $("ledger-table").tBodies[0].replaceChildren(...y.map((m) => row(`month-${m.year}-${m.month + 1}`, [when(m, true), Math.round(m.laid), Math.round(m.sold), gbp(m.sales, 2), f.count ? gbp(m.saving, 2) : "Not counted", gbp(m.feed, 2), gbp(m.bedding, 2), gbp(m.net, 2), left(m.balance)])));
  $("ledger-table").tFoot.replaceChildren(row("month-total", ["Year", Math.round(sum("laid")), Math.round(sum("sold")), gbp(sum("sales"), 2), f.count ? gbp(sum("saving"), 2) : "Not counted", gbp(sum("feed"), 2), gbp(sum("bedding"), 2), gbp(sum("net"), 2), left(y[11].balance)]));
}

const NS = "http://www.w3.org/2000/svg", SPAN = 120;
const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; };
let hover = null;
function chart(f, all) {
  const box = $("chart"), W = box.clientWidth, H = box.clientHeight;
  if (!W) return;
  const L = 54, R = 62, T = 24, B = 28;
  const list = sizes(f).map((n) => ({ n, pts: [-all.get(n).outlay, ...all.get(n).months.slice(0, SPAN).map((m) => m.balance)] }));
  const flat = list.flatMap((l) => l.pts);
  let lo = Math.min(0, ...flat), hi = Math.max(0, ...flat);
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  lo = Math.floor(lo / step + 1e-9) * step; hi = Math.max(step, Math.ceil(hi / step - 1e-9) * step);
  const x = (i) => L + (i / SPAN) * (W - L - R), y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const mine = all.get(f.hens);
  const svg = el("svg", { id: "balance-chart", tabindex: 0, role: "img", "aria-label": `Balance over ten years for ${list.map((l) => l.n).join(", ")} hens. Left and right arrow keys read it month by month. The tables hold the main figures.` });
  for (let k = Math.round(lo / step); k <= Math.round(hi / step); k++) {
    const v = k * step;
    svg.append(el("line", { class: k ? "grid" : "zero", x1: L, x2: W - R, y1: y(v), y2: y(v) }), el("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", ...(k ? {} : { class: "strong" }) }, gbp(v)));
  }
  for (let j = 0; j <= 10; j += W < 520 ? 2 : 1) svg.append(el("text", { x: x(j * 12), y: H - 6, "text-anchor": "middle" }, W < 520 || W > 640 ? 2027 + j : `’${27 + j}`));
  svg.append(el("line", { class: "summer", x1: x(6), x2: x(6), y1: T - 6, y2: H - B }), el("text", { x: x(6) + 5, y: T - 10 }, "End of summer 2027"));
  for (const l of [...list].sort((a, b) => (a.n === f.hens) - (b.n === f.hens)))
    svg.append(el("path", { id: `line-${l.n}`, ...(l.n === f.hens ? { class: "mine" } : {}), d: l.pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("") }));
  // End labels, pushed apart where lines finish close together.
  const ends = list.map((l) => ({ n: l.n, y: y(l.pts.at(-1)) + 4 })).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 16); });
  for (let i = ends.length - 1, max = H - B; i >= 0; i--) { ends[i].y = Math.min(ends[i].y, max); max = ends[i].y - 16; }
  for (const e of ends) svg.append(el("text", { x: W - R + 7, y: e.y, ...(e.n === f.hens ? { class: "mine" } : {}) }, `${e.n} ${e.n === 1 ? "hen" : "hens"}`));
  if (mine.outlay > 0 && mine.first >= 0 && mine.first < SPAN) {
    const cx = x(mine.first + 1), side = cx > W / 2 ? "end" : "start";
    svg.append(el("circle", { id: "straight-point", cx, cy: y(mine.months[mine.first].balance), r: 6 }), el("text", { class: "strong", x: cx + (side === "end" ? -4 : 10), y: y(Math.max(0, mine.months[mine.first].balance)) - 12, "text-anchor": side }, `Straight, ${when(mine.months[mine.first], true)}`));
  }
  const cross = el("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" });
  svg.append(cross);
  const tip = document.createElement("div"); tip.id = "tip"; tip.hidden = true; tip.setAttribute("aria-live", "polite");
  const show = (i) => {
    hover = i;
    tip.hidden = i == null; cross.setAttribute("visibility", i == null ? "hidden" : "visible");
    if (i == null) return;
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
    const head = document.createElement("b"); head.textContent = i ? `End of ${when(mine.months[i - 1])}` : "1 April 2027";
    tip.replaceChildren(head, ...[...list].reverse().map((l) => { const d = document.createElement("div"); if (l.n === f.hens) d.className = "mine"; d.textContent = `${l.n} ${l.n === 1 ? "hen" : "hens"}: ${l.pts[i] < 0 ? `${gbp(-l.pts[i])} to get back` : `${gbp(l.pts[i])} up`}`; return d; }));
    const w = tip.offsetWidth;
    tip.style.left = Math.max(0, x(i) + 12 + w > W ? x(i) - 12 - w : x(i) + 12) + "px"; tip.style.top = H - B - tip.offsetHeight - 8 + "px";
  };
  const at = (e) => show(Math.max(0, Math.min(SPAN, Math.round(((e.clientX - svg.getBoundingClientRect().left - L) / (W - L - R)) * SPAN))));
  svg.addEventListener("pointermove", at); svg.addEventListener("pointerdown", at);
  svg.addEventListener("pointerleave", () => show(null)); svg.addEventListener("blur", () => show(null));
  svg.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!d) return;
    e.preventDefault(); show(Math.max(0, Math.min(SPAN, (hover ?? (d > 0 ? -1 : 1)) + d)));
  });
  const focused = document.activeElement?.id === "balance-chart";
  box.replaceChildren(svg, tip);
  if (focused) svg.focus({ preventScroll: true });
}

let latest;
function draw() {
  const f = read(), all = new Map(sizes(f).map((n) => [n, run({ ...f, hens: n })]));
  latest = [f, all];
  verdict(f, all.get(f.hens)); compare(f, all); ledger(f, all.get(f.hens)); chart(f, all);
}
document.body.addEventListener("input", (e) => { if (e.target.closest("#figures")) draw(); });
document.body.addEventListener("reset", (e) => { if (e.target.id === "figures") setTimeout(draw); });
document.body.addEventListener("click", (e) => {
  const b = e.target.closest("#figures .nudge");
  if (b) nudge($(b.dataset.for), Number(b.dataset.dir));
});
// Number boxes step with the arrow keys already; the price boxes are text, to keep "1.80".
document.body.addEventListener("keydown", (e) => {
  const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
  if (!d || !e.target.closest("#figures .step") || e.target.tagName !== "INPUT") return;
  e.preventDefault(); nudge(e.target, d);
});
function nudge(input, dir) {
  const [min, max] = limits(input), step = Number(input.dataset.step ?? 1), dp = Number(input.dataset.dp ?? 0);
  const v = Math.max(min, Math.min(max, good[input.name] + step * dir));
  input.value = dp ? v.toFixed(dp) : String(+v.toFixed(2));
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const size = new ResizeObserver(() => latest && chart(...latest));
const start = () => { setup(); draw(); size.observe($("chart")); };
start();
document.addEventListener("lf-page-interface", start);
