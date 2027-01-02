// Hour-by-hour estimate of a roof's solar output. No drawing here.
// Typical sunshine on flat ground, kWh per m² per day, January to December.
export const PLACES = {
  london: { name: "London", lat: 51.5, sun: [0.72, 1.34, 2.35, 3.77, 4.68, 5.21, 4.87, 4.15, 3.05, 1.75, 0.94, 0.58] },
  manchester: { name: "Manchester", lat: 53.5, sun: [0.58, 1.22, 2.28, 3.65, 4.58, 4.87, 4.46, 3.65, 2.76, 1.56, 0.74, 0.48] },
  edinburgh: { name: "Edinburgh", lat: 55.9, sun: [0.46, 1.1, 2.11, 3.55, 4.7, 4.63, 4.44, 3.6, 2.42, 1.32, 0.6, 0.36] },
  dublin: { name: "Dublin", lat: 53.3, sun: [0.65, 1.3, 2.4, 3.9, 4.9, 5.0, 4.7, 3.9, 2.8, 1.6, 0.8, 0.5] },
  paris: { name: "Paris", lat: 48.9, sun: [0.95, 1.7, 3.0, 4.3, 5.2, 5.7, 5.6, 4.8, 3.6, 2.1, 1.1, 0.8] },
  berlin: { name: "Berlin", lat: 52.5, sun: [0.7, 1.3, 2.6, 4.1, 5.1, 5.4, 5.2, 4.5, 3.1, 1.7, 0.8, 0.5] },
  madrid: { name: "Madrid", lat: 40.4, sun: [2.0, 3.0, 4.5, 5.6, 6.6, 7.6, 7.8, 6.8, 5.2, 3.4, 2.2, 1.7] },
  toronto: { name: "Toronto", lat: 43.7, sun: [1.5, 2.4, 3.6, 4.6, 5.6, 6.2, 6.1, 5.2, 3.9, 2.5, 1.5, 1.2] },
  newyork: { name: "New York", lat: 40.7, sun: [1.8, 2.6, 3.8, 4.8, 5.7, 6.2, 6.0, 5.4, 4.3, 3.1, 1.9, 1.5] },
  chicago: { name: "Chicago", lat: 41.9, sun: [1.8, 2.6, 3.6, 4.7, 5.8, 6.4, 6.2, 5.4, 4.2, 2.9, 1.8, 1.4] },
  atlanta: { name: "Atlanta", lat: 33.7, sun: [2.4, 3.2, 4.4, 5.5, 6.1, 6.3, 6.1, 5.6, 4.7, 3.9, 2.7, 2.2] },
  denver: { name: "Denver", lat: 39.7, sun: [2.4, 3.3, 4.5, 5.5, 6.2, 6.9, 6.8, 6.0, 5.1, 3.7, 2.6, 2.1] },
  phoenix: { name: "Phoenix", lat: 33.4, sun: [3.2, 4.2, 5.6, 7.0, 7.9, 8.2, 7.4, 6.8, 5.9, 4.6, 3.5, 2.9] },
  sanfrancisco: { name: "San Francisco", lat: 37.8, sun: [2.2, 3.0, 4.3, 5.7, 6.7, 7.3, 7.3, 6.4, 5.2, 3.7, 2.5, 2.0] },
  seattle: { name: "Seattle", lat: 47.6, sun: [0.9, 1.6, 2.8, 4.1, 5.3, 5.9, 6.2, 5.2, 3.8, 2.0, 1.1, 0.8] },
};
export const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MIDDLE = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344];
export const PANEL = { short: 1.13, long: 1.76, kw: 0.44 };
const EDGE = 0.3; // clear strip round the roof, m
const GAP = 0.02;
const CLEAR = 0.1; // clear strip round the chimney, m
const LOSS = 0.84; // heat, wiring, inverter, dirt
const RAD = Math.PI / 180;

// Share of a year's electricity that falls in each month.
const SEASON = {
  plain: [1.18, 1.12, 1.07, 0.97, 0.92, 0.87, 0.87, 0.88, 0.92, 1.0, 1.08, 1.12],
  heat: [1.9, 1.65, 1.4, 0.95, 0.65, 0.5, 0.48, 0.48, 0.55, 0.9, 1.4, 1.74],
  cool: [0.9, 0.82, 0.8, 0.82, 0.95, 1.28, 1.52, 1.45, 1.15, 0.85, 0.78, 0.88],
};
export function typicalUse(year, heating) {
  const s = SEASON[heating], total = s.reduce((a, b) => a + b, 0);
  return s.map((x) => (year * x) / total);
}
// Share of a day's electricity by clock hour.
const DAY = {
  out: [2.2, 1.9, 1.8, 1.8, 1.9, 2.3, 4, 5.6, 4.8, 3.3, 2.9, 2.8, 3, 2.9, 2.9, 3.5, 5, 7.6, 8.6, 8.2, 7.4, 6.4, 5, 3.2],
  home: [2.1, 1.8, 1.7, 1.7, 1.8, 2.1, 3.3, 4.7, 5, 5, 5, 5.2, 5.6, 5.3, 4.9, 4.9, 5.6, 6.6, 7, 6.6, 6, 5.2, 4.2, 2.9],
};

