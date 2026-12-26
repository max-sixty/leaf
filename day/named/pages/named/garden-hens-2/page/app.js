const $ = (id) => document.getElementById(id);
const NAMES = ["hens", "summer", "winter", "gate", "eat", "feed", "coop", "hen", "bedding", "grams", "shop"];
const MONTHS = 360; // look thirty years ahead
const SHOWN = 120; // the chart shows ten
const SUMMER_END = 5; // September 2027, counting April 2027 as 0
const EPS = 1e-6;
// Prices are text boxes, so that 1.80 keeps its last nought
const valueOf = (el) => (el.value.trim() === "" ? NaN : Number(el.value.replace("£", "")));
const limit = (el, end) => el.dataset[end] ?? el[end];
const good = {}; // the last usable value of each figure
let look = SUMMER_END;
let last;

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const num = (n) => words[n] ?? String(n);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const flock = (n) => `${num(n)} ${n === 1 ? "hen" : "hens"}`;
const plural = (n, w) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;
const pounds = (v, dp = 0) => {
  const s = Math.abs(v).toLocaleString("en-GB", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return (v < 0 && Number(s.replace(/,/g, "")) ? "−£" : "£") + s;
};
const money = (v) => pounds(v, Number.isInteger(v) ? 0 : 2);
const few = (n) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
const when = (i, style = "long") =>
  new Date(Date.UTC(2027, 3 + i, 1)).toLocaleDateString("en-GB", { month: style, year: "numeric", timeZone: "UTC" });
const daysIn = (i) => new Date(Date.UTC(2027, 4 + i, 0)).getUTCDate();
const isSummer = (i) => i % 12 < 6;
const after = (i) => {
  const y = Math.floor((i + 1) / 12), m = (i + 1) % 12;
  return [y && plural(y, "year"), m && plural(m, "month")].filter(Boolean).join(" and ");
};

function readFigures() {
  const problems = [];
  for (const name of NAMES) {
    const el = $(name);
    const v = valueOf(el);
    const whole = name !== "hens" || Number.isInteger(v);
    const ok = Number.isFinite(v) && v >= Number(limit(el, "min")) && v <= Number(limit(el, "max")) && whole;
    el.setAttribute("aria-invalid", String(!ok));
    if (ok) good[name] = v;
    else {
      good[name] ??= Number(el.defaultValue);
      problems.push(`${el.dataset.label}: enter ${name === "hens" ? "a whole number" : "a number"} from ${limit(el, "min")} to ${limit(el, "max")}. Still using ${good[name]}.`);
    }
  }
  $("problem").textContent = problems.join(" ");
  return { ...good, own: $("own").checked };
}

function run(f, hens = f.hens, own = f.own) {
  const outlay = f.coop + hens * f.hen;
  const rows = [];
  let balance = -outlay;
  for (let i = 0; i < MONTHS; i++) {
    const days = daysIn(i), weeks = days / 7;
    const laid = hens * (isSummer(i) ? f.summer : f.winter) * weeks;
    const eaten = Math.min(laid, f.eat * weeks);
    const sold = laid - eaten;
    const takings = (sold * f.gate) / 6;
    const saving = own ? (eaten * f.shop) / 6 : 0;
    const feed = ((hens * f.grams * days) / 1000 / 20) * f.feed;
    const net = takings + saving - feed - f.bedding;
    balance += net;
    rows.push({ laid, eaten, sold, takings, saving, feed, net, balance });
  }
  const sum = (a, b, key) => rows.slice(a, b).reduce((t, r) => t + r[key], 0);
  const annual = sum(0, 48, "net") / 4; // four years, so one leap year
  const at = rows.findIndex((r) => r.balance >= -EPS);
  const lastUnder = rows.findLastIndex((r) => r.balance < -EPS);
  return {
    hens, own, outlay, rows, annual,
    at: at < 0 ? null : at,
    // The month from which it never slips back under, or null
    keeps: at < 0 || lastUnder === MONTHS - 1 ? null : lastUnder + 1,
    back: rows[SUMMER_END].balance + outlay,
    soldBySummer: sum(0, SUMMER_END + 1, "sold"),
    spare: [f.summer, f.winter].map((r) => Math.max(0, hens * r - f.eat)),
  };
}

// Three ways a flock can turn out
const outcome = (r) => (r.at === null ? (r.annual <= EPS ? "never" : "far") : r.keeps === null ? "brief" : "pays");
const shortWhen = (r) => ({ never: "Never", far: "Not within 30 years", brief: `${when(r.at, "short")}, not for long`, pays: when(r.at, "short") })[outcome(r)];
const perYear = (v) => (Math.abs(v) < 0.5 ? "breaks even" : v > 0 ? `makes ${pounds(v)}` : `loses ${pounds(-v)}`);

function drawAnswer(f, r) {
  const o = outcome(r), h = flock(r.hens);
  $("headline").textContent = { never: "Never, on these figures", far: "Not within 30 years", brief: `Straight in ${when(r.at)}, but not for long`, pays: `Straight in ${when(r.at)}` }[o];
  const base = `${cap(h)} and the coop cost ${money(r.outlay)} to set up. `;
  const year = `After that a full year ${perYear(r.annual)}`;
  $("subline").textContent = base + {
    never: `${year}, so the setting-up money never comes back.`,
    far: `${year}, too little to clear it.`,
    brief: `It is cleared once, but a full year ${perYear(r.annual)}, so you slip back under.`,
    pays: `${year}, so it takes ${after(r.at)} to get it back.` + (r.keeps > r.at ? ` You dip under again out of season, and are clear for good from ${when(r.keeps)}.` : ""),
  }[o];

  const left = r.outlay - r.back;
  const coopOnly = left > EPS && r.back >= f.coop - EPS;
  $("summer-verdict").textContent = left <= EPS ? "Yes" : coopOnly ? "The coop, but not the hens" : "No";
  let why = r.back >= 0
    ? `By 30 September 2027 you would have ${pounds(r.back)} back out of ${money(r.outlay)}.`
    : `By 30 September 2027 you would be a further ${pounds(-r.back)} down, on top of the ${money(r.outlay)}.`;
  if (left > EPS && r.soldBySummer > 1) why += ` To be straight by then you would have to charge ${pounds(f.gate + (left * 6) / r.soldBySummer, 2)} for six at the gate.`;
  $("summer-why").textContent = why;

  const other = run(f, f.hens, !f.own);
  const oo = outcome(other);
  const both = (o === "pays") === (oo === "pays");
  $("never-verdict").textContent =
    o === "pays" ? (both ? "Wrong, either way you count" : "Wrong, if your own eggs count")
    : both ? "Right, either way you count" : "Right, if your own eggs don’t count";
  const result = { never: "it never pays", far: "it doesn’t pay within 30 years", brief: `you are straight in ${when(other.at ?? 0)}, but not for long`, pays: `you are straight in ${when(other.at ?? 0)}` }[oo];
  $("never-why").textContent = f.own
    ? `That counts the eggs you eat as a saving. Leave them out and ${result}: a full year ${perYear(other.annual)}.`
    : `That leaves out the eggs you eat. Count them as a saving and ${result}: a full year ${perYear(other.annual)}.`;

  $("age-note").textContent = `This has the same ${r.hens === 1 ? "hen" : "hens"} laying just as well every year. Real hens lay fewer as they get older, and each time you replaced the flock it would cost another ${money(r.hens * f.hen)}` +
    (r.annual > 0.5 && r.hens * f.hen >= r.annual ? `, which is ${few((r.hens * f.hen) / r.annual)} years’ gain.` : ".");
}

function flocks(f) {
  return [...new Set([4, 6, 8, f.hens])].sort((a, b) => a - b).map((n) => run(f, n));
}
const RANK = { pays: 0, brief: 2, far: 1, never: 3 };
function better(a, b) {
  const x = RANK[outcome(a)], y = RANK[outcome(b)];
  if (x !== y) return x - y;
  return (x === 0 ? a.at - b.at : 0) || b.annual - a.annual;
}

function cell(tag, text, cls, id) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  if (id) el.id = id;
  return el;
}

