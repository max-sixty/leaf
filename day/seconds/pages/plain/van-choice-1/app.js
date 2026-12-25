const $ = id => document.getElementById(id);
const gbp = n => (n < 0 ? '−£' : '£') + Math.abs(Math.round(n)).toLocaleString('en-GB');
const names = ['Repair', 'Harlow’s', 'The lease'];
// Empty or out-of-range entries are pulled back to the field's limits.
const num = id => {
  const el = $(id);
  return Math.min(+el.max, Math.max(+el.min, parseFloat(el.value) || 0));
};
const diesel = (milesAYear, mpg) => 2 * milesAYear / mpg * 4.54609 * 1.42;

function update() {
  const miles = num('miles'), deposit = num('deposit');
  const garageVat = $('gvat').checked ? 1.2 : 1;
  const price = 11400 * ($('hvat').checked ? 1.2 : 1);
  // Same interest rate and term as the quote: £179.50 a month on £7,300 borrowed.
  const monthly = (price - 600 - deposit) * 179.5 / 7300;
  const cost = [
    (2340 + 780) * garageVat + num('extra') + 2 * (345 + 890) + diesel(miles, 28),
    deposit + 48 * monthly - num('resale') + 2 * (345 + 1020) + 650 + diesel(miles, 40),
    29 * 289 * 1.2 + 2 * Math.max(0, miles - 8000) * 0.09 * 1.2 + 2 * 1020 + 650 - 200 + diesel(miles, 42)
  ];
  const left = [6000 - 2340 * garageVat, 6000 - deposit - 650, 6000 - 6 * 289 * 1.2 - 650 + 200];
  cost.forEach((c, i) => {
    $('c' + i).textContent = gbp(c);
    $('s' + i).textContent = gbp(left[i]);
    $('s' + i).className = left[i] < 2000 ? 'low' : '';
  });
  const order = [0, 1, 2].sort((a, b) => cost[a] - cost[b]);
  const [first, second] = order, gap = cost[second] - cost[first];
  let text = gap < 100
    ? `${names[first]} and ${names[second].replace('The', 'the')} cost about the same.`
    : `${names[first]} is cheapest, by ${gbp(gap)}.`;
  if (left[first] < 2000) text += ` But ${names[first].replace('The', 'the')} leaves you under £2,000 on day one.`;
  $('verdict').textContent = text;
  $('pay').textContent = `Harlow’s would be ${monthly.toLocaleString('en-GB', {style: 'currency', currency: 'GBP'})} a month, assuming the same interest rate.`;
}
const form = document.querySelector('form');
form.addEventListener('input', update);
form.addEventListener('change', e => { if (e.target.type === 'number') { e.target.value = num(e.target.id); update(); } });
form.addEventListener('submit', e => e.preventDefault());
$('reset').addEventListener('click', () => { form.reset(); update(); });
$('try').hidden = false;
update();