export function grid(f) {
  const across = f.turn === "portrait" ? PANEL.short : PANEL.long;
  const up = f.turn === "portrait" ? PANEL.long : PANEL.short;
  const cols = Math.max(0, Math.floor((f.width - 2 * EDGE + GAP) / (across + GAP)));
  const rows = Math.max(0, Math.floor((f.slope - 2 * EDGE + GAP) / (up + GAP)));
  const x0 = (f.width - cols * (across + GAP) + GAP) / 2;
  const y0 = (f.slope - rows * (up + GAP) + GAP) / 2;
  const c = chimney(f), cells = [];
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < cols; k++) {
      const x = x0 + k * (across + GAP);
      const y = f.slope - y0 - up - r * (up + GAP); // up the slope from the gutter
      const hit = f.chimney && x < c.x + c.w / 2 + CLEAR && x + across > c.x - c.w / 2 - CLEAR &&
        y < c.y + c.d / 2 + CLEAR && y + up > c.y - c.d / 2 - CLEAR;
      cells.push({ id: `${r + 1}-${k + 1}`, row: r + 1, col: k + 1, x, y, w: across, h: up, blocked: hit });
    }
  return cells;
}
// Footprint on the slope. d is the depth measured up the slope.
export function chimney(f) {
  return { x: f.chimneyX, y: f.chimneyY, w: 0.8, flat: 0.5, d: 0.5 / Math.cos(f.pitch * RAD), tall: f.chimneyTall };
}
// Sun direction in roof terms: along the gutter to the viewer's right, into the house, up.
export function sunAt(f, lat, month, solarHour) {
  const dec = 23.45 * Math.sin(((284 + MIDDLE[month]) / 365) * 360 * RAD) * RAD;
  const L = lat * RAD, w = (solarHour - 12) * 15 * RAD;
  const up = Math.sin(L) * Math.sin(dec) + Math.cos(L) * Math.cos(dec) * Math.cos(w);
  const east = -Math.cos(dec) * Math.sin(w);
  const north = Math.cos(L) * Math.sin(dec) - Math.sin(L) * Math.cos(dec) * Math.cos(w);
  const A = f.facing * RAD, T = f.pitch * RAD;
  const a = -east * Math.cos(A) + north * Math.sin(A);
  const b = -(east * Math.sin(A) + north * Math.cos(A));
  return { a, b, up, on: -b * Math.sin(T) + up * Math.cos(T) };
}
function shaded(f, c, s, x, y) {
  const T = f.pitch * RAD;
  let from = 0, to = (c.y * Math.sin(T) + c.tall - y * Math.sin(T)) / s.up;
  for (const [p, d, mid, half] of [[x, s.a, c.x, c.w / 2], [y * Math.cos(T), s.b, c.y * Math.cos(T), c.flat / 2]]) {
    if (Math.abs(d) < 1e-9) { if (Math.abs(p - mid) > half) return false; continue; }
    const t1 = (mid - half - p) / d, t2 = (mid + half - p) / d;
    from = Math.max(from, Math.min(t1, t2));
    to = Math.min(to, Math.max(t1, t2));
  }
  return to > from + 1e-6;
}
// Corners of the chimney's shadow on the roof, in metres, or null when the sun is off the roof.
export function shadow(f, lat, month, hour) {
  const s = sunAt(f, lat, month, hour);
  if (s.up <= 0.01 || s.on <= 0.01) return null;
  const c = chimney(f), T = f.pitch * RAD, pts = [];
  for (const i of [-1, 1]) for (const j of [-1, 1]) {
    const x = c.x + (i * c.w) / 2, b = c.y * Math.cos(T) + (j * c.flat) / 2;
    pts.push([x, b / Math.cos(T)]);
    const rise = c.y * Math.sin(T) + c.tall - b * Math.tan(T);
    const t = rise / (s.up - s.b * Math.tan(T));
    pts.push([x - s.a * t, (b - s.b * t) / Math.cos(T)]);
  }
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && turn(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half([...pts].reverse())];
}

