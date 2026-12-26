import { month, monthAt, priceNeeded, run, week } from "./model.js";

const $ = (id) => document.getElementById(id);
const WORDS = "no,one,two,three,four,five,six,seven,eight,nine,ten,eleven,twelve".split(",");
const MONTHS = "January,February,March,April,May,June,July,August,September,October,November,December".split(",");
const FLOCKS = [4, 6, 8];
const YEARS = 10;
const word = (n) => WORDS[n] ?? String(n);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const flock = (n) => `${word(n)} ${n === 1 ? "hen" : "hens"}`;
const pounds = (n) => "£" + Math.abs(Math.round(n)).toLocaleString("en-GB");
const signed = (n) => (Math.round(n) < 0 ? "−" : "") + pounds(n);
const pence = (n) => (n <= -0.005 ? "−" : "") + "£" + Math.abs(n).toFixed(2);
const eggs = (n) => String(Math.round(n * 10) / 10);
const when = (i) => { const a = monthAt(i); return `${MONTHS[a.m]} ${a.y}`; };
const years = (i) => {
  const y = Math.floor((i + 1) / 12), m = (i + 1) % 12;
  return [y && `${y} year${y > 1 ? "s" : ""}`, m && `${m} month${m > 1 ? "s" : ""}`].filter(Boolean).join(" ");
};

const form = () => $("figures-form");
const lastGood = {};
function read() {
  const f = {};
  for (const el of form().querySelectorAll("input[type=number]")) {
    const ok = el.value !== "" && el.validity.valid;
    if (ok || !(el.name in lastGood)) lastGood[el.name] = Number(ok ? el.value : el.defaultValue);
    f[el.name] = lastGood[el.name];
    el.setAttribute("aria-invalid", String(!ok));
    const row = el.closest(".field");
    row.querySelector(".bad").textContent = ok ? "" :
      `${el.name === "hens" ? "A whole number, " : ""}${el.min} to ${el.max}. Still using ${f[el.name]}.`;
  }
  f.own = form().elements.own.checked;
  return f;
}

function headline(r) {
  if (r.first === null) return "Never, on these figures";
  return cap(when(r.first));
}

function drawVerdict(f, r) {
  $("answer-lead").textContent = `With ${flock(f.hens)}, you would be straight${r.first === null ? "" : " in"}`;
  $("answer").textContent = headline(r);
  $("answer-after").textContent = r.first === null
    ? (r.year < 0 ? `They lose ${pounds(r.year)} a year, before the ${pounds(r.outlay)} you start by spending.`
      : `They make ${pounds(r.year)} a year, which would not cover the ${pounds(r.outlay)} outlay in a century.`)
    : `That is ${years(r.first)} after you start.` + (r.settled === null
      ? " It would then slip back and never recover."
      : r.settled > r.first ? ` The next winter would put you behind again; you are straight for good from ${when(r.settled)}.` : "");

  const made = r.summerEnd + r.outlay, yes = r.summerEnd >= -0.005;
  $("claim-summer-mark").textContent = yes ? "Right." : "Wrong.";
  $("claim-summer").dataset.right = yes;
  $("claim-summer-why").textContent = `${pounds(r.outlay)} spent. By 30 September 2027 the hens have ` +
    (made >= 0 ? `earned back ${pounds(made)}` : `lost another ${pounds(made)}`) +
    (yes ? "." : `, so you are ${pounds(r.summerEnd)} short.`);
  $("meter-fill").style.inlineSize = `${Math.max(0, Math.min(1, r.outlay ? made / r.outlay : 1)) * 100}%`;
  const never = r.first === null || r.settled === null;
  $("claim-never-mark").textContent = never ? "Right." : r.first >= 36 ? "Wrong, on paper." : "Wrong.";
  $("claim-never").dataset.right = never;
  $("claim-never-why").textContent = (r.year < 0 ? `A year's eggs fall ${pounds(r.year)} short of the feed and bedding.`
    : `After feed and bedding they make ${pounds(r.year)} a year` +
      (!never && r.first >= 36 ? `, but the same hens must lay this well for ${Math.floor((r.first + 1) / 12)} years.` : "."));
  const other = run({ ...f, own: !f.own });
  $("claim-never-other").textContent =
    `${f.own ? "Leave out" : "Count"} the eggs you eat and ${other.first === null ? "it never pays" : `you are straight in ${when(other.first)}`}.`;

  const p = priceNeeded(f);
  $("need").textContent = yes ? "" : p === null
    ? "There are no eggs left to sell in the summer, so no gate price would do it by the end of September."
    : `To be straight by the end of September you would have to sell at ${pence(p)} for six.`;
  const renew = (f.hens * f.hen) / 3;
  $("age").textContent = `These sums keep the same hens laying at the same rate for as long as it takes. ` +
    `Hens usually lay best for their first two or three years. Replacing ${f.hens === 1 ? "her" : `all ${word(f.hens)}`} every three years would cost about ${pounds(renew)} a year` +
    (r.year > 0 ? `, out of the ${pounds(r.year)} they make.` : ", on top of the loss.");
}

