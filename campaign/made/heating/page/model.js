// A made-up three-bed house, as seven rooms that each have air, fabric and a radiator.
// loss: W lost per °C to outside (walls, glass, draughts). rad: most the radiator gives, W.
// gain: W of free heat from people, sun and appliances.
export const ROOMS = [
  { id: "living", name: "Living room", area: 22, loss: 38, rad: 2200, gain: 100 },
  { id: "kitchen", name: "Kitchen", area: 18, loss: 38, rad: 1900, gain: 120 },
  { id: "hall", name: "Hall", area: 14, loss: 30, rad: 1400, gain: 10 },
  { id: "bath", name: "Bathroom", area: 5, loss: 15, rad: 750, gain: 20 },
  { id: "bed1", name: "Bedroom 1", area: 14, loss: 27, rad: 1400, gain: 30 },
  { id: "bed2", name: "Bedroom 2", area: 11, loss: 23, rad: 1150, gain: 30 },
  { id: "bed3", name: "Bedroom 3", area: 7, loss: 17, rad: 800, gain: 30 },
];
// W per °C through the walls, floors and closed doors between rooms.
const LINKS = [
  ["living", "hall", 25], ["kitchen", "hall", 25], ["living", "kitchen", 20],
  ["bath", "hall", 12], ["bed1", "hall", 15], ["bed2", "hall", 15], ["bed3", "hall", 15],
  ["living", "bed1", 15], ["kitchen", "bed2", 12], ["hall", "bed3", 8], ["bath", "bed2", 6],
].map(([a, b, k]) => [ROOMS.findIndex((r) => r.id === a), ROOMS.findIndex((r) => r.id === b), k]);

export const WEATHER = {
  mild: { low: 6, high: 11 },
  typical: { low: 1, high: 7 },
  cold: { low: -4, high: 2 },
};
export const BOILER = 0.88; // share of the gas's heat that reaches the rooms
export const AIR = 12; // Wh per °C per m²: air and furniture
export const FABRIC = 55; // Wh per °C per m²: plaster, brick, floors
export const SURFACE = 12; // W per °C per m² between the two
export const STEPS = 288; // five-minute steps
const DT = 24 / STEPS;
// January 2027 starts on a Friday.
export const DAYS = { weekday: 21, weekend: 10 };

// Coldest at 07:00, warmest at 15:00.
export function outside(weather, hour) {
  const { low, high } = WEATHER[weather];
  const since = (hour - 7 + 24) % 24;
  const rise = since < 8 ? (1 - Math.cos((Math.PI * since) / 8)) / 2
    : (1 + Math.cos((Math.PI * (since - 8)) / 16)) / 2;
  return low + (high - low) * rise;
}

export const minutes = (time) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
// A period that ends before it starts runs past midnight.
export const covers = (p, min) => {
  const from = minutes(p.from), to = minutes(p.to);
  return from <= to ? min >= from && min < to : min >= from || min < to;
};

// Runs one day over and over until it repeats, so the house has settled into it.
// periods: [{id, on, from, to, temp, rooms: [id]}]
export function simulate(periods, floor, weather) {
  const n = ROOMS.length;
  const target = [], owner = [];
  for (let s = 0; s < STEPS; s++) {
    const min = s * DT * 60;
    const t = new Float64Array(n).fill(floor), o = new Array(n).fill(null);
    for (const p of periods) {
      if (!p.on || !covers(p, min)) continue;
      ROOMS.forEach((r, i) => {
        if (p.rooms.includes(r.id) && p.temp > t[i]) { t[i] = p.temp; o[i] = p.id; }
      });
    }
    target.push(t); owner.push(o);
  }
  const air = new Float64Array(n).fill(16), fabric = new Float64Array(n).fill(15.5);
  let temps, kwh, by, lost;
  for (let day = 0; day < 60; day++) {
    const before = Float64Array.from(fabric);
    temps = []; kwh = new Float64Array(STEPS); by = {}; lost = 0;
    for (let s = 0; s < STEPS; s++) {
      temps.push(Float64Array.from(air));
      const out = outside(weather, s * DT);
      const flow = ROOMS.map((r, i) => r.gain - r.loss * (air[i] - out)
        - SURFACE * r.area * (air[i] - fabric[i]));
      for (const [a, b, k] of LINKS) {
        const f = k * (air[a] - air[b]);
        flow[a] -= f; flow[b] += f;
      }
      ROOMS.forEach((r, i) => {
        lost += (r.loss * (air[i] - out) - r.gain) * DT / 1000;
        const cap = AIR * r.area;
        const need = ((target[s][i] - air[i]) * cap) / DT - flow[i];
        const heat = Math.max(0, Math.min(r.rad, need));
        fabric[i] += (SURFACE * r.area * (air[i] - fabric[i]) * DT) / (FABRIC * r.area);
        air[i] += ((flow[i] + heat) * DT) / cap;
        const gas = (heat * DT) / 1000 / BOILER;
        kwh[s] += gas;
        const key = owner[s][i] ?? "floor";
        by[key] = (by[key] ?? 0) + gas;
      });
    }
    if (before.every((t, i) => Math.abs(t - fabric[i]) < 0.002)) break;
  }
  return { temps, target, kwh, by, lost, total: kwh.reduce((a, b) => a + b, 0) };
}

// How each period went: when the slowest room got there, or how short the rooms fell.
export function verdict(p, run) {
  if (!p.on) return { state: "off" };
  if (!p.rooms.length) return { state: "empty" };
  const from = Math.ceil(minutes(p.from) / 5);
  const len = (Math.ceil(minutes(p.to) / 5) - from + STEPS) % STEPS;
  if (!len) return { state: "zero" };
  let slowest = -1, slowRoom; const short = [];
  for (const id of p.rooms) {
    const i = ROOMS.findIndex((r) => r.id === id);
    let hit = -1, peak = -99;
    for (let k = 0; k <= len; k++) {
      const t = run.temps[(from + k) % STEPS][i];
      peak = Math.max(peak, t);
      if (hit < 0 && t >= p.temp - 0.3) hit = k;
    }
    if (hit < 0) short.push({ room: ROOMS[i].name, peak });
    else if (hit > slowest) { slowest = hit; slowRoom = ROOMS[i].name; }
  }
  short.sort((a, b) => a.peak - b.peak);
  return { state: short.length ? "short" : "warm", short, minutes: slowest * 5, slowRoom,
    at: ((from + slowest) % STEPS) * 5 };
}
export const clock = (min) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;