function drawFlocks(f, all) {
  const three = all.filter((r) => [4, 6, 8].includes(r.hens));
  const [best, ...rest] = [...three].sort(better);
  const o = outcome(best);
  const same = Math.abs(best.annual - rest[0].annual) < 0.005 && best.at === rest[0].at;
  const boxes = (r) => `${few(r.spare[0])} eggs a week in summer`;
  let text;
  if (same) text = `There is nothing to choose between ${num(best.hens)} and ${num(rest[0].hens)} on these figures.`;
  else if (o === "pays") {
    const others = rest.sort((a, b) => a.hens - b.hens).map((r) => `${num(r.hens)}: ${{ never: "never", far: "not within 30 years", brief: "not for long", pays: when(r.at) }[outcome(r)]}`);
    text = `${cap(num(best.hens))} is the most sensible, straight in ${when(best.at)} (${others.join("; ")}). `;
    text += best.spare[0] > 0 ? `That depends on finding buyers for ${boxes(best)}, about ${plural(Math.max(1, Math.round(best.spare[0] / 6)), "box").replace("boxs", "boxes")}.` : "There are no spare eggs to sell.";
  } else {
    text = `None of the three pays for itself. `;
    text += best.annual < -0.5 ? `${cap(num(best.hens))} loses least, ${pounds(-best.annual)} a year, if you can sell ${boxes(best)}.` : `${cap(num(best.hens))} comes nearest: a full year ${perYear(best.annual)}.`;
  }
  $("flock-advice").textContent = text;

  const table = $("flock-table");
  const mark = (r) => (r === best && !same ? "best" : "");
  const head = document.createElement("tr");
  head.append(document.createElement("td"));
  for (const r of all) {
    const th = cell("th", cap(num(r.hens)), mark(r), `flock-${r.hens}`);
    th.scope = "col";
    th.append(cell("small", r.hens === f.hens ? "your figure" : ""));
    head.append(th);
  }
  const rows = [
    ["straight", "Straight in", shortWhen, "strong"],
    ["setup", "Cost to set up", (r) => money(r.outlay)],
    ["yearly", "Gain in a full year", (r) => pounds(r.annual)],
    ["bysummer", "Back by 30 Sept 2027", (r) => pounds(r.back)],
    ["sell-summer", "Eggs to sell a week, summer", (r) => few(r.spare[0])],
    ["sell-winter", "Eggs to sell a week, winter", (r) => few(r.spare[1])],
  ].map(([id, name, get, cls]) => {
    const tr = document.createElement("tr");
    tr.id = `row-${id}`;
    if (cls) tr.className = cls;
    const th = cell("th", name);
    th.scope = "row";
    tr.append(th, ...all.map((r) => cell("td", get(r), mark(r))));
    return tr;
  });
  const thead = document.createElement("thead"), tbody = document.createElement("tbody");
  thead.append(head);
  tbody.append(...rows);
  table.replaceChildren(thead, tbody);

  const six = three[1], eight = three[2];
  const extra = (eight.annual - six.annual) / 2;
  $("flock-note").textContent = Math.abs(extra) < 0.5
    ? "Going from six to eight, each extra hen only covers her own feed."
    : `Going from six to eight, each extra hen costs ${money(f.hen)} to buy and ${extra > 0 ? `adds ${pounds(extra)} a year, but only if all her eggs sell.` : `makes you ${pounds(-extra)} a year worse off: her eggs don’t cover her feed.`}`;
}

