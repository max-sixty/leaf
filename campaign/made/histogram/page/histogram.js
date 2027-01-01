import { times } from "/page/times.js";

const TOTAL = times.length;
const sorted = [...times].sort((a, b) => a - b);
// Nearest rank: the smallest time that at least p of all responses are at or under.
const rank = (p) => sorted[Math.ceil(p * TOTAL) - 1];
const MEDIAN = (sorted[TOTAL / 2 - 1] + sorted[TOTAL / 2]) / 2;
const P95 = rank(0.95);
const LOG_START = 10; // where a log axis starts when the range starts at 0

const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (n) => (n > 0 && n / TOTAL < 0.001 ? "under 0.1%" : `${((100 * n) / TOTAL).toFixed(1)}%`);
const plural = (n) => `${fmt(n)} response${n === 1 ? "" : "s"}`;
let shown; // the last histogram that could be drawn

function read() {
  const f = $("settings").elements;
  const log = f.axis.value === "log";
  $("bin-linear").hidden = log;
  $("bin-log").hidden = !log;
  f["bin-ms"].disabled = log;
  f["bins-per-tenfold"].disabled = !log;
  for (const s of $("settings").querySelectorAll("[data-for]")) {
    const n = $(s.dataset.for);
    if (n.value !== "" && s !== document.activeElement) s.value = n.value;
  }
  const from = f.from.valueAsNumber, to = f.to.valueAsNumber;
  const start = log && from < 1 ? LOG_START : from;
  f.to.setCustomValidity(start >= to ? "The range has to end after it starts." : "");
  const size = f[log ? "bins-per-tenfold" : "bin-ms"];
  const bad = !f.from.checkValidity() ? "Start the range between 0 and 9,999 ms."
    : f.to.validity.customError ? `End the range after ${fmt(start)} ms.`
    : !f.to.checkValidity() ? "End the range at 10,000 ms or less."
    : !size.checkValidity() ? (log ? "Use 3 to 60 bins per tenfold." : "Use a bin width of 5 to 500 ms.") : "";
  return { log, from, to, start, size: size.valueAsNumber, median: f.median.checked, p95: f.p95.checked, bad };
}

function bin(s) {
  let n, edge, at, end = s.to;
  if (s.log) {
    // Equal steps in ratio, adjusted slightly so a whole number of them fills the range.
    const span = Math.log10(s.to / s.start);
    n = Math.max(1, Math.round(span * s.size));
    edge = (i) => s.start * 10 ** ((span * i) / n);
    at = (v) => (Math.log10(v / s.start) * n) / span;
  } else {
    // Whole bins only: a cut-off last bin would read as a drop in responses.
    n = Math.ceil((s.to - s.start) / s.size);
    end = s.start + n * s.size;
    edge = (i) => s.start + i * s.size;
    at = (v) => (v - s.start) / s.size;
  }
  const counts = new Array(n).fill(0);
  let faster = 0, slower = 0;
  for (const v of times) {
    if (v < s.start) faster++;
    else if (v > end) slower++;
    else counts[Math.min(n - 1, Math.floor(at(v) + 1e-9))]++;
  }
  return { ...s, n, end, edge, counts, faster, slower, step: s.log ? (s.to / s.start) ** (1 / n) : 0 };
}

function niceStep(max, wanted) {
  const raw = max / wanted, p = 10 ** Math.floor(Math.log10(raw));
  return p * [1, 2, 5, 10].find((m) => m * p >= raw - 1e-9);
}

function timeTicks(h, width) {
  if (!h.log) {
    const step = Math.max(1, niceStep(h.end - h.start, width / 85));
    const out = [];
    for (let t = Math.ceil(h.start / step) * step; t <= h.end + 1e-9; t += step) out.push(t);
    return out;
  }
  const collect = (ms) => {
    const out = [];
    for (let p = 1; p <= 10000; p *= 10) for (const m of ms) if (m * p >= h.start - 1e-9 && m * p <= h.end + 1e-9) out.push(m * p);
    return out;
  };
  const fits = (t) => t.every((v, i) => !i || (Math.log(v / t[i - 1]) / Math.log(h.end / h.start)) * width >= 44);
  const sets = [[1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 5], [1, 3], [1]].map(collect);
  const t = sets.find(fits) ?? sets[3];
  return t.length > 1 ? t : [Math.ceil(h.start), Math.floor(h.end)];
}

