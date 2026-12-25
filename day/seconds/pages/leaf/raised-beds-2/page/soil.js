// All volumes in litres, depths in cm, money in pence.
const AREA = { bed1: 2.4 * 1.2, bed2: 2.4 * 1.2, bed3: 2.4 * 1.2, long: 3.6 * 0.6 };
const BEDS = Object.keys(AREA);
const PLAN = { bed1: true, bed2: true, bed3: true, long: true, depth: 25, topsoil: 6, sand: 1 };
const FIGS = { height: 30, ptop: 52, pcomp: 61, psand: 3.2, pdel: 35, bag: 0.7, sandl: 16, lorry: 4, barrows: 6, barrowl: 85, budget: 300 };
const MUSTBE = ["height", "bag", "sandl", "lorry"]; // zero makes no sense for these
const up = (x) => Math.max(0, Math.ceil(x - 1e-6));
const $ = (id) => document.getElementById(id);
const gbp = (p) => "£" + (p / 100).toFixed(2);
const n = (k, one, many = one + "s") => `${k} ${k === 1 ? one : many}`;
const put = (id, t) => { const e = $(id); if (e && e.textContent !== t) e.textContent = t; };

function buy(vol, s, have) {
  const c = 10 - s.topsoil - s.sand;
  const need = { t: (vol * s.topsoil) / 10, c: (vol * c) / 10, s: (vol * s.sand) / 10 };
  const bag = s.bag * 1000;
  const t = up((need.t - have.t) / bag), k = up((need.c - have.c) / bag), b = up((need.s - have.s) / s.sandl);
  const trips = up((t + k) / Math.floor(Math.max(1, s.lorry)));
  const cost = { t: t * s.ptop * 100, c: k * s.pcomp * 100, s: b * s.psand * 100, d: trips * s.pdel * 100 };
  return { vol, need, t, k, b, trips, cost,
    total: Math.round(cost.t + cost.c + cost.s + cost.d),
    left: { t: have.t + t * bag - need.t, c: have.c + k * bag - need.c, s: have.s + b * s.sandl - need.s } };
}
export function work(s) {
  const area = (on) => BEDS.reduce((a, b) => a + (s[b] === on ? AREA[b] : 0), 0);
  const now = buy(area(true) * 10 * s.depth, s, { t: 0, c: s.barrows * s.barrowl, s: 0 });
  const later = buy(area(false) * 10 * s.depth, s, now.left);
  return { now, later };
}