function drawFlocks(f) {
  const rs = FLOCKS.map((n) => run(f, n));
  const best = [...rs].sort((a, b) => (a.first ?? 1e9) - (b.first ?? 1e9) || b.year - a.year)[0];
  const w = (n, s) => eggs(week(f, s, n).sold);
  const n = cap(word(best.hens));
  const extra = (rs[2].year - rs[0].year) / 4;
  $("flock-answer").textContent = best.first === null
    ? `None of the three ever pays. ${n} ${best.year < 0 ? `loses the least, ${pounds(best.year)} a year` : `comes nearest, making ${pounds(best.year)} a year`}.`
    : `${n} is the most sensible: straight soonest, in ${when(best.first)}.`;
  $("flock-why").textContent = extra > 0
    ? `The coop and bedding cost the same however many you keep, and between four and eight each extra hen adds about ${pounds(extra)} a year after her feed.`
    : `Between four and eight, each extra hen costs about ${pounds(extra)} a year more than her eggs bring in.`;
  const top = week(f, true, best.hens).sold;
  $("flock-if").textContent = `That holds only if the coop is big enough for ${word(best.hens)}` +
    (top > 0 ? ` and you can sell ${eggs(top)} eggs, or ${eggs(top / 6)} boxes, every week from April to September.` : ".");
  $("flock-rows").innerHTML = rs.map((r) => `<tr id="flock-${r.hens}"${r.hens === f.hens ? ' class="mine"' : ""}>
    <th scope="row"><button type="button" class="pick" data-hens="${r.hens}" aria-pressed="${r.hens === f.hens}">${cap(word(r.hens))}</button></th>
    <td data-k="To set up">${pounds(r.outlay)}</td>
    <td data-k="To sell a week, summer / winter">${w(r.hens, true)} / ${w(r.hens, false)}</td>
    <td data-k="At 30 Sept 2027">${signed(r.summerEnd)}</td>
    <td data-k="First year">${signed(r.year)}</td>
    <td data-k="Straight">${r.first === null ? "Never" : when(r.first)}</td></tr>`).join("");
}

function drawWeek(f) {
  const s = week(f, true), w = week(f, false), bed = (f.bedding * 12 * 7) / 365.25;
  const row = (id, label, a, b, cls = "") => `<tr id="week-${id}" class="${cls}"><th scope="row">${label}</th><td>${a}</td><td>${b}</td></tr>`;
  const net = (x) => x.gate + x.saving - x.feed - bed;
  $("week-rows").innerHTML =
    row("laid", "Eggs laid", eggs(s.laid), eggs(w.laid)) +
    row("eaten", "You eat", eggs(s.eaten), eggs(w.eaten)) +
    row("sold", "Left to sell", eggs(s.sold), eggs(w.sold)) +
    row("gate", "Taken at the gate", pence(s.gate), pence(w.gate), "money") +
    row("saving", "Saved on shop eggs", f.own ? pence(s.saving) : "not counted", f.own ? pence(w.saving) : "not counted") +
    row("feed", "Feed", pence(-s.feed), pence(-w.feed)) +
    row("bedding", "Bedding and bits", pence(-bed), pence(-bed)) +
    row("net", "Left over", pence(net(s)), pence(net(w)), "total");
}

function drawMonths(f, r) {
  let out = "";
  for (let i = 0; i < 12; i++) {
    const m = month(f, i);
    out += `<tr id="month-${i + 1}"><th scope="row">${MONTHS[m.m].slice(0, 3)} ${m.y}</th><td>${Math.round(m.laid)}</td><td>${Math.round(m.sold)}</td>
      <td>${pence(m.gate)}</td><td>${pence(m.saving)}</td><td>${pence(-m.feed)}</td><td>${pence(-m.bedding)}</td><td>${pence(m.net)}</td><td>${pence(r.balances[i])}</td></tr>`;
  }
  $("month-rows").innerHTML = out;
}

