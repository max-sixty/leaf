'use strict';
// All money is held in whole pence.
const MAX = 4, KEY = 'cabin-split-feb-v1', ME = 'jess';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const gbp = p => (p < 0 ? '−' : '') + '£' + (Math.abs(p) / 100).toLocaleString('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const nts = n => n + (n === 1 ? ' night' : ' nights');
const clone = o => JSON.parse(JSON.stringify(o));

const COSTS = [
  {k: 'cabin', name: 'Cabin', how: 'Shared by nights stayed', label: 'Total'},
  {k: 'cleaning', name: 'Cleaning', how: 'Same for everyone who comes', label: 'Total'},
  {k: 'food', name: 'Food', how: '', label: 'Per person per night'},
  {k: 'tub', name: 'Hot tub', how: 'Same for everyone who wants it', label: 'Total'}
];

function plan() {
  const p = (name, nights, tub) => ({id: name.toLowerCase(), name, nights, tub});
  const s = {
    people: [p('Jess', 4, true), p('Tom', 4, true), p('Priya', 2, false), p('Sam', 3, false), p('Ali', 4, true), p('Beth', 2, true), p('Marcus', 1, true)],
    costs: {cabin: {amt: 112000, payer: ME}, cleaning: {amt: 8400, payer: ME}, food: {amt: 900, payer: ME, actual: null}, tub: {amt: 15000, payer: 'ali'}},
    offer: {who: 'marcus', amt: 5000, mode: 'no'}
  };
  s.base = snapshot(s);
  return s;
}

// Round each share to the penny; whoever paid takes any odd pennies.
function split(total, people, weight, payer) {
  const sum = people.reduce((t, p) => t + weight(p), 0), out = {};
  if (!sum) return null;
  let left = total;
  for (const p of people) left -= out[p.id] = Math.round(total * weight(p) / sum);
  if (left) {
    const who = people.find(p => p.id === payer && weight(p)) || people.find(p => weight(p));
    out[who.id] += left;
  }
  return out;
}

function calc(s) {
  const r = {people: {}, unshared: [], nights: 0, total: 0, coming: 0};
  for (const p of s.people) {
    r.people[p.id] = {parts: {}, paid: 0, extra: 0, transfers: []};
    r.nights += p.nights;
    if (p.nights) r.coming++;
  }
  const w = {cabin: p => p.nights, food: p => p.nights, cleaning: p => p.nights ? 1 : 0, tub: p => p.nights && p.tub ? 1 : 0};
  r.foodTotal = s.costs.food.actual ?? s.costs.food.amt * r.nights;
  for (const {k} of COSTS) {
    const c = s.costs[k], total = k === 'food' ? r.foodTotal : c.amt;
    const sh = split(total, s.people, w[k], c.payer);
    if (!sh) { if (total) r.unshared.push(k); continue; }
    r.total += total;
    r.people[c.payer].paid += total;
    for (const p of s.people) r.people[p.id].parts[k] = sh[p.id];
  }
  r.rate = r.nights ? s.costs.cabin.amt / r.nights : 0;
  r.tubbers = s.people.filter(w.tub).length;
  for (const p of s.people) {
    const x = r.people[p.id];
    x.fair = Object.values(x.parts).reduce((a, b) => a + b, 0);
  }
  const o = s.offer, op = s.people.find(p => p.id === o.who);
  if (op && op.nights && o.amt !== null) {
    const gap = r.people[op.id].fair - o.amt;
    const others = s.people.filter(p => p.nights && p.id !== op.id);
    r.offer = {p: op, gap, each: others.length ? gap / others.length : 0, others: others.length};
    if (o.mode !== 'no') {
      const sh = o.mode === 'me' ? {[ME]: gap} : split(gap, others, () => 1, ME);
      if (sh) {
        r.people[op.id].extra -= gap;
        for (const id in sh) r.people[id].extra += sh[id];
        r.offer.on = true;
      }
    }
  }
  for (const p of s.people) {
    const x = r.people[p.id];
    x.share = x.fair + x.extra;
    x.net = x.paid - x.share;
  }
  const debt = s.people.map(p => ({id: p.id, v: -r.people[p.id].net})).filter(d => d.v > 0);
  const cred = s.people.map(p => ({id: p.id, v: r.people[p.id].net})).filter(d => d.v > 0).sort((a, b) => b.v - a.v);
  for (const d of debt) for (const c of cred) {
    const v = Math.min(d.v, c.v);
    if (v > 0) { r.people[d.id].transfers.push({to: c.id, v}); d.v -= v; c.v -= v; }
  }
  return r;
}
function snapshot(s) {
  const r = calc(s), o = {};
  for (const p of s.people) o[p.id] = r.people[p.id].net;
  return o;
}

let S = load(), past = [], open = new Set(), timer;
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) { calc(s); if (s.base) return s; }
  } catch (e) {}
  return plan();
}
const nameOf = id => (S.people.find(p => p.id === id) || {}).name;