if (typeof document !== "undefined") {
  const form = () => $("soil-form");
  const read = () => {
    const f = form().elements, s = {};
    for (const b of BEDS) s[b] = f[b].checked;
    s.depth = +f.depth.value; s.topsoil = +f.topsoil.value; s.sand = +f.sand.value;
    for (const k in FIGS) {
      const v = parseFloat(f[k].value);
      s[k] = Number.isFinite(v) && v >= 0 && !(v === 0 && MUSTBE.includes(k)) ? v : FIGS[k];
    }
    s.height = Math.min(100, Math.max(16, Math.round(s.height)));
    return s;
  };
  const price = (id, s) => {
    const t = work(s).now.total, e = $(id);
    put(id, gbp(t)); e.classList.toggle("over", t > s.budget * 100);
    return t;
  };
  const listOrder = (o) => [o.t && `${o.t} topsoil`, o.k && `${o.k} compost`, o.b && `${o.b} sand`].filter(Boolean);

  function draw() {
    const range = form().elements.depth, s0 = read();
    if (+range.max !== s0.height) range.max = s0.height;
    const s = read(), { now, later } = work(s), cap = Math.round(s.budget * 100);
    const off = BEDS.filter((b) => !s[b]), on = 4 - off.length;
    const gap = now.total - cap, c = 10 - s.topsoil - s.sand;

    // ticket
    put("total", gbp(now.total));
    $("ticket").dataset.state = gap > 0 ? "over" : gap === 0 ? "on" : "under";
    put("verdict", gap > 0 ? `${gbp(gap)} over ${gbp(cap).replace(".00", "")}` : gap === 0 ? `exactly ${gbp(cap).replace(".00", "")}` : `${gbp(-gap)} under ${gbp(cap).replace(".00", "")}`);
    put("bags", on ? listOrder(now).join(", ") + (now.trips ? `, ${n(now.trips, "delivery", "deliveries")}` : "") : "No beds picked");
    const names = off.length === 1 ? (off[0] === "long" ? "the long bed" : "that bed") : `those ${off.length} beds`;
    put("then", off.length ? `then ${gbp(later.total)} in spring for ${names}` : `4 beds, ${s.depth}cm deep, mix ${s.topsoil}:${c}:${s.sand}`);

    // ready-made versions, each a change to the first plan at the current prices
    const from = { ...s, ...PLAN };
    price("w-plan", from);
    price("w-less", { ...from, topsoil: 5 });
    price("w-shallow", { ...from, depth: 21 });
    const lb = { ...from, long: false };
    price("w-long", lb);
    const lw = work(lb);
    put("w-long-note", `then ${gbp(lw.later.total)} in spring, ${gbp(lw.now.total + lw.later.total)} in all`);
    const sets = { plan: {}, less: { topsoil: 5 }, shallow: { depth: 21 }, long: { long: false } };
    for (const k in sets) {
      const want = { ...PLAN, ...sets[k] };
      $("way-" + k).classList.toggle("is-on", Object.keys(want).every((f) => s[f] === want[f]));
    }

    // beds
    put("beds-note", off.length
      ? `Doing it in two goes comes to ${gbp(now.total + later.total)} altogether, against ${gbp(work({ ...s, ...Object.fromEntries(BEDS.map((b) => [b, true])) }).now.total)} for everything now. That is at today's prices, using up what's left over.`
      : "Tap a bed to leave it till spring.");

    // depth
    put("depth-out", `${s.depth}cm deep`);
    const short = s.height - s.depth;
    put("depth-note", (short ? `${short}cm below the top of the boards.` : "Level with the top of the boards.") + ` The line on the bars is ${gbp(cap).replace(".00", "")}.`);
    const lo = +range.min, totals = [];
    for (let d = lo; d <= s.height; d++) totals.push([d, work({ ...s, depth: d }).now.total]);
    const top = Math.max(cap, ...totals.map((x) => x[1])) || 1;
    const bars = $("bars");
    bars.style.setProperty("--n", Math.max(2, totals.length));
    bars.replaceChildren(...totals.map(([d, t]) => {
      const e = document.createElement("span");
      e.id = "depth-" + d; e.title = `${d}cm: ${gbp(t)}`;
      e.className = "bar" + (t > cap ? " dear" : "") + (d === s.depth ? " now" : "");
      e.style.height = (t / top) * 100 + "%";
      return e;
    }));
    const line = document.createElement("i");
    line.className = "capline"; line.style.bottom = (cap / top) * 100 + "%";
    bars.append(line);

    // mix
    for (const v of [7, 6, 5, 4, 3]) price("t" + v, { ...s, topsoil: v });
    for (const v of [0, 1, 2]) price("s" + v, { ...s, sand: v });
    for (const [k, v, w] of [["t", s.topsoil, "topsoil"], ["c", c, "compost"], ["s", s.sand, "sand"]]) {
      $("mix-" + k).style.flex = v; put("mix-" + k, v > 1 ? `${v} ${w}` : v ? String(v) : "");
    }

    // order
    const L = (x) => `${Math.round(x)}`;
    const own = Math.min(s.barrows * s.barrowl, now.need.c);
    put("o-t", n(now.t, "bulk bag")); put("o-tn", `need ${L(now.need.t)} litres, ${L(now.left.t)} left over`); put("o-tc", gbp(now.cost.t));
    put("o-c", n(now.k, "bulk bag")); put("o-cn", `need ${L(now.need.c)} litres, ${L(own)} of it yours, ${L(now.left.c)} left over`); put("o-cc", gbp(now.cost.c));
    put("o-s", `${now.b} × 25kg`); put("o-sn", `need ${L(now.need.s)} litres, ${L(now.left.s)} left over`); put("o-sc", gbp(now.cost.s));
    put("o-d", n(now.trips, "load")); put("o-dn", `${n(now.t + now.k, "bulk bag")}, ${s.lorry} to a load`); put("o-dc", gbp(now.cost.d));
    put("o-sum", gbp(now.total));
    const kg = now.b * 25;
    put("sand-note", !kg ? "No sand to fetch." : kg <= 500
      ? `The sand weighs ${kg}kg.${kg > 150 ? " Take the trailer, or split it over a few car runs: check what your car is rated to carry." : ""}`
      : `The sand weighs ${kg}kg, over your trailer's 500kg, so it's two trailer runs.`);
    const spare = now.t + now.k - (now.trips - 1) * Math.floor(Math.max(1, s.lorry));
    put("trailer-note", "A topsoil bag is about 900kg and your trailer takes 500kg, so topsoil has to come on the lorry." +
      (now.trips > 1 && now.k >= spare && spare > 0 ? ` Ask what a compost bag weighs: fetching ${spare === 1 ? "one" : spare} yourself, if it's under 500kg, saves a ${gbp(s.pdel * 100)} delivery.` : ""));
    $("stuck").hidden = true;
  }

  // The offline copy keeps its own settings; a served page is remembered by Leaf.
  const offline = location.protocol === "file:" || location.protocol === "content:";
  const fields = () => [...form().elements].filter((e) => e.name && e.type !== "submit");
  const KEY = "soil-order-v1";
  const keep = () => { if (offline) try { localStorage.setItem(KEY, JSON.stringify(fields().map((e) => (/radio|checkbox/.test(e.type) ? e.checked : e.value)))); } catch {} };
  const change = (e) => { e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); };
  if (offline) try {
    const was = JSON.parse(localStorage.getItem(KEY)), all = fields();
    if (was && was.length === all.length) {
      // Height first: it sets how far the depth slider can go.
      all.forEach((e, i) => { if (e.name === "height") { e.value = was[i]; form().elements.depth.max = Math.max(30, +was[i] || 30); } });
      all.forEach((e, i) => { if (/radio|checkbox/.test(e.type)) e.checked = was[i]; else e.value = was[i]; change(e); });
    }
  } catch {}

  const redraw = () => { draw(); keep(); };
  document.body.addEventListener("input", (e) => { if (e.target.closest("#soil")) redraw(); });
  document.body.addEventListener("click", (e) => {
    if (e.target.closest("#way-forty")) {
      const { height, depth } = form().elements;
      depth.max = 40;
      height.value = 40; change(height);
      depth.value = 35; change(depth);
      return;
    }
    const b = e.target.closest("#soil .step");
    if (!b) return;
    const r = form().elements.depth;
    r.value = +r.value + +b.dataset.by; change(r);
  });
  const watch = new MutationObserver(redraw);
  const ready = () => { watch.observe($("soil"), { attributes: true }); redraw(); };
  document.addEventListener("lf-page-interface", ready);
  ready();
}