const edgeText = (h, i) => `${fmt(h.edge(i))}–${fmt(h.edge(i + 1))} ms`;

function draw() {
  if (!$("settings") || !$("plot")) return;
  const s = read();
  const hint = $("range-hint");
  hint.classList.toggle("wrong", !!s.bad);
  if (s.bad) hint.textContent = `${s.bad} The chart shows your last working settings.`;
  else shown = bin(s);
  const h = shown;
  if (!h) return;
  if (!s.bad)
    hint.textContent = h.log && h.start !== h.from ? `A log axis can’t start at 0, so it starts at ${LOG_START} ms.`
      : h.end !== h.to ? `The axis runs on to ${fmt(h.end)} ms so that the last bin is whole.` : "";
  $("bin-hint").textContent = h.log
    ? `Each bin ends ${((h.step - 1) * 100).toFixed(h.step < 1.1 ? 1 : 0)}% above where it starts. ${h.n} ${h.n === 1 ? "bin" : "bins"}.`
    : `${h.n} ${h.n === 1 ? "bin" : "bins"}.`;

  const marks = [h.median && "median", h.p95 && "p95"].filter(Boolean);
  if (!s.bad)
    $("summary").textContent = `${h.log ? `Log axis, ${h.size} bins per tenfold` : `Linear axis, ${fmt(h.size)} ms bins`}, `
      + `${fmt(h.start)}–${fmt(h.end)} ms, ${marks.length ? `${marks.join(" and ")} marked` : "nothing marked"}.`;

  const out = [h.faster && `${fmt(h.faster)} faster (${pct(h.faster)})`, h.slower && `${fmt(h.slower)} slower (${pct(h.slower)})`].filter(Boolean);
  $("outside").textContent = (out.length ? `Outside this range: ${out.join(", ")}. ` : `All ${fmt(TOTAL)} responses are in this range. `)
    + "Median and p95 always count every response.";

  drawPlot(h);
  drawTable(h);
}

