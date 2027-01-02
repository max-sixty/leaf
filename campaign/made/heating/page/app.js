import { ROOMS, STEPS, DAYS, simulate, verdict, outside, clock, minutes } from "/page/model.js";

const PERIODS = ["morning", "daytime", "evening"];
const DAY_NAMES = Object.keys(DAYS);
const $ = (id) => document.getElementById(id);
const host = () => $("heating");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`);
const pounds = (n) => `£${n.toFixed(2)}`;
const money = (n) => (n < 0.995 ? `${Math.round(n * 100)}p` : pounds(n));
const deg = (n) => `${Number(n.toFixed(1))}°`;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const shown = {}; // what each chart drew last, for the pointer
const at = { weekday: null, weekend: null };

// The schedule the page opens with, which every cost is compared against.
const START = { floor: 12, days: {} };
for (const day of DAY_NAMES) START.days[day] = PERIODS.map((p) => {
  const n = `${day}-${p}`;
  return { id: p, on: $(n).defaultChecked, from: $(`${n}-from`).defaultValue, to: $(`${n}-to`).defaultValue,
    temp: +$(`${n}-temp`).defaultValue,
    rooms: [...document.getElementsByName(`${n}-rooms`)].filter((i) => i.defaultChecked).map((i) => i.value) };
});

// Half-typed or out-of-range values keep the last good one.
const good = {};
function valid(name, ok, first) {
  const v = field(name);
  if (v != null && v !== "" && ok(v)) good[name] = v;
  return good[name] ?? first;
}
const number = (name, min, max, first) => +valid(name, (v) => +v >= min && +v <= max, first);
const time = (name, first) => valid(name, (v) => /^\d\d:\d\d/.test(v), first).slice(0, 5);

function read() {
  const days = {};
  for (const day of DAY_NAMES) days[day] = PERIODS.map((p, i) => {
    const n = `${day}-${p}`, s = START.days[day][i];
    return { id: p, on: field(n) === "true", from: time(`${n}-from`, s.from), to: time(`${n}-to`, s.to),
      temp: number(`${n}-temp`, 10, 25, s.temp), rooms: (field(`${n}-rooms`) ?? "").split(/\s+/).filter(Boolean) };
  });
  return { days, floor: number("floor", 5, 18, 12), room: field("room") || "living",
    weather: field("weather") || "typical", price: number("price", 1, 50, 10.96) };
}

function month(days, floor, weather) {
  const runs = {}; let kwh = 0;
  for (const day of DAY_NAMES) { runs[day] = simulate(days[day], floor, weather); kwh += runs[day].total * DAYS[day]; }
  return { runs, kwh };
}

const roomName = (id) => ROOMS.find((r) => r.id === id).name;
function roomList(ids) {
  if (ids.length === ROOMS.length) return "every room";
  return new Intl.ListFormat("en-GB").format(ids.map((id) => roomName(id).replace(/^[A-Z]/, (c) => c.toLowerCase())));
}

function says(p, run) {
  const v = verdict(p, run);
  if (v.state === "off") return ["Off"];
  if (v.state === "empty") return ["No rooms picked, so this heats nothing", true];
  if (v.state === "zero") return ["Comes on and goes off at the same time, so this heats nothing", true];
  if (v.state === "short") {
    const [worst] = v.short;
    return [v.short.length === 1 ? `${worst.room} only gets to ${deg(worst.peak)}`
      : `${v.short.length} rooms don’t get there. The coldest, ${worst.room.toLowerCase()}, gets to ${deg(worst.peak)}`, true];
  }
  if (v.minutes <= 5) return ["Warm from the start"];
  const last = p.rooms.length > 1 ? `, ${v.slowRoom.toLowerCase()} last` : "";
  return [`Warm by ${clock(v.at)}, ${v.minutes} minutes after it comes on${last}`];
}

function draw(day, run, s) {
  const plot = $(`${day}-plot`);
  const W = plot.clientWidth || 560, H = plot.clientHeight || 252;
  const L = 30, R = 8, T = 10, gasH = 38, foot = 18, gap = 20;
  const B = H - foot - gasH - gap;
  const low = -5, high = 25; // one scale for every weather
  const x = (step) => L + (step / STEPS) * (W - L - R);
  const y = (t) => T + ((high - t) / (high - low)) * (B - T);
  const base = H - foot;
  const line = (value) => {
    let d = "";
    for (let i = 0; i <= STEPS; i++) d += `${i ? "L" : "M"}${x(i).toFixed(1)},${y(value(i % STEPS)).toFixed(1)}`;
    return d;
  };
  let g = "";
  for (const p of s.days[day]) {
    if (!p.on || !p.rooms.length) continue;
    const a = minutes(p.from) / 5, b = minutes(p.to) / 5;
    const spans = a <= b ? [[a, b]] : [[a, STEPS], [0, b]];
    spans.forEach(([from, to], i) => {
      g += `<rect class="band" id="${day}-band-${p.id}${i ? "-after-midnight" : ""}" x="${x(from)}" y="${T}" width="${x(to) - x(from)}" height="${base - T}"/>`;
    });
  }
  for (let t = low; t <= high; t += 5) g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 5}" y="${y(t) + 4}" text-anchor="end">${t}°</text>`;
  g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${base}" y2="${base}"/>`;
  for (let h = 0; h <= 24; h += W < 420 ? 6 : 3) g += `<text x="${x(h * 12)}" y="${H - 4}" text-anchor="${h === 24 ? "end" : "middle"}">${String(h).padStart(2, "0")}:00</text>`;
  const pick = ROOMS.findIndex((r) => r.id === s.room);
  const hours = Array.from({ length: 24 }, (_, h) => run.kwh.slice(h * 12, h * 12 + 12).reduce((a, b) => a + b, 0) * s.price / 100);
  const top = shown.maxHour;
  hours.forEach((c, h) => {
    const bh = (c / top) * gasH;
    g += `<rect class="gasbar" id="${day}-gas-${h}" x="${x(h * 12) + 1}" width="${Math.max(1, x(12) - x(0) - 2)}" y="${base - bh}" height="${bh}" rx="1.5"/>`;
  });
  const peak = hours.indexOf(Math.max(...hours));
  if (hours[peak] > 0) g += `<text x="${Math.min(W - R - 26, Math.max(L + 26, x(peak * 12 + 6)))}" y="${base - (hours[peak] / top) * gasH - 4}" text-anchor="middle">${money(hours[peak])} an hour</text>`;
  g += `<g class="lines"><path class="out" id="${day}-outside" d="${line((i) => outside(s.weather, i / 12))}"/>`;
  ROOMS.forEach((r, i) => { if (i !== pick) g += `<path id="${day}-line-${r.id}" d="${line((k) => run.temps[k][i])}"/>`; });
  g += `<path class="target" id="${day}-target" d="${line((k) => run.target[k][pick])}"/>`;
  g += `<path class="main" id="${day}-line-${s.room}" d="${line((k) => run.temps[k][pick])}"/></g>`;
  g += `<line class="cursor" y1="${T}" y2="${base}" visibility="hidden"/>`;
  let svg = plot.querySelector("svg");
  if (!svg) {
    plot.innerHTML = `<svg role="img" tabindex="0" id="${day}-chart"></svg><div class="tip" hidden></div>`;
    svg = plot.querySelector("svg");
  }
  const temps = run.temps.map((t) => t[pick]);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("aria-label", `${cap(day)}: ${roomName(s.room)} runs from ${deg(Math.min(...temps))} to ${deg(Math.max(...temps))}, and the day's gas costs ${pounds(run.total * s.price / 100)}. Arrow keys read each half hour.`);
  svg.innerHTML = g;
  shown[day] = { x, W, L, R, run, s, pick, hours };
  point(day, at[day]);
}

