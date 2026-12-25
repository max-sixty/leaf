const $ = id => document.getElementById(id);
const gbp = n => (n < 0 ? '−£' : '£') + Math.abs(Math.round(n)).toLocaleString('en-GB');
const PARTS = [['van', 'The van itself, less money back'], ['kit', 'Moving bath and dryer'], ['ins', 'Insurance and road tax'], ['fuel', 'Diesel']];
const BASE = { extra: 0, resale: 6500, miles: 11000, diesel: 1.42 };

function costs({ extra, resale, miles, diesel }) {
  const fuel = mpg => 2 * miles / mpg * 4.54609 * diesel;
  const over = 2 * Math.max(0, miles - 8000) * 0.09 * 1.2;
  return [
    { name: 'Repair', van: 2340 + 780 + extra, kit: 0, ins: 2 * (890 + 345), fuel: fuel(28) },
    { name: 'Harlow’s', van: 3500 + 48 * 179.5 - resale, kit: 650, ins: 2 * (1020 + 345), fuel: fuel(40) },
    { name: 'Lease', van: 29 * 289 * 1.2 + over - 200, kit: 650, ins: 2 * 1020, fuel: fuel(42) },
  ].map(o => ({ ...o, total: o.van + o.kit + o.ins + o.fuel }));
}

// Two-year cost bars
$('legend').innerHTML = PARTS.map(([k, l]) => `<li><i style="background:var(--${k})"></i>${l}</li>`).join('');
const base = costs(BASE), max = Math.max(...base.map(o => o.total));
$('cost').innerHTML = base.map(o => `<div class="row"><div class="top"><span>${o.name}</span><b>${gbp(o.total)}</b></div><div class="stack">${
  PARTS.filter(([k]) => o[k]).map(([k, l]) => `<button type="button" class="seg" style="width:${o[k] / max * 100}%;background:var(--${k})" data-tip="${l}: ${gbp(o[k])}" aria-label="${o.name}, ${l}: ${gbp(o[k])}">${o[k] / max > .13 ? `<span>${gbp(o[k])}</span>` : ''}</button>`).join('')
}</div></div>`).join('');

const tip = $('tip');
const showTip = seg => {
  tip.textContent = seg.dataset.tip; tip.hidden = false;
  const r = seg.getBoundingClientRect(), t = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2)) + 'px';
  tip.style.top = (r.top > t.height + 8 ? r.top - t.height - 6 : r.bottom + 6) + 'px';
};
const hideTip = () => { tip.hidden = true; };
document.querySelectorAll('.seg').forEach(s => {
  ['mouseenter', 'focus', 'click'].forEach(e => s.addEventListener(e, () => showTip(s)));
  ['mouseleave', 'blur'].forEach(e => s.addEventListener(e, hideTip));
});
addEventListener('scroll', hideTip, { passive: true });
addEventListener('keydown', e => e.key === 'Escape' && hideTip());

// Savings
function savings() {
  const a = $('annual').checked;
  const rows = [
    ['Repair, day one', 6000 - 2340 - (a ? 1235 : 0)],
    ['Repair, once the clutch is done too', 6000 - 2340 - 780 - (a ? 1235 : 0)],
    ['Harlow’s, day one', 6000 - 3500 - 650 - (a ? 1365 : 0)],
    ['Lease, day one', 6000 - 6 * 346.8 - 650 + 200 - (a ? 1020 : 0)],
  ];
  $('save').innerHTML = rows.map(([n, v]) => `<div class="row"><div class="top"><span>${n}</span><b class="${v < 2000 ? 'under-t' : ''}">${gbp(v)}${v < 2000 ? ' (under)' : ''}</b></div><div class="track"><div class="fill ${v < 2000 ? 'under' : ''}" style="width:${v / 60}%"></div></div></div>`).join('') + '<div class="axis"><span>Your £2,000 limit</span></div>';
  $('savenote').textContent = a
    ? 'With every yearly bill paid from savings, the repair dips under too if the clutch goes before you’ve topped up. Paying insurance monthly avoids that, though it usually costs a bit more.'
    : 'This counts only the deal itself, with insurance, tax and diesel coming out of your earnings. If you change van you may need new insurance and tax straight away, so tick the box to see that.';
}
$('annual').addEventListener('change', savings);
savings();

// Try your own figures
const keys = Object.keys(BASE);
const show = { extra: gbp, resale: gbp, miles: n => n.toLocaleString('en-GB'), diesel: n => '£' + n.toFixed(2) };
const WIN = { Repair: 'Repair is cheapest', 'Harlow’s': 'Harlow’s is cheapest', Lease: 'The lease is cheapest' };
function update() {
  const v = Object.fromEntries(keys.map(k => [k, +$(k).value]));
  keys.forEach(k => { $('o-' + k).textContent = show[k](v[k]); });
  const c = costs(v), s = [...c].sort((a, b) => a.total - b.total), gap = s[1].total - s[0].total;
  $('verdict').textContent = gap < 100 ? `${s[0].name} and ${s[1].name} cost about the same` : `${WIN[s[0].name]}, by ${gbp(gap)}`;
  $('res').innerHTML = c.map(o => `<tr class="${o === s[0] ? 'best' : ''}"><th scope="row">${o.name}</th><td>${gbp(o.total)}</td></tr>`).join('');
}
const reset = () => { keys.forEach(k => { $(k).value = BASE[k]; }); update(); };
keys.forEach(k => $(k).addEventListener('input', update));
$('reset').addEventListener('click', reset);
reset();
