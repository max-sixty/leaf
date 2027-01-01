// February 2027: 28 days, and the 1st is a Monday. Days are numbered 1 to 28.
export const DAYS = 28;
export const NURSES = [
  { id: "amara", name: "Amara Osei", off: [6, 7] },
  { id: "bronwen", name: "Bronwen Pugh", off: [15, 16, 17, 18, 19] },
  { id: "callum", name: "Callum Reid", off: [13, 14] },
  { id: "devika", name: "Devika Nair", off: [10, 27, 28] },
  { id: "ewa", name: "Ewa Nowak", off: [20, 21, 22] },
  { id: "farah", name: "Farah Siddiqui", off: [4, 12] },
  { id: "george", name: "George Tan", off: [3, 24] },
  { id: "hana", name: "Hana Kimura", off: [13, 14] },
  { id: "isaac", name: "Isaac Boateng", off: [5, 6, 7, 26] },
];

const workedDates = (on, rules) => {
  const used = new Set(on);
  if (rules.morning) for (const d of on) used.add(d + 1);
  return used;
};

/** Everything the page says about one nurse. `on` is the list of nights worked. */
export function assess(nurse, on, rules) {
  const set = new Set(on);
  const used = workedDates(on, rules);
  const hours = on.length * rules.shift;
  const limit = rules.limits[nurse.id];
  const weeks = [0, 1, 2, 3].map((w) => {
    let rest = 0;
    for (let d = w * 7 + 1; d <= w * 7 + 7; d++) if (!used.has(d)) rest++;
    return rest;
  });
  const runs = [];
  for (let d = 1; d <= DAYS; d++) {
    if (!set.has(d) || set.has(d - 1)) continue;
    let end = d;
    while (set.has(end + 1)) end++;
    if (end - d + 1 > rules.run) runs.push([d, end]);
  }
  const broken = nurse.off.filter((d) => used.has(d));
  return {
    hours, limit, weeks, runs, broken,
    over: Math.max(0, hours - limit),
    shortWeeks: [0, 1, 2, 3].filter((w) => weeks[w] < rules.rest),
  };
}

const cost = (nurse, on, rules) => {
  const a = assess(nurse, on, rules);
  return a.over + a.broken.length +
    a.shortWeeks.reduce((s, w) => s + rules.rest - a.weeks[w], 0) +
    a.runs.reduce((s, [b, e]) => s + e - b + 1 - rules.run, 0);
};

/** Add nurses to short nights, moving nobody already placed and making no nurse's position worse. */
export function fill(start, rules, { ms = 700, seed = 7 } = {}) {
  let x = seed;
  const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const began = Date.now();
  let best = null;
  for (let tries = 0; tries < 4000 && Date.now() - began < ms; tries++) {
    const rota = Object.fromEntries(NURSES.map((n) => [n.id, [...start[n.id]]]));
    const open = [];
    for (let d = 1; d <= DAYS; d++) {
      const have = NURSES.filter((n) => rota[n.id].includes(d)).length;
      if (have < rules.need) open.push([d, rules.need - have]);
    }
    let gaps = 0;
    for (const [d, want] of open) {
      const able = [];
      for (const n of NURSES) {
        const on = rota[n.id];
        if (on.includes(d)) continue;
        if (cost(n, [...on, d], rules) > cost(n, on, rules)) continue;
        const left = (rules.limits[n.id] - on.length * rules.shift) / rules.shift;
        const fair = left / (rules.limits[n.id] / rules.shift) - (DAYS - d) / DAYS;
        const beside = on.includes(d - 1) || on.includes(d + 1) ? 0.45 : 0;
        able.push([fair + beside + rnd() * 0.35, n.id]);
      }
      able.sort((a, b) => b[0] - a[0]);
      for (const [, id] of able.slice(0, want)) rota[id].push(d);
      gaps += Math.max(0, want - able.length);
    }
    // Fewest gaps first, then few single nights and an even share of everyone's hours.
    let rough = 0;
    for (const n of NURSES) {
      const on = rota[n.id];
      rough += on.filter((d) => !on.includes(d - 1) && !on.includes(d + 1)).length;
      rough += 12 * (1 - (on.length * rules.shift) / rules.limits[n.id]) ** 2;
    }
    const score = gaps * 1000 + rough;
    if (!best || score < best.score) best = { score, gaps, rota };
  }
  for (const id in best.rota) best.rota[id].sort((a, b) => a - b);
  return best;
}
