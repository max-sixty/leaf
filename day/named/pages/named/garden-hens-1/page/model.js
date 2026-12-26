// The sums. A month at a time from April 2027; eggs and feed go by the day.
export const HORIZON_YEARS = 30;
const isSummer = (m) => m >= 3 && m <= 8; // April to September

export function run(f, count = f.count) {
  const outlay = f.coop + f.hens * f.hen;
  const months = [];
  let balance = -outlay;
  for (let i = 0; i < HORIZON_YEARS * 12; i++) {
    const year = 2027 + Math.floor((i + 3) / 12), month = (i + 3) % 12;
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const laid = (f.hens * (isSummer(month) ? f.summer : f.winter) * days) / 7;
    const eaten = Math.min(laid, (f.eat * days) / 7);
    const sold = laid - eaten;
    const sales = (sold * f.gate) / 6;
    const saving = count ? (eaten * f.shop) / 6 : 0;
    const feed = (((f.hens * f.grams * days) / 1000) * f.sack) / 20;
    const net = sales + saving - feed - f.bedding;
    balance += net;
    if (Math.abs(balance) < 1e-9) balance = 0;
    months.push({ i, year, month, laid, sold, sales, saving, feed, bedding: f.bedding, net, balance });
  }
  const first = months.findIndex((m) => m.balance >= 0);
  let settled = -1; // the month after which it never goes under again
  if (first >= 0 && months.at(-1).balance >= 0) {
    settled = months.length - 1;
    while (settled > 0 && months[settled - 1].balance >= 0) settled--;
  }
  // Four whole years take in one leap day, so this is the true yearly drift.
  const perYear = (months[47].balance + outlay) / 4;
  const slips = first >= 0 ? months.findIndex((m, i) => i > first && m.balance < 0) : -1;
  return {
    outlay, months, first, settled, slips, perYear,
    never: first < 0 && perYear <= 1e-9,
    year1: months[11].balance + outlay,
    back: months[5].balance + outlay, // to 30 September 2027
    soldSummer: Math.max(0, f.hens * f.summer - f.eat),
    soldWinter: Math.max(0, f.hens * f.winter - f.eat),
    summerSold: months.slice(0, 6).reduce((a, m) => a + m.sold, 0),
    summerSales: months.slice(0, 6).reduce((a, m) => a + m.sales, 0),
  };
}
