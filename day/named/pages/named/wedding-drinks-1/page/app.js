const $ = (id) => document.getElementById(id);
const IDS = ["drinkers","sober","hours","first","after","winepct","beerpct","fizzpct","wine","fizz","beer","cork","budget","pkg","soft","wineg","fizzg","deeb"];
const last = {}; // last usable value of each field, for a box being retyped
const EPS = 1e-6;

function read() {
  for (const id of IDS) {
    const n = $(id).value.trim() === "" ? NaN : Number($(id).value);
    const least = id === "wineg" || id === "fizzg" ? 0.5 : 0;
    if (Number.isFinite(n) && n >= least) last[id] = id === "deeb" ? Math.floor(n) : n;
    else if (!(id in last)) last[id] = Number($(id).defaultValue);
  }
  return { ...last };
}

const up = (x) => Math.ceil(x - EPS);
const each = (s) => s.first * Math.min(1, s.hours) + s.after * Math.max(0, s.hours - 1);
function cost(s, wineBottles) {
  const n = s.drinkers * each(s);
  const g = { wine: n * s.winepct / 100, beer: n * s.beerpct / 100, fizz: n * s.fizzpct / 100 };
  const b = { wine: wineBottles ?? up(g.wine / s.wineg), beer: up(g.beer), fizz: up(g.fizz / s.fizzg) };
  const p = { wine: b.wine * s.wine, beer: b.beer * s.beer, fizz: b.fizz * s.fizz };
  const c = { wine: b.wine * s.cork, fizz: b.fizz * s.cork };
  return { n, g, b, p, c, corkage: c.wine + c.fizz, total: p.wine + p.beer + p.fizz + c.wine + c.fizz + s.soft };
}
const pack = (s) => (s.drinkers + s.sober) * s.pkg;

const nf = (n, d = 0) => n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
const p2 = (n) => "£" + nf(n, 2);
const gbp = (n) => { const a = Math.abs(n); return a > EPS && a < 10 ? p2(a) : "£" + nf(a); };
const s1 = (n) => nf(n, Number.isInteger(Math.round(n * 10) / 10) ? 0 : 1);
const plural = (n, w) => `${nf(n)} ${w}${n === 1 ? "" : "s"}`;
function clock(h) {
  const m = (16 * 60 + Math.round(h * 60)) % 1440, H = Math.floor(m / 60), M = m % 60;
  if (!M && H === 0) return "midnight";
  return `${H % 12 || 12}${M ? ":" + String(M).padStart(2, "0") : ""}${H >= 12 ? "pm" : "am"}`;
}

