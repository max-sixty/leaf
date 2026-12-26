const KEY = 'cabin-split-feb', MAX = 4;
const LABEL = { cabin: 'Cabin', cleaning: 'Cleaning', food: 'Food', tub: 'Hot tub' };
const start = () => ({
  people: [['jess', 'Jess', 4, true], ['tom', 'Tom', 4, true], ['priya', 'Priya', 2, false], ['sam', 'Sam', 3, false],
    ['ali', 'Ali', 4, true], ['beth', 'Beth', 2, true], ['marcus', 'Marcus', 1, true]]
    .map(([id, name, nights, tub]) => ({ id, name, nights, tub })),
  costs: {
    cabin: { amount: 112000, payer: 'jess' }, cleaning: { amount: 8400, payer: 'jess' },
    food: { rate: 900, actual: null, payer: 'jess' }, tub: { amount: 15000, payer: 'ali' },
  },
  payments: [], check: { who: 'marcus', amount: 5000 },
});

let state = load();
let open = null, base = null, undo = null, toastText = '', toastTimer = 0;
const bad = {}; // inputs currently holding something unusable

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.people.length) { calculate(s); return s; }
  } catch {}
  return start();
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
const copy = x => JSON.parse(JSON.stringify(x));
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const person = id => state.people.find(p => p.id === id);
const nm = id => esc(person(id).name);
const gbp = p => '£' + (Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = p => (p / 100).toFixed(p % 100 ? 2 : 0);
const nightsText = n => `${n} night${n === 1 ? '' : 's'}`;
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
function pence(t) {
  t = t.replace(/[£,\s]/g, '');
  return /^(\d{1,6}(\.\d{0,2})?|\.\d{1,2})$/.test(t) ? Math.round(parseFloat(t) * 100) : null;
}

function money(id, value, label, placeholder = '') {
  return `<span class="money"><span aria-hidden="true">£</span><input id="${id}" type="text" inputmode="decimal" autocomplete="off"
    aria-label="${label}" value="${value === null ? '' : plain(value)}" placeholder="${placeholder}" ${bad[id] ? 'aria-invalid="true"' : ''}></span>`;
}
const options = sel => state.people.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
const errorFor = id => bad[id] ? '<p class="error" role="alert">Needs to be an amount like 50 or 12.50</p>' : '';

function render() {
  const r = calculate(state);
  const before = base && calculate(base.state);
  const me = state.people[0], mine = r.people[me.id].net;

  patch('top', `<div class="wrap"><h1>Cabin, 12–16 Feb</h1>
    <p class="lead">${mine > 0 ? `Still to come back to ${esc(me.name)}` : mine < 0 ? `${esc(me.name)} still owes` : `${esc(me.name)} is all square`}</p>
    <p class="big">${gbp(mine)}</p>
    <p class="sub">Whole trip ${gbp(r.total)}. ${r.totalNights ? `Cabin works out at ${gbp(r.totals.cabin / r.totalNights)} a night each.` : ''}</p></div>`);

  patch('people', `<div class="head"><h2 id="h-people">People</h2><span>Nights</span><span>Share</span></div><ul class="rows">` +
    state.people.map(p => {
      const x = r.people[p.id], isOpen = open === p.id;
      const old = before?.people[p.id]?.share, d = old === undefined ? 0 : x.share - old;
      const net = x.upfront - x.share;
      const notes = [];
      if (!p.nights) notes.push('Not coming');
      else if (!p.tub) notes.push('No hot tub');
      if (x.upfront) notes.push(`Paid ${gbp(x.upfront)} upfront, so ${net > 0 ? 'is owed' : 'owes'} ${gbp(net)}`);
      const removable = state.people.length > 1 && p !== me && !Object.values(state.costs).some(c => c.payer === p.id)
        && !state.payments.some(q => q.from === p.id || q.to === p.id);
      return `<li class="${p.nights ? '' : 'out'}"><div class="row">
        <button class="name" id="open-${p.id}" data-act="open" data-id="${p.id}" aria-expanded="${isOpen}"><span>${esc(p.name)}</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg></button>
        <div class="step" role="group" aria-label="${esc(p.name)}, nights">
          <button data-act="less" data-id="${p.id}" id="less-${p.id}" aria-label="One night fewer" ${p.nights ? '' : 'disabled'}>−</button>
          <output>${p.nights}</output>
          <button data-act="more" data-id="${p.id}" id="more-${p.id}" aria-label="One night more" ${p.nights < MAX ? '' : 'disabled'}>+</button></div>
        <div class="amt"><b>${gbp(x.share)}</b>${d ? `<small>${d > 0 ? '+' : '−'}${gbp(d)}</small>` : ''}</div></div>
        ${notes.length ? `<p class="note">${notes.join('. ')}</p>` : ''}
        ${isOpen ? `<div class="detail">
          <dl>${Object.keys(LABEL).map(k => `<div><dt>${LABEL[k]}</dt><dd>${gbp(x.lines[k])}</dd></div>`).join('')}</dl>
          <label class="tick"><input type="checkbox" id="tub-${p.id}" ${p.tub ? 'checked' : ''}> In for the hot tub</label>
          <label class="field"><span>Name</span><input id="name-${p.id}" type="text" maxlength="18" autocomplete="off" value="${esc(p.name)}"></label>
          ${removable ? `<button class="link" data-act="remove" data-id="${p.id}">Remove ${esc(p.name)}</button>` : ''}
        </div>` : ''}</li>`;
    }).join('') + `</ul><button class="btn wide" data-act="add">Add someone</button>
    <p class="hint">Tap a name for the breakdown and hot tub. When someone drops a night, the cabin cost moves onto everyone else. 0 nights means not coming, so no share of anything.</p>`);

  patch('settle', `<h2 id="h-settle">Who pays who</h2>` +
    r.uncovered.map(k => `<p class="error">Nobody is sharing the ${LABEL[k].toLowerCase()} (${gbp(r.totals[k])}), so it’s left out.</p>`).join('') +
    (r.transfers.length ? `<ul class="rows">${r.transfers.map((t, i) => `<li class="pay"><span>${nm(t.from)} pays ${nm(t.to)}</span><b>${gbp(t.amount)}</b>
      <button class="btn" data-act="paid" data-i="${i}" aria-label="Mark ${nm(t.from)} to ${nm(t.to)} as paid">Mark paid</button></li>`).join('')}</ul>`
      : '<p class="done">All square. Nobody owes anything.</p>') +
    (state.payments.length ? `<h3>Paid back so far</h3><ul class="rows">${state.payments.map((p, i) => `<li class="pay"><span>${nm(p.from)} to ${nm(p.to)}</span>
      ${money('pay-' + i, p.amount, `Amount ${nm(p.from)} paid ${nm(p.to)}`)}
      <button class="btn" data-act="unpay" data-i="${i}" aria-label="Remove payment from ${nm(p.from)}">Remove</button></li>${errorFor('pay-' + i)}`).join('')}</ul>
      <p class="hint">If someone paid a different amount, change it here and the rest stays owed.</p>` : '') +
    `<button class="btn main wide" data-act="copy">Copy for the group chat</button>`);

  const w = person(state.check.who);
  patch('check', `<h2 id="h-check">Is this about right?</h2>
    <div class="ask">${money('check-amt', state.check.amount, 'Amount offered')}<span>from</span><select id="check-who" aria-label="Who is offering">${options(w.id)}</select></div>
    ${errorFor('check-amt')}<div aria-live="polite">${verdict(w, r)}</div>`);

  const c = state.costs;
  const cost = (k, how) => `<li class="cost"><b>${LABEL[k]}</b>${money('cost-' + k, c[k].amount, LABEL[k] + ' cost')}${payer(k)}<p>${how}</p>${errorFor('cost-' + k)}</li>`;
  const payer = k => `<label class="payer"><span>Paid by</span><select id="payer-${k}" aria-label="${LABEL[k]} paid by">${options(c[k].payer)}</select></label>`;
  patch('costs', `<div class="chead"><h2 id="h-costs">Costs</h2><span>Amount</span><span>Paid by</span></div><ul class="rows">
    ${cost('cabin', `By nights. ${r.totalNights} nights between ${r.coming}.`)}
    ${cost('cleaning', r.coming ? `Same for everyone, ${gbp(c.cleaning.amount / r.coming)} each.` : 'Nobody is coming.')}
    ${cost('tub', r.tubbers.length ? `${list(r.tubbers.map(p => esc(p.name)))}, ${gbp(c.tub.amount / r.tubbers.length)} each.` : 'Nobody is in for it.')}
    <li class="cost"><b>Food</b>${money('cost-food', c.food.rate, 'Food per person per night')}${payer('food')}
      <p>Each per night. ${gbp(c.food.rate * r.totalNights)} to spend at the shop.</p>${errorFor('cost-food')}
      <label class="actual"><span>What the shop really cost</span>${money('food-actual', c.food.actual, 'What the food shop really cost', 'not yet')}</label>${errorFor('food-actual')}
      ${c.food.actual !== null ? '<p>Using this instead of the nightly guess, split by nights.</p>' : ''}</li></ul>`);

  patch('foot', `<p>Saved on this phone only. Anyone else opening the page gets their own copy.</p><button class="link" data-act="reset">Go back to the original numbers</button>`);
  patch('toast', toastText ? `<span>${toastText}</span>${undo ? '<button data-act="undo">Undo</button>' : ''}` : '');
  $('toast').classList.toggle('show', !!toastText);
  return r;
}

function verdict(w, r) {
  const x = r.people[w.id], due = x.share - x.upfront, offer = state.check.amount, gap = due - offer, name = esc(w.name);
  if (due <= 0) return `<p class="verdict">${name} doesn’t owe anything.</p>`;
  const lines = Object.keys(LABEL).filter(k => x.lines[k]).map(k => `${LABEL[k].toLowerCase()} ${gbp(x.lines[k])}`);
  const why = `<p>${name}’s ${nightsText(w.nights)} ${w.nights === 1 ? 'comes' : 'come'} to ${gbp(x.share)}: ${list(lines)}.${x.upfront ? ` Less ${gbp(x.upfront)} already paid upfront, that’s ${gbp(due)}.` : ''}</p>`;
  if (Math.abs(gap) <= 500) return `<p class="verdict">Yes, ${gap ? `within ${gbp(gap)}` : 'spot on'}.</p>${why}`;
  if (gap < 0) return `<p class="verdict">It’s ${gbp(gap)} too much.</p>${why}`;
  let tub = '';
  if (w.tub && x.lines.tub && r.tubbers.length > 1 && !x.upfront) {
    const s = copy(state); s.people.find(p => p.id === w.id).tub = false;
    const less = calculate(s).people[w.id].share;
    tub = `<p>Without the hot tub it’s ${gbp(less)}${less > offer ? `, still ${gbp(less - offer)} short` : ', so that would cover it'}.</p>`;
  }
  return `<p class="verdict">No, it’s ${gbp(gap)} short.</p>${why}${tub}`;
}

// Update the page in place, so typing and tapping never lose their element.
function patch(id, html) {
  const t = document.createElement('template'); t.innerHTML = html;
  morph($(id), t.content);
}
function morph(a, b) {
  const want = [...b.childNodes];
  want.forEach((n, i) => {
    const o = a.childNodes[i];
    if (!o) return a.append(n);
    if (o.nodeName !== n.nodeName || o.id !== n.id) return o.replaceWith(n);
    if (o.nodeType === 3) { if (o.data !== n.data) o.data = n.data; return; }
    if (o.nodeType !== 1) return;
    for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
    for (const { name, value } of [...n.attributes]) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
    morph(o, n);
    if (o.nodeName === 'INPUT') {
      if (o.type === 'checkbox') o.checked = n.hasAttribute('checked');
      else if (o !== document.activeElement && !bad[o.id]) o.value = n.getAttribute('value');
    }
    if (o.nodeName === 'SELECT') o.value = n.value;
  });
  while (a.childNodes.length > want.length) a.lastChild.remove();
}

function toast(text, before) {
  toastText = text; undo = before || null;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastText = ''; undo = null; render(); }, 8000);
}
const clearToast = () => { toastText = ''; undo = null; clearTimeout(toastTimer); };

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const { act, id, i } = b.dataset, p = id && person(id), was = copy(state);
  if (act === 'open') open = open === id ? null : id;
  if (act === 'less' || act === 'more') {
    if (base?.id !== id) base = { id, state: was };
    p.nights = Math.max(0, Math.min(MAX, p.nights + (act === 'more' ? 1 : -1)));
    const from = base.state.people.find(q => q.id === id).nights;
    if (from === p.nights) { base = null; clearToast(); }
    else toast(`${esc(p.name)}: ${from} to ${nightsText(p.nights)}`, base.state);
  }
  if (act === 'add') {
    const n = { id: 'p' + Date.now().toString(36), name: 'New person', nights: MAX, tub: false };
    base = { id: n.id, state: was };
    state.people.push(n); open = n.id; toast('Added for 4 nights, no hot tub', was);
  }
  if (act === 'remove') {
    state.people = state.people.filter(q => q !== p); base = { id: null, state: was };
    if (state.check.who === id) state.check.who = state.people[0].id;
    toast(`Removed ${esc(p.name)}`, was);
  }
  if (act === 'paid') { const t = calculate(state).transfers[i]; state.payments.push(t); base = null; toast(`${nm(t.from)} paid ${gbp(t.amount)}`, was); }
  if (act === 'unpay') { state.payments.splice(i, 1); base = null; toast('Payment removed', was); }
  if (act === 'reset') { state = start(); open = base = null; toast('Back to the original numbers', was); }
  if (act === 'undo') { state = undo; base = null; if (open && !person(open)) open = null; clearToast(); }
  if (act === 'copy') return copyText();
  save(); render();
  if (act === 'add') { const f = $('name-' + open); f.focus(); f.select(); }
});

