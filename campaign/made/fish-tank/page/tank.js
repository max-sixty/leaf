import { nextAnimation } from "/runtime/lib/frame-pass.js";
import { DAYS, FISH, SAFE, count, dayLevel, fryBy, judge, simulate } from "/page/model.js";

const $ = (id) => document.getElementById(id);
const MARK = ["✓", "!", "×"], MARK_NAME = ["Good", "Mind", "Fix"];
const FILTERS = { small: "small filter", matched: "matched filter", large: "oversized filter" };
const EVERY = { 7: "weekly", 14: "every fortnight", 30: "monthly" };

// ---- Fish, drawn facing right, one unit per 1% of length, centred on 0,0
const LOOK = {
  neon: { h: 24, body: "#9fb4b0", tail: "fork", extra: '<path d="M44-5Q10-11-28-3L-28 1Q10-5 44 0Z" fill="#14a8e0"/><path d="M6 3Q-10 11-32 3L-32 0Q-10 3 6 1Z" fill="#e0352f"/>' },
  harlequin: { h: 36, body: "#e0834a", tail: "fork", extra: '<path d="M4-13L-34-1L0 11Z" fill="#23262b"/>' },
  cory: { h: 28, body: "#b9b7a6", tail: "fork", extra: '<path d="M44 1L-34 1" stroke="#33352f" stroke-width="5"/><path d="M46 6l8 5M43 8l5 6" stroke="#8a8877" stroke-width="2"/>' },
  danio: { h: 24, body: "#d9cfa0", tail: "fork", extra: '<path d="M34-5Q0-9-34-3M38 0L-34 0M34 5Q0 9-34 3" stroke="#35508f" stroke-width="3.4" fill="none"/>' },
  guppym: { h: 20, body: "#8f9d98", tail: "fan", fin: "#ee7a22", extra: '<circle cx="-8" r="4" fill="#ee7a22"/><circle cx="6" cy="2" r="3" fill="#3a78c9"/>' },
  guppyf: { h: 28, body: "#a9ab92", tail: "round", fin: "#d9b36a", extra: '<path d="M0 6q-10 8-18 0" fill="#6f705f"/>' },
  gourami: { h: 42, body: "#e5a32f", tail: "round", fin: "#d2801c", top: true, extra: '<path d="M14 12L26 46M10 13L16 46" stroke="#d2801c" stroke-width="2"/>' },
  betta: { h: 24, body: "#2b4fa8", tail: "veil", fin: "#c0305a", top: true, extra: "" },
  bristle: { h: 24, body: "#5b4a38", tail: "round", fin: "#77624a", top: true, extra: '<g fill="#c9b48d"><circle cx="20" cy="-4" r="2"/><circle cx="6" cy="1" r="2"/><circle cx="-10" cy="-3" r="2"/><circle cx="-22" cy="1" r="2"/></g><path d="M47 2l7-4M47 5l8 1" stroke="#77624a" stroke-width="2"/>' },
  goldfish: { h: 42, body: "#ef7d1a", tail: "fork", fin: "#f5a04a", top: true, extra: '<path d="M22-15q-7 15 0 30" stroke="#c75f0c" stroke-width="2" fill="none"/>' },
  angel: { h: 62, body: "#c9cfcc", tail: "round", fin: "#aab4b0", sail: true, extra: '<path d="M24-20V20M0-30V30M-22-15V15" stroke="#2b3133" stroke-width="5"/>' },
};
const TAIL = {
  fork: "M-30 0L-50-14L-43 0L-50 14Z", round: "M-28-4Q-50-16-50 0Q-50 16-28 4Z",
  fan: "M-22 0L-50-20Q-42 0-50 20Z", veil: "M-18-4Q-50-34-50 4Q-50 42-18 4Z",
};
function shape(key) {
  const f = LOOK[key], h = f.h / 2, fin = f.fin || f.body;
  return `<path d="${TAIL[f.tail]}" fill="${fin}"/>` +
    (f.top ? `<path d="M16 ${-h + 2}Q-10 ${-h - 16}-26 ${-h / 2}ZM10 ${h - 2}Q-12 ${h + 15}-26 ${h / 2}Z" fill="${fin}"/>` : "") +
    (f.sail ? `<path d="M16-24Q-6-50-34-72Q-20-40-18-16ZM16 24Q-6 50-34 72Q-20 40-18 16Z" fill="${fin}"/>` : "") +
    `<path d="M48 0Q30 ${-h * 1.35} 0 ${-h}Q-22 ${-h * 0.8}-34-3L-34 3Q-22 ${h * 0.8} 0 ${h}Q30 ${h * 1.35} 48 0Z" fill="${f.body}"/>` +
    f.extra + `<circle cx="36" cy="-3" r="3.4" fill="#fff"/><circle cx="37" cy="-3" r="2" fill="#101517"/>`;
}

