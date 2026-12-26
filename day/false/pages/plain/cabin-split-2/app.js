const KEY = 'cabin-split-feb';
const LABEL = { cabin: 'Cabin', cleaning: 'Cleaning', food: 'Food', tub: 'Hot tub' };
const copy = o => JSON.parse(JSON.stringify(o));
const app = document.getElementById('app');

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.plan && s.saved && Array.isArray(s.payments)) { calculate(s.plan, s.payments); calculate(s.saved); return s; }
  } catch (e) {}
  return { plan: copy(START), saved: copy(START), payments: [] };
}
let state = load();
const ui = { open: null, bad: null, addError: '', copied: '' };

const gbp = p => (p < 0 ? '−' : '') + '£' + (Math.abs(Math.round(p)) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = p => p === null ? '' : p % 100 ? (p / 100).toFixed(2) : String(p / 100);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
const who = id => (state.plan.people.find(p => p.id === id) || {}).name || '?';
function toPence(text) {
  const t = text.replace(/[£,\s]/g, '');
  if (!/^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(t)) return NaN;
  const p = Math.round(parseFloat(t) * 100);
  return p <= 10000000 ? p : NaN;
}

/* ---------- what's different from the saved plan ---------- */
function changes() {
  const a = state.saved, b = state.plan, out = [];
  for (const p of b.people) {
    const o = a.people.find(x => x.id === p.id);
    if (!o) { out.push(`${p.name} added, ${n(p.nights, 'night')}`); continue; }
    if (o.name !== p.name) out.push(`${o.name} is now ${p.name}`);
    if (o.nights !== p.nights) out.push(p.nights ? `${p.name} ${o.nights} → ${n(p.nights, 'night')}` : `${p.name} not coming`);
    if (o.tub !== p.tub) out.push(`${p.name} ${p.tub ? 'in for' : 'out of'} the hot tub`);
    if (o.flat !== p.flat) out.push(p.flat === null ? `${p.name} back to a full share` : `${p.name} paying a flat ${gbp(p.flat)}`);
  }
  for (const o of a.people) if (!b.people.some(p => p.id === o.id)) out.push(`${o.name} removed`);
  for (const k in LABEL) {
    const x = a.costs[k], y = b.costs[k];
    if (x.amount !== y.amount) out.push(`${LABEL[k]} now ${gbp(y.amount)}`);
    if (x.rate !== y.rate) out.push(`Food now ${gbp(y.rate)} a night`);
    if (x.actual !== y.actual) out.push(y.actual === null || y.actual === undefined ? 'Food back to the estimate' : `Food shop came to ${gbp(y.actual)}`);
    if (x.payer !== y.payer) out.push(`${LABEL[k]} paid by ${who(y.payer)}`);
  }
  return out;
}

/* ---------- views ---------- */
const money = (field, value, label, extra = '') => `
  <span class="money"><span aria-hidden="true">£</span><input type="text" inputmode="decimal" autocomplete="off" data-field="${field}" value="${plain(value)}" aria-label="${esc(label)}" ${ui.bad === field ? 'aria-invalid="true"' : ''} ${extra}></span>${ui.bad === field ? '<span class="error">Needs to be an amount, like 84 or 84.50</span>' : ''}`;

function personView(p, r, was) {
  const bal = r.balance[p.id], mine = r.transfers.filter(t => t.from === p.id || t.to === p.id);
  const to = [...new Set(mine.map(t => who(t.to)))].join(' and ');
  const from = [...new Set(mine.map(t => who(t.from)))];
  const say = bal > 0 ? `to ${to}` : bal < 0 ? (from.length === 1 ? `from ${from[0]}` : 'to get back') : p.nights || r.share[p.id] ? 'all square' : 'nothing to pay';
  const old = was.share[p.id], diff = old === undefined ? 0 : r.share[p.id] - old;
  const open = ui.open === p.id;
  const note = diff ? `<span class="diff ${diff > 0 ? 'up' : 'down'}">${diff > 0 ? 'up' : 'down'} ${gbp(Math.abs(diff))}</span>` : `<span class="sub">${!p.nights ? 'not coming' : p.flat !== null ? 'flat amount' : p.tub ? '' : 'no hot tub'}</span>`;
  return `<li class="person ${p.nights ? '' : 'away'}">
    <div class="row">
      <button class="who" data-act="open" data-id="${p.id}" aria-expanded="${open}"><span class="name">${esc(p.name)}</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>${note}</button>
      <div class="nights" role="group" aria-label="${esc(p.name)}, ${n(p.nights, 'night')}">
        <button data-act="less" data-id="${p.id}" aria-label="${esc(p.name)}: one night fewer" aria-disabled="${p.nights === 0}">−</button>
        <span class="count" aria-hidden="true"><b>${p.nights}</b><span class="windows">${[1, 2, 3, 4].map(i => `<i class="${i <= p.nights ? 'lit' : ''}"></i>`).join('')}</span></span>
        <button data-act="more" data-id="${p.id}" aria-label="${esc(p.name)}: one more night" aria-disabled="${p.nights === MAX_NIGHTS}">+</button>
      </div>
      <div class="owes ${bal < 0 ? 'back' : ''}"><strong>${gbp(Math.abs(bal))}</strong><span>${esc(say)}</span></div>
    </div>
    ${open ? detailView(p, r, mine) : ''}
  </li>`;
}

function detailView(p, r, mine) {
  const line = (a, b, c = '') => `<div class="${c}"><dt>${a}</dt><dd>${b}</dd></div>`;
  const s = k => r.shares[k][p.id] || 0, bal = r.balance[p.id];
  let rows = '';
  if (p.nights) {
    rows += line(`Cabin, ${n(p.nights, 'night')} at ${gbp(r.cabinRate)}`, gbp(s('cabin')));
    rows += line('Cleaning', gbp(s('cleaning')));
    rows += line(`Food, ${n(p.nights, 'night')} at ${gbp(r.foodRate)}`, gbp(s('food')));
    rows += line('Hot tub', p.tub ? gbp(s('tub')) : 'not in');
    if (r.cover[p.id]) rows += line(r.gap > 0 ? 'Covering flat amounts' : 'Saved by flat amounts', gbp(r.cover[p.id]));
    if (p.flat !== null && !r.flatStuck) rows += line('Adjusted to flat amount', gbp(p.flat - r.natural[p.id]));
  }
  rows += line(`${esc(p.name)}’s share`, gbp(r.share[p.id]), 'sum');
  for (const k in r.paid[p.id]) rows += line(`Paid for ${LABEL[k].toLowerCase()}`, gbp(-r.paid[p.id][k]));
  state.payments.forEach((t, i) => {
    if (t.from === p.id || t.to === p.id) rows += line(`${t.from === p.id ? `Sent to ${esc(who(t.to))}` : `Received from ${esc(who(t.from))}`} <button class="link" data-act="unpay" data-i="${i}">Undo</button>`, gbp(t.from === p.id ? -t.amount : t.amount));
  });
  rows += line(bal < 0 ? 'To get back' : 'Left to pay', gbp(Math.abs(bal)), 'sum');

  const settle = mine.map(t => `<li><span>${t.from === p.id ? `Pay ${esc(who(t.to))}` : `From ${esc(who(t.from))}`} <b>${gbp(t.amount)}</b></span><button class="btn" data-act="pay" data-from="${t.from}" data-to="${t.to}" data-amount="${t.amount}" aria-label="Mark ${gbp(t.amount)} from ${esc(who(t.from))} to ${esc(who(t.to))} as paid">Mark paid</button></li>`).join('');

  let flatNote = 'Leave empty for the full share.';
  if (p.flat !== null && p.nights) {
    const d = r.natural[p.id] - p.flat;
    flatNote = r.flatStuck ? 'Everyone has a flat amount, so there’s nobody to take up the difference. Full shares are being used.'
      : d === 0 ? 'Exactly the full share.'
      : `${gbp(p.flat)} is ${gbp(Math.abs(d))} ${d > 0 ? 'less' : 'more'} than the ${gbp(r.natural[p.id])} full share. ${d > 0 ? 'Everyone else covers it' : 'It comes off everyone else'}, split by nights.`;
  }
  const holds = Object.keys(LABEL).filter(k => state.plan.costs[k].payer === p.id).map(k => LABEL[k].toLowerCase());
  const hasPay = state.payments.some(t => t.from === p.id || t.to === p.id);
  const last = state.plan.people.length === 1;
  const stuck = holds.length ? `Can’t be removed while down as paying for ${holds.join(', ')}. Set nights to 0 instead.` : hasPay ? 'Can’t be removed with payments recorded. Set nights to 0 instead.' : '';
  return `<div class="detail">
    <dl>${rows}</dl>
    ${settle ? `<ul class="settle">${settle}</ul>` : ''}
    <div class="fields">
      <label><span>Name</span><input type="text" maxlength="24" autocomplete="off" data-field="name:${p.id}" value="${esc(p.name)}"></label>
      <div><span>Flat amount instead</span>${money(`flat:${p.id}`, p.flat, `Flat amount for ${p.name}`, 'placeholder="none"')}</div>
      <p class="hint">${flatNote}</p>
    </div>
    ${stuck ? `<p class="hint">${stuck}</p>` : last ? '' : `<button class="btn quiet" data-act="remove" data-id="${p.id}">Remove ${esc(p.name)}</button>`}
  </div>`;
}

function costView(k, r) {
  const c = state.plan.costs[k];
  const how = {
    cabin: `By nights: ${gbp(r.cabinRate)} per person per night`,
    cleaning: r.coming ? `Same for everyone: ${gbp(r.totals.cleaning / r.coming)} each` : '',
    food: `${c.actual === null ? 'Estimate for the shop' : 'Split by nights'}: ${gbp(r.totals.food)}, ${gbp(r.foodRate)} a night each`,
    tub: r.tubCount ? `${gbp(r.totals.tub / r.tubCount)} each between ${r.tubCount}` : 'Nobody’s in for it yet',
  }[k];
  const amt = k === 'food'
    ? `<div class="pair"><div><span>Each, per night</span>${money('food.rate', c.rate, 'Food per person per night')}</div><div><span>Actual receipt</span>${money('food.actual', c.actual, 'Actual food receipt total', 'placeholder="after the shop"')}</div></div>`
    : '';
  return `<section class="cost">
    <div class="costtop"><h3>${LABEL[k]}</h3>${k === 'food' ? '' : `<div>${money(k + '.amount', c.amount, LABEL[k] + ' total')}</div>`}</div>
    ${amt}
    <p class="hint">${how}</p>
    ${k === 'tub' ? `<div class="chips" role="group" aria-label="Who’s in for the hot tub">${state.plan.people.filter(p => p.nights).map(p => `<button data-act="tub" data-id="${p.id}" aria-pressed="${p.tub}">${esc(p.name)}</button>`).join('')}</div>` : ''}
    <label class="payer"><span>Paid by</span><select data-field="payer:${k}" data-value="${c.payer}">${state.plan.people.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
  </section>`;
}

function message(r) {
  const lines = ['Cabin 12–16 Feb, who owes what', ''];
  for (const p of state.plan.people) {
    const ts = r.transfers.filter(t => t.from === p.id), b = r.balance[p.id];
    if (!p.nights && !b) continue;
    lines.push(`${p.name} (${n(p.nights, 'night')}): ` + (b > 0 ? ts.map(t => `${gbp(t.amount)} to ${who(t.to)}`).join(', ') : b < 0 ? `gets ${gbp(-b)} back` : 'all square'));
  }
  if (r.coming) {
    lines.push('', `Cabin ${gbp(r.cabinRate)} a night, cleaning ${gbp(r.totals.cleaning / r.coming)} each, food ${gbp(r.foodRate)} a night` + (r.tubCount ? `, hot tub ${gbp(r.totals.tub / r.tubCount)} each for the ${r.tubCount} using it.` : '.'));
  }
  return lines.join('\n');
}

function view() {
  const r = calculate(state.plan, state.payments), was = calculate(state.saved), ch = changes();
  const warn = r.unsplit.map(u => `${gbp(u.amount)} for the ${LABEL[u.cost].toLowerCase()} isn’t being split, because nobody’s down for it.`);
  const rate = Math.round(was.cabinRate) !== Math.round(r.cabinRate) ? `Cabin goes from ${gbp(was.cabinRate)} to ${gbp(r.cabinRate)} a night.` : '';
  const short = ch.length > 3 ? ch.slice(0, 2).join('; ') + `; and ${ch.length - 2} more` : ch.join('; ');
  return `
  <header><div class="wrap"><h1>Cabin, 12–16 Feb</h1>
    <p>${gbp(r.total)} all in. ${r.coming === 1 ? '1 person' : r.coming + ' people'}, ${n(r.nights, 'night')} between them, so the cabin is <b>${gbp(r.cabinRate)}</b> each per night.</p></div></header>
  <main class="wrap">
    <section aria-labelledby="h-people">
      <h2 id="h-people">Who owes what</h2>
      ${warn.map(w => `<p class="warn">${w}</p>`).join('')}
      <ul class="people">${state.plan.people.map(p => personView(p, r, was)).join('')}</ul>
      <p class="hint after">Tap a name for the breakdown and to mark things paid. At 0 nights someone pays nothing, cleaning included.</p>
      <form class="add" data-form="add">
        <label class="grow"><span>Someone else coming?</span><input type="text" name="name" id="newname" maxlength="24" autocomplete="off" placeholder="Name"></label>
        <button class="btn">Add</button>
        ${ui.addError ? `<p class="error" role="alert">${esc(ui.addError)}</p>` : ''}
      </form>
    </section>
    <section aria-labelledby="h-costs">
      <h2 id="h-costs">Costs</h2>
      <div class="costs">${Object.keys(LABEL).map(k => costView(k, r)).join('')}</div>
      <p class="hint after">Odd pennies land on whoever paid the bill.</p>
    </section>
    <section aria-labelledby="h-msg">
      <h2 id="h-msg">Message for the group</h2>
      <textarea id="msg" readonly rows="${message(r).split('\n').length + 2}" aria-label="Message for the group">${esc(message(r))}</textarea>
      <button class="btn main" data-act="copy">Copy message</button> <span role="status" class="hint">${ui.copied}</span>
    </section>
  </main>
  <aside class="bar ${ch.length ? 'show' : ''}" aria-label="Changes"><div class="wrap">
    <p aria-live="polite">${ch.length ? `<b>${esc(short)}.</b> ${rate}` : ''}</p>
    ${ch.length ? '<div class="barbtns"><button data-act="revert">Put back</button><button class="keep" data-act="keep">Keep changes</button></div>' : ''}
  </div></aside>`;
}

/* ---------- update the page in place, so focus and the phone keyboard survive ---------- */
function morph(from, to) {
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName) { from.replaceWith(to); return; }
  if (from.nodeType === 3) { if (from.data !== to.data) from.data = to.data; return; }
  if (from.nodeType !== 1) return;
  for (const a of [...from.attributes]) if (!to.hasAttribute(a.name)) from.removeAttribute(a.name);
  for (const a of [...to.attributes]) if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value);
  const kids = [...to.childNodes], had = [...from.childNodes];
  kids.forEach((k, i) => had[i] ? morph(had[i], k) : from.append(k));
  had.slice(kids.length).forEach(k => k.remove());
}
function render() {
  const next = document.createElement('div');
  next.id = 'app';
  next.innerHTML = view();
  morph(app, next);
  for (const el of app.querySelectorAll('input[data-field]')) if (el !== document.activeElement && el.value !== el.getAttribute('value')) el.value = el.getAttribute('value');
  for (const el of app.querySelectorAll('select')) el.value = el.dataset.value;
  document.body.classList.toggle('changed', !!app.querySelector('.bar.show'));
}
function commit() {
  ui.copied = '';
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  render();
}