function change(fn, msg) {
  const before = clone(S), r0 = calc(S);
  fn(S);
  past.push(before);
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
  render();
  toast(typeof msg === 'function' ? msg(r0, calc(S)) : msg, true);
}
function toast(m, undo) {
  $('toastmsg').textContent = m;
  $('undo').hidden = !undo;
  $('toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { $('toast').hidden = true; }, 10000);
}
$('undo').onclick = () => {
  if (!past.length) return;
  S = past.pop();
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
  fillFields(); render();
  toast('Undone.', past.length > 0);
};

const status = net => net < 0 ? 'owes' : net > 0 ? 'gets back' : 'all square';
function wasText(id, net) {
  const b = S.base[id];
  if (b === undefined) return 'new';
  if (b === net) return '';
  return 'was ' + (b && net && (b < 0) !== (net < 0) ? status(b) + ' ' : '') + gbp(Math.abs(b));
}

function breakdown(p, x, r) {
  const rows = [], add = (t, v, c) => rows.push(`<div${c ? ` class="${c}"` : ''}><dt>${esc(t)}</dt><dd>${gbp(v)}</dd></div>`);
  if (x.parts.cabin) add(`Cabin, ${nts(p.nights)}`, x.parts.cabin);
  if (x.parts.cleaning) add('Cleaning', x.parts.cleaning);
  if (x.parts.food) add(`Food, ${nts(p.nights)}`, x.parts.food);
  if (x.parts.tub) add('Hot tub', x.parts.tub);
  if (x.extra) add(r.offer.p.id === p.id ? 'Adjusted to the flat amount' : `Towards ${r.offer.p.name}'s flat amount`, x.extra);
  add('Share of the trip', x.share, 'tot');
  if (x.paid) { add('Already paid', -x.paid); add(x.net >= 0 ? 'Gets back' : 'Still owes', Math.abs(x.net), 'tot'); }
  const pays = COSTS.filter(c => S.costs[c.k].payer === p.id).map(c => c.name.toLowerCase());
  const end = p.id === ME ? '' : pays.length
    ? `<p class="hint">${esc(p.name)} paid for: ${pays.join(', ')}. If ${esc(p.name)} can't come, set nights to 0 so that money still counts.</p>`
    : `<button class="rm" id="rm-${p.id}" data-act="rm" data-id="${p.id}">Remove ${esc(p.name)}</button>`;
  return `<dl class="sum">${rows.join('')}</dl>${end}`;
}

function render() {
  const r = calc(S), focus = document.activeElement && document.activeElement.id;
  const me = r.people[ME];
  $('headline').textContent = me.net > 0 ? `Jess gets back ${gbp(me.net)}` : me.net < 0 ? `Jess owes ${gbp(-me.net)}` : 'Jess is all square';
  $('subhead').textContent = `${gbp(r.total)} trip, ${r.coming} people. Cabin works out at ${gbp(r.rate)} a night each.`;
  const names = r.unshared.map(k => COSTS.find(c => c.k === k).name.toLowerCase());
  $('warn').hidden = !names.length;
  $('warn').textContent = names.length ? `Nobody is down to share: ${names.join(', ')}. That cost is left out of the totals.` : '';

  $('people').innerHTML = S.people.map(p => {
    const x = r.people[p.id], isOpen = open.has(p.id), id = p.id, n = esc(p.name), was = wasText(id, x.net);
    let sub = x.net > 0 ? 'to get back' : 'all square';
    if (x.net < 0) sub = x.transfers.length > 1 ? x.transfers.map(t => `${gbp(t.v)} to ${esc(nameOf(t.to))}`).join('<br>') : 'to pay ' + esc(nameOf(x.transfers[0].to));
    if (!p.nights && !x.net) sub = 'not coming';
    return `<li>
<button class="top" id="top-${id}" data-act="open" data-id="${id}" aria-expanded="${isOpen}"><span class="name">${n}</span>
<span class="amt"><b>${gbp(Math.abs(x.net))}</b><small>${sub}</small>${was ? `<small class="was">${was}</small>` : ''}</span></button>
<div class="ctl"><div class="step">
<button id="dn-${id}" data-act="dn" data-id="${id}" aria-label="One night fewer for ${n}" ${p.nights ? '' : 'disabled'}>−</button>
<div class="n"><span class="win" aria-hidden="true">${[1, 2, 3, 4].map(i => `<i class="${i <= p.nights ? 'on' : ''}"></i>`).join('')}</span>${nts(p.nights)}</div>
<button id="up-${id}" data-act="up" data-id="${id}" aria-label="One night more for ${n}" ${p.nights < MAX ? '' : 'disabled'}>+</button></div>
<button class="tub" id="tub-${id}" data-act="tub" data-id="${id}" aria-pressed="${p.tub}" aria-label="Hot tub for ${n}" ${p.nights ? '' : 'disabled'}>${p.tub ? '✓ Hot tub' : 'No hot tub'}</button></div>
${isOpen ? breakdown(p, x, r) : ''}</li>`;
  }).join('');
  if (focus) {
    let el = $(focus);
    if (el && el.disabled) el = $('top-' + focus.split('-').slice(1).join('-'));
    if (el && el !== document.activeElement) el.focus({preventScroll: true});
  }

  // Payer and offer pickers
  document.querySelectorAll('select[data-payer]').forEach(sel => {
    sel.innerHTML = opts(S.people, S.costs[sel.dataset.payer].payer);
  });
  $('offerwho').innerHTML = opts(S.people.filter(p => p.id !== ME), S.offer.who);
  $('h-food').textContent = S.costs.food.actual === null
    ? `Estimate, ${gbp(r.foodTotal)} for ${nts(r.nights)}`
    : 'Using the real shop total, shared by nights stayed';
  renderOffer(r);
  $('copytext').hidden = true;
}
const opts = (list, val) => list.map(p => `<option value="${p.id}"${p.id === val ? ' selected' : ''}>${esc(p.name)}</option>`).join('');

function renderOffer(r) {
  const o = r.offer, op = S.people.find(p => p.id === S.offer.who);
  $('offermode').hidden = !o || !o.gap || !o.others;
  if (!o) {
    $('verdict').textContent = !op ? 'Add someone to check an offer.' : !op.nights ? `${op.name} is down for 0 nights, so there's nothing to pay.` : 'Type an amount to check it.';
    return;
  }
  const x = r.people[op.id], g = Math.abs(o.gap), short = o.gap > 0, amt = gbp(S.offer.amt);
  let t = `${op.name}'s share is ${gbp(x.fair)}, so ${amt} is ` + (o.gap ? `${gbp(g)} ${short ? 'short' : 'too much'}.` : 'spot on.');
  if (short) t += ` The cabin part alone is ${gbp(x.parts.cabin)}.`;
  if (short && x.parts.tub) {
    const nt = clone(S); nt.people.find(p => p.id === op.id).tub = false;
    t += ` Without the hot tub it would be ${gbp(calc(nt).people[op.id].fair)}.`;
  }
  $('verdict').textContent = t;
  $('m-no').textContent = `Stick with ${gbp(x.fair)}`;
  $('m-me').textContent = short ? `Take ${amt}, Jess covers the ${gbp(g)}` : `Take ${amt}, Jess keeps the extra ${gbp(g)}`;
  const about = o.gap % o.others ? 'about ' : '';
  $('m-all').textContent = `Take ${amt}, everyone else pays ${about}${gbp(Math.abs(o.each))} ${short ? 'more' : 'less'}`;
  document.querySelectorAll('[name=mode]').forEach(i => { i.checked = i.value === S.offer.mode; });
}

$('people').onclick = e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const {act, id} = b.dataset, p = S.people.find(q => q.id === id);
  if (act === 'open') { open.has(id) ? open.delete(id) : open.add(id); render(); return; }
  if (act === 'rm') {
    change(s => {
      s.people = s.people.filter(q => q.id !== id);
      if (s.offer.who === id) s.offer = {who: (s.people.find(q => q.id !== ME) || {}).id, amt: null, mode: 'no'};
    }, `${p.name} removed.`);
    fillFields();
    return;
  }
  const find = s => s.people.find(q => q.id === id);
  if (act === 'tub') {
    change(s => { find(s).tub = !p.tub; }, (a, z) => `${p.name} is ${find(S).tub ? 'in' : 'out'} for the hot tub. ` + (z.tubbers ? `It's now ${gbp(S.costs.tub.amt / z.tubbers)} each.` : 'Nobody is sharing it now.'));
    return;
  }
  const n = p.nights + (act === 'up' ? 1 : -1);
  if (n < 0 || n > MAX) return;
  change(s => { find(s).nights = n; }, (a, z) => (n ? `${p.name} is on ${nts(n)}.` : `${p.name} isn't coming and has no share.`) + (z.nights ? ` Cabin goes from ${gbp(a.rate)} to ${gbp(z.rate)} a night.` : ''));
};