let chart = null;
function drawChart(f) {
  const box = $("chart"), W = Math.max(280, box.clientWidth), H = 320;
  const pad = { l: 60, r: 86, t: 16, b: 30 }, n = YEARS * 12;
  const list = [...new Set([...FLOCKS, f.hens])].sort((a, b) => a - b).map((h) => run(f, h));
  const pts = list.map((r) => [-r.outlay, ...r.balances.slice(0, n)]);
  let lo = Math.min(...pts.flat()), hi = Math.max(0, ...pts.flat());
  const raw = Math.max(1, hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  lo = Math.floor(lo / step) * step; hi = Math.max(step, Math.ceil(hi / step) * step);
  const x = (i) => pad.l + (i / n) * (W - pad.l - pad.r);
  const y = (v) => pad.t + ((hi - v) / (hi - lo)) * (H - pad.t - pad.b);
  let s = "";
  for (let v = lo; v <= hi + step / 2; v += step) {
    const zero = Math.abs(v) < step / 2;
    s += `<line class="${zero ? "zero" : "grid"}" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/>
      <text class="tick" x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end">${zero ? "£0" : signed(v)}</text>`;
  }
  s += `<text class="zero-label" x="${pad.l + 6}" y="${y(0) - 6}">Straight</text>`;
  const every = W < 520 ? 2 : 1;
  for (let k = 0; k <= YEARS; k += every)
    s += `<text class="tick" x="${x(k * 12)}" y="${H - 8}" text-anchor="middle">${2027 + k}</text>`;
  const ends = pts.map((p, i) => ({ i, y: y(p[n]) + 4 })).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => { if (k) e.y = Math.max(e.y, ends[k - 1].y + 16); });
  const over = ends.at(-1).y - (H - pad.b);
  if (over > 0) for (let k = ends.length - 1, lim = H - pad.b; k >= 0; k--, lim -= 16) ends[k].y = Math.min(ends[k].y, lim);
  const order = list.map((_, i) => i).sort((a, b) => (list[a].hens === f.hens) - (list[b].hens === f.hens));
  for (const i of order) {
    const r = list[i], mine = r.hens === f.hens ? " mine" : "";
    s += `<path id="line-${r.hens}" class="line${mine}" d="M${pts[i].map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join("L")}"><title>${flock(r.hens)}</title></path>
      <text class="end${mine}" x="${W - pad.r + 8}" y="${ends.find((e) => e.i === i).y}">${flock(r.hens)}</text>`;
    if (mine && r.first !== null && r.first < n)
      s += `<circle id="straight-point" class="point" r="5" cx="${x(r.first + 1)}" cy="${y(r.balances[r.first])}"><title>Straight, ${when(r.first)}</title></circle>`;
  }
  s += `<line id="cross" class="cross" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>`;
  box.innerHTML = `<svg id="balance-chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Running balance over ten years for ${list.map((r) => flock(r.hens)).join(", ")}">${s}</svg>`;
  chart = { x, n, pad, W, list };
  readout(null);
}

function readout(i) {
  const line = $("cross");
  if (i === null || !chart) {
    line?.setAttribute("visibility", "hidden");
    $("readout").textContent = "Point at the chart to read off a month.";
    return;
  }
  line.setAttribute("x1", chart.x(i + 1)); line.setAttribute("x2", chart.x(i + 1));
  line.setAttribute("visibility", "visible");
  $("readout").textContent = `End of ${when(i)}: ` +
    chart.list.map((r) => `${flock(r.hens)} ${signed(r.balances[i])}`).join(", ");
}

function draw() {
  if (!form()) return;
  const f = read(), r = run(f);
  drawVerdict(f, r); drawFlocks(f); drawChart(f); drawWeek(f); drawMonths(f, r);
}

function setField(el, value) {
  el.value = String(value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

document.body.addEventListener("input", (e) => { if (e.target.closest?.("#figures-form")) draw(); });
document.body.addEventListener("click", (e) => {
  const step = e.target.closest?.("#figures-form .step"), pick = e.target.closest?.("#flock-rows .pick");
  if (step) {
    const el = form().elements[step.dataset.for], by = Number(step.dataset.by);
    const next = Math.round((lastGood[el.name] + by) * 100) / 100;
    setField(el, Math.min(Number(el.max), Math.max(Number(el.min), next)));
  } else if (pick) {
    setField(form().elements.hens, pick.dataset.hens);
    document.querySelector(`#flock-rows [data-hens="${pick.dataset.hens}"]`)?.focus();
  }
});
const pointed = (e) => {
  if (!e.target.closest?.("#chart") || !chart) return;
  const px = e.clientX - $("chart").getBoundingClientRect().left;
  const i = Math.round(((px - chart.pad.l) / (chart.W - chart.pad.l - chart.pad.r)) * chart.n) - 1;
  readout(Math.max(0, Math.min(chart.n - 1, i)));
};
document.body.addEventListener("pointermove", pointed);
document.body.addEventListener("pointerdown", pointed);

let width = 0;
const watch = new ResizeObserver(() => {
  const w = $("chart")?.clientWidth;
  if (w && w !== width) { width = w; drawChart(read()); }
});
document.addEventListener("lf-page-interface", () => { draw(); watch.observe($("chart")); });
draw();
