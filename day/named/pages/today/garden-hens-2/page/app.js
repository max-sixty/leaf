const $ = (id) => document.getElementById(id);
const IDS = ["hens","summer","winter","gate","eat","feed","shop","coop","hen","grams","bedding"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const WORDS = ["no","one","two","three","four","five","six","seven","eight","nine","ten"];
const word = (n) => WORDS[n] ?? String(n);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const flock = (n) => `${word(n)} hen${n === 1 ? "" : "s"}`;
const whole = (n) => { const r = Math.round(n); return `${r < 0 ? "−" : ""}£${Math.abs(r).toLocaleString("en-GB")}`; };
const pence = (n) => { const r = Math.round(n * 100) / 100; return `${r < 0 ? "−" : ""}£${Math.abs(r).toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2})}`; };
const num = (n) => String(+n.toFixed(1));
const LIMIT = 300; // 25 years of months
const when = (i) => ({ m: (i + 3) % 12, y: 2027 + Math.floor((i + 3) / 12) });
const name = (i) => `${MONTHS[when(i).m]} ${when(i).y}`;
const isSummer = (i) => when(i).m >= 3 && when(i).m <= 8;
const weeksIn = (i) => new Date(Date.UTC(when(i).y, when(i).m + 1, 0)).getUTCDate() / 7;
const good = {};
let last;

function read() {
  for (const id of IDS) {
    const el = $(id), v = el.valueAsNumber, min = +el.min, max = +el.max;
    const ok = Number.isFinite(v) && v >= min && v <= max && (id !== "hens" || Number.isInteger(v));
    if (ok) good[id] = v; else good[id] ??= +el.defaultValue;
    el.setAttribute("aria-invalid", String(!ok));
    el.setAttribute("aria-describedby", `bad-${id}`);
    const bad = $(`bad-${id}`);
    bad.hidden = ok;
    bad.textContent = ok ? "" : `Needs a ${id === "hens" ? "whole " : ""}number from ${min} to ${max}. Still using ${good[id]}.`;
  }
  return { ...good, saving: $("saving").checked };
}

function week(f, summer) {
  const laid = f.hens * (summer ? f.summer : f.winter), eaten = Math.min(laid, f.eat), sold = laid - eaten;
  const takings = sold / 6 * f.gate, saved = f.saving ? eaten / 6 * f.shop : 0;
  const feed = f.hens * f.grams * 7 / 1000 * f.feed / 20, bedding = f.bedding * 12 / 365.25 * 7;
  return { laid, eaten, sold, takings, saved, feed, bedding, left: takings + saved - feed - bedding };
}

// renew: buy a fresh flock every so many months (0 = never)
function run(f, renew = 0) {
  const s = week(f, true), w = week(f, false), start = f.coop + f.hens * f.hen, at = [];
  let b = -start;
  for (let i = 0; i < LIMIT; i++) {
    if (renew && i && i % renew === 0) b -= f.hens * f.hen;
    const k = isSummer(i) ? s : w;
    b += weeksIn(i) * (k.takings + k.saved - k.feed) - f.bedding;
    at.push(b);
  }
  const ok = (x) => x >= -1e-6;
  const first = at.findIndex(ok);
  let clear = LIMIT;
  while (clear > 0 && ok(at[clear - 1])) clear--;
  const yearly = (s.takings + s.saved - s.feed + w.takings + w.saved - w.feed) * 365.25 / 14 - 12 * f.bedding;
  return { f, s, w, start, at, first, clear: first >= 0 && clear < LIMIT ? clear : -1, yearly, year1: at[11] + start };
}

const straight = (r) => r.first >= 0 ? name(r.first) : r.yearly > 0.5 ? "Over 25 years" : "Never";

function after(i) {
  const n = i + 1, y = Math.floor(n / 12), m = n % 12;
  return [y && `${word(y)} year${y > 1 ? "s" : ""}`, m && `${word(m)} month${m > 1 ? "s" : ""}`].filter(Boolean).join(" and ");
}

function drawAnswer(r) {
  const { f } = r, more = [];
  let head, sub;
  if (r.first >= 0) {
    head = `Straight by the end of ${name(r.first)}`;
    sub = `That is ${after(r.first)} after you start, with ${flock(f.hens)} and ${whole(r.start)} to earn back.`;
    if (r.clear < 0) sub += ` It doesn’t last: later losses put you back in the red.`;
    else if (r.clear > r.first) sub += ` You would dip back into the red after that, and be clear for good by the end of ${name(r.clear)}.`;
  } else if (r.yearly > 0.5) {
    head = "Not straight within 25 years";
    sub = `With ${flock(f.hens)} you spend ${whole(r.start)} to start, and an average year leaves only ${pence(r.yearly)} to pay it back.`;
  } else {
    head = "Never straight on these figures";
    sub = r.yearly < -0.5
      ? `With ${flock(f.hens)} you spend ${whole(r.start)} to start, then the first year costs ${whole(-r.year1)} more than it brings in, and later years much the same.`
      : `With ${flock(f.hens)} you spend ${whole(r.start)} to start, and an average year only just covers its own costs.`;
  }
  if (r.first >= 48) {
    const n = run(f, 48);
    more.push(`That relies on the same hens laying just as well all that time. Buy a fresh flock every four years and ${n.first >= 0 ? `it becomes ${name(n.first)}` : n.yearly - f.hens * f.hen / 4 > 0.5 ? "it takes more than 25 years" : "you are never straight"}.`);
  }
  $("answer").innerHTML = `<strong id="answer-head">${head}</strong><p id="answer-why">${sub}</p>${more.map((t) => `<p id="answer-age">${t}</p>`).join("")}`;
}

function drawClaims(r) {
  const { f } = r, sep = r.at[5];
  let you;
  if (sep >= -1e-6) you = `<b>You are right.</b><p>At the end of September 2027 you would be ${whole(sep)} up, hens included.</p>`;
  else {
    const boxes = r.s.sold / 6 * [0,1,2,3,4,5].reduce((t, i) => t + weeksIn(i), 0);
    const need = boxes > 0 ? Math.ceil((f.gate - sep / boxes) * 100 - 1e-6) / 100 : 0;
    const coop = f.coop > 0 && sep + f.hens * f.hen >= 0;
    you = `<b>${coop ? "The coop, yes, but not the hens." : "Not by then."}</b><p>At the end of September 2027 you would still be ${-sep < 0.5 ? "a few pence" : whole(-sep)} down. ${boxes > 0 ? `To be straight by then you would have to sell at ${pence(need)} for six.` : "You eat every egg they lay, so there are none to sell."}</p>`;
  }
  const other = run({ ...f, saving: !f.saving });
  const o = other.first >= 0 ? `it would be ${name(other.first)}` : other.yearly > 0.5 ? "it would take over 25 years" : "it would never pay";
  const his = r.first >= 0
    ? (r.clear < 0 ? ["Not quite, but he has a point.", `You would be straight in ${name(r.first)}, then slip back.`] : [r.first >= 24 ? `It does pay, but it takes ${word(Math.floor((r.first + 1) / 12))} years.` : "Not on these figures.", `You would be straight by the end of ${name(r.first)}.`])
    : r.yearly > 0.5 ? ["As good as right.", "It would take more than 25 years."] : ["He is right.", "The hens don’t cover their own keep, let alone the coop."];
  $("claims").innerHTML = `<article id="claim-yours"><h2>You: paid for by the end of the summer</h2>${you}</article>
<article id="claim-his"><h2>Your husband: it will never pay</h2><b>${his[0]}</b><p>${his[1]} ${f.saving ? "Leave out the eggs you eat, as he would, and" : "Count the eggs you eat as a saving, as you would, and"} ${o}.</p></article>`;
}

function drawFlocks(rs, mine) {
  $("flock-rows").innerHTML = rs.map((r) => `<tr id="flock-${r.f.hens}"${r === mine ? ' class="mine"' : ""}><th scope="row">${r.f.hens}</th><td>${whole(r.start)}</td><td>${whole(r.year1)}</td><td>${(r.s.sold / 6).toFixed(1)}</td><td>${straight(r)}</td></tr>`).join("");
  const three = [4, 6, 8].map((n) => rs.find((r) => r.f.hens === n)), [four, six, eight] = three;
  const paying = three.filter((r) => r.first >= 0);
  let t;
  if (paying.length) {
    const soon = Math.min(...paying.map((r) => r.first));
    const best = paying.filter((r) => r.first === soon).sort((a, b) => b.yearly - a.yearly)[0];
    t = `<b>${cap(word(best.f.hens))} is the most sensible of the three</b>, straight by the end of ${name(best.first)}.`;
  } else {
    const best = [...three].sort((a, b) => b.yearly - a.yearly || a.start - b.start)[0];
    t = best.yearly > 0.5 ? `<b>${cap(word(best.f.hens))} comes nearest</b>, but none of the three is straight within 25 years.`
      : `<b>None of the three ever pays.</b> ${cap(word(best.f.hens))} loses least in a year.`;
  }
  const d = eight.yearly - six.yearly, c = eight.start - six.start;
  t += ` Going from six to eight costs ${whole(c)} more at the start and leaves you ${whole(Math.abs(d))} a year ${d >= 0 ? "better" : "worse"} off.`;
  if (d > 0 && eight.s.sold > six.s.sold) t += ` That only holds if you can find buyers for ${num(eight.s.sold / 6)} boxes a week in summer, against ${num(six.s.sold / 6)} with six hens.`;
  $("flock-advice").innerHTML = t;
}

function drawWeek(r) {
  const { s, w, f } = r;
  const row = (id, label, a, b, cls = "") => `<tr id="week-${id}"${cls}><th scope="row">${label}</th><td>${a}</td><td>${b}</td></tr>`;
  $("week-hens").textContent = cap(flock(f.hens));
  $("week-rows").innerHTML = row("laid", "Eggs laid", num(s.laid), num(w.laid)) + row("eaten", "Eggs you eat", num(s.eaten), num(w.eaten)) + row("sold", "Eggs left to sell", num(s.sold), num(w.sold))
    + row("takings", "Taken at the gate", pence(s.takings), pence(w.takings))
    + row("saved", f.saving ? "Saved on eggs you’d have bought" : "Saved on eggs (not counted)", pence(s.saved), pence(w.saved))
    + row("feed", "Feed", pence(-s.feed), pence(-w.feed)) + row("bedding", "Bedding and bits", pence(-s.bedding), pence(-w.bedding))
    + row("left", "Left over", pence(s.left), pence(w.left), ' class="total"');
}

function drawYears(rs) {
  $("year-head").innerHTML = `<tr><th scope="col">End of</th>${rs.map((r) => `<th scope="col">${r.f.hens} hen${r.f.hens === 1 ? "" : "s"}</th>`).join("")}</tr>`;
  $("year-rows").innerHTML = Array.from({ length: 20 }, (_, k) => k * 6 + 5).map((i) => `<tr id="end-${i}"><th scope="row">${name(i)}</th>${rs.map((r) => `<td>${whole(r.at[i])}</td>`).join("")}</tr>`).join("");
}

let geo;
function drawChart(rs, mine) {
  const W = $("chart").clientWidth, H = 300, L = 62, R = 66, T = 14, B = 30;
  if (!W) return;
  const all = rs.flatMap((r) => [-r.start, ...r.at.slice(0, 120)]);
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const raw = (hi - lo || 1) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw);
  const pad = (hi - lo || 1) * 0.04; lo -= pad; hi += pad;
  const x = (i) => L + (i + 1) / 120 * (W - L - R), y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  let g = "";
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    const z = Math.abs(v) < step / 2;
    g += `<line class="${z ? "zero" : "grid"}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 5}" text-anchor="end">${z ? "£0" : whole(v)}</text>`;
  }
  // ticks stand at each 1 April
  for (let k = 0; k <= 10; k += W < 560 ? 5 : 2) g += `<text id="tick-${2027 + k}" x="${x(k * 12 - 1)}" y="${H - 6}" text-anchor="${k ? "middle" : "start"}">${W < 560 ? "" : "Apr "}${2027 + k}</text>`;
  const order = [...rs].sort((a, b) => (a === mine) - (b === mine));
  for (const r of order) g += `<path id="line-${r.f.hens}"${r === mine ? ' class="mine"' : ""} d="M${x(-1)},${y(-r.start)}${r.at.slice(0, 120).map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")}"><title>${flock(r.f.hens)}</title></path>`;
  const ends = rs.map((r) => ({ r, y: y(r.at[119]) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 17); });
  let floor = H - B; for (const e of [...ends].reverse()) { e.y = Math.min(e.y, floor); floor = e.y - 17; }
  for (const e of ends) g += `<text id="label-${e.r.f.hens}"${e.r === mine ? ' class="mine"' : ""} x="${W - R + 8}" y="${e.y + 5}">${e.r.f.hens} hen${e.r.f.hens === 1 ? "" : "s"}</text>`;
  if (mine.first >= 0 && mine.first < 120) g += `<circle id="straight-point" r="6" cx="${x(mine.first)}" cy="${y(mine.at[mine.first])}"><title>Straight, ${name(mine.first)}</title></circle>`;
  g += `<line class="cursor" id="cursor" y1="${T}" y2="${H - B}"/>`;
  $("chart").innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Balance over ten years for ${rs.map((r) => r.f.hens).join(", ")} hens. The figures are in the table below.">${g}</svg>`;
  geo = { x, L, span: W - L - R };
}