$('add').onsubmit = e => {
  e.preventDefault();
  const name = $('newname').value.trim();
  const err = !name ? 'Type a name first.' : S.people.some(p => p.name.toLowerCase() === name.toLowerCase()) ? `${name} is already on the list.` : '';
  $('adderr').textContent = err;
  if (err) return;
  $('newname').value = '';
  const id = 'p' + Date.now().toString(36);
  change(s => {
    s.people.push({id, name, nights: MAX, tub: false});
    if (!s.offer.who) s.offer.who = id;
  }, `${name} added for ${MAX} nights, no hot tub. Change that in the list.`);
};
$('newname').oninput = () => { $('adderr').textContent = ''; };

// Costs
$('costs').innerHTML = COSTS.map(c => `<div class="cost"><h3>${c.name}</h3><p class="hint" id="h-${c.k}">${c.how}</p>
<div class="pair"><div><label for="c-${c.k}">${c.label}</label><span class="money"><input id="c-${c.k}" inputmode="decimal" autocomplete="off"></span></div>
<div><label for="w-${c.k}">Paid by</label><select id="w-${c.k}" data-payer="${c.k}"></select></div></div>
${c.k === 'food' ? '<div class="extra"><label for="c-actual">Real shop total, once you know it</label><span class="money"><input id="c-actual" inputmode="decimal" autocomplete="off" placeholder="Leave empty to use the estimate"></span></div>' : ''}
<p class="err" id="e-${c.k}" role="alert"></p></div>`).join('');

