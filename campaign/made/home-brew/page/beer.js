const $ = (id) => document.getElementById(id);
const KNOWN = [
  { id: "sierra", name: "Sierra Nevada<span> Pale Ale</span>", ibu: 38, srm: 10 },
  { id: "guinness", name: "Guinness<span> Draught</span>", ibu: 45, srm: 36 },
  { id: "heineken", name: "Heineken", ibu: 23, srm: 3.6 },
];
const MAX = 80;
const START = { oz1: 1.5, min1: 60, oz2: 1, min2: 15, abv: 5.5, gal: 5, aa1: 10, aa2: 5.5, crystal: 10 };

// Tinseth: mg/L of alpha acid times utilization.
const util = (min, og) => (1.65 * 0.000125 ** (og - 1) * (1 - Math.exp(-0.04 * min))) / 4.15;
const ibuOf = (oz, aa, min, og, gal) => ((oz * (aa / 100) * 7489) / gal) * util(min, og);

function read() {
  const at = (n) => $("recipe").getAttribute(`data-lf-playground-field-${n}`);
  const r = {};
  for (const n in START) { const v = parseFloat(at(n)); r[n] = Number.isFinite(v) ? v : START[n]; }
  r.hop1 = at("hop1")?.trim() || "First hop";
  r.hop2 = at("hop2")?.trim() || "Second hop";
  r.last = at("lastbrew") || "";
  return r;
}
function brew(r) {
  const og = 1 + r.abv / 131.25 / 0.75;
  const lb = ((og - 1) * 1000 * r.gal) / (36.5 * 0.7);
  const c = r.crystal / 100;
  const srm = 1.4922 * ((lb * ((1 - c) * 2 + c * 40)) / r.gal) ** 0.6859;
  const a = ibuOf(r.oz1, r.aa1, r.min1, og, r.gal), b = ibuOf(r.oz2, r.aa2, r.min2, og, r.gal);
  return { og, fg: 1 + (og - 1) * 0.25, lb, srm, a, b, ibu: a + b };
}
// Usual on-screen stand-ins for SRM, blended between steps.
const SRM = [[1, 255, 230, 153], [2, 255, 216, 120], [3, 255, 202, 90], [4, 255, 191, 66], [6, 248, 166, 0], [8, 234, 143, 0], [10, 222, 124, 0], [13, 207, 105, 0], [17, 187, 81, 0], [24, 142, 41, 0], [30, 90, 16, 4], [36, 42, 10, 6]];
function rgb(s) {
  const i = Math.max(1, SRM.findIndex((c) => c[0] >= s)), hi = s >= 36 ? SRM.at(-1) : SRM[i], lo = s >= 36 ? hi : SRM[i - 1];
  const t = hi === lo ? 0 : Math.max(0, (s - lo[0]) / (hi[0] - lo[0]));
  return `rgb(${[1, 2, 3].map((k) => Math.round(lo[k] + (hi[k] - lo[k]) * t))})`;
}
const shade = (s) => s < 4 ? "pale straw" : s < 6.5 ? "gold" : s < 9.5 ? "deep gold" : s < 14 ? "amber" : s < 20 ? "copper" : s < 30 ? "brown" : "black";
const pct = (v) => `${Math.min(100, (v / MAX) * 100)}%`;
const glass = (s) => `<svg viewBox="0 0 50 74" aria-hidden="true"><path fill="${rgb(s)}" d="M6 12h38l-5 58H11z"/><path class="foam" d="M5 4h40l-1 11H6z"/><path class="glass" d="M4 3h42l-6 68H10z"/></svg>`;
const num = (v) => {
  const inside = v > MAX * 0.8;
  return `<span class="num${inside ? " in" : ""}" style="left:${pct(v)}">${Math.round(v)}${v > MAX ? " →" : ""}</span>`;
};
const row = (id, name, srm, track) => `<div class="row" id="${id}">${glass(srm)}<div class="who"><b>${name}</b><small>${Math.round(srm)} SRM, ${shade(srm)}</small></div><div class="track">${track}</div></div>`;

