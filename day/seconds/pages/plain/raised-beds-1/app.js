'use strict';
const $ = id => document.getElementById(id);
const BEDS = [
  {name:'Bed 1', l:2.4, w:1.2}, {name:'Bed 2', l:2.4, w:1.2}, {name:'Bed 3', l:2.4, w:1.2},
  {name:'Long bed', l:3.6, w:0.6, long:true},
];
const SAND_KG = 25, TOPSOIL_KG = 900, TRAILER_KG = 500, PARTS = 10, MIN_DEPTH = 10;
const NUMBERS = {topPrice:52, compPrice:61, sandPrice:3.2, lorryPrice:35, lorryBags:4, bagL:700, sandL:16, barrows:6, barrowL:85, budget:300};
const FIELDS = [
  ['topPrice','Topsoil, £ a bulk bag'], ['compPrice','Compost, £ a bulk bag'], ['sandPrice','Sharp sand, £ a bag'],
  ['lorryPrice','Delivery, £ a go'], ['lorryBags','Bulk bags per lorry',1], ['bagL','Litres in a bulk bag',1],
  ['sandL','Litres in a sand bag',1], ['barrows','Barrows of your own compost'], ['barrowL','Litres in your barrow'],
  ['budget','Budget, £'],
];
const planFor = box => ({beds:[true,true,true,true], box, depth:box - 5, top:6, sand:1});
let s = planFor(30), n = {...NUMBERS};
const KEY = 'soil-order-v1';
try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved) { s = {...s, ...saved.s}; n = {...n, ...saved.n}; }
} catch {}

const up = x => Math.max(0, Math.ceil(x - 1e-9)); // tolerance so an exact bagful isn't rounded up
const gbp = x => '£' + x.toLocaleString('en-GB', {minimumFractionDigits:2, maximumFractionDigits:2});
const lit = x => Math.round(x).toLocaleString('en-GB') + ' litres';
const plural = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;

// have = litres already to hand of each material
function price(area, p, have) {
  const total = area * p.depth * 10; // m² × cm → litres
  const need = {top: total * p.top / PARTS, sand: total * p.sand / PARTS};
  need.comp = total * (PARTS - p.top - p.sand) / PARTS;
  const q = {
    top: up((need.top - have.top) / n.bagL),
    comp: up((need.comp - have.comp) / n.bagL),
    sand: up((need.sand - have.sand) / n.sandL),
  };
  const bulk = q.top + q.comp, lorries = up(bulk / n.lorryBags);
  const left = {
    top: have.top + q.top * n.bagL - need.top,
    comp: have.comp + q.comp * n.bagL - need.comp,
    sand: have.sand + q.sand * n.sandL - need.sand,
  };
  // whole pence, so budget comparisons are exact
  const cost = Math.round(100 * (q.top * n.topPrice + q.comp * n.compPrice + q.sand * n.sandPrice + lorries * n.lorryPrice)) / 100;
  return {area, total, need, q, bulk, lorries, left, cost};
}
const areaOf = (p, on) => BEDS.reduce((a, b, i) => a + (p.beds[i] === on ? b.l * b.w : 0), 0);
const own = () => n.barrows * n.barrowL;
const work = p => price(areaOf(p, true), p, {top:0, comp:own(), sand:0});
const later = (p, now) => price(areaOf(p, false), p, now.left);

function options() {
  const plan = planFor(s.box), base = work(plan);
  const depths = [], tops = [];
  for (let d = plan.depth - 1; d >= MIN_DEPTH; d--) depths.push({...plan, depth:d});
  for (let t = plan.top - 1; t >= 1; t--) tops.push({...plan, top:t});
  const under = p => work(p).cost < n.budget, fewer = p => work(p).bulk < base.bulk;
  const shallow = depths.find(p => under(p) && fewer(p)) || depths.find(fewer) || depths[depths.length - 1];
  const lean = tops.find(under) || tops[0];
  const noLong = {...plan, beds:[true,true,true,false]};
  return [
    ['The full plan', plan],
    ['Leave the long bed till spring', noLong],
    [`Fill to ${shallow.depth} cm, not ${plan.depth}`, shallow],
    [`${lean.top} parts topsoil, not ${plan.top}`, lean],
  ];
}
const same = (a, b) => ['box','depth','top','sand'].every(k => a[k] === b[k]) && a.beds.every((v, i) => v === b.beds[i]);
const diffText = d => Math.abs(d) < .005 ? 'the same cost' : `${gbp(Math.abs(d))} ${d < 0 ? 'less' : 'more'}`;
const bagText = q => `${q.top} topsoil, ${q.comp} compost, ${q.sand} sand`;