const plain = v => v === null ? '' : v % 100 ? (v / 100).toFixed(2) : String(v / 100);
function parse(t) {
  t = t.replace(/[£,\s]/g, '');
  return /^(\d{1,6}(\.\d{0,2})?|\.\d{1,2})$/.test(t) ? Math.round(parseFloat(t) * 100) : NaN;
}
function fillFields() {
  for (const {k} of COSTS) { $('c-' + k).value = plain(S.costs[k].amt); $('e-' + k).textContent = ''; }
  $('c-actual').value = plain(S.costs.food.actual);
  $('offeramt').value = plain(S.offer.amt);
  document.querySelectorAll('[aria-invalid]').forEach(i => i.removeAttribute('aria-invalid'));
}
$('costs').onchange = e => {
  const t = e.target;
  if (t.dataset.payer) {
    const k = t.dataset.payer, v = t.value;
    change(s => { s.costs[k].payer = v; }, `${COSTS.find(c => c.k === k).name} now paid by ${nameOf(v)}.`);
    return;
  }
  const actual = t.id === 'c-actual', k = actual ? 'food' : t.id.slice(2), f = actual ? 'actual' : 'amt';
  const v = actual && !t.value.trim() ? null : parse(t.value);
  if (Number.isNaN(v)) {
    t.setAttribute('aria-invalid', 'true');
    $('e-' + k).textContent = `That isn't an amount I can use. Still using ${S.costs[k][f] === null ? 'the estimate' : gbp(S.costs[k][f])}.`;
    return;
  }
  t.removeAttribute('aria-invalid'); $('e-' + k).textContent = '';
  if (v === S.costs[k][f]) return;
  change(s => { s.costs[k][f] = v; }, `${COSTS.find(c => c.k === k).name} updated.`);
};