// Each lever lists its settings from today's towards cheaper (dir -1) or dearer (dir 1).
const steps = (from, to, st) => {
  const out = [], n = Math.floor(Math.abs(to - from) / st + EPS), d = to < from ? -1 : 1;
  // sit on round multiples of the step, starting strictly past `from`
  const k0 = d < 0 ? Math.ceil(from / st - EPS) - 1 : Math.floor(from / st + EPS) + 1;
  for (let i = 0; i <= n + 1; i++) { const v = Math.round((k0 + d * i) * st * 100) / 100; if (d < 0 ? v >= to - EPS : v <= to + EPS) out.push(v); }
  return out;
};
const single = (id, st, max) => (s, d) => steps(s[id], d < 0 ? 0 : Math.max(max, s[id]), st).map((v) => ({ [id]: v }));
const hoursStep = (s, d) => steps(s.hours, d < 0 ? 1 : 10, 0.5).map((v) => ({ hours: v }));
const toBeer = (id) => (s, d) => steps(s[id], d < 0 ? 0 : s[id] + s.beerpct, 1).map((v) => ({ [id]: v, beerpct: s.beerpct + s[id] - v }));
const LEVERS = [
  { id: "cork", name: "Haggle the corkage down", up: "Corkage", opts: single("cork", 0.05, 100), fmt: (s) => `${p2(s.cork)} a bottle` },
  { id: "swap", name: "Swap some wine for beer", up: "Wine instead of beer", opts: toBeer("winepct"), fmt: (s) => `wine ${s.winepct}%, beer ${s.beerpct}%` },
  { id: "both", name: "A bit of each of those two", up: null,
    opts: (s, d) => d > 0 ? [] : Array.from({ length: 100 }, (_, i) => {
      const t = (i + 1) / 100, w = Math.round(s.winepct * (1 - t));
      return { cork: Math.round(s.cork * (1 - t) * 20) / 20, winepct: w, beerpct: s.beerpct + s.winepct - w }; }),
    fmt: (s) => `corkage ${p2(s.cork)}, wine ${s.winepct}%, beer ${s.beerpct}%` },
  { id: "wine", name: "Buy cheaper wine", up: "Wine price", opts: single("wine", 0.05, 100), fmt: (s) => `${p2(s.wine)} a bottle` },
  { id: "after", name: "Drink a little less", up: "Drinks an hour after the first", opts: single("after", 0.1, 3), fmt: (s) => `${nf(s.after, 1)} an hour after the first` },
  { id: "hours", name: "Stop serving earlier", up: "Serving time", opts: hoursStep, fmt: (s) => `until ${clock(s.hours)}` },
  { id: "drinkers", name: "Have fewer drinkers", up: "Drinkers", opts: single("drinkers", 1, 120), fmt: (s) => plural(s.drinkers, "drinker") },
  { id: "fizz", name: "Swap fizz for beer", up: "Fizz instead of beer", opts: toBeer("fizzpct"), fmt: (s) => `fizz ${s.fizzpct}%, beer ${s.beerpct}%` },
];
const undo = {}; // lever id -> { before, after }

function solve(L, s) {
  const base = cost(s).total, fits = (x) => x <= s.budget + EPS;
  if (!fits(base)) {
    const opts = L.opts(s, -1).map((o) => ({ ...s, ...o }));
    const hit = opts.find((o) => fits(cost(o).total));
    return hit ? { over: true, s: hit, total: cost(hit).total } : { over: true, short: opts.length ? Math.min(base, cost(opts.at(-1)).total) : base };
  }
  let best = null, capped = true;
  for (const o of L.opts(s, 1)) { const x = { ...s, ...o }; if (!fits(cost(x).total)) { capped = false; break; } best = x; }
  return { over: false, s: best, capped };
}

function row(id) {
  let r = $("lever-" + id);
  if (!r) {
    r = document.createElement("div"); r.className = "lever"; r.id = "lever-" + id;
    r.innerHTML = '<b class="what"></b><span class="to"></span><span class="tot"></span><span class="act"><button type="button" class="try"></button></span>';
    $("lever-list").append(r);
  }
  return r;
}

function drawLevers(s, total) {
  const over = total > s.budget + EPS;
  if (!over) $("levers-h").textContent = `You’re under ${gbp(s.budget)}. Here’s how far each thing could go`;
  let ways = 0;
  for (const L of LEVERS) {
    const r = row(L.id), a = solve(L, s), b = r.querySelector("button"), u = undo[L.id];
    const on = u && Object.keys(u.after).every((k) => Math.abs(s[k] - u.after[k]) < EPS);
    let to, tot = "", ok = false;
    if (a.over && a.s) { ok = true; ways++; to = `${L.fmt(s)} → <strong>${L.fmt(a.s)}</strong>`; tot = gbp(a.total); }
    else if (a.over) to = `<span class="none">Not enough by itself: ${a.short < total - EPS ? `still ${gbp(a.short - s.budget)} over` : "nothing left to cut"}</span>`;
    else if (!L.up) to = '<span class="none">Not needed</span>';
    else if (!a.s) to = `${L.fmt(s)}, <span class="none">no room for more</span>`;
    else to = a.capped ? `${L.fmt(s)}, <span class="none">plenty of room</span>` : `${L.fmt(s)}, could be <strong>${L.fmt(a.s)}</strong>`;
    r.querySelector(".what").textContent = over || !L.up ? L.name : L.up;
    r.querySelector(".to").innerHTML = to;
    r.querySelector(".tot").textContent = tot;
    b.textContent = on ? "Put it back" : "Try it";
    b.toggleAttribute("data-on", !!on);
    b.setAttribute("aria-label", `${b.textContent}: ${L.name}`);
    b.style.visibility = on || ok ? "visible" : "hidden";
    r.solution = ok ? a.s : null;
  }
  const pkgFit = s.budget / (s.drinkers + s.sober);
  if (over) $("levers-h").textContent = ways ? `${["", "One way", "Two ways", "Three ways", "Four ways", "Five ways", "Six ways", "Seven ways", "Eight ways"][ways]} to get under ${gbp(s.budget)}` : "No single change gets you under budget";
  $("levers-p").textContent = (over ? "Each row changes one thing and leaves the rest as you’ve set it. The figure is the new total for bringing your own. " : "")
    + (Number.isFinite(pkgFit) ? `The package ${pack(s) > s.budget + EPS ? "would have to drop to" : "fits the budget up to"} ${p2(Math.floor(pkgFit * 100 + EPS) / 100)} a head.` : "");
}