/* ---------- actions ---------- */
const act = {
  open: d => { ui.open = ui.open === d.id ? null : d.id; ui.bad = null; },
  less: d => { const p = find(d.id); p.nights = Math.max(0, p.nights - 1); },
  more: d => { const p = find(d.id); p.nights = Math.min(MAX_NIGHTS, p.nights + 1); },
  tub: d => { const p = find(d.id); p.tub = !p.tub; },
  pay: d => { state.payments.push({ from: d.from, to: d.to, amount: +d.amount }); },
  unpay: d => { state.payments.splice(+d.i, 1); },
  remove: d => { state.plan.people = state.plan.people.filter(p => p.id !== d.id); ui.open = null; },
  keep: () => { state.saved = copy(state.plan); },
  revert: () => {
    // Someone added since, who already has money recorded, has to stay on the list.
    const extra = state.plan.people.filter(p => !state.saved.people.some(s => s.id === p.id) && state.payments.some(t => t.from === p.id || t.to === p.id));
    state.plan = copy(state.saved);
    state.plan.people.push(...extra.map(p => ({ ...p, nights: 0 })));
    if (!find(ui.open)) ui.open = null;
  },
};
const find = id => state.plan.people.find(p => p.id === id);

app.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.getAttribute('aria-disabled') === 'true') return;
  if (b.dataset.act === 'copy') {
    const box = document.getElementById('msg');
    let ok = false;
    try { await navigator.clipboard.writeText(box.value); ok = true; }
    catch (err) { box.select(); try { ok = document.execCommand('copy'); } catch (e2) {} }
    ui.copied = ok ? 'Copied' : 'Couldn’t copy. Press and hold the text instead.';
    render();
    return;
  }
  act[b.dataset.act]({ ...b.dataset });
  commit();
});