const STEP = 0.5;
// For each cell, 12 months × 3 kinds of day × 48 half hours of output, kWh.
export function roofOutput(f) {
  const { lat, sun } = PLACES[f.place], cells = grid(f), c = chimney(f);
  const out = cells.map((cell) => ({ cell, month: Array(12).fill(0), open: 0, steps: new Float64Array(12 * 3 * 48) }));
  const L = lat * RAD, T = f.pitch * RAD;
  for (let m = 0; m < 12; m++) {
    const n = MIDDLE[m], dec = 23.45 * Math.sin(((284 + n) / 365) * 360 * RAD) * RAD;
    const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(L) * Math.tan(dec))));
    const top = ((24 / Math.PI) * 1.367 * (1 + 0.033 * Math.cos((360 * n * RAD) / 365))) * (Math.cos(L) * Math.cos(dec) * Math.sin(ws) + ws * Math.sin(L) * Math.sin(dec));
    const clear = sun[m] / top, swing = Math.min(0.6, 0.76 / clear - 1);
    // Collares-Pereira and Rabl spread a day's sun over its hours; Erbs splits beam from sky.
    const at = [], ca = 0.409 + 0.5016 * Math.sin(ws - 60 * RAD), cb = 0.6609 - 0.4767 * Math.sin(ws - 60 * RAD);
    let sumG = 0, sumD = 0;
    for (let i = 0; i < 48; i++) {
      const hour = (i + 0.5) * STEP, w = (hour - 12) * 15 * RAD;
      const d = Math.max(0, Math.cos(w) - Math.cos(ws)), g = Math.abs(w) < ws ? Math.max(0, (ca + cb * Math.cos(w)) * d) : 0;
      at.push({ s: sunAt(f, lat, m, hour), d: Math.abs(w) < ws ? d : 0, g });
      sumG += g; sumD += at[i].d;
    }
    const fromSky = (1 + Math.cos(T)) / 2, fromGround = (0.2 * (1 - Math.cos(T))) / 2;
    for (let i = 0; i < 48; i++) {
      const { s, d, g } = at[i];
      if (!g) continue;
      const lit = s.up > 0.02 && s.on > 0, tilt = lit ? Math.min(s.on / s.up, 6) : 0;
      for (const o of out) {
        let dark = 0;
        if (lit && f.chimney && !o.cell.blocked) {
          for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++)
            if (shaded(f, c, s, o.cell.x + ((p + 0.5) / 4) * o.cell.w, o.cell.y + ((q + 0.5) / 4) * o.cell.h)) dark++;
        }
        // Part shade costs a panel about twice the area it covers.
        const keep = 1 - Math.min(1, (2 * dark) / 16);
        for (let k = 0; k < 3; k++) {
          const kt = clear * (1 + (k - 1) * swing), day = kt * top;
          const share = kt <= 0.8 ? 1.391 - 3.56 * kt + 4.189 * kt ** 2 - 2.137 * kt ** 3 : 0.165;
          const sky = day * Math.min(1, Math.max(0.12, share)) * (d / sumD), all = (day * g) / sumG;
          const beam = Math.max(0, all - sky) * tilt, rest = Math.min(all, sky) * fromSky + all * fromGround;
          const per = PANEL.kw * LOSS, kwh = (beam * keep + rest) * per;
          o.steps[(m * 3 + k) * 48 + i] = kwh;
          o.month[m] += (kwh * DAYS[m]) / 3;
          o.open += ((beam + rest) * per * DAYS[m]) / 3;
        }
      }
    }
  }
  for (const o of out) o.year = o.month.reduce((a, b) => a + b, 0);
  return out;
}

// Each half hour's use is lumpy: half the energy falls in a fifth of the time, like a kettle or an oven.
const LUMPS = [[0.2, 0.5], [0.8, 0.5]];
const ORDER = [2, 1, 0, 1, 2, 0]; // bright, mixed, dull days, twice each
export function year(chosen, use, pattern, battery) {
  const months = [];
  for (let m = 0; m < 12; m++) {
    const clockAhead = m > 2 && m < 10 ? 1 : 0, load = use[m] / DAYS[m], sum = DAY[pattern].reduce((a, b) => a + b, 0);
    let held = 0; const t = { made: 0, direct: 0, stored: 0, sent: 0, bought: 0 };
    for (let pass = 0; pass < 2; pass++) for (const k of ORDER) for (let i = 0; i < 48; i++) {
      let sun = 0;
      for (const o of chosen) sun += o.steps[(m * 3 + k) * 48 + i];
      const want = (load * DAY[pattern][(Math.floor(i / 2) + clockAhead) % 24]) / sum / 2;
      let spare = 0, need = 0;
      for (const [time, energy] of LUMPS) { const a = sun * time, b = want * energy; spare += Math.max(0, a - b); need += Math.max(0, b - a); }
      const limit = Math.min(battery / 2, 5) * STEP;
      const fill = Math.min(spare * 0.95, limit, battery - held);
      const draw = Math.min(need, limit, (held + fill) * 0.95);
      held += fill - draw / 0.95;
      if (pass) { t.made += sun; t.direct += want - need; t.stored += draw; t.sent += spare - fill / 0.95; t.bought += need - draw; }
    }
    for (const key in t) t[key] *= DAYS[m] / ORDER.length;
    months.push({ ...t, use: use[m] });
  }
  const all = { use: 0, made: 0, direct: 0, stored: 0, sent: 0, bought: 0 };
  for (const x of months) for (const key in all) all[key] += x[key];
  return { months, all };
}
export const best = (out) => out.filter((o) => !o.cell.blocked).sort((a, b) => Math.round(b.year) - Math.round(a.year) || b.cell.row - a.cell.row || a.cell.col - b.cell.col);
