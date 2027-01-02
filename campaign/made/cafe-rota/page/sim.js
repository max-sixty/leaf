// A made-up Saturday. Every run serves the same customers, so only the rota differs.
export const HOURS = [8, 9, 10, 11, 12, 13, 14, 15];
export const CUSTOMERS = { 8: 28, 9: 80, 10: 94, 11: 62, 12: 56, 13: 50, 14: 40, 15: 24 };
export const INSIDE = 12; // people who can stand indoors
export const BARISTAS = {
  rosa: { name: "Rosa", secs: 30, pay: 17 },
  sam: { name: "Sam", secs: 40, pay: 14.5 },
  jo: { name: "Jo", secs: 55, pay: 13 },
};
export const PAY = 13; // everyone not on the machine, per hour
export const TILL_HIRE = 15; // second card till, per day
export const ORDER_SECS = 45; // average time to take one order
const HELP = [1, 0.7, 0.6, 0.55, 0.55]; // drink time with 0, 1, 2… helpers

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PEOPLE = (() => {
  const r = random(1012);
  return HOURS.flatMap((h) =>
    Array.from({ length: CUSTOMERS[h] }, (_, i) => {
      const at = h * 3600 + ((i + r()) / CUSTOMERS[h]) * 3600;
      const d = r();
      return { at, order: ORDER_SECS * (0.5 + r()), drinks: d < 0.65 ? 1 : d < 0.93 ? 2 : 3 };
    }),
  );
})();
export const TOTAL = PEOPLE.length;

// rota: { 8: { staff, machine, till2 }, … }
export function runDay(rota) {
  const on = (t) => rota[Math.min(15, Math.max(8, Math.floor(t / 3600)))];
  const secondOpen = (t) => {
    for (; t < 24 * 3600; t = (Math.floor(t / 3600) + 1) * 3600) {
      const h = on(t);
      if (h.till2 && h.staff > 2) return t;
      if (t >= 16 * 3600) return Infinity;
    }
    return Infinity;
  };
  let free1 = 0;
  let free2 = 0;
  const served = PEOPLE.map((p) => {
    const a = Math.max(p.at, free1);
    const b = secondOpen(Math.max(p.at, free2));
    const ordered = Math.min(a, b) + p.order;
    if (a <= b) free1 = ordered;
    else free2 = ordered;
    return { at: p.at, drinks: p.drinks, ordered };
  }).sort((x, y) => x.ordered - y.ordered);
  let machine = 0;
  for (const p of served) {
    const start = Math.max(p.ordered, machine);
    const h = on(start);
    const helpers = h.staff - 2 - (h.till2 && h.staff > 2 ? 1 : 0);
    p.done = machine = start + p.drinks * BARISTAS[h.machine].secs * HELP[helpers];
  }
  const mean = (list, f) => list.reduce((s, p) => s + f(p), 0) / list.length / 60;
  const hours = Object.fromEntries(
    HOURS.map((h) => {
      const mine = served.filter((p) => Math.floor(p.at / 3600) === h);
      return [h, {
        wait: mean(mine, (p) => p.done - p.at),
        order: mean(mine, (p) => p.ordered - p.at),
        coffee: mean(mine, (p) => p.done - p.ordered),
      }];
    }),
  );
  const at = (t) => {
    let ordering = 0;
    let coffee = 0;
    for (const p of served)
      if (p.at <= t && t < p.done) t < p.ordered ? ordering++ : coffee++;
    return { t, ordering, coffee, all: ordering + coffee, outside: Math.max(0, ordering + coffee - INSIDE) };
  };
  const minutes = Array.from({ length: 481 }, (_, i) => at(8 * 3600 + i * 60));
  const wages = HOURS.reduce((s, h) => s + BARISTAS[rota[h].machine].pay + (rota[h].staff - 1) * PAY, 0);
  const hire = HOURS.some((h) => rota[h].till2) ? TILL_HIRE : 0;
  return {
    hours, minutes, wages, hire, cost: wages + hire,
    longest: Math.max(...served.map((p) => p.done - p.at)) / 60,
    peak: minutes.reduce((m, x) => (x.all > m.all ? x : m)),
    finish: machine,
  };
}