function drawLedger(f, r) {
  const heads = ["Month", "Eggs laid", "Eaten", "Sold", "Gate takings", "Shop saving", "Feed", "Bedding", "Left over", "Up or down"];
  const line = (first, cells, tag = "td") => {
    const tr = document.createElement("tr");
    const th = cell("th", first);
    th.scope = tag === "th" ? "col" : "row";
    tr.append(th, ...cells.map((c) => cell(tag, c)));
    return tr;
  };
  const thead = document.createElement("thead"), tbody = document.createElement("tbody"), tfoot = document.createElement("tfoot");
  thead.append(line(heads[0], heads.slice(1), "th"));
  const egg = (v) => String(Math.round(v)), p = (v) => pounds(v, 2);
  const start = line("Setting up", ["", "", "", "", "", "", "", "", p(-r.outlay)]);
  start.id = "ledger-start";
  tbody.append(start);
  const year = r.rows.slice(0, 12);
  year.forEach((m, i) => {
    const tr = line(when(i, "short"), [egg(m.laid), egg(m.eaten), egg(m.sold), p(m.takings), p(m.saving), p(-m.feed), p(-f.bedding), p(m.net), p(m.balance)]);
    tr.id = `ledger-${i + 1}`;
    tbody.append(tr);
  });
  const t = (k) => year.reduce((s, m) => s + m[k], 0);
  tfoot.append(line("First year", [egg(t("laid")), egg(t("eaten")), egg(t("sold")), p(t("takings")), p(t("saving")), p(-t("feed")), p(-12 * f.bedding), p(t("net")), p(year[11].balance)]));
  $("ledger-table").replaceChildren(thead, tbody, tfoot);
}

const NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

let scale;
function drawChart(f, all) {
  const host = $("chart");
  const W = host.clientWidth, H = 300, L = 58, R = 66, T = 12, B = 28;
  if (!W) return;
  // Index 0 is the day the coop is paid for; index n is the end of month n
  const series = all.map((r) => ({ hens: r.hens, at: r.at, v: [-r.outlay, ...r.rows.slice(0, SHOWN).map((m) => m.balance)] }));
  const lo = Math.min(0, ...series.flatMap((s) => s.v)), hi = Math.max(0, ...series.flatMap((s) => s.v));
  const raw = (hi - lo || 1) / 5, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const y0 = Math.floor(lo / step + EPS) * step, y1 = Math.max(step, Math.ceil(hi / step - EPS) * step);
  const x = (i) => L + (i / SHOWN) * (W - L - R), y = (v) => T + ((y1 - v) / (y1 - y0)) * (H - T - B);
  const root = $("plot") ?? svg("svg", { id: "plot", tabindex: 0, role: "slider", "aria-label": "Month on the chart", "aria-valuemin": 1, "aria-valuemax": SHOWN });
  root.setAttribute("width", W);
  root.setAttribute("height", H);
  const parts = [];
  for (let v = y0; v <= y1 + step / 2; v += step) {
    const zero = Math.abs(v) < step / 2;
    parts.push(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: zero ? "var(--ink)" : "var(--line)", "stroke-width": zero ? 1.5 : 1 }));
    parts.push(svg("text", { x: L - 8, y: y(v) + 5, "text-anchor": "end" }, zero ? "Straight" : pounds(v)));
  }
  const every = W < 520 ? 2 : 1;
  for (let n = 0; n <= 10; n += every) parts.push(svg("text", { x: x(n * 12), y: H - 6, "text-anchor": "middle" }, String(2027 + n)));
  const ordered = [...series].sort((a, b) => (a.hens === f.hens) - (b.hens === f.hens));
  for (const s of ordered) {
    const mine = s.hens === f.hens;
    parts.push(svg("path", { id: `line-${s.hens}`, d: "M" + s.v.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("L"), fill: "none", stroke: mine ? "var(--accent)" : "var(--other)", "stroke-width": mine ? 3 : 1.75, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    if (s.at !== null && s.at < SHOWN) parts.push(svg("circle", { id: `straight-${s.hens}`, cx: x(s.at + 1), cy: y(s.v[s.at + 1]), r: mine ? 7 : 5, fill: "var(--yolk)", stroke: "var(--paper)", "stroke-width": 2 }));
  }
  // Names at the line ends, spread just enough not to overprint
  const ends = series.map((s) => ({ hens: s.hens, y: y(s.v.at(-1)) + 5 })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 17);
  let floor = H - B + 4;
  for (const e of [...ends].reverse()) { e.y = Math.min(e.y, floor); floor = e.y - 17; }
  for (const e of ends) parts.push(svg("text", { x: W - R + 8, y: e.y, class: e.hens === f.hens ? "chosen-name" : "" }, `${e.hens} ${e.hens === 1 ? "hen" : "hens"}`));
  const cross = svg("g", { id: "cross", "pointer-events": "none" });
  parts.push(cross, svg("rect", { x: L, y: 0, width: W - L - R, height: H - B, fill: "transparent" }));
  root.replaceChildren(...parts);
  if (!root.isConnected) host.replaceChildren(root);
  scale = { x, y, L, R, W, T, H, B, series, hens: f.hens };
  drawLook();
}

function drawLook() {
  const { x, y, T, H, B, series, hens } = scale, i = look + 1;
  const mine = series.find((s) => s.hens === hens);
  $("cross").replaceChildren(
    svg("line", { x1: x(i), x2: x(i), y1: T, y2: H - B, stroke: "var(--soft)", "stroke-width": 1 }),
    svg("circle", { cx: x(i), cy: y(mine.v[i]), r: 4.5, fill: "var(--accent)", stroke: "var(--paper)", "stroke-width": 2 }),
  );
  const out = $("readout");
  out.replaceChildren(`End of ${when(look)}: `);
  series.forEach((s, n) => {
    const v = Math.round(s.v[i]);
    out.append(n ? ", " : "", `${s.hens} hens `.replace(/^1 hens/, "1 hen"), cell("b", v === 0 ? "level" : `${pounds(Math.abs(v))} ${v < 0 ? "down" : "up"}`));
  });
  $("plot").setAttribute("aria-valuenow", i);
  $("plot").setAttribute("aria-valuetext", out.textContent);
}
function lookAt(i) {
  look = Math.max(0, Math.min(SHOWN - 1, i));
  drawLook();
}

function draw() {
  if (!$("figures")) return;
  const f = readFigures();
  const all = flocks(f), mine = all.find((r) => r.hens === f.hens);
  last = { f, all };
  // Prices read as money, except in the box being typed in
  for (const name of ["gate", "feed", "shop"]) {
    const el = $(name), v = valueOf(el);
    if (el !== document.activeElement && Number.isFinite(v) && el.value !== v.toFixed(2) && Number(v.toFixed(2)) === v) el.value = v.toFixed(2);
  }
  drawAnswer(f, mine);
  drawFlocks(f, all);
  drawLedger(f, mine);
  drawChart(f, all);
}

document.body.addEventListener("input", (e) => { if (e.target.closest?.("#figures")) draw(); });
document.body.addEventListener("focusout", (e) => { if (e.target.closest?.("#figures .box")) setTimeout(draw); });
document.body.addEventListener("reset", (e) => { if (e.target.id === "figures") setTimeout(draw); });
document.body.addEventListener("click", (e) => {
  const b = e.target.closest?.("#figures .nudge");
  if (!b) return;
  const el = $(b.dataset.for), step = Number(el.dataset.step);
  const from = Number.isFinite(valueOf(el)) ? valueOf(el) : good[el.name];
  const next = Math.max(Number(limit(el, "min")), Math.min(Number(limit(el, "max")), from + step * Number(b.dataset.by)));
  el.value = ["gate", "feed", "shop"].includes(el.name) ? next.toFixed(2) : String(Number(next.toFixed(2)));
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
for (const type of ["pointermove", "pointerdown"]) document.body.addEventListener(type, (e) => {
  const plot = e.target.closest?.("#plot");
  if (!plot || !scale) return;
  const { L, R, W } = scale;
  lookAt(Math.round(((e.clientX - plot.getBoundingClientRect().left - L) / (W - L - R)) * SHOWN) - 1);
});
document.body.addEventListener("keydown", (e) => {
  if (e.target.id !== "plot") return;
  const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -12, PageUp: 12, Home: -SHOWN, End: SHOWN }[e.key];
  if (!by) return;
  e.preventDefault();
  lookAt(look + by);
});
const sizes = new ResizeObserver(() => { if (last) drawChart(last.f, last.all); });
document.addEventListener("lf-page-interface", () => { sizes.observe($("chart")); draw(); });
draw();
