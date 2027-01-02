// The mortgage as given in January 2027, and the arithmetic every figure on the page uses.
export const BALANCE = 180000;
export const RATE = 4.6;
export const MONTHS = 22 * 12;
const START = { year: 2027, month: 0 };

export const payment = (balance, rate, months) => {
  const r = rate / 1200;
  return (balance * r) / (1 - (1 + r) ** -months);
};

/** Month by month: the bank's normal payment is always the one that clears the mortgage,
 *  without overpayments, on the original date. The extra goes on top of it. */
export function run({ extra = 0, lump = 0, rate = RATE, from = 0 } = {}) {
  let normal = payment(BALANCE, RATE, MONTHS);
  let untouched = BALANCE;
  let owed = Math.max(0, BALANCE - lump);
  let interest = 0;
  let months = 0;
  const balances = [owed];
  for (let m = 1; m <= MONTHS; m++) {
    const now = m > from * 12 ? rate : RATE;
    if (m === from * 12 + 1) normal = payment(untouched, rate, MONTHS - from * 12);
    untouched = untouched * (1 + now / 1200) - normal;
    if (owed > 0) {
      const charge = (owed * now) / 1200;
      interest += charge;
      owed = owed + charge - normal - extra;
      months = m;
      if (owed < 0.005) owed = 0;
    }
    balances.push(owed);
  }
  return { months, interest, balances, normal };
}

/** A lump sum where the bank lowers the payment and keeps the end date. */
export function lowered(lump) {
  const pay = payment(BALANCE - lump, RATE, MONTHS);
  return { pay, interest: pay * MONTHS - (BALANCE - lump) };
}

export const money = (n) => Math.round(n).toLocaleString("en-GB");
export const monthName = (n, style = "long") =>
  new Date(Date.UTC(START.year, START.month + n, 1)).toLocaleDateString("en-GB", {
    month: style, year: "numeric", timeZone: "UTC",
  }).replace("Sept ", "Sep ");
export function span(n) {
  const y = Math.floor(n / 12), m = n % 12;
  const part = (v, w) => (v ? `${v} ${w}${v === 1 ? "" : "s"}` : "");
  return [part(y, "year"), part(m, "month")].filter(Boolean).join(" ") || "0 months";
}