function drawBars(s, c, pk) {
  const max = Math.max(1500, Math.ceil(Math.max(c.total, pk, s.budget) * 1.03 / 250) * 250);
  const seg = (id, name, v) => v > 0 ? `<div class="seg ${id}" id="seg-${id}" style="width:${v / max * 100}%" title="${name}: ${p2(v)}">${v / max > 0.085 ? `<span>${name}<br>${gbp(v)}</span>` : ""}</div>` : "";
  const x = s.budget / max * 100;
  const small = [["wine", "Wine", c.p.wine], ["beer", "Beer", c.p.beer], ["fizz", "Fizz", c.p.fizz], ["softd", "Soft drinks", s.soft], ["cork", "Corkage", c.corkage]]
    .filter(([, , v]) => v > 0 && v / max <= 0.085).map(([k, n, v]) => `<span><i class="sw ${k}"></i>${n} ${gbp(v)}</span>`).join("");
  $("bars").innerHTML = `<div class="barname">Bring your own</div>
<div class="bar" id="bar-byo">${seg("wine", "Wine", c.p.wine)}${seg("beer", "Beer", c.p.beer)}${seg("fizz", "Fizz", c.p.fizz)}${seg("softd", "Soft drinks", s.soft)}${seg("cork", "Corkage", c.corkage)}</div>
<div class="key">${small}</div>
<div class="barname">Venue package</div>
<div class="bar" id="bar-pkg">${seg("pkg", "Package", pk)}</div>
<div class="line${x > 60 ? " r" : ""}" id="budget-line" style="left:${x}%"><span>Budget ${gbp(s.budget)}</span></div>`;
}

function drawSlack(s, c, pk) {
  const at = (r) => cost({ ...s, after: r }).total;
  let t = "";
  if (s.hours > 1 && s.drinkers > 0) {
    const rs = Array.from({ length: 61 }, (_, i) => i / 10);
    if (c.total <= pk) {
      const r = rs.find((r) => r > s.after && at(r) > pk + EPS);
      t = r ? `Bringing your own stays the cheaper option until people average about ${nf(r, 1)} drinks an hour after the first. You have it at ${nf(s.after, 1)}.`
            : "Bringing your own stays the cheaper option however much people drink.";
    } else {
      const r = rs.filter((r) => r < s.after && at(r) <= pk + EPS).at(-1);
      t = r != null ? `Bringing your own would only be cheaper if people averaged ${nf(r, 1)} drinks an hour or fewer after the first. You have it at ${nf(s.after, 1)}.`
            : "The package stays cheaper even if people drink nothing after the first hour.";
    }
  }
  if (c.corkage > 0) t += ` Corkage is ${gbp(c.corkage)} of the bring-your-own bill.`;
  $("slack").textContent = t;
}