function sacks(kind, count, used) {
  let h = '';
  for (let i = 0; i < count; i++) h += `<span><i class="${kind}" style="height:${100 * Math.max(0, Math.min(1, used / n.bagL - i))}%"></i></span>`;
  return count ? `<div class="sacks" aria-hidden="true">${h}</div>` : '';
}

function draw() {
  const r = work(s), plan = planFor(s.box), base = work(plan), comp = PARTS - s.top - s.sand;
  const empty = r.area === 0;

  $('sum').textContent = gbp(r.cost);
  const gapMoney = Math.round((r.cost - n.budget) * 100) / 100, budget = '£' + n.budget.toLocaleString('en-GB');
  $('verdict').textContent = empty ? 'No beds picked' : gapMoney > 0 ? `${gbp(gapMoney)} over ${budget}` : gapMoney < 0 ? `${gbp(-gapMoney)} under ${budget}` : `Exactly ${budget}`;
  $('verdict').className = gapMoney > 0 ? 'over' : '';
  $('bags').textContent = `${bagText(r.q)}, ${plural(r.lorries, 'delivery', 'deliveries')}`;
  $('versus').textContent = empty ? 'Tap a bed below to start' : same(s, plan) ? 'This is the full plan' : `Full plan is ${gbp(base.cost)}, this is ${diffText(r.cost - base.cost)}`;

  BEDS.forEach((b, i) => {
    const el = $('beds').children[i];
    el.setAttribute('aria-pressed', s.beds[i]);
    el.querySelector('.state').textContent = s.beds[i] ? 'Filling now' : 'Spring';
  });
  const anyOff = s.beds.includes(false);
  $('spring').hidden = !anyOff || empty;
  if (anyOff) {
    const l = later(s, r);
    $('spring').textContent = `Filling the rest in spring would be about ${gbp(l.cost)} more (${bagText(l.q)}, ${plural(l.lorries, 'delivery', 'deliveries')}), using up what’s left from this order. That makes ${gbp(r.cost + l.cost)} in the end.`;
  }

  $('depth').textContent = `${s.depth} cm of soil`;
  $('gap').textContent = s.depth === s.box ? 'full to the top' : `${s.box - s.depth} cm below the top`;
  const other = s.box === 30 ? 40 : 30;
  $('boardcost').textContent = `The full plan is ${gbp(base.cost)} at ${s.box} cm and ${gbp(work(planFor(other)).cost)} at ${other}.`;
  document.querySelectorAll('[data-box]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.box === s.box));

  $('mixbar').innerHTML = '<i class="top"></i>'.repeat(s.top) + '<i class="comp"></i>'.repeat(comp) + '<i class="sand"></i>'.repeat(s.sand);
  $('top').textContent = plural(s.top, 'part');
  $('sand').textContent = plural(s.sand, 'part');
  $('comp').textContent = plural(comp, 'part');
  $('rich').hidden = comp <= 5;
  document.querySelectorAll('[data-step]').forEach(b => {
    const [k, d] = b.dataset.step.split(',');
    b.disabled = !allowed(k, s[k] + +d);
  });

  $('volume').textContent = empty ? 'Pick at least one bed.' : `${+r.area.toFixed(2)} m² of bed × ${s.depth} cm deep = ${lit(r.total)} to fill.`;
  const ownUsed = Math.min(own(), r.need.comp);
  const space = r.lorries * n.lorryBags - r.bulk;
  const li = (title, cost, extra, text) => `<li><div class="row"><span>${title}</span><span>${gbp(cost)}</span></div>${extra}<p class="hint">${text}</p></li>`;
  $('order').innerHTML = empty ? '' :
    li(plural(r.q.top, 'bulk bag') + ' of topsoil', r.q.top * n.topPrice, sacks('top', r.q.top, r.need.top),
      `Need ${lit(r.need.top)}, ${lit(r.left.top)} spare.`) +
    li(plural(r.q.comp, 'bulk bag') + ' of compost', r.q.comp * n.compPrice, sacks('comp', r.q.comp, r.need.comp - ownUsed),
      r.q.comp ? `Need ${lit(r.need.comp)}. Your own covers ${lit(ownUsed)}, so you’re short ${lit(r.need.comp - ownUsed)}. ${lit(r.left.comp)} spare.`
               : `Need ${lit(r.need.comp)}. Your own covers it, with ${lit(r.left.comp)} left.`) +
    li(plural(r.q.sand, 'bag') + ' of sharp sand', r.q.sand * n.sandPrice, '', r.q.sand ? `Need ${lit(r.need.sand)}. 25 kg bags, you fetch these.` : 'None in this mix.') +
    li(plural(r.lorries, 'delivery', 'deliveries'), r.lorries * n.lorryPrice, '',
      !r.bulk ? 'No bulk bags to bring.' : space ? `${plural(r.bulk, 'bulk bag')}, with room for ${space} more at no extra delivery.` : `${plural(r.bulk, 'bulk bag')}, so ${r.lorries === 1 ? 'the lorry is' : 'the lorries are'} full. One more bag means another ${gbp(n.lorryPrice)}.`);
  const kg = r.q.sand * SAND_KG;
  $('haul').hidden = empty;
  $('haul').textContent = (r.q.top ? `Topsoil has to come on the lorry: a bag is about ${TOPSOIL_KG} kg and your trailer takes ${TRAILER_KG}. ` : '') +
    (kg > TRAILER_KG ? `The sand is ${kg} kg, too much for one trailer load, so split it over two or more trips.`
      : kg > 200 ? `The sand is ${kg} kg. That’s a lot for a car, so check what yours can carry, make two trips, or take the trailer.`
      : kg ? `The sand is ${kg} kg in the car.` : '');

  opts = options();
  $('options').innerHTML = opts.map(([name, p], i) => {
    const o = work(p), off = p.beds.includes(false);
    return `<button type="button" data-opt="${i}" aria-pressed="${same(s, p)}"><b>${name}</b><b class="r ${o.cost > n.budget ? 'over' : 'ok'}">${gbp(o.cost)}</b>
      <small>${bagText(o.q)}${off ? `. Then ${gbp(later(p, o).cost)} in spring` : ''}</small><small class="r">${i ? diffText(o.cost - base.cost) : ''}</small></button>`;
  }).join('');
  try { localStorage.setItem(KEY, JSON.stringify({s, n})); } catch {}
}
let opts;

function allowed(k, v) {
  if (k === 'depth') return v >= MIN_DEPTH && v <= s.box;
  if (k === 'top') return v >= 0 && v + s.sand <= PARTS;
  return v >= 0 && v <= 3 && v + s.top <= PARTS;
}

$('beds').innerHTML = BEDS.map((b, i) => `<button type="button" data-bed="${i}" class="${b.long ? 'long' : ''}">
  <i>${b.long ? 'Long' : i + 1}</i><small><b>${b.l} × ${b.w} m</b><br><span class="state"></span></small></button>`).join('');
BEDS.forEach((b, i) => $('beds').children[i].setAttribute('aria-label', `${b.name}, ${b.l} by ${b.w} metres, fill now`));

function drawFields() {
  $('fields').innerHTML = FIELDS.map(([k, label]) => `<label>${label}<input id="f-${k}" data-k="${k}" inputmode="decimal" autocomplete="off" aria-describedby="e-${k}" value="${/Price$/.test(k) ? n[k].toFixed(2) : n[k]}"><em id="e-${k}" hidden></em></label>`).join('');
}
$('fields').addEventListener('input', e => {
  const k = e.target.dataset.k, min = FIELDS.find(f => f[0] === k)[2] || 0;
  const t = e.target.value.replace(/[£,\s]/g, ''), v = Number(t);
  const good = t !== '' && Number.isFinite(v) && v >= min && v <= 99999 && (k !== 'lorryBags' || Number.isInteger(v));
  e.target.setAttribute('aria-invalid', !good);
  $('e-' + k).hidden = good;
  if (good) { n[k] = v; draw(); }
  else $('e-' + k).textContent = `Needs a ${k === 'lorryBags' ? 'whole ' : ''}number${min ? `, ${min} or more` : ''}. Still using ${n[k]}.`;
});

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.step) { const [k, by] = d.step.split(','); if (allowed(k, s[k] + +by)) s = {...s, [k]: s[k] + +by}; }
  else if (d.bed) s = {...s, beds: s.beds.map((v, i) => i === +d.bed ? !v : v)};
  else if (d.box) { const box = +d.box; s = {...s, box, depth: Math.max(MIN_DEPTH, s.depth + box - s.box)}; }
  else if (d.opt) s = opts[d.opt][1];
  else if (b.id === 'restore') { n = {...NUMBERS}; drawFields(); }
  draw();
  if (d.opt) document.querySelector(`[data-opt="${d.opt}"]`).focus({preventScroll:true});
});
drawFields();
draw();
