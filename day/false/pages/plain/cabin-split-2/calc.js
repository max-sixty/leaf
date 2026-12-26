// All money is whole pence. No DOM in here.
const MAX_NIGHTS = 4;

const START = {
  people: [
    { id: 'jess', name: 'Jess', nights: 4, tub: true, flat: null },
    { id: 'tom', name: 'Tom', nights: 4, tub: true, flat: null },
    { id: 'priya', name: 'Priya', nights: 2, tub: false, flat: null },
    { id: 'sam', name: 'Sam', nights: 3, tub: false, flat: null },
    { id: 'ali', name: 'Ali', nights: 4, tub: true, flat: null },
    { id: 'beth', name: 'Beth', nights: 2, tub: true, flat: null },
    { id: 'marcus', name: 'Marcus', nights: 1, tub: true, flat: null },
  ],
  costs: {
    cabin: { amount: 112000, payer: 'jess' },
    cleaning: { amount: 8400, payer: 'jess' },
    food: { rate: 900, actual: null, payer: 'jess' },
    tub: { amount: 15000, payer: 'ali' },
  },
};

// Same weight always means same share; odd pennies go to whoever paid the bill.
function split(total, weights, payer) {
  const ids = Object.keys(weights).filter(id => weights[id] > 0);
  const sum = ids.reduce((s, id) => s + weights[id], 0);
  const out = {};
  if (!sum) return out;
  let left = total;
  for (const id of ids) { out[id] = Math.round(total * weights[id] / sum); left -= out[id]; }
  if (left) out[ids.includes(payer) ? payer : ids[0]] += left;
  return out;
}

function calculate(plan, payments = []) {
  const { people, costs } = plan;
  const weigh = f => Object.fromEntries(people.map(p => [p.id, p.nights > 0 ? f(p) : 0]));
  const byNight = weigh(p => p.nights);
  const nights = people.reduce((s, p) => s + p.nights, 0);
  const coming = people.filter(p => p.nights > 0);
  const foodTotal = costs.food.actual ?? costs.food.rate * nights;
  const totals = { cabin: costs.cabin.amount, cleaning: costs.cleaning.amount, food: foodTotal, tub: costs.tub.amount };
  const weights = { cabin: byNight, cleaning: weigh(() => 1), food: byNight, tub: weigh(p => p.tub ? 1 : 0) };
  const shares = {}, paid = Object.fromEntries(people.map(p => [p.id, {}])), unsplit = [];

  for (const k in totals) {
    shares[k] = split(totals[k], weights[k], costs[k].payer);
    const covered = Object.values(shares[k]).reduce((a, b) => a + b, 0);
    if (covered < totals[k]) unsplit.push({ cost: k, amount: totals[k] });
    if (covered) paid[costs[k].payer][k] = covered;
  }

  const natural = {}, share = {};
  for (const p of people) {
    natural[p.id] = Object.keys(totals).reduce((s, k) => s + (shares[k][p.id] || 0), 0);
    share[p.id] = natural[p.id];
  }

  // Flat deals: the gap goes on everyone without one, by nights.
  const flat = coming.filter(p => p.flat !== null);
  const others = coming.filter(p => p.flat === null);
  const otherNights = others.reduce((s, p) => s + p.nights, 0);
  const gap = flat.reduce((s, p) => s + natural[p.id] - p.flat, 0);
  let cover = {};
  if (flat.length && others.length) {
    cover = split(gap, weigh(p => p.flat === null ? p.nights : 0), costs.cabin.payer);
    for (const p of flat) share[p.id] = p.flat;
    for (const id in cover) share[id] += cover[id];
  }
  const flatStuck = flat.length > 0 && !others.length;

  const balance = {}; // + still to pay, − to get back
  for (const p of people) balance[p.id] = share[p.id] - Object.values(paid[p.id]).reduce((a, b) => a + b, 0);
  for (const t of payments) { balance[t.from] -= t.amount; balance[t.to] += t.amount; }

  const owe = people.filter(p => balance[p.id] > 0).map(p => [p.id, balance[p.id]]).sort((a, b) => b[1] - a[1]);
  const due = people.filter(p => balance[p.id] < 0).map(p => [p.id, -balance[p.id]]).sort((a, b) => b[1] - a[1]);
  const transfers = [];
  for (let i = 0, j = 0; i < owe.length && j < due.length;) {
    const amount = Math.min(owe[i][1], due[j][1]);
    transfers.push({ from: owe[i][0], to: due[j][0], amount });
    if (!(owe[i][1] -= amount)) i++;
    if (!(due[j][1] -= amount)) j++;
  }
  const order = people.map(p => p.id);
  transfers.sort((a, b) => order.indexOf(a.from) - order.indexOf(b.from));

  return {
    nights, coming: coming.length, totals, shares, natural, share, cover, gap, otherNights, flatStuck,
    paid, balance, transfers, unsplit,
    total: Object.values(totals).reduce((a, b) => a + b, 0),
    tubCount: coming.filter(p => p.tub).length,
    cabinRate: nights ? totals.cabin / nights : 0,
    foodRate: nights ? foodTotal / nights : 0,
  };
}

if (typeof module !== 'undefined') module.exports = { START, calculate, split };
