import { BALANCE, RATE, MONTHS, run, lowered, money, monthName, span } from "./mortgage.js";

const $ = (id) => document.getElementById(id);
const host = () => $("plan");
const LIMITS = { extra: 5000, lump: BALANCE };

function settings() {
  const read = (name, fallback) => {
    const raw = host().getAttribute(`data-lf-playground-field-${name}`);
    const n = raw === null ? fallback : Number(raw);
    return Number.isFinite(n) ? n : 0;
  };
  const clamp = (name, n) => Math.min(LIMITS[name], Math.max(0, n));
  const typed = { extra: read("extra", 100), lump: read("lump", 5000) };
  return {
    typed,
    extra: clamp("extra", typed.extra),
    lump: clamp("lump", typed.lump),
    rate: read("rate", RATE),
    from: read("from", 0),
  };
}

const text = (id, words) => { if ($(id).textContent !== words) $(id).textContent = words; };
const pct = (n) => `${n.toFixed(1)}%`;
const wording = ({ extra, lump }) =>
  [extra && `${money(extra)} extra every month`, lump && `${money(lump)} now`]
    .filter(Boolean).join(" and ");

function draw() {
  const s = settings();
  const { extra, lump, rate, from } = s;
  const rises = rate > RATE;
  const world = { rate, from };
  const plain = run(world);
  const plan = run({ ...world, extra, lump });
  const sooner = plain.months - plan.months;
  const saved = plain.interest - plan.interest;
  const scene = !rises ? `at ${pct(RATE)} throughout`
    : from ? `if the rate goes to ${pct(rate)} in ${monthName(from * 12)}`
    : `if the rate goes to ${pct(rate)} now`;

  text("r-date", monthName(plan.months));
  text("r-sooner", sooner ? `${span(sooner)} sooner` : "no sooner");
  text("r-saved", money(saved));
  text("r-scene", scene);

  // Controls: keep each slider with its box, and say what is wrong where it is typed.
  for (const name of ["extra", "lump"]) {
    const slider = $(`${name}-slider`);
    if (Number(slider.value) !== s[name]) slider.value = s[name];
    const bad = s.typed[name] !== s[name];
    text(`${name}-note`, bad ? `Enter an amount from 0 to ${money(LIMITS[name])}.` : "");
  }
  $("extra").setCustomValidity(extra || lump ? "" : "Enter an extra monthly amount, a lump sum, or both.");

  // What gets sent is always worked out at today's rate.
  const today = run();
  const sent = run({ extra, lump });
  text("summary", extra || lump
    ? `${wording(s)}, finishing in ${monthName(sent.months)} at ${pct(RATE)} and saving ${money(today.interest - sent.interest)} in interest.`
    : "nothing extra yet. Set an amount above.");

  const first = lump + 12 * extra;
  const share = (first / BALANCE) * 100;
  text("cap-figure", `This plan pays ${money(first)} extra in the first year, ${share.toFixed(1)}% of what you owe` +
    (share > 10 ? ", which is over that limit." : "."));
  $("cap").classList.toggle("over", share > 10);

  const low = lowered(lump);
  const shorter = run({ lump });
  text("lower-example", lump && lump < BALANCE
    ? `With ${money(lump)} now and nothing else, a lowered payment (${money(low.pay)} a month) saves ${money(today.interest - low.interest)}. Keeping the payment at ${money(today.normal)} saves ${money(today.interest - shorter.interest)}.`
    : "");

  // The ways side by side
  text("ways-scene", `Each one ${scene}.`);
  const ways = [
    ["none", "Nothing extra", {}],
    ["monthly", extra ? `Only ${money(extra)} a month` : "Only monthly (0)", { extra }],
    ["lump", lump ? `Only ${money(lump)} now` : "Only a lump sum (0)", { lump }],
    ["both", "Both", { extra, lump }],
  ];
  $("ways-body").innerHTML = ways.map(([id, name, w]) => {
    const r = run({ ...world, ...w });
    const d = plain.months - r.months;
    return `<tr id="way-${id}"><th scope="row">${name}</th><td>${monthName(r.months, "short")}</td>` +
      `<td>${d ? span(d) : "–"}</td><td>${money(r.interest)}</td>` +
      `<td>${id === "none" ? "–" : money(plain.interest - r.interest)}</td></tr>`;
  }).join("");

  // Rates
  text("rates-from", from ? `in ${monthName(from * 12)}` : "now");
  $("rates-body").innerHTML = [0, 1, 2, 3].map((up) => {
    const at = { rate: RATE + up, from };
    const a = run(at), b = run({ ...at, extra, lump });
    const more = a.normal - today.normal;
    return `<tr id="rate-up-${up}"><th scope="row">${up ? pct(RATE + up) : `Stays ${pct(RATE)}`}</th>` +
      `<td>${money(a.normal)}${up ? ` <small>+${money(more)}</small>` : ""}</td><td>${money(a.normal + extra)}</td>` +
      `<td>${monthName(b.months, "short")}</td><td>${money(a.interest - b.interest)}</td></tr>`;
  }).join("");

  // Years
  $("years-body").innerHTML = Array.from({ length: MONTHS / 12 + 1 }, (_, y) =>
    `<tr><th scope="row">${monthName(y * 12, "short")}</th><td>${money(plain.balances[y * 12])}</td><td>${money(plan.balances[y * 12])}</td></tr>`,
  ).join("");

  text("key-plain", `Nothing extra, ends ${monthName(plain.months, "short")}`);
  text("key-plan", `Your plan, ends ${monthName(plan.months, "short")}`);
  chart(plain, plan, rises ? { rate, from } : null);
}