function drawPlot(h) {
  const box = $("plot"), W = box.clientWidth, H = box.clientHeight;
  if (!W || !H) return;
  const L = 46, R = 14, T = 78, B = 46, w = W - L - R, base = H - B;
  const x = (v) => L + w * (h.log ? Math.log(v / h.start) / Math.log(h.end / h.start) : (v - h.start) / (h.end - h.start));
  const peak = Math.max(...h.counts, 1);
  const step = Math.max(1, niceStep(peak, H > 320 ? 6 : 4)), top = Math.ceil(peak / step) * step;
  const y = (c) => base - ((base - T) * c) / top;
  const p = [];
  for (let c = 0; c <= top; c += step)
    p.push(`<line class="${c ? "grid" : "base"}" x1="${L}" x2="${W - R}" y1="${y(c)}" y2="${y(c)}"/><text x="${L - 8}" y="${y(c) + 4}" text-anchor="end">${fmt(c)}</text>`);
  p.push(`<text id="count-axis" x="0" y="13">Responses per bin</text>`);
  for (let i = 0; i < h.n; i++) {
    const a = x(h.edge(i)), b = x(h.edge(i + 1)), bw = b - a, c = h.counts[i];
    const gap = bw > 8 ? 2 : bw > 3 ? 1 : 0, r = Math.min(3, (bw - gap) / 4, base - y(c));
    const l = a + gap / 2, e = b - gap / 2, t = y(c);
    p.push(`<g class="bin" id="bin-${Math.round(h.edge(i))}-${Math.round(h.edge(i + 1))}" data-i="${i}">`
      + `<rect class="hit" x="${a}" y="${T}" width="${bw}" height="${base - T}"/>`
      + (c ? `<path class="bar" d="M${l} ${base}V${t + r}Q${l} ${t} ${l + r} ${t}H${e - r}Q${e} ${t} ${e} ${t + r}V${base}Z"/>` : "") + "</g>");
  }
  for (const t of timeTicks(h, w)) {
    const tx = x(t);
    p.push(`<line class="base" x1="${tx}" x2="${tx}" y1="${base}" y2="${base + 5}"/><text x="${Math.min(tx, W - 18)}" y="${base + 20}" text-anchor="middle">${fmt(t)}</text>`);
  }
  p.push(`<text id="time-axis" x="${W - R}" y="${H - 4}" text-anchor="end">Response time, ms${h.log ? " (log scale)" : ""}</text>`);
  const mark = (on, cls, name, v, row) => {
    if (!on) return;
    const words = `${name} ${fmt(v)} ms`, ly = 34 + row * 18;
    if (v < h.start || v > h.end) {
      const right = v > h.end;
      p.push(`<text id="mark-${cls}-label" class="mark-label" x="${right ? W - R : L}" y="${ly}" text-anchor="${right ? "end" : "start"}">${right ? `${words}, off the chart →` : `← ${words}, off the chart`}</text>`);
      return;
    }
    const mx = x(v), flip = mx > W - 130;
    p.push(`<line id="mark-${cls}-line" class="mark ${cls}" x1="${mx}" x2="${mx}" y1="${ly - 10}" y2="${base}"/>`
      + `<text id="mark-${cls}-label" class="mark-label" x="${mx + (flip ? -7 : 7)}" y="${ly}" text-anchor="${flip ? "end" : "start"}">${words}</text>`);
  };
  mark(h.median, "median", "Median", MEDIAN, 0);
  mark(h.p95, "p95", "p95", P95, 1);
  const label = `Histogram of ${fmt(TOTAL)} invented response times, ${fmt(h.start)} to ${fmt(h.end)} ms on a ${h.log ? "log" : "linear"} axis. Median ${fmt(MEDIAN)} ms, p95 ${fmt(P95)} ms.`;
  box.innerHTML = `<svg id="histogram-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${p.join("")}</svg><div id="tip" hidden></div>`;
}

function drawTable(h) {
  if (!$("bins").open) return;
  $("bin-rows").innerHTML = h.counts.map((c, i) => `<tr><td>${edgeText(h, i)}</td><td class="n">${fmt(c)}</td><td class="n">${pct(c)}</td></tr>`).join("");
}

function tip(event) {
  const box = $("plot"), el = $("tip");
  if (!el) return;
  const g = event.target.closest?.("#plot .bin");
  el.hidden = !g;
  if (!g) return;
  const i = +g.dataset.i, c = shown.counts[i], r = box.getBoundingClientRect();
  el.innerHTML = `<b>${plural(c)}</b>${edgeText(shown, i)}, ${pct(c)}`;
  const px = event.clientX - r.left;
  el.style.left = `${px + 14 + el.offsetWidth > r.width ? Math.max(0, px - 14 - el.offsetWidth) : px + 14}px`;
  el.style.top = `${Math.max(80, event.clientY - r.top - 50)}px`;
}

document.body.addEventListener("input", (e) => {
  if (!e.target.closest("#settings")) return;
  const twin = e.target.dataset.for && $(e.target.dataset.for);
  if (twin) {
    // A slider has no name of its own: its number field is what gets recorded.
    if (twin.value !== e.target.value) {
      twin.value = e.target.value;
      twin.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return;
  }
  draw();
});
document.body.addEventListener("reset", (e) => { if (e.target.id === "settings") setTimeout(draw); });
document.body.addEventListener("toggle", (e) => { if (e.target.id === "bins" && shown) drawTable(shown); }, true);
document.body.addEventListener("pointermove", tip);
document.body.addEventListener("pointerdown", tip);

const size = new ResizeObserver(() => shown && drawPlot(shown));
document.addEventListener("lf-page-interface", () => { size.observe($("plot")); draw(); });
draw();
