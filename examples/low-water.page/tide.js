/* The sea's height at any minute of the year, for one tide station.
 *
 * NOAA publishes two things for a station: the times and heights of its high and low
 * waters, and the constants (37 cosines) they are worked out from. `curve` adds up the
 * cosines, which gives the shape between the turns, then takes off what little it misses
 * each published turn by, so the drawn sea passes through every published high and low.
 * `miss` says how far off the cosines alone were.
 *
 * Santa Cruz publishes no constants. NOAA gives its turns, always between 6 and 11
 * minutes ahead of Monterey's and nearly as high, so it takes Monterey's shape, fitted to
 * Santa Cruz's own turns. */

import { fromLocal } from "./clock.js";

const RAD = Math.PI / 180;
export const STEP = 6 * 60_000; // ms between samples

/* Each constituent's argument: multiples of the hour angle, and of the mean longitudes of
 * the moon, the sun, the moon's perigee and the sun's perigee, then a constant. The last
 * field names whose 18.6-year swing it follows (`swing`). */
const PARTS = {
  M2: [2, -2, 2, 0, 0, 0, "m2"],
  S2: [2, 0, 0, 0, 0, 0],
  N2: [2, -3, 2, 1, 0, 0, "m2"],
  K1: [1, 0, 1, 0, 0, -90, "k1"],
  M4: [4, -4, 4, 0, 0, 0, "m2", "m2"],
  O1: [1, -2, 1, 0, 0, 90, "o1"],
  M6: [6, -6, 6, 0, 0, 0, "m2", "m2", "m2"],
  MK3: [3, -2, 3, 0, 0, -90, "m2", "k1"],
  S4: [4, 0, 0, 0, 0, 0],
  MN4: [4, -5, 4, 1, 0, 0, "m2", "m2"],
  NU2: [2, -3, 4, -1, 0, 0, "m2"],
  S6: [6, 0, 0, 0, 0, 0],
  MU2: [2, -4, 4, 0, 0, 0, "m2"],
  "2N2": [2, -4, 2, 2, 0, 0, "m2"],
  OO1: [1, 2, 1, 0, 0, -90, "oo"],
  LAM2: [2, -1, 0, 1, 0, 180, "m2"],
  S1: [1, 0, 0, 0, 0, 0],
  M1: [1, -1, 1, 1, 0, -90, "o1"],
  J1: [1, 1, 1, -1, 0, -90, "j1"],
  MM: [0, 1, 0, -1, 0, 0, "mm"],
  SSA: [0, 0, 2, 0, 0, 0],
  SA: [0, 0, 1, 0, 0, 0],
  MSF: [0, 2, -2, 0, 0, 0],
  MF: [0, 2, 0, 0, 0, 0, "mf"],
  RHO: [1, -3, 3, -1, 0, 90, "o1"],
  Q1: [1, -3, 1, 1, 0, 90, "o1"],
  T2: [2, 0, -1, 0, 1, 0],
  R2: [2, 0, 1, 0, -1, 180],
  "2Q1": [1, -4, 1, 2, 0, 90, "o1"],
  P1: [1, 0, -1, 0, 0, 90],
  "2SM2": [2, 2, -2, 0, 0, 0, "m2"],
  M3: [3, -3, 3, 0, 0, 0, "m2"],
  L2: [2, -1, 2, -1, 0, 180, "m2"],
  "2MK3": [3, -4, 3, 0, 0, 90, "m2", "m2"],
  K2: [2, 0, 2, 0, 0, 0, "k2"],
  M8: [8, -8, 8, 0, 0, 0, "m2", "m2", "m2", "m2"],
  MS4: [4, -2, 2, 0, 0, 0, "m2"],
};

/* How the slow turn of the moon's orbit strengthens and shifts each family, as Schureman
 * gives it (factor, degrees). */
function swing(n) {
  const c = (k) => Math.cos(k * n * RAD);
  const s = (k) => Math.sin(k * n * RAD);
  return {
    m2: [1 - 0.037 * c(1), -2.1 * s(1)],
    k1: [1.006 + 0.115 * c(1) - 0.009 * c(2), -8.9 * s(1) + 0.7 * s(2)],
    o1: [1.009 + 0.187 * c(1) - 0.015 * c(2), 10.8 * s(1) - 1.3 * s(2) + 0.2 * s(3)],
    k2: [1.024 + 0.286 * c(1) + 0.008 * c(2), -17.7 * s(1) + 0.7 * s(2)],
    j1: [1.013 + 0.168 * c(1) - 0.017 * c(2), -12.9 * s(1) + 1.3 * s(2)],
    oo: [1.106 + 0.64 * c(1) + 0.135 * c(2), -36.7 * s(1) + 4 * s(2)],
    mm: [1 - 0.13 * c(1), 0],
    mf: [1.043 + 0.414 * c(1), -23.7 * s(1) + 2.7 * s(2)],
  };
}

