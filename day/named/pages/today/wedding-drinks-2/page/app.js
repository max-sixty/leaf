(() => {
const $ = id => document.getElementById(id);
const form = () => $("nums");
const FIELDS = ["drinkers","hours","first","later","wine","beer","fizz","winePrice","beerPrice","fizzPrice","budget","corkage","soft","package","sober","wineGlasses","fizzGlasses","dee"];
const input = n => form().elements.namedItem(n);
const gbp = n => (n < 0 ? "−" : "") + "£" + Math.abs(n).toLocaleString("en-GB", {minimumFractionDigits: 2, maximumFractionDigits: 2});
const pounds = n => Math.abs(n) < 1 ? Math.round(Math.abs(n) * 100) + "p" : "£" + Math.round(Math.abs(n)).toLocaleString("en-GB");
const budgetText = n => Number.isInteger(n) ? pounds(n) : gbp(n);
const r2 = n => Math.round(n * 100) / 100;
const up = n => Math.ceil(n - 1e-9);
const n0 = n => Math.round(n).toLocaleString("en-GB");
const pl = (n, w) => `${n0(n)} ${w}${Math.round(n) === 1 ? "" : "s"}`;
const trim = n => String(r2(n));
const clock = h => { const m = Math.round((16 + h) * 60) % 1440, H = Math.floor(m / 60), M = m % 60;
  return m === 0 ? "midnight" : `${H % 12 || 12}${M ? ":" + String(M).padStart(2, "0") : ""}${H < 12 ? "am" : "pm"}`; };

function work(v) {
  const each = v.first * Math.min(v.hours, 1) + v.later * Math.max(v.hours - 1, 0);
  const drinks = v.drinkers * each;
  const wineG = drinks * v.wine / 100, beerG = drinks * v.beer / 100, fizzG = drinks * v.fizz / 100;
  const wineB = up(wineG / v.wineGlasses), beerB = up(beerG), fizzB = up(fizzG / v.fizzGlasses);
  const c = {wine: r2(wineB * v.winePrice), beer: r2(beerB * v.beerPrice), fizz: r2(fizzB * v.fizzPrice), soft: v.soft, cork: r2((wineB + fizzB) * v.corkage)};
  const total = r2(c.wine + c.beer + c.fizz + c.soft + c.cork);
  const adults = v.drinkers + v.sober;
  return {each, drinks, wineG, beerG, fizzG, wineB, beerB, fizzB, c, total, adults, pack: r2(adults * v.package)};
}

/* Each lever moves one thing. dir is the cheaper direction. */
const swap = share => (v, x) => ({...v, [share]: x, beer: v.beer + v[share] - x});
const one = f => (v, x) => ({...v, [f]: x});
const LEVERS = [
  {key: "wine", same: 1, name: "Swap wine for beer", f: "wine", step: 1, lo: () => 0, hi: v => v.wine + v.beer, set: swap("wine"), show: (x, v) => `${x}% wine, ${v.wine + v.beer - x}% beer`},
  {key: "fizz", same: 1, name: "Swap fizz for beer", f: "fizz", step: 1, lo: () => 0, hi: v => v.fizz + v.beer, set: swap("fizz"), show: (x, v) => `${x}% fizz, ${v.fizz + v.beer - x}% beer`},
  {key: "winePrice", same: 1, name: "Change the wine price", f: "winePrice", step: .01, lo: () => 0, hi: () => 100, set: one("winePrice"), show: x => `${gbp(x)} a bottle`},
  {key: "corkage", same: 1, name: "Agree a different corkage", f: "corkage", step: .01, lo: () => 0, hi: () => 50, set: one("corkage"), show: x => `${gbp(x)} a bottle`},
  {key: "hours", name: "Change when the bar stops", f: "hours", step: .5, lo: () => 1, hi: () => 12, set: one("hours"), show: x => clock(x)},
  {key: "later", name: "Change the pace after hour one", f: "later", step: .1, lo: () => 0, hi: () => 5, set: one("later"), show: x => `${trim(x)} an hour each`},
  {key: "drinkers", name: "Change the number of drinkers", f: "drinkers", step: 1, lo: () => 1, hi: () => 300, set: one("drinkers"), show: x => `${x} drinkers`},
];
/* From where it stands, the first value that fits the budget, or the last one that still does. */
function reach(l, v) {
  const fits = x => work(l.set(v, x)).total <= v.budget;
  const under = fits(v[l.f]), end = under ? l.hi(v) : l.lo(v), s = under ? 1 : -1;
  let best = under ? v[l.f] : null;
  for (let i = 1; ; i++) {
    let x = r2(v[l.f] + s * i * l.step), last = s * (x - end) >= 0;
    if (last) x = end;
    if (fits(x)) { best = x; if (!under) break; } else if (under) break;
    if (last) break;
  }
  return {x: best, end, total: work(l.set(v, best ?? end)).total};
}

let last = {}, base = null, applied = null;
function read() {
  const v = {}, bad = [];
  for (const f of FIELDS) {
    const el = input(f), x = el.valueAsNumber;
    const whole = f === "drinkers" || f === "sober" || f.endsWith("Glasses") || f === "dee";
    const ok = Number.isFinite(x) && x >= +el.min && x <= +el.max && (!whole || Number.isInteger(x));
    if (ok) last[f] = x; else bad.push(el);
    v[f] = last[f] ?? +el.defaultValue;
    if (ok && /Price|corkage|package/.test(f) && el !== document.activeElement && el.value !== x.toFixed(2)) el.value = x.toFixed(2);
    el.closest(".box").classList.toggle("bad", !ok);
    el.closest(".box").classList.toggle("changed", ok && x !== +el.defaultValue);
    el.setAttribute("aria-invalid", String(!ok));
  }
  const b = bad[0], split = v.wine + v.beer + v.fizz;
  const label = b && ((b.closest("#set-prices") ? b.labels[0].textContent + " price" : b.labels[0]?.textContent) || "Dee's bottles");
  $("problem").textContent = b ? `“${label}” needs a ${Number.isFinite(b.valueAsNumber) && !Number.isInteger(b.valueAsNumber) && b.step === "1" ? "whole number" : "number"} from ${b.min} to ${b.max}. Using ${v[b.name]} for now.`
    : split !== 100 ? `The split adds up to ${trim(split)}%, not 100%.` : "";
  return v;
}

function draw() {
  if (!form()) return;
  const v = read(), w = work(v), B = budgetText(v.budget);
  document.querySelectorAll("#nums input[data-for]").forEach(r => { r.value = v[r.dataset.for]; });
  const over = r2(w.total - v.budget), pOver = r2(w.pack - v.budget), gap = r2(w.pack - w.total);

  /* verdict */
  const state = d => d > 0 ? `${pounds(d)} over budget` : d < 0 ? `${pounds(d)} under budget` : "bang on budget";
  let big, why;
  if (gap >= 0) {
    big = `${gap ? "Bring your own" : "They cost the same"}${over > 0 ? `, but it's <em>${state(over)}</em>` : `. It's ${state(over)}`}`;
    why = `Your plan comes to ${gbp(w.total)}. The venue's package is ${gbp(w.pack)}${gap ? `, ${gbp(gap)} more` : ""}` + (over > 0 ? `, so neither one fits ${B} as things stand.` : pOver > 0 ? ` and over ${B}.` : `, and that would fit ${B} too.`);
  } else {
    big = `Take the package${pOver > 0 ? `, but it's <em>${state(pOver)}</em>` : `. It's ${state(pOver)}`}`;
    why = `The package is ${gbp(w.pack)}. Bringing your own comes to ${gbp(w.total)}, ${gbp(-gap)} more` + (pOver > 0 ? `, so neither one fits ${B} as things stand.` : ".");
  }
  $("verdict").innerHTML = `<p class="big" id="answer">${big}.</p><p class="why" id="answer-why">${why} That's for ${pl(w.drinks, "drink")}: ${pl(v.drinkers, "person").replace("persons", "people")} having ${trim(w.each)} each from 4pm to ${clock(v.hours)}.</p>`;
  $("strip").innerHTML = `<span>Own ${gbp(w.total)}</span><b>${pounds(over)} ${over > 0 ? "over" : "under"}</b><span>Package ${gbp(w.pack)}</span>`;

  /* bars */
  const max = Math.max(w.total, w.pack, v.budget, 1) * 1.04, pc = n => n / max * 100;
  const parts = [["wine", "Wine", w.c.wine], ["beer", "Beer", w.c.beer], ["fizz", "Fizz", w.c.fizz], ["soft", "Soft drinks", w.c.soft], ["cork", "Corkage", w.c.cork]];
  const at = pc(v.budget), line = `<span class="line" style="left:${at}%"></span>`;
  $("bars").innerHTML = `<span class="cap" style="left:${at}%;transform:translateX(${at < 12 ? 0 : at > 88 ? -100 : -50}%)">${B} budget</span>
    <div id="bar-own"><div class="bar-head"><span>Bring your own</span><b>${gbp(w.total)}</b></div>
    <div class="bar">${parts.filter(p => p[2] > 0).map(p => `<i id="seg-${p[0]}" class="${p[0]}" style="flex:0 1 ${pc(p[2])}%" title="${p[1]} ${gbp(p[2])}"></i>`).join("")}${line}</div></div>
    <ul class="key">${parts.map(p => `<li><span class="sw ${p[0]}"></span>${p[1]} ${gbp(p[2])}</li>`).join("")}</ul>
    <div id="bar-package"><div class="bar-head"><span>Venue package, ${w.adults} adults at ${gbp(v.package)}</span><b>${gbp(w.pack)}</b></div>
    <div class="bar"><i id="seg-package" class="pack" style="flex:0 1 ${pc(w.pack)}%" title="Package ${gbp(w.pack)}"></i>${line}</div></div>`;
  let tip = gap < 0 ? `On these numbers it already does, by ${gbp(-gap)}. ` : "";
  if (gap >= 0) {
    let x = v.later; while (x <= 5 && work({...v, later: x}).total <= w.pack) x = r2(x + .05);
    if (x <= 5 && v.hours > 1) tip = `Only if people drink about ${trim(x)} an hour after the first hour, ${trim(work({...v, later: x}).each)} each over the whole reception. You're on ${trim(v.later)} an hour. `;
  }
  if (pOver > 0) tip += `The package would have to drop to ${gbp(Math.floor(v.budget / w.adults * 100 + 1e-6) / 100)} a head to fit ${B}.`;
  $("tipping").textContent = tip;

  /* levers: worked from the numbers before a try-out, while one is showing */
  const from = base || v, fw = work(from), isOver = fw.total > from.budget;
  $("levers-title").textContent = isOver ? `What gets your own drinks under ${B}` : `How far you could go and stay under ${B}`;
  $("levers-intro").textContent = isOver ? `You need to lose ${gbp(r2(fw.total - from.budget))}. Each line is the smallest change that does it with everything else left alone.`
    : `You have ${gbp(r2(from.budget - fw.total))} spare. Each line is the furthest you could move one thing with everything else left alone.`;
  const rowOf = l => {
    const r = reach(l, from), on = applied === l.key, now = l.show(from[l.f], from);
    if (r.x === null) return `<div class="lever no" id="lever-${l.key}"><span class="name">${l.name}</span><span class="to">Not enough by itself. ${l.show(r.end, from)} still costs ${gbp(r.total)}.</span></div>`;
    const stay = r.x === from[l.f], cap = !isOver && r.x === r.end && !stay;
    return `<div class="lever${on ? " on" : ""}" id="lever-${l.key}"><span class="name">${l.name}</span><span class="to"><s>${now} →</s> ${stay ? "no room to move" : l.show(r.x, from) + (cap && !l.same ? " or more" : "")}</span><span class="tot">${gbp(r.total)}</span>${stay ? "" : `<button type="button" class="act go" data-lever="${l.key}" data-x="${r.x}" aria-pressed="${on}" aria-label="${on ? "Undo" : "Try"}: ${l.name}">${on ? "Undo" : "Try it"}</button>`}</div>`;
  };
  const focus = document.activeElement?.dataset?.lever;
  $("lever-rows").innerHTML = `<p class="group">Everyone still gets the same number of drinks</p>${LEVERS.filter(l => l.same).map(rowOf).join("")}<p class="group">The number of drinks changes</p>${LEVERS.filter(l => !l.same).map(rowOf).join("")}`;
  if (focus) document.querySelector(`[data-lever="${focus}"]`)?.focus({preventScroll: true});

  /* shopping list */
  const cw = r2(w.wineB * v.corkage), cf = r2(w.fizzB * v.corkage);
  const tr = (k, name, sub, b, cost, cork) => `<tr id="buy-${k}"><th scope="row">${name}<small>${sub}</small></th><td>${b}</td><td>${gbp(cost)}</td><td>${cork === null ? "none" : gbp(cork)}</td><td>${gbp(cost + (cork || 0))}</td></tr>`;
  $("shop-table").innerHTML = `<table><thead><tr><th scope="col">Drink</th><th scope="col">Bottles</th><th scope="col">To buy</th><th scope="col">Corkage</th><th scope="col">Total</th></tr></thead><tbody>
    ${tr("wine", "Wine", pl(w.wineG, "glass").replace("glasss", "glasses"), w.wineB, w.c.wine, cw)}${tr("beer", "Beer", pl(w.beerG, "drink"), w.beerB, w.c.beer, null)}${tr("fizz", "Fizz", pl(w.fizzG, "glass").replace("glasss", "glasses"), w.fizzB, w.c.fizz, cf)}
    <tr id="buy-soft"><th scope="row">Soft drinks</th><td></td><td>${gbp(v.soft)}</td><td>none</td><td>${gbp(v.soft)}</td></tr></tbody>
    <tfoot><tr><th scope="row">Total</th><td>${w.wineB + w.beerB + w.fizzB}</td><td>${gbp(w.total - w.c.cork)}</td><td>${gbp(w.c.cork)}</td><td>${gbp(w.total)}</td></tr></tfoot></table>`;

  /* Dee */
  const d = v.dee, have = d * v.wineGlasses, short = w.wineG - have, need = w.wineB, miss = need - d;
  const deeCost = r2(w.total + (d - need) * (v.winePrice + v.corkage));
  const vs = t => t > v.budget ? `${gbp(r2(t - v.budget))} over` : `${gbp(r2(v.budget - t))} under`;
  let words, table = "";
  if (miss > 0) {
    const extra = up(w.beerG + short), fill = r2(deeCost + (extra - w.beerB) * v.beerPrice);
    words = `Not on these numbers. ${pl(d, "bottle")} ${d === 1 ? "pours" : "pour"} ${n0(have)} glasses and you'd want ${n0(w.wineG)}, so you'd be ${pl(miss, "bottle")} short.`;
    table = `<table><thead><tr><th scope="col">If you buy ${d}</th><th scope="col">Cost</th><th scope="col">Against ${B}</th></tr></thead><tbody>
      <tr id="dee-short"><th scope="row">And leave it there<small>${n0(short)} drinks fewer, about ${trim(Math.round(short / v.drinkers * 10) / 10)} per drinker</small></th><td>${gbp(deeCost)}</td><td>${vs(deeCost)}</td></tr>
      <tr id="dee-beer"><th scope="row">And make up the gap with beer<small>${n0(extra - w.beerB)} more bottles of beer</small></th><td>${gbp(fill)}</td><td>${vs(fill)}</td></tr></tbody></table>`;
  } else {
    words = `Yes. You'd want ${pl(need, "bottle")} on these numbers${miss < 0 ? `, so ${d} leaves ${n0(-miss)} spare. Buying all ${d} brings your own drinks to ${gbp(deeCost)}, ${vs(deeCost)}` : ", exactly that many"}.`;
  }
  const count = Math.max(d, need), bottle = k => `<svg viewBox="0 0 12 36" class="${k}"><path d="M4.5 1h3v9.5c0 2 3.3 3 3.3 6V33.5a1.5 1.5 0 0 1-1.5 1.5H2.7a1.5 1.5 0 0 1-1.5-1.5V16.5c0-3 3.3-4 3.3-6z"/></svg>`;
  let pics = ""; for (let i = 0; i < Math.min(count, 300); i++) pics += bottle(i < Math.min(d, need) ? "have" : i < need ? "miss" : "spare");
  $("dee-out").innerHTML = `<p id="dee-answer">${words}</p><div class="bottles" id="dee-bottles" role="img" aria-label="${n0(Math.min(d, need))} bottles covered${miss > 0 ? `, ${miss} missing` : miss < 0 ? `, ${-miss} spare` : ""}">${pics}</div>${miss ? `<p class="hint">${miss > 0 ? "Dashed bottles are the ones you'd be missing." : "Grey bottles are spare."}</p>` : ""}${table}`;
}

function put(values) {
  const touched = Object.entries(values).filter(([f, x]) => input(f).valueAsNumber !== x);
  touched.forEach(([f, x]) => { input(f).value = String(x).includes(".") && /Price|corkage/.test(f) ? x.toFixed(2) : x; });
  touched.forEach(([f]) => input(f).dispatchEvent(new Event("input", {bubbles: true})));
}
/* The share just moved takes from (or gives to) its partner first, then the third drink. */
const TRADE = {wine: ["beer", "fizz"], beer: ["wine", "fizz"], fizz: ["beer", "wine"]};
function balance(f, x) {
  const [a, b] = TRADE[f], other = last[b] ?? 0, rest = 100 - x;
  return other <= rest ? {[f]: x, [a]: rest - other, [b]: other} : {[f]: x, [a]: 0, [b]: rest};
}
document.body.addEventListener("input", e => {
  const el = e.target;
  if (!e.isTrusted || !el.closest?.("#drinks")) return;
  const f = el.dataset.for || el.name, x = el.valueAsNumber;
  if (!FIELDS.includes(f)) return;
  if (f !== "dee") base = applied = null;
  if (TRADE[f] && Number.isInteger(x) && x >= 0 && x <= 100) put(balance(f, x));
  else if (el.dataset.for) put({[f]: x});
}, true);
document.body.addEventListener("input", e => { if (e.target.closest?.("#drinks")) draw(); });
document.body.addEventListener("reset", e => { if (e.target.id === "nums") { base = applied = null; setTimeout(draw); } });
document.body.addEventListener("click", e => {
  const b = e.target.closest?.("[data-lever]"); if (!b) return;
  const l = LEVERS.find(l => l.key === b.dataset.lever), now = read(), from = base || now;
  if (applied === l.key) { base = applied = null; put(from); }
  else { base = from; applied = l.key; put({...from, ...l.set(from, +b.dataset.x)}); }
  draw();
});
/* Leaf puts the recorded fields back without an event in some cases, and shows that on the playground's attributes. */
const watch = new MutationObserver(() => { draw(); setTimeout(draw); });
document.addEventListener("lf-page-interface", () => { watch.observe($("drinks"), {attributes: true}); draw(); setTimeout(draw, 50); });
draw();
})();
