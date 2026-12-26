const $ = id => document.getElementById(id);
const form = () => $("numbers");
const START = 16; // 4pm
const up = x => Math.max(0, Math.ceil(x - 1e-9));
const r2 = x => Math.round(x * 100) / 100;
const gbp = p => "£" + (p / 100).toLocaleString("en-GB", p % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
const gbp2 = p => "£" + (p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n = x => r2(x).toLocaleString("en-GB");
const s = (k, word) => `${n(k)} ${word}${k === 1 ? "" : "s"}`;
const clock = (h, step = 1) => {
  const m = Math.round((START + h) * 60 / step) * step % 1440;
  const H = Math.floor(m / 60), M = m % 60;
  if (m === 0) return "midnight";
  return `${H % 12 || 12}${M ? ":" + String(M).padStart(2, "0") : ""}${H < 12 ? "am" : "pm"}`;
};
const words = (id, text) => { const e = $(id); if (e.textContent !== text) e.textContent = text; };
// Static fragments only: every value put into html() below is a number this script formatted.
const html = (id, text) => { const e = $(id); if (e.innerHTML !== text) e.innerHTML = text; };

// An unfinished price keeps the last good one, and the form says so.
const good = {};
function read() {
  const v = {}, bad = [];
  for (const e of form().elements) {
    if (!e.name) continue;
    if (e.value !== "" && e.validity.valid) good[e.name] = +e.value;
    else { good[e.name] ??= +e.defaultValue; bad.push(e); }
    v[e.name] = good[e.name];
  }
  words("bad", bad.length
    ? `“${bad[0].closest("label").textContent.trim()}” needs a sensible number. Using ${n(v[bad[0].name])} until then.` : "");
  return v;
}

function cost(v) {
  const each = v.first + v.later * (v.hours - 1);
  const drinks = v.drinkers * each;
  const p = k => Math.round(v[k] * 100);
  const line = (share, pour, price, cork) => {
    const glasses = drinks * share / 100, bottles = up(glasses / pour);
    return { glasses, bottles, price, cork, buy: bottles * price, corkage: bottles * cork, total: bottles * (price + cork) };
  };
  const wine = line(v.wine, v.wpour, p("wprice"), p("corkage"));
  const beer = line(v.beer, 1, p("bprice"), 0);
  const fizz = line(v.fizz, v.fpour, p("fprice"), p("corkage"));
  const adults = Math.max(v.adults, v.drinkers);
  return { each, drinks, wine, beer, fizz, adults, soft: p("soft"), corkage: wine.corkage + fizz.corkage,
    own: wine.total + beer.total + fizz.total + p("soft"), pack: Math.round(adults * p("package")), budget: p("budget") };
}

// Walk one number away from where it stands to the last value that fits the budget.
// `cheap` and `dear` are the ends it may reach; `put` returns the fields that value means.
function limit(v, now, cheap, dear, step, put) {
  const fits = x => { const c = cost({ ...v, ...put(x) }); return c.own <= c.budget; };
  const over = !fits(now), end = over ? cheap : dear, dir = Math.sign(end - now);
  const count = Math.floor(Math.abs(end - now) / step + 1e-9);
  let best = over ? null : now;
  for (let i = 1; i <= count; i++) {
    const x = r2(now + dir * i * step);
    if (fits(x)) { best = x; if (over) break; } else if (!over) break;
  }
  return best;
}

const mixText = v => `${v.wine}% wine, ${v.beer}% beer`;
function swapped(v) {
  const pool = v.wine + v.beer;
  const wine = limit(v, v.wine, 0, pool, 1, x => ({ wine: x, beer: pool - x }));
  return wine === null ? null : { wine, beer: pool - wine };
}
function one(name, cheap, dear, step, say) {
  return v => {
    const x = limit(v, v[name], cheap, dear, step, x => ({ [name]: x }));
    if (x === dear && cost(v).own <= cost(v).budget) return { free: true };
    return { from: say(v[name]), set: x === null ? null : { [name]: x }, to: x === null ? "" : say(x), floor: { [name]: cheap } };
  };
}
const LEVERS = [
  { id: "both", name: "Stop an hour earlier and swap a little wine for beer",
    note: v => "Two small changes instead of one big one. Soft drinks only for the last hour.",
    find: v => {
      if (cost(v).own <= cost(v).budget) return { idle: true };
      if (v.hours < 2) return { set: null, floor: {} };
      const late = { ...v, hours: v.hours - 1 }, mix = swapped(late);
      return { from: `${clock(v.hours)}, ${v.wine}% wine`, set: mix && { hours: late.hours, ...mix },
        to: mix && `${clock(late.hours)}, ${mixText(mix)}`, floor: { hours: late.hours, wine: 0, beer: v.wine + v.beer } };
    } },
  { id: "corkage", underName: "Pay more corkage", underNote: "What the venue could charge.", name: "Talk the venue down on corkage", note: v => `You’d pay ${gbp(cost(v).corkage)} in corkage as things stand. Asking is free.`,
    find: one("corkage", 0, 100, .01, x => gbp2(Math.round(x * 100)) + " a bottle") },
  { id: "swap", underName: "Have more wine and less beer", underNote: "Wine costs more a glass once corkage is on it.", name: "Swap wine for beer", note: () => "Beer has no corkage. Works if your guests will actually drink it.",
    find: v => { const m = swapped(v); return { from: mixText(v), set: m, to: m && mixText(m), floor: { wine: 0, beer: v.wine + v.beer } }; } },
  { id: "hours", underName: "Keep serving later", underNote: "Check how late the venue lets you go.", name: "Stop serving earlier", note: () => "Soft drinks only from then until the end.",
    find: one("hours", 1, 10, .5, x => clock(x)) },
  { id: "wprice", underName: "Buy nicer wine", underNote: "The shop price, before corkage.", name: "Buy cheaper wine", note: () => "The shop price, before corkage.",
    find: one("wprice", 0, 200, .01, x => gbp2(Math.round(x * 100)) + " a bottle") },
  { id: "later", underName: "People drink faster than planned", underNote: "How much thirstier they can be before it costs more than your budget.", name: "Plan for people drinking slower", note: () => "You can’t control this one. If they don’t slow down, you run out.",
    find: one("later", 0, 3, .05, x => n(x) + " an hour after the first") },
  { id: "drinkers", underName: "Have more drinkers", underNote: "Your own drinks only.", name: "Have fewer drinkers", note: () => "Also shows how many no-shows it would take.",
    find: one("drinkers", 1, 120, 1, x => n(x) + " drinkers") },
  { id: "nofizz", name: "Skip the fizz and have beer instead", note: () => "Means no fizz for the toast.",
    find: v => {
      if (cost(v).own <= cost(v).budget) return { idle: true };
      const set = { fizz: 0, beer: v.beer + v.fizz }, c = cost({ ...v, ...set });
      return { from: `${v.fizz}% fizz`, set: c.own <= c.budget ? set : null, to: "no fizz", floor: set };
    } },
];

let tried = null; // the last lever pressed: { id, before, set }
const holds = (v, set) => Object.entries(set).every(([k, x]) => Math.abs(v[k] - x) < 1e-6);

function drawLevers(v, c) {
  const over = c.own > c.budget;
  words("levers-title", over ? `How to get your own drinks under ${gbp(c.budget)}` : `How much room you have under ${gbp(c.budget)}`);
  words("levers-lede", over
    ? "Each line would do it on its own, leaving everything else as it is now, unless it says otherwise. " + (cost({ ...v, corkage: 0 }).own < c.budget && c.corkage ? "I’d ask about corkage first, since asking is free." : "")
    : "You’re within budget. Each line shows how far that one thing could go before you’re over.");
  const list = $("levers");
  if (!list.children.length) list.innerHTML = LEVERS.map(l =>
    `<li class="lever" id="lever-${l.id}"><div class="what"><b class="name"></b><small></small></div><div class="to"></div><button type="button" class="try" data-lever="${l.id}"></button></li>`).join("");
  for (const l of LEVERS) {
    const li = $("lever-" + l.id), r = l.find(v), put = (q, t) => { const e = li.querySelector(q); if (e.innerHTML !== t) e.innerHTML = t; };
    const back = tried?.id === l.id && holds(v, tried.set), btn = li.querySelector("button");
    const name = (!over && l.underName) || l.name;
    put(".name", name);
    put("small", (!over && l.underNote) || l.note(v));
    let to, can = false;
    if (r.idle) to = "<small>Not needed, you’re under</small>";
    else if (r.free) to = "<b>Plenty of room</b><small>Won’t take you over by itself</small>";
    else if (r.set) {
      const same = holds(v, r.set), t = cost({ ...v, ...r.set }).own;
      can = !same;
      to = same ? `<b>${r.to}</b><small>That’s the limit</small>`
        : `<b>${r.to}</b><small>${over ? "now" : "up from"} ${r.from}<br>Total ${gbp(t)}</small>`;
    } else {
      const t = cost({ ...v, ...r.floor }).own;
      to = t < c.own ? `<b>Not enough on its own</b><small>At most, it gets you to ${gbp(t)}</small>` : "<b>Wouldn’t save anything</b>";
    }
    put(".to", to);
    btn.textContent = back ? "Put back" : "Try it";
    btn.setAttribute("aria-label", `${btn.textContent}: ${name}`);
    btn.hidden = !(back || can);
    btn._set = r.set;
  }
}

function drawDee(v, c) {
  const need = c.wine.bottles, dee = v.dee, glasses = dee * v.wpour, short = need - dee;
  const total = c.own + (dee - need) * (c.wine.price + c.wine.cork), gap = c.budget - total;
  words("dee-title", short > 0 ? `Is ${n(dee)} bottles of wine loads? No, you’d need ${n(need)}`
    : short < 0 ? `Is ${n(dee)} bottles of wine loads? Yes, you’d only need ${n(need)}` : `Is ${n(dee)} bottles of wine loads? It’s exactly right`);
  const money = `With Dee’s ${n(dee)}, the whole lot costs ${gbp(total)}, ${gap === 0 ? "bang on budget" : gbp(Math.abs(gap)) + (gap > 0 ? " under budget" : " over budget")}`;
  if (short > 0) {
    const per = v.drinkers * v.wine / 100, d = glasses / per;
    const t = d <= v.first ? d / v.first : 1 + (d - v.first) / v.later;
    words("dee-text", `${n(dee)} bottles pour ${s(glasses, "glass").replace("glasss", "glasses")}, and ${n(v.drinkers)} drinkers would want about ${n(Math.round(c.wine.glasses))}. The wine would run out around ${clock(t, 10)}. ${money}${gap > 0 ? ", but only because you’d be short of wine." : "."}`);
    words("dee-right", `Dee would be right if wine were about ${Math.floor(glasses / c.drinks * 100)}% of what people drink rather than ${v.wine}%, or if everyone had about ${n(Math.floor(d * 10) / 10)} drinks across the day rather than ${n(c.each)}.`);
  } else {
    words("dee-text", `${n(v.drinkers)} drinkers would want about ${n(Math.round(c.wine.glasses))} glasses, and ${n(dee)} bottles pour ${n(glasses)}. ${money}.`);
    words("dee-right", short < 0 ? `You could buy ${s(-short, "bottle")} fewer.` : "There’s almost nothing spare, so a couple of extra bottles would be sensible.");
  }
  const all = Math.max(need, dee), show = Math.min(all, 160), rack = $("rack");
  while (rack.children.length > show) rack.lastChild.remove();
  while (rack.children.length < show) { const i = document.createElement("i"); i.id = "bottle-" + (rack.children.length + 1); rack.append(i); }
  [...rack.children].forEach((e, i) => { e.className = i >= need ? "spare" : i >= dee ? "short" : ""; });
  rack.setAttribute("aria-label", `${n(dee)} bottles against ${n(need)} needed`);
  words("rack-key", (short > 0 ? `Solid: Dee’s ${n(dee)}. Striped: the ${n(short)} you’d be missing.` : short < 0 ? `Dark: the ${n(need)} you need. Pale: ${n(-short)} spare.` : `All ${n(need)} get used.`)
    + (all > show ? ` Showing the first ${show}.` : ""));
}

function draw() {
  if (!form()) return;
  const v = read(), c = cost(v), diff = c.pack - c.own, left = c.budget - c.own, packLeft = c.budget - c.pack;
  for (const e of form().elements) {
    if (e.type === "range") e.style.setProperty("--at", (e.value - e.min) / (e.max - e.min));
    else if (e.step === "0.01" && e !== document.activeElement && e.value && e.validity.valid && e.value !== (+e.value).toFixed(2)) e.value = (+e.value).toFixed(2);
  }
  words("o-drinkers", n(v.drinkers));
  words("o-hours", `${n(v.hours)}, until ${clock(v.hours)}`);
  words("o-first", n(v.first)); words("o-later", n(v.later));
  for (const k of ["wine", "beer", "fizz"]) { words("o-" + k, v[k] + "%"); $("mix").querySelector("." + k).style.flex = `${v[k]} 0 0`; }

  const fit = x => x < 0 ? `<span class="over">${gbp(-x)} over budget</span>` : x > 0 ? `<span class="good">${gbp(x)} under budget</span>` : `<span class="good">bang on budget</span>`;
  const pick = diff >= 0 ? left : packLeft;
  html("verdict", (diff > 0 ? "Bring your own" : diff < 0 ? "Take the package" : "They cost the same") + `, ${pick < 0 ? "but it’s" : "and it’s"} ` + fit(pick));
  const cross = limit({ ...v, budget: c.pack / 100 }, v.later, 0, 3, .05, x => ({ later: x }));
  const eachAt = x => n(Math.round((v.first + x * (v.hours - 1)) * 10) / 10);
  let more = diff > 0 ? `Your own drinks cost ${gbp(c.own)}, which is ${gbp(diff)} less than the package at ${gbp(c.pack)}. `
    : diff < 0 ? `The package costs ${gbp(c.pack)}, which is ${gbp(-diff)} less than ${gbp(c.own)} for your own drinks. ` : `Both come to ${gbp(c.own)}. `;
  if (diff > 0 && v.hours > 1) more += cross < 3 ? `That holds until people average more than about ${eachAt(cross)} drinks each; you’ve planned for ${n(c.each)}. ` : `That holds however much people drink. `;
  if (packLeft < 0) more += `The package would have to drop to ${gbp(Math.floor(c.budget / c.adults))} a head to fit the budget.`;
  words("verdict-more", more.trim());

  const max = Math.ceil(Math.max(c.own, c.pack, c.budget, 1) * 1.02 / 25000) * 25000, pc = x => x / max * 100 + "%";
  $("budget-line").style.left = pc(c.budget);
  $("budget-label").style.right = c.budget / max < .25 ? "auto" : ""; $("budget-label").style.left = c.budget / max < .25 ? ".45rem" : "";
  words("budget-label", "Budget " + gbp(c.budget));
  html("own-total", `${gbp(c.own)}`);
  html("pack-total", `${gbp(c.pack)} for ${n(c.adults)} adults`);
  const parts = [["wine", "Wine", c.wine.buy], ["cork", "Corkage", c.corkage], ["beer", "Beer", c.beer.buy], ["fizz", "Fizz", c.fizz.buy], ["softs", "Soft drinks", c.soft]];
  html("own-bar", parts.filter(p => p[2]).map(([k, , x]) => `<i id="own-${k}" class="${k}" style="flex:0 1 ${pc(x)}"></i>`).join(""));
  $("own-bar").setAttribute("aria-label", parts.map(p => `${p[1]} ${gbp(p[2])}`).join(", "));
  html("pack-bar", `<i id="pack-all" class="pack" style="width:${pc(c.pack)}"></i>`);
  $("pack-bar").setAttribute("aria-label", `Package ${gbp(c.pack)}`);
  html("own-key", parts.map(([k, name, x]) => `<span><i class="${k}"></i>${name} ${gbp(x)}</span>`).join(""));
  html("phonebar", `<span>Own <b>${gbp(c.own)}</b></span><span>Package <b>${gbp(c.pack)}</b></span><b class="${left < 0 ? "over" : "good"}">${gbp(Math.abs(left))} ${left < 0 ? "over" : "under"}</b>`);

  drawLevers(v, c);
  drawDee(v, c);
  words("shopping-lede", `${n(v.drinkers)} drinkers at ${s(c.each, "drink")} each is ${n(Math.round(c.drinks))} drinks. Bottles are rounded up to whole ones, with nothing extra for breakages or heavy pours.`);
  const row = (name, l) => `<tr><td>${name}</td><td>${n(Math.round(l.glasses))}</td><td>${n(l.bottles)}</td><td>${gbp2(l.price)}</td><td>${l.cork ? gbp2(l.cork) : "none"}</td><td>${gbp2(l.total)}</td></tr>`;
  html("shopping-rows", row("Wine", c.wine) + row("Beer", c.beer) + row("Fizz", c.fizz)
    + `<tr><td>Soft drinks</td><td></td><td></td><td></td><td></td><td>${gbp2(c.soft)}</td></tr><tr><th scope="row">Total</th><td></td><td></td><td></td><td></td><td>${gbp2(c.own)}</td></tr>`);
}

// Keep the split at 100%. `base` is the mix when this slider was picked up, so dragging
// there and back again (by mouse or by arrow keys) returns the others to where they were.
const TAKES = { wine: ["beer", "fizz"], beer: ["wine", "fizz"], fizz: ["wine", "beer"] };
let base = null, settled = null;
const mixNow = () => { const f = form().elements; return { wine: +f.wine.value, beer: +f.beer.value, fizz: +f.fizz.value }; };
function balance(name) {
  const f = form().elements, now = mixNow();
  if (now.wine + now.beer + now.fizz !== 100) {
    if (base?.name !== name) base = { name, mix: settled ?? { wine: 50, beer: 35, fizz: 15 } };
    const [a, b] = TAKES[name], rest = 100 - now[name], keep = Math.min(base.mix[b], rest);
    f[b].value = keep; f[a].value = rest - keep;
  }
  settled = mixNow();
}

document.body.addEventListener("input", e => {
  if (e.target.form !== form() || !e.target.name) return;
  if (TAKES[e.target.name]) balance(e.target.name);
  draw();
});
document.body.addEventListener("reset", e => { if (e.target === form()) setTimeout(() => { base = null; settled = mixNow(); draw(); }); });
document.body.addEventListener("click", e => {
  const btn = e.target.closest("#levers .try");
  if (!btn) return;
  const v = read(), id = btn.dataset.lever, back = tried?.id === id && holds(v, tried.set);
  const set = back ? tried.before : btn._set;
  if (!set) return;
  tried = back ? null : { id, set, before: Object.fromEntries(Object.keys(set).map(k => [k, v[k]])) };
  const f = form().elements;
  for (const [k, x] of Object.entries(set)) f[k].value = /price|corkage/.test(k) ? x.toFixed(2) : x;
  settled = mixNow(); base = null;
  f[Object.keys(set)[0]].dispatchEvent(new Event("input", { bubbles: true }));
});
document.addEventListener("lf-page-interface", draw);
settled = mixNow();
draw();