function longitudes(ms) {
  const d = ms / 86400000 - 10957.5; // days from noon, 1 January 2000
  return {
    hour: 15 * ((ms / 3600000) % 24) + 180,
    moon: 218.3164 + 13.17639648 * d,
    sun: 280.4661 + 0.98564736 * d,
    perigee: 83.3532 + 0.11140353 * d,
    node: 125.0445 - 0.05295377 * d,
    sunPerigee: 282.9404 + 0.0000471 * d,
  };
}

/* The sum of the cosines every STEP from `from`, about its own mean. */
function cosines(harcon, from, count) {
  const sum = new Float64Array(count);
  const day = 86400000 / STEP;
  for (let start = 0; start < count; start += day) {
    const ms = from + start * STEP;
    const at = longitudes(ms);
    const next = longitudes(ms + STEP);
    // The hour angle wraps at midnight UTC.
    if (next.hour < at.hour) next.hour += 360;
    const swings = swing(at.node);
    const last = Math.min(count, start + day);
    for (const [name, amplitude, phase] of harcon) {
      const [t, s, h, p, q, constant, ...families] = PARTS[name];
      const angle = (l) =>
        t * l.hour + s * l.moon + h * l.sun + p * l.perigee + q * l.sunPerigee;
      let factor = amplitude;
      let shift = constant - phase;
      for (const family of families) {
        factor *= swings[family][0];
        shift += swings[family][1];
      }
      const speed = (angle(next) - angle(at)) * RAD;
      const opening = (angle(at) + shift) * RAD;
      const cos = Math.cos(speed);
      const sin = Math.sin(speed);
      let x = factor * Math.cos(opening);
      let y = factor * Math.sin(opening);
      for (let i = start; i < last; i++) {
        sum[i] += x;
        const was = x;
        x = was * cos - y * sin;
        y = y * cos + was * sin;
      }
    }
  }
  return sum;
}

const between = (samples, from, ms) => {
  const at = Math.min(samples.length - 1.001, Math.max(0, (ms - from) / STEP));
  const i = Math.floor(at);
  return samples[i] + (samples[i + 1] - samples[i]) * (at - i);
};

/** The turns of a station as `{ ms, v, low }`, in order. */
export const turnsOf = (station) =>
  station.hilo.map(([t, v, type]) => ({ ms: fromLocal(t), v, low: type === "L" }));

/** The station's height every STEP from `from`. `shape` is the station whose constants
 *  give the shape: itself, or Monterey for Santa Cruz. */
export function curve(station, shape, from, count) {
  const turns = turnsOf(station);
  const own = shape === station;
  const raw = cosines(shape.harcon, from, count);
  const shapeTurns = own ? turns : turnsOf(shape);
  const rawAt = shapeTurns.map(({ ms }) => between(raw, from, ms));
  const mean =
    shapeTurns.reduce((sum, { v }, i) => sum + v - rawAt[i], 0) / turns.length;
  let worst = 0;
  let square = 0;
  shapeTurns.forEach(({ v }, i) => {
    const off = v - rawAt[i] - mean;
    worst = Math.max(worst, Math.abs(off));
    square += off * off;
  });
  const heights = new Float32Array(count);
  let k = 0;
  for (let i = 0; i < count; i++) {
    const ms = from + i * STEP;
    while (k < turns.length - 2 && turns[k + 1].ms <= ms) k++;
    const a = turns[k];
    const b = turns[k + 1];
    const along = Math.min(1, Math.max(0, (ms - a.ms) / (b.ms - a.ms)));
    // The same share of the way through the shape station's own rise or fall.
    const from2 = shapeTurns[k].ms;
    const value = own
      ? raw[i]
      : between(raw, from, from2 + along * (shapeTurns[k + 1].ms - from2));
    // Where the cosines stand between their own two turns, carried onto the published ones.
    const span = rawAt[k + 1] - rawAt[k];
    const share = Math.abs(span) < 0.02 ? along : (value - rawAt[k]) / span;
    heights[i] = a.v + share * (b.v - a.v);
  }
  return {
    heights,
    from,
    turns,
    miss: { worst, typical: Math.sqrt(square / turns.length) },
    at: (ms) => between(heights, from, ms),
  };
}