function drawDee(s, c) {
  const have = s.deeb * s.wineg, need = c.g.wine, d = cost(s, s.deeb), diff = d.total - s.budget;
  const w = s.drinkers * s.winepct / 100;
  let out = null; // hours in when the wine runs out
  if (have < need - EPS) out = have < w * s.first * Math.min(1, s.hours) ? have / (w * s.first) : 1 + (have - w * s.first) / (w * s.after);
  const when = out == null ? "" : clock(Math.round(out * 12) / 12), left = c.b.wine - s.deeb;
  $("dee-h").textContent = out == null ? `Dee’s ${plural(s.deeb, "bottle")} would be enough` : out < 1 / 24 ? `With ${plural(s.deeb, "bottle")} there’d be no wine` : `Dee’s ${plural(s.deeb, "bottle")} would run out around ${when}`;
  const f = out == null ? 100 : out / s.hours * 100;
  const n = Math.floor(s.hours + EPS);
  let ticks = "";
  for (let i = 0; i <= n; i++) if (n < 9 || i % 2 === 0) ticks += `<span style="left:${i / s.hours * 100}%">${clock(i).replace("midnight", "12am")}</span>`;
  $("strip").innerHTML = `<div class="track"><div class="has${f < 1 ? " zero" : ""}" id="wine-has" style="width:${f}%">${f > 18 ? "Wine" : ""}</div><div class="${f > 99 ? "zero" : ""}" id="wine-none" style="width:${100 - f}%">${f < 82 ? "No wine left" : ""}</div></div><div class="ticks" aria-hidden="true">${ticks}</div>`;
  const money = `Buying ${nf(s.deeb)} makes the whole bring-your-own bill ${gbp(d.total)}, ${Math.abs(diff) < EPS ? "exactly on budget" : `${gbp(diff)} ${diff > 0 ? "over" : "under"} budget`}`;
  let t;
  if (out == null) t = `They pour ${plural(Math.floor(have), "glass").replace("glasss", "glasses")} and you need about ${nf(need)}${left < 0 ? `, so ${plural(-left, "bottle")} could stay in the shop` : ""}. ${money}.`;
  else {
    t = `They pour ${nf(have)} glasses. At this pace and split you need about ${nf(need)}, which is ${plural(c.b.wine, "bottle")}. ${money}, but only because you’d be ${plural(left, "bottle")} short.`;
    if (s.after > 0 && s.hours > 1 && w > 0) {
      const r = Math.floor(((have / w - s.first) / (s.hours - 1)) * 10 + EPS) / 10;
      if (r >= 0) t += ` Dee would be right if people had ${nf(r, 1)} drinks an hour after the first, not ${nf(s.after, 1)}.`;
    }
    if (diff > 0) t = t.replace(", but only because you’d be", ", and you’d still be");
  }
  $("dee-p").textContent = t;
}