document.addEventListener('input', e => {
  const el = e.target, id = el.id, cut = id.indexOf('-'), kind = id.slice(0, cut), key = id.slice(cut + 1);
  clearToast(); // an older undo would also throw this edit away
  if (kind === 'name') { if (el.value.trim()) person(key).name = el.value.trim(); }
  else if (kind === 'tub') { base = { id: null, state: copy(state) }; person(key).tub = el.checked; }
  else if (kind === 'payer') state.costs[key].payer = el.value;
  else if (id === 'check-who') state.check.who = el.value;
  else {
    const empty = !el.value.trim(), v = empty ? 0 : pence(el.value);
    if (v === null) { bad[id] = true; return render(); }
    delete bad[id];
    if (id === 'check-amt') state.check.amount = v;
    else {
      base = null;
      if (id === 'food-actual') state.costs.food.actual = empty ? null : v;
      else if (kind === 'pay') state.payments[key].amount = v;
      else if (key === 'food') state.costs.food.rate = v;
      else state.costs[key].amount = v;
    }
  }
  save(); render();
});
document.addEventListener('focusout', e => { // leaving a box tidies it back to the last good value
  if (e.target.matches('input[type=text]')) { delete bad[e.target.id]; setTimeout(render); }
});

async function copyText() {
  const r = calculate(state), n = id => person(id).name;
  const text = ['Cabin, 12–16 Feb', '',
    ...state.people.filter(p => p.nights).map(p => `${p.name}, ${nightsText(p.nights)}${p.tub ? ' + hot tub' : ''}: ${gbp(r.people[p.id].share)}`), '',
    ...(state.payments.length ? ['Already paid:', ...state.payments.map(p => `${n(p.from)} to ${n(p.to)}: ${gbp(p.amount)}`), ''] : []),
    ...(r.transfers.length ? ['Still to pay:', ...r.transfers.map(t => `${n(t.from)} to ${n(t.to)}: ${gbp(t.amount)}`)] : ['All square.'])].join('\n');
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(t); t.select(); try { ok = document.execCommand('copy'); } catch {} t.remove();
  }
  toast(ok ? 'Copied. Paste it into the chat.' : 'Your browser blocked copying. Try a screenshot instead.'); render();
}
render();