function verdict(x) {
  const d = Math.round(x.ibu) - 38, n = Math.abs(d);
  const bitter = n <= 2 ? "about as bitter as Sierra Nevada" : `${n} ${d > 0 ? "above" : "below"} Sierra Nevada`;
  const range = x.ibu > 50.5 ? "More bitter than most pale ales (30 to 50 IBU)." : x.ibu < 29.5 ? "Less bitter than most pale ales (30 to 50 IBU)." : "Inside the usual pale ale range (30 to 50 IBU).";
  const c = x.srm - 10;
  const look = Math.abs(c) < 1 ? "about as dark as Sierra Nevada" : `${Math.abs(c) < 4 ? "a little " : ""}${c > 0 ? "darker" : "lighter"} than Sierra Nevada`;
  return `<strong>${Math.round(x.ibu)} IBU, ${bitter}</strong><span>${range} ${shade(x.srm)[0].toUpperCase() + shade(x.srm).slice(1)}, ${look}.</span>`;
}
function advice(r, x) {
  if (x.ibu < 0.5) return "As set, the hops add no bitterness the formula can count.";
  const k = x.a >= x.b ? 1 : 2, top = Math.max(x.a, x.b), min = r[`min${k}`], name = r[`hop${k}`];
  const half = Math.round(min / 10) * 5;
  let s = `${Math.round(top)} of the ${Math.round(x.ibu)} IBU come from ${name} boiled for ${min} minutes.`;
  if (half >= 5 && half < min && x.ibu > 30)
    s += ` Boiled for ${half}, the same amount would bring the beer to ${Math.round(brew({ ...r, [`min${k}`]: half }).ibu)}.`;
  else if ((r.min1 === 0 && r.oz1) || (r.min2 === 0 && r.oz2))
    s += " Hops at 0 minutes count as none here, though in practice they add a little.";
  return s;
}
const words = (r, x) => `${Math.round(x.ibu)} IBU, ${Math.round(x.srm)} SRM, ${r.abv}% (gravity ${x.og.toFixed(3)} to ${x.fg.toFixed(3)}), ${r.gal} gal, ${r.hop1} ${r.oz1} oz at ${r.min1} min, ${r.hop2} ${r.oz2} oz at ${r.min2} min, ${x.lb.toFixed(1)} lb grain`;

function draw() {
  const r = read(), x = brew(r);
  const last = parseFloat(r.last);
  const v = verdict(x);
  if ($("verdict").innerHTML !== v) $("verdict").innerHTML = v;
  // Typed hop names reach the page only through textContent.
  // The hops' shares are laid out in the bar's own width, which the scale caps.
  const mine = `<div class="bar" style="width:${pct(x.ibu)}"><i class="one" id="bitter-first-hop" style="flex:${x.a} 0 0"></i><i class="two" id="bitter-second-hop" style="flex:${x.b} 0 0"></i></div>${num(x.ibu)}` +
    (Number.isFinite(last) ? `<div class="last${last > MAX * 0.6 ? " flip" : ""}" id="last-brew" style="left:${pct(last)}"><em>last brew ${Math.round(last)}</em></div>` : "");
  $("rows").innerHTML = row("your-beer", "Your pale ale", x.srm, mine) +
    KNOWN.map((b) => row(b.id, b.name, b.srm, `<div class="bar" style="width:${pct(b.ibu)}"><i style="flex:1"></i></div>${num(b.ibu)}`)).join("");
  $("scale").innerHTML = [0, 20, 40, 60, 80].map((t) => `<span class="${t === 80 ? "end" : ""}" style="left:${(t / MAX) * 100}%">${t}${t === 80 ? " IBU" : ""}</span>`).join("") + `<span class="r" style="left:50%">usual pale ale range</span>`;
  $("advice").textContent = advice(r, x);
  $("name-one").textContent = `${r.hop1}, ${r.aa1}% alpha`;
  $("name-two").textContent = `${r.hop2}, ${r.aa2}% alpha`;
  $("g1").textContent = `(${Math.round(r.oz1 * 28.35)} g)`;
  $("g2").textContent = `(${Math.round(r.oz2 * 28.35)} g)`;
  $("l").textContent = `(${(r.gal * 3.785).toFixed(0)} L)`;
  $("summary").textContent = words(r, x);
}
document.body.addEventListener("click", (e) => {
  if (!e.target.closest("#mark")) return;
  const r = read();
  $("lastbrew").value = words(r, brew(r));
  $("lastbrew").dispatchEvent(new Event("input", { bubbles: true }));
});
const seen = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  seen.observe($("recipe"), { attributes: true });
  draw();
});