app.addEventListener('input', e => {
  const f = e.target.dataset.field;
  if (!f) return;
  const v = e.target.value, [kind, id] = f.split(':');
  if (kind === 'payer') { state.plan.costs[id].payer = v; return commit(); }
  if (kind === 'name') { if (v.trim()) find(id).name = v.trim(); return commit(); }
  const optional = kind === 'flat' || f === 'food.actual';
  const p = v.trim() === '' ? (optional ? null : 0) : toPence(v);
  if (Number.isNaN(p)) { ui.bad = f; return render(); }
  ui.bad = null;
  if (kind === 'flat') find(id).flat = p;
  else { const [k, prop] = f.split('.'); state.plan.costs[k][prop] = p; }
  commit();
});
// Leaving a box tidies it back to the amount actually in use.
app.addEventListener('focusout', e => {
  const el = e.target;
  if (!el.dataset.field || el.tagName !== 'INPUT') return;
  el.value = el.getAttribute('value');
  if (ui.bad === el.dataset.field) setTimeout(() => { ui.bad = null; render(); }, 300);
});
app.addEventListener('submit', e => {
  e.preventDefault();
  const box = document.getElementById('newname'), name = box.value.trim();
  if (!name) ui.addError = 'Type a name first.';
  else if (state.plan.people.some(p => p.name.toLowerCase() === name.toLowerCase())) ui.addError = `There’s already a ${name}. Add an initial to tell them apart.`;
  else {
    state.plan.people.push({ id: 'p' + Date.now().toString(36), name, nights: MAX_NIGHTS, tub: false, flat: null });
    ui.addError = ''; box.value = '';
  }
  commit();
});
render();
