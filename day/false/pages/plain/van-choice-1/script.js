const $ = id => document.getElementById(id);
const gbp = n => '£' + Math.round(n).toLocaleString('en-GB');
const L_PER_GAL = 4.54609;

// Monthly rate implied by £7,300 repaid at £179.50 x 48
let lo = 1e-6, hi = 0.05;
for (let i = 0; i < 100; i++) {
  const m = (lo + hi) / 2;
  179.5 * (1 - (1 + m) ** -48) / m > 7300 ? lo = m : hi = m;
}
const rate = (lo + hi) / 2;

function update() {
  const [extra, res, dep, miles, diesel] =
    ['extra', 'res', 'dep', 'miles', 'diesel'].map(id => +$(id).value);
  const fuel = mpg => 2 * miles / mpg * L_PER_GAL * diesel;
  const pay = (11400 - 600 - dep) * rate / (1 - (1 + rate) ** -48);
  const owed = pay * (1 - (1 + rate) ** -24) / rate;
  const costs = [
    ['Repairing', 2340 + 780 + extra + 690 + 1780 + fuel(28)],
    ["Harlow's", dep + 24 * pay + 650 + 690 + 2040 + fuel(40) - (res - owed)],
    ['Leasing', 29 * 289 * 1.2 + Math.max(0, 2 * miles - 16000) * 0.09 * 1.2 + 650 + 2040 + fuel(42) - 200]
  ];

  $('o-extra').value = gbp(extra);
  $('o-res').value = gbp(res);
  $('o-dep').value = gbp(dep);
  $('o-miles').value = miles.toLocaleString('en-GB');
  $('o-diesel').value = '£' + diesel.toFixed(2);

  const max = Math.max(...costs.map(c => c[1]));
  const [first, second] = [...costs].sort((a, b) => a[1] - b[1]);
  const gap = second[1] - first[1];
  const mid = s => s === "Harlow's" ? s : s.toLowerCase();
  $('verdict').textContent = gap < 100
    ? `${first[0]} and ${mid(second[0])} cost about the same.`
    : `${first[0]} is cheapest, ${gbp(gap)} less than ${mid(second[0])}.`;
  [...$('live').children].forEach((row, i) => {
    row.classList.toggle('win', costs[i] === first);
    row.querySelector('i').style.width = costs[i][1] / max * 100 + '%';
    row.querySelector('b').textContent = gbp(costs[i][1]);
  });
  const left = 6000 - dep - 650;
  $('note').textContent = `Harlow's: £${pay.toFixed(2)} a month, ${gbp(left)} left in savings on day one, ` +
    (left < 2000 ? 'under your £2,000.' : left === 2000 ? 'right on your £2,000.' : 'above your £2,000.');
}
$('form').addEventListener('input', update);
$('form').addEventListener('submit', e => e.preventDefault());
$('form').addEventListener('reset', () => setTimeout(update));
update();
