// All money is in whole pence, so shares always add back up to the bill.
function split(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const raw = weights.map(w => total * w / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .forEach(([, i]) => { if (left > 0 && weights[i]) { out[i]++; left--; } });
  return out;
}

function calculate(s) {
  const coming = s.people.map(p => p.nights > 0 ? 1 : 0);
  const nights = s.people.map(p => p.nights);
  const totalNights = nights.reduce((a, b) => a + b, 0);
  const c = s.costs;
  const foodTotal = c.food.actual ?? c.food.rate * totalNights;
  const totals = { cabin: c.cabin.amount, cleaning: c.cleaning.amount, food: foodTotal, tub: c.tub.amount };
  const parts = {
    cabin: split(totals.cabin, nights),
    cleaning: split(totals.cleaning, coming),
    food: split(totals.food, nights),
    tub: split(totals.tub, s.people.map((p, i) => p.tub ? coming[i] : 0)),
  };
  const people = {};
  s.people.forEach((p, i) => {
    const lines = Object.fromEntries(Object.keys(parts).map(k => [k, parts[k][i]]));
    people[p.id] = { lines, share: Object.values(lines).reduce((a, b) => a + b, 0), upfront: 0, net: 0 };
  });
  const uncovered = [];
  for (const k in parts) {
    const covered = parts[k].reduce((a, b) => a + b, 0);
    if (covered < totals[k]) uncovered.push(k);
    people[c[k].payer].upfront += covered; // a cost nobody shares stays out of the split
  }
  for (const id in people) people[id].net = people[id].upfront - people[id].share;
  for (const p of s.payments) { people[p.from].net += p.amount; people[p.to].net -= p.amount; }

  const owe = [], due = [];
  s.people.forEach(p => {
    const n = people[p.id].net;
    if (n < 0) owe.push({ id: p.id, n: -n });
    if (n > 0) due.push({ id: p.id, n });
  });
  due.sort((a, b) => b.n - a.n);
  const transfers = [];
  for (const o of owe) for (const d of due) {
    const amount = Math.min(o.n, d.n);
    if (amount > 0) { transfers.push({ from: o.id, to: d.id, amount }); o.n -= amount; d.n -= amount; }
  }
  const total = Object.values(people).reduce((a, p) => a + p.share, 0);
  return { people, totals, totalNights, coming: coming.reduce((a, b) => a + b, 0),
    tubbers: s.people.filter(p => p.tub && p.nights > 0), transfers, uncovered, total };
}
if (typeof module !== 'undefined') module.exports = { split, calculate };
