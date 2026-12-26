const $ = id => document.getElementById(id);
const gbp = n => '£' + Math.round(n).toLocaleString('en-GB');
const names = { fix: 'Fix yours', harlow: 'Buy at Harlow’s', lease: 'Lease' };
const said = { fix: 'Fixing', harlow: 'Harlow’s', lease: 'The lease' };
const over = { fix: 'fixing', harlow: 'Harlow’s', lease: 'the lease' };

function costs({ extra, sale, miles, early, move }) {
  const diesel = mpg => (2 * miles / mpg) * 4.54609 * 1.42;
  const stillOwed = 24 * 179.5 - (early ? 300 : 0); // early settlement saving is an estimate
  return {
    fix: 2340 + 780 + extra + 2 * (345 + 890) + diesel(28) + (move ? 650 : 0),
    harlow: 3500 + 24 * 179.5 + 650 + 2 * (345 + 1020) + diesel(40) - (sale - stillOwed),
    lease: 29 * 289 * 1.2 + 2 * Math.max(0, miles - 8000) * 0.09 * 1.2 + 650 + 2 * 1020 + diesel(42) - 200
  };
}

function update() {
  const v = {
    extra: +$('extra').value, sale: +$('sale').value, miles: +$('miles').value,
    early: $('early').checked, move: $('move').checked
  };
  $('o-extra').textContent = gbp(v.extra);
  $('o-sale').textContent = gbp(v.sale);
  $('o-miles').textContent = v.miles.toLocaleString('en-GB');
  $('miles').setAttribute('aria-valuetext', v.miles.toLocaleString('en-GB') + ' miles');
  $('extra').setAttribute('aria-valuetext', gbp(v.extra));
  $('sale').setAttribute('aria-valuetext', gbp(v.sale));

  const c = costs(v);
  const order = Object.keys(c).sort((a, b) => c[a] - c[b]);
  const gap = c[order[1]] - c[order[0]];
  $('verdict').textContent = gap < 100
    ? `Too close to call: ${over[order[0]]} and ${over[order[1]]} are within £100.`
    : `${said[order[0]]} is cheapest, by ${gbp(gap)} over ${over[order[1]]}.`;

  const max = Math.max(20000, ...Object.values(c)); // fixed scale, so bars move and the axis doesn't
  $('live').innerHTML = Object.keys(c).map(k =>
    `<div class="bar${k === order[0] ? ' pick' : ''}"><span class="name">${names[k]}</span><b>${gbp(c[k])}</b><i style="--w:${(c[k] / max * 100).toFixed(1)}%"></i></div>`
  ).join('');
}

const form = document.querySelector('form');
form.addEventListener('input', update);
form.addEventListener('reset', () => setTimeout(update));
form.addEventListener('submit', e => e.preventDefault());
update();