function drawMonth() {
  if (!last || !geo) return;
  const i = +$("month").value, { rs, mine } = last;
  $("month").setAttribute("aria-valuetext", name(i));
  $("cursor").setAttribute("x1", geo.x(i)); $("cursor").setAttribute("x2", geo.x(i));
  $("readout").innerHTML = `End of ${name(i)}: ` + rs.map((r) => { const t = `${r.f.hens} hen${r.f.hens === 1 ? "" : "s"} ${whole(r.at[i])}`; return r === mine ? `<b>${t}</b>` : `<span>${t}</span>`; }).join(", ");
}

// Leaf may write a price back as 1.8, so give the pennies their nought again
function tidy(el) {
  const places = (el.defaultValue.split(".")[1] ?? "").length;
  if (!places || el === document.activeElement || !Number.isFinite(el.valueAsNumber)) return;
  const t = el.valueAsNumber.toFixed(places);
  if (+t === el.valueAsNumber && t !== el.value) el.value = t;
}

function draw() {
  IDS.forEach((id) => tidy($(id)));
  const f = read();
  const rs = [...new Set([4, 6, 8, f.hens])].sort((a, b) => a - b).map((hens) => run({ ...f, hens }));
  const mine = rs.find((r) => r.f.hens === f.hens);
  last = { rs, mine };
  drawAnswer(mine); drawClaims(mine); drawFlocks(rs, mine); drawWeek(mine); drawYears(rs); drawChart(rs, mine); drawMonth();
}

