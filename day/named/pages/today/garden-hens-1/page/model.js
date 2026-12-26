// The sums. Everything is worked in days, using the real length of each month.
export const START_YEAR = 2027;
export const START_MONTH = 3; // April, counting from 0
const MAX_MONTHS = 1200;

export function monthAt(i) {
  const d = new Date(Date.UTC(START_YEAR, START_MONTH + i, 1));
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  return { y, m, days: new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), summer: m >= 3 && m <= 8 };
}

export function week(f, summer, hens = f.hens) {
  const laid = hens * (summer ? f.summer : f.winter);
  const eaten = Math.min(laid, f.eat);
  const sold = laid - eaten;
  const gate = (sold / 6) * f.price;
  const saving = f.own ? (eaten / 6) * f.shop : 0;
  const feed = ((hens * f.grams * 7) / 1000 / 20) * f.feed;
  return { laid, eaten, sold, gate, saving, feed };
}

export function month(f, i, hens = f.hens) {
  const at = monthAt(i), w = week(f, at.summer, hens), k = at.days / 7;
  const r = { ...at, bedding: f.bedding };
  for (const key of Object.keys(w)) r[key] = w[key] * k;
  r.net = r.gate + r.saving - r.feed - r.bedding;
  return r;
}

export function run(f, hens = f.hens) {
  const outlay = f.coop + hens * f.hen;
  const balances = [];
  let b = -outlay, first = null, lastBelow = -1;
  for (let i = 0; i < MAX_MONTHS; i++) {
    b += month(f, i, hens).net;
    balances.push(b);
    if (b >= -0.005) { if (first === null) first = i; } else lastBelow = i;
  }
  const year = balances[11] + outlay;
  const settled = lastBelow === MAX_MONTHS - 1 ? null : lastBelow + 1;
  return { hens, outlay, balances, first, settled, year, summerEnd: balances[5] };
}

// Gate price for six that would clear everything by 30 September 2027.
export function priceNeeded(f) {
  let boxes = 0;
  for (let i = 0; i < 6; i++) boxes += month(f, i).sold / 6;
  return boxes > 0 ? f.price - run(f).summerEnd / boxes : null;
}