function point(day, step) {
  at[day] = step;
  const d = shown[day], plot = $(`${day}-plot`);
  const tip = plot?.querySelector(".tip"), cursor = plot?.querySelector(".cursor");
  if (!d || !tip) return;
  tip.hidden = step == null;
  cursor.setAttribute("visibility", step == null ? "hidden" : "visible");
  if (step == null) return;
  const cx = d.x(step);
  cursor.setAttribute("x1", cx); cursor.setAttribute("x2", cx);
  const row = (name, value, on) => `<div${on ? ' class="on"' : ""}><span>${name}</span><span>${value}</span></div>`;
  const t = d.run.temps[step];
  tip.innerHTML = row(clock(step * 5), `${money(d.hours[Math.floor(step / 12)])} an hour`)
    + ROOMS.map((r, i) => row(r.name, `${t[i].toFixed(1)}°`, i === d.pick)).join("")
    + row("Outside", `${outside(d.s.weather, step / 12).toFixed(1)}°`);
  tip.style.left = `${cx > d.W / 2 ? cx - 168 : cx + 10}px`;
}

function summary(s, kwh) {
  const out = [];
  for (const day of DAY_NAMES) {
    out.push(`${cap(day)}:`);
    const on = s.days[day].filter((p) => p.on && p.rooms.length);
    for (const p of on) out.push(`${p.from} to ${p.to}, ${p.temp}°, ${roomList(p.rooms)}`);
    if (!on.length) out.push("no heating periods");
  }
  out.push(`Otherwise no room below ${s.floor}°`);
  out.push(`About £${Math.round(kwh * s.price / 100)} in January at ${s.price}p per kWh, ${s.weather === "cold" ? "cold-snap" : s.weather} weather`);
  return out.join("\n");
}