document.body.addEventListener("input", (e) => {
  if (e.target.id === "month") drawMonth();
  else if (e.target.closest("#figures")) draw();
});
document.body.addEventListener("click", (e) => {
  const b = e.target.closest("#figures .step");
  if (!b) return;
  const el = $(b.dataset.for), by = +b.dataset.by;
  const from = Number.isFinite(el.valueAsNumber) ? el.valueAsNumber : good[el.id];
  const v = Math.min(+el.max, Math.max(+el.min, from + by));
  el.value = v.toFixed((el.defaultValue.split(".")[1] ?? "").length || (Number.isInteger(+v.toFixed(2)) ? 0 : 1));
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
document.body.addEventListener("pointermove", (e) => {
  if (!geo || !e.target.closest?.("#chart")) return;
  const at = (e.clientX - $("chart").getBoundingClientRect().left - geo.L) / geo.span;
  $("month").value = Math.min(119, Math.max(0, Math.round(at * 120) - 1));
  drawMonth();
});
document.body.addEventListener("focusout", (e) => { if (e.target.matches?.("#figures input[type=number]")) setTimeout(() => tidy(e.target)); });
document.body.addEventListener("reset", (e) => { if (e.target.id === "figures") setTimeout(draw); });
const size = new ResizeObserver(() => { if (last) { drawChart(last.rs, last.mine); drawMonth(); } });
document.addEventListener("lf-page-interface", () => { draw(); requestAnimationFrame(() => IDS.forEach((id) => tidy($(id)))); size.observe($("chart")); });
draw();