function draw() {
  const s = read(), c = cost(s), pk = pack(s), heads = s.drinkers + s.sober;
  const set = (id, t) => { $(id + "-out").textContent = t; };
  set("drinkers", s.drinkers); set("sober", s.sober);
  set("hours", `${s1(s.hours)}, 4pm to ${clock(s.hours)}`);
  set("first", nf(s.first, 1)); set("after", nf(s.after, 1));
  for (const k of ["wine", "beer", "fizz"]) set(k + "pct", s[k + "pct"] + "%");
  $("hours").setAttribute("aria-valuetext", `${s1(s.hours)} hours, until ${clock(s.hours)}`);

  const gap = pk - c.total, over = c.total - s.budget, pOver = pk - s.budget, B = gbp(s.budget);
  let v;
  if (Math.abs(gap) < 0.005) v = `It’s a dead heat at ${gbp(pk)}, ${over > EPS ? `${gbp(over)} over` : "within"} budget either way.`;
  else if (gap > 0) v = `Bring your own. It’s ${gbp(gap)} cheaper than the package, ${over > EPS ? `but still ${gbp(over)} over your ${B}.` : over > -EPS ? `and exactly on your ${B}.` : `and ${gbp(over)} under your ${B}.`}`;
  else v = `Take the package. It’s ${gbp(gap)} cheaper than bringing your own, ${pOver > EPS ? `but still ${gbp(pOver)} over your ${B}.` : pOver > -EPS ? `and exactly on your ${B}.` : `and ${gbp(pOver)} under your ${B}.`}`;
  if ($("verdict").textContent !== v) $("verdict").textContent = v;
  const stat = (k, n, o) => {
    $(k + "-n").textContent = gbp(n);
    const e = $(k + "-s"); e.className = o > EPS ? "over" : "ok";
    e.textContent = Math.abs(o) < EPS ? "exactly on budget" : `${gbp(o)} ${o > 0 ? "over" : "under"} budget`;
  };
  stat("byo", c.total, over); stat("pkg", pk, pOver);

  for (const k of ["wine", "fizz", "beer", "cork", "pkg"]) // show pence, but never under someone's typing
    if (document.activeElement !== $(k) && $(k).value !== s[k].toFixed(2)) $(k).value = s[k].toFixed(2);

  drawBars(s, c, pk); drawSlack(s, c, pk); drawLevers(s, c.total); drawDee(s, c);

  const tr = (k, cls, name, g, b, p, ck, t) => `<tr id="shop-${k}"><th scope="row">${cls ? `<i class="sw ${cls}"></i>` : ""}${name}</th><td>${g}<td>${b}<td>${p}<td>${ck}<td>${t}</tr>`;
  $("shop-b").innerHTML =
    tr("wine", "wine", "Wine", nf(c.g.wine), nf(c.b.wine), p2(c.p.wine), p2(c.c.wine), p2(c.p.wine + c.c.wine)) +
    tr("beer", "beer", "Beer", nf(c.g.beer), nf(c.b.beer), p2(c.p.beer), "none", p2(c.p.beer)) +
    tr("fizz", "fizz", "Fizz", nf(c.g.fizz), nf(c.b.fizz), p2(c.p.fizz), p2(c.c.fizz), p2(c.p.fizz + c.c.fizz)) +
    tr("soft", "softd", "Soft", "", "", p2(s.soft), "none", p2(s.soft)) +
    tr("total", "", "Total", nf(c.n), nf(c.b.wine + c.b.beer + c.b.fizz), p2(c.total - c.corkage), p2(c.corkage), p2(c.total));
}

// Keep the split at 100 before Leaf records the fields, hence the capture phase.
const DONORS = { winepct: ["beerpct", "fizzpct"], beerpct: ["winepct", "fizzpct"], fizzpct: ["beerpct", "winepct"] };
document.body.addEventListener("input", (e) => {
  if (!e.target.closest?.("#calc")) return;
  const ds = DONORS[e.target.id];
  if (ds) {
    let spare = 100 - ["winepct", "beerpct", "fizzpct"].reduce((n, k) => n + Number($(k).value), 0);
    for (const k of ds) {
      const was = Number($(k).value), now = Math.min(100, Math.max(0, was + spare));
      if (now !== was) { $(k).value = now; spare -= now - was; }
    }
  }
  draw();
}, true);
// A box left empty or impossible goes back to the number in use.
document.body.addEventListener("focusout", (e) => {
  if (e.target.matches?.("#calc input[type=number]") && Number(e.target.value || NaN) !== last[e.target.id]) {
    e.target.value = last[e.target.id];
    e.target.dispatchEvent(new Event("input", { bubbles: true }));
  }
});
document.body.addEventListener("reset", (e) => { if (e.target.id === "calc") setTimeout(draw); });
document.body.addEventListener("click", (e) => {
  const b = e.target.closest?.("#calc .try");
  if (!b) return;
  const r = b.closest(".lever"), id = r.id.slice(6), on = b.hasAttribute("data-on");
  let to;
  if (on) { to = undo[id].before; delete undo[id]; }
  else {
    if (!r.solution) return;
    const s = read(), keys = Object.keys(r.solution).filter((k) => r.solution[k] !== s[k]);
    to = Object.fromEntries(keys.map((k) => [k, r.solution[k]]));
    undo[id] = { before: Object.fromEntries(keys.map((k) => [k, s[k]])), after: to };
  }
  for (const k in to) $(k).value = $(k).type === "number" ? to[k].toFixed(2) : to[k];
  for (const k in to) $(k).dispatchEvent(new Event("input", { bubbles: true }));
});
document.addEventListener("lf-page-interface", () => { draw(); setTimeout(draw, 300); }); // again once Leaf has filled the fields, for the pence
draw();