function hourly(result) {
  $("hourly-tables").innerHTML = DAY_NAMES.map((day) => `<div class="lf-scroll"><table id="${day}-hours"><caption>${cap(day)}, °C</caption><thead><tr><th>Time</th>${ROOMS.map((r) => `<th>${r.name}</th>`).join("")}<th>Gas that hour</th></tr></thead><tbody>${
    Array.from({ length: 24 }, (_, h) => `<tr><th>${clock(h * 60)}</th>${ROOMS.map((_, i) => `<td>${result.runs[day].temps[h * 12][i].toFixed(1)}</td>`).join("")}<td>${money(shown[day].hours[h])}</td></tr>`).join("")
  }</tbody></table></div>`).join("");
}

function render() {
  if (!host() || field("floor") == null) return;
  const s = read();
  const now = month(s.days, s.floor, s.weather), start = month(START.days, START.floor, s.weather);
  const rate = s.price / 100;
  const cost = now.kwh * rate, diff = Math.round(cost) - Math.round(start.kwh * rate);
  $("month").textContent = `£${Math.round(cost)}`;
  const same = JSON.stringify([s.days, s.floor]) === JSON.stringify([START.days, START.floor]);
  $("versus").textContent = same ? "This is the starting schedule"
    : diff === 0 ? "About the same as the starting schedule"
    : `£${Math.abs(diff)} ${diff < 0 ? "less" : "more"} than the starting schedule`;
  $("key-room").textContent = roomName(s.room);
  // Both days share one scale for gas, so their bars compare.
  shown.maxHour = Math.max(0.01, ...DAY_NAMES.flatMap((day) =>
    Array.from({ length: 24 }, (_, h) => now.runs[day].kwh.slice(h * 12, h * 12 + 12).reduce((a, b) => a + b, 0) * rate)));
  for (const day of DAY_NAMES) {
    const run = now.runs[day];
    $(`${day}-cost`).innerHTML = `<b>${pounds(run.total * rate)}</b> a day`;
    draw(day, run, s);
    for (const p of s.days[day]) {
      const [text, warn] = says(p, run);
      const el = $(`${day}-${p.id}-result`);
      el.textContent = text; el.classList.toggle("short", !!warn);
      $(`${day}-${p.id}-cost`).textContent = p.on ? pounds((run.by[p.id] ?? 0) * rate) : "";
    }
  }
  const floor = DAY_NAMES.reduce((sum, day) => sum + (now.runs[day].by.floor ?? 0) * DAYS[day], 0) * rate;
  $("floor-cost").textContent = floor < 0.5 ? "Costs almost nothing, as no room gets that cold" : `Costs £${Math.round(floor)} of January’s total`;
  $("summary").textContent = summary(s, now.kwh);
  hourly(now);
}

$("house-rows").innerHTML = ROOMS.map((r) => `<tr id="house-${r.id}"><td>${r.name}</td><td>${r.area} m²</td><td>${r.loss} W</td><td>${r.rad / 1000} kW</td></tr>`).join("");

const dayOf = (e) => e.target.closest?.(".plot svg")?.id.replace("-chart", "");
function pointerAt(e) {
  const day = dayOf(e);
  for (const other of DAY_NAMES) if (other !== day && at[other] != null && document.activeElement?.id !== `${other}-chart`) point(other, null);
  const d = shown[day];
  if (!d) return;
  const px = e.clientX - $(`${day}-chart`).getBoundingClientRect().left;
  point(day, Math.max(0, Math.min(STEPS - 1, Math.round(((px - d.L) / (d.W - d.L - d.R)) * STEPS))));
}
document.body.addEventListener("pointermove", pointerAt);
document.body.addEventListener("pointerdown", pointerAt);
document.body.addEventListener("keydown", (e) => {
  const day = dayOf(e), move = { ArrowLeft: -6, ArrowRight: 6 }[e.key];
  if (!day || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "Escape" && at[day] != null) { e.preventDefault(); point(day, null); }
  if (!move) return;
  e.preventDefault();
  point(day, at[day] == null ? 84 : (at[day] + move + STEPS) % STEPS);
});
document.body.addEventListener("focusout", (e) => { const day = dayOf(e); if (day) point(day, null); });

// Enter in a time or temperature would otherwise send the schedule half-edited.
document.body.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches?.("#schedule input")) e.preventDefault();
});

const observer = new MutationObserver(render);
const sizes = new ResizeObserver(render);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  for (const day of DAY_NAMES) sizes.observe($(`${day}-plot`));
  render();
});