let hovered = null;
function chart(plain, plan, rise) {
  const box = $("balance");
  const W = Math.max(280, box.clientWidth), H = box.clientHeight || 260;
  const L = 42, R = 14, T = 20, B = 26;
  const x = (m) => L + (m / MONTHS) * (W - L - R);
  const y = (v) => T + (1 - v / BALANCE) * (H - T - B);
  const path = (r) => r.balances.slice(0, r.months + 1)
    .map((v, m) => `${m ? "L" : "M"}${x(m).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const back = plan.balances.slice(0, plan.months + 1)
    .map((v, m) => `L${x(m).toFixed(1)} ${y(v).toFixed(1)}`).reverse().join("");
  const gap = `${path(plain)}${back}Z`;
  const step = W < 480 ? 6 : 4;
  let out = "";
  for (const v of [0, 60000, 120000, 180000])
    out += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${v ? v / 1000 + "k" : 0}</text>`;
  for (let yr = 0; yr <= 22; yr += step)
    out += `<text x="${x(yr * 12)}" y="${H - 6}" text-anchor="middle">${2027 + yr}</text>`;
  out += `<path class="gap" d="${gap}"/><path class="plain" d="${path(plain)}"/><path class="plan" d="${path(plan)}"/>`;
  if (rise) {
    const at = x(rise.from * 12), flip = at > W * 0.65;
    out += `<line class="rise" x1="${at}" x2="${at}" y1="${T - 8}" y2="${y(0)}"/><text class="rise-label" x="${at + (flip ? -5 : 5)}" y="${T - 7}" text-anchor="${flip ? "end" : "start"}">rate goes to ${pct(rise.rate)}</text>`;
  }
  out += `<circle class="end-plan" cx="${x(plan.months)}" cy="${y(0)}" r="5"/><circle class="end-plain" cx="${x(plain.months)}" cy="${y(0)}" r="4"/>`;
  out += `<g id="cursor"></g>`;
  const w = x(12) - x(0);
  for (let yr = 0; yr <= 22; yr++)
    out += `<rect class="hit" id="balance-${2027 + yr}" data-year="${yr}" x="${x(yr * 12) - w / 2}" y="${T}" width="${w}" height="${H - T - B}"/>`;
  box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Balance owed from ${monthName(0)}. With nothing extra it reaches zero in ${monthName(plain.months)}; with your plan, in ${monthName(plan.months)}.">${out}</svg>`;
  const point = () => {
    const c = $("cursor");
    if (hovered === null) {
      c.innerHTML = "";
      text("readout", "Point at a year to see what you'd owe.");
      return;
    }
    const m = hovered * 12, a = plain.balances[m], b = plan.balances[m];
    c.innerHTML = `<line class="cross" x1="${x(m)}" x2="${x(m)}" y1="${T}" y2="${y(0)}"/><circle class="end-plain" cx="${x(m)}" cy="${y(a)}" r="4"/><circle class="end-plan" cx="${x(m)}" cy="${y(b)}" r="4"/>`;
    text("readout", `${monthName(m)}: owe ${money(b)} with your plan, ${money(a)} without.`);
  };
  point();
  box.onpointerover = box.onpointerdown = (e) => {
    const hit = e.target.closest?.(".hit");
    if (hit) { hovered = Number(hit.dataset.year); point(); }
  };
  box.onpointerleave = () => { hovered = null; point(); };
}

// A slider writes its box; the box is the field that is recorded and sent.
document.body.addEventListener("input", (e) => {
  const name = e.target.dataset?.sets;
  if (!name) return;
  $(name).value = e.target.value;
  $(name).dispatchEvent(new Event("input", { bubbles: true }));
});
document.body.addEventListener("change", (e) => {
  const name = e.target.dataset?.sets;
  if (name) $(name).dispatchEvent(new Event("change", { bubbles: true }));
});

const changes = new MutationObserver(draw);
let width = 0;
const size = new ResizeObserver(([entry]) => {
  const now = Math.round(entry.contentRect.width);
  if (now !== width) { width = now; draw(); }
});
document.addEventListener("lf-page-interface", () => {
  changes.observe(host(), { attributes: true });
  size.observe($("balance"));
  draw();
});