// Flat offer: typing previews straight away
$('offeramt').oninput = e => {
  const v = parse(e.target.value), bad = Number.isNaN(v) && e.target.value.trim() !== '';
  e.target.toggleAttribute('aria-invalid', false);
  if (bad) e.target.setAttribute('aria-invalid', 'true');
  S.offer.amt = Number.isNaN(v) ? null : v;
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (err) {}
  render();
};
$('offerwho').onchange = e => { const v = e.target.value; change(s => { s.offer.who = v; s.offer.mode = 'no'; }, `Checking an offer from ${nameOf(v)}.`); };
$('offermode').onchange = e => {
  const v = e.target.value;
  change(s => { s.offer.mode = v; }, v === 'no' ? 'Back to the full share.' : `${nameOf(S.offer.who)} is on a flat ${gbp(S.offer.amt)}. Totals updated.`);
};

function message() {
  const r = calc(S), c = S.costs, L = ['Cabin 12–16 Feb, who owes what', ''];
  for (const p of S.people) {
    const x = r.people[p.id];
    if (x.net >= 0) continue;
    const was = wasText(p.id, x.net), info = [nts(p.nights)];
    if (p.nights && p.tub) info.push('hot tub');
    if (r.offer && r.offer.on && r.offer.p.id === p.id) info.push('agreed flat amount');
    if (x.paid) info.push(`already paid ${gbp(x.paid)}`);
    if (was && was !== 'new') info.push(was);
    L.push(`${p.name}: ${x.transfers.map(t => `${gbp(t.v)} to ${nameOf(t.to)}`).join(' and ')} (${info.join(', ')})`);
  }
  L.push('');
  if (r.nights) {
    L.push(`Cabin ${gbp(r.rate)} a night, cleaning ${gbp(c.cleaning.amt / r.coming)} each, food ${gbp(r.foodTotal / r.nights)} a night${c.food.actual === null ? ' (estimate)' : ''}${r.tubbers ? `, hot tub ${gbp(c.tub.amt / r.tubbers)} each` : ''}.`);
    if (r.offer && r.offer.on && S.offer.mode === 'all' && r.offer.gap) L.push(`Everyone else pays about ${gbp(Math.abs(r.offer.each))} ${r.offer.gap > 0 ? 'more' : 'less'} because of ${r.offer.p.name}'s flat amount.`);
  }
  return L.join('\n');
}
$('copy').onclick = async () => {
  const text = message(), box = $('copytext');
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
    // Plain http pages have no clipboard API, so select and copy instead.
    box.hidden = false; box.value = text; box.focus({preventScroll: true}); box.setSelectionRange(0, text.length);
    try { ok = document.execCommand('copy'); } catch (e2) {}
  }
  if (ok) {
    change(s => { s.base = snapshot(s); }, 'Copied. Later changes will show against these amounts.');
    $('copy').focus({preventScroll: true});
  } else { box.hidden = false; toast("Couldn't copy automatically. Press and hold the message to copy it."); }
};
$('reset').onclick = () => { change(() => { S = plan(); }, 'Back to the original plan.'); fillFields(); };

fillFields(); render();