// ---- State
const names = Object.keys(FISH);
function read() {
  const host = $("tank"), get = (n) => host.getAttribute(`data-lf-playground-field-${n}`);
  const plan = {};
  for (const k of names) plan[k] = Math.max(0, Math.min(30, Math.round(Number(get(k)) || 0)));
  plan.filter = get("filter") || "matched"; plan.start = get("start") || "ready";
  plan.every = Number(get("every") ?? 7); plan.amount = Number(get("amount") || 25);
  return { plan, day: Number(get("day") ?? DAYS) };
}

const setLevel = (node, level) => {
  node.dataset.level = level;
  const mark = node.querySelector(".mark");
  mark.textContent = MARK[level]; mark.setAttribute("aria-label", MARK_NAME[level]); mark.setAttribute("role", "img");
};
const rand = (seed) => { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// ---- The aquarium: 600 x 300 units, one unit per millimetre
function aquarium(plan, day, level) {
  let fish = "";
  const sad = level === 2;
  names.forEach((key, s) => {
    const f = FISH[key], len = f.cm * 10, half = (LOOK[key].sail ? 0.72 : LOOK[key].h / 200 + 0.08) * len;
    for (let i = 0; i < plan[key]; i++) {
      const r = rand(s * 40 + i + 1), q = rand(s * 40 + i + 500);
      const spread = f.min > 2 ? 250 : 520, home = 300 + Math.sin(day * 0.19 + s * 2) * (f.min > 2 ? 130 : 40);
      const goingRight = Math.cos(day * 0.19 + s * 2) >= 0;
      const x = Math.max(len / 2 + 12, Math.min(588 - len / 2, home + (r - 0.5) * spread + Math.sin(day * 0.5 + i) * 10));
      let y = 40 + f.level * 220 + (q - 0.5) * (f.level > 0.8 ? 16 : 85);
      if (sad) y = 44 + q * 30;
      y = Math.max(36 + half, Math.min(272 - half * 0.7, y));
      fish += `<g id="tank-${key}-${i + 1}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${sad ? (goingRight ? -14 : 14) : 0}) scale(${(goingRight ? 1 : -1) * len / 100} ${len / 100})"><title>${f.one[0].toUpperCase() + f.one.slice(1)}, ${f.cm} cm full-grown</title>${shape(key)}</g>`;
    }
  });
  const fry = Math.min(60, fryBy(plan, day));
  for (let i = 0; i < fry; i++) fish += `<g id="tank-fry-${i + 1}" transform="translate(${30 + rand(i + 900) * 540} ${50 + rand(i + 1300) * 190}) scale(.12)"><title>Guppy fry</title>${shape("guppyf")}</g>`;
  const weed = (x, h, n) => Array.from({ length: n }, (_, i) => `<path d="M${x + i * 9} 276q${i % 2 ? 12 : -12} ${-h / 2} ${(i - 1) * 7} ${-h + i * 13}" stroke="light-dark(#3f9163,#3b8159)" stroke-width="5" fill="none" stroke-linecap="round"/>`).join("");
  const FS = { small: [26, 56], matched: [36, 86], large: [48, 130] }[plan.filter];
  $("aquarium").innerHTML = `<svg viewBox="0 0 600 300" role="img" aria-label="The tank on day ${day}">
    <rect id="tank-water" x="3" y="26" width="594" height="271" fill="light-dark(#d3ebee,#17414a)"/>
    <path d="M3 26H597" stroke="light-dark(#8fc3ca,#4f8b95)" stroke-width="2"/>
    ${weed(60, 150, 4)}${weed(150, 90, 3)}${weed(440, 120, 4)}
    <g id="tank-filter"><rect x="${590 - FS[0]}" y="40" width="${FS[0]}" height="${FS[1]}" rx="5" fill="light-dark(#3c4c50,#0b1517)"/><path d="M${596 - FS[0]} ${52 + FS[1] * 0.35}h${FS[0] - 12}m${12 - FS[0]} 9h${FS[0] - 12}m${12 - FS[0]} 9h${FS[0] - 12}" stroke="#8fa5a8" stroke-width="2.5"/><title>Filter</title></g>
    <path d="M3 276Q150 266 300 275T597 272V297H3Z" fill="light-dark(#cdb98f,#6e6046)"/>
    ${fish}
    <rect x="3" y="3" width="594" height="294" rx="5" fill="none" stroke="light-dark(#50686b,#8aa5a8)" stroke-width="4"/></svg>`;
  return sad;
}

// ---- Charts. Plot runs from x=36 to x=W-10, which the day slider's track lines up with.
function chart(id, { days, day, H, series, lines, label, aria, floor }) {
  const box = $(id), W = Math.max(300, box.clientWidth || 700), L = 36, R = 10, T = 22, B = 18;
  const top = Math.max(floor, ...series.flatMap((s) => days.map((d) => d[s.key]))) * 1.05;
  const x = (d) => L + (d / DAYS) * (W - L - R), y = (v) => H - B - (v / top) * (H - T - B);
  const [mind, fix] = lines, last = W - R;
  const band = (a, b, c) => a < top ? `<rect x="${L}" width="${last - L}" y="${y(Math.min(b, top))}" height="${y(a) - y(Math.min(b, top))}" fill="var(${c})" opacity=".13"/>` : "";
  let out = band(mind, fix, "--mind") + band(fix, top, "--bad");
  const ticks = fix < top ? [0, ...(y(0) - y(fix) > 14 ? [fix] : []), ...(top > fix * 2.6 ? [Math.floor(top)] : [])] : [0, mind];
  for (const t of ticks) out += `<text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text><path d="M${L} ${y(t)}H${last}" stroke="var(--line)"/>`;
  for (const d of [0, 10, 20, 30, 40, 50, 60]) out += `<text x="${x(d)}" y="${H - 3}" text-anchor="${d === 60 ? "end" : d ? "middle" : "start"}">${d ? d : "Day 0"}</text>`;
  let at = L;
  for (const s of series) {
    const pts = [];
    for (const d of days) pts.push(`${x(d.day).toFixed(1)} ${y(d[s.key]).toFixed(1)}`);
    out += `<path id="${id}-${s.key}" d="M${pts.join("L")}" fill="none" stroke="var(${s.color})" stroke-width="2.4" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="7 4"' : ""}><title>${s.name}</title></path><circle cx="${x(day)}" cy="${y(days[day][s.key])}" r="4.5" fill="var(${s.color})" stroke="var(--lf-paper)" stroke-width="1.5"/>`;
    out += `<path d="M${at} 9h18" stroke="var(${s.color})" stroke-width="2.6" ${s.dash ? 'stroke-dasharray="7 4"' : ""}/><text class="name" x="${at + 23}" y="13">${s.name}</text>`;
    at += 40 + s.name.length * 7.3;
  }
  out += `<text x="${last}" y="13" text-anchor="end">${label}</text><path d="M${x(day)} ${T - 2}V${H - B}" stroke="var(--lf-ink)" stroke-width="1" opacity=".55"/>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}">${out}</svg>`;
}

let was = "", days, verdict;
function draw() {
  if (!$("tank")) return;
  const { plan, day } = read(), now = JSON.stringify(plan);
  if (now !== was) {
    was = now;
    days = simulate(plan); verdict = judge(plan, days);
    setLevel($("verdict"), verdict.level);
    $("verdict-title").textContent = verdict.title; $("verdict-line").textContent = verdict.line;
    for (const [k, [level, say]] of Object.entries(verdict.checks)) {
      const li = $(`check-${k}`); setLevel(li, level); li.querySelector(".say").textContent = say;
    }
    const fish = names.filter((k) => plan[k]).map((k) => count(k, plan[k])).join(", ") || "no fish";
    $("summary").textContent = `${fish}; ${FILTERS[plan.filter]}, ${plan.start === "ready" ? "run in first" : "fish in on day one"}; ${plan.every ? `${plan.amount}% water change ${EVERY[plan.every]}` : "no water changes"}. ${verdict.title}.`;
    for (const k of names) $(`row-${k}`).classList.toggle("has", plan[k] > 0);
  }
  const d = days[day], level = dayLevel(d), sad = aquarium(plan, day, level);
  $("mood").textContent = !verdict.total ? "" : sad ? "They hang at the surface because the water is hurting them." : "";
  const peak = (k) => Math.max(...days.map((q) => q[k])).toFixed(1);
  chart("chart-tox", { days, day, H: 138, floor: 0.6, lines: SAFE.tox, label: "mg/L, should be 0",
    aria: `Ammonia peaks at ${peak("ammonia")} and nitrite at ${peak("nitrite")} milligrams per litre over 60 days`,
    series: [{ key: "ammonia", name: "Ammonia", color: "--ammonia" }, { key: "nitrite", name: "Nitrite", color: "--nitrite", dash: true }] });
  chart("chart-nitrate", { days, day, H: 104, floor: 45, lines: SAFE.nitrate, label: "mg/L, keep under 40",
    aria: `Nitrate peaks at ${peak("nitrate")} milligrams per litre over 60 days`, series: [{ key: "nitrate", name: "Nitrate", color: "--nitrate" }] });
  $("reading").textContent = `Day ${day}: ${["safe water", "water worth watching", "unsafe water"][level]}. Ammonia ${d.ammonia.toFixed(2)}, nitrite ${d.nitrite.toFixed(2)}, nitrate ${Math.round(d.nitrate)}${d.change ? "; change water today" : ""}.`;
}

// ---- Controls
const send = (input, value) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); };
let playing = false;
function play(on) {
  playing = on;
  $("play").textContent = on ? "Pause" : "Play";
  $("play").setAttribute("aria-label", on ? "Pause" : "Play the two months");
  if (!on) return;
  if (Number($("day").value) >= DAYS) send($("day"), 0);
  let then = performance.now();
  const tick = () => {
    if (!playing) return;
    const t = performance.now();
    if (t - then > 130) { then = t; send($("day"), Number($("day").value) + 1); }
    if (Number($("day").value) >= DAYS) play(false); else nextAnimation(tick);
  };
  nextAnimation(tick);
}
document.body.addEventListener("click", (event) => {
  const step = event.target.closest?.("#plan [data-step]");
  if (step) {
    const input = step.parentElement.querySelector("input");
    const next = Math.max(0, Math.min(30, (Number(input.value) || 0) + Number(step.dataset.step)));
    if (next !== Number(input.value)) send(input, next);
  }
  if (event.target.closest?.("#play")) play(!playing);
});
document.body.addEventListener("pointerdown", (event) => { if (event.target.id === "day") play(false); });

const watch = new MutationObserver(draw);
const size = new ResizeObserver(() => days && draw());
document.addEventListener("lf-page-interface", () => {
  for (const el of document.querySelectorAll("#plan .icon")) if (!el.firstChild) {
    const key = el.dataset.fish;
    el.innerHTML = `<svg viewBox="${LOOK[key].sail ? "-100 -74 200 148" : "-52 -36 104 72"}">${shape(key)}</svg>`;
  }
  watch.observe($("tank"), { attributes: true });
  size.observe($("charts"));
  was = ""; draw();
});
