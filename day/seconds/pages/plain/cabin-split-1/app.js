'use strict';
// All money is held in whole pence.
const ME = 'jess', MAX = 4, KEY = 'cabin-feb-split';
const START = {
  people: [['jess','Jess',4,1],['tom','Tom',4,1],['priya','Priya',2,0],['sam','Sam',3,0],['ali','Ali',4,1],['beth','Beth',2,1],['marcus','Marcus',1,1]]
    .map(([id,name,nights,tub]) => ({id,name,nights,tub:!!tub,sent:0})),
  bills: {cabin:112000, cleaning:8400, foodRate:900, foodTotal:18000, tub:15000},
  foodMode: 'rate',
  payer: {cabin:ME, cleaning:ME, food:ME, tub:'ali'},
  base: null, everSent: false
};
const $ = id => document.getElementById(id);
const clone = o => JSON.parse(JSON.stringify(o));
const LABEL = {cabin:'Cabin', cleaning:'Cleaning', food:'Food', tub:'Hot tub'};
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const money = (p, pence) => (p < 0 ? '−' : '') + '£' + (Math.abs(p) / 100).toLocaleString('en-GB',
  pence || Math.round(p) % 100 ? {minimumFractionDigits:2, maximumFractionDigits:2} : {maximumFractionDigits:0});
const plainMoney = p => p % 100 ? (p / 100).toFixed(2) : String(p / 100);
const nameOf = p => p.name.trim() || 'Someone';

function work(s) {
  const nights = s.people.reduce((a, p) => a + p.nights, 0);
  const here = s.people.filter(p => p.nights > 0).length;
  const tubbers = s.people.filter(p => p.nights > 0 && p.tub).length;
  const total = {cabin:s.bills.cabin, cleaning:s.bills.cleaning,
    food: s.foodMode === 'rate' ? s.bills.foodRate * nights : s.bills.foodTotal, tub:s.bills.tub};
  const div = {cabin:nights, cleaning:here, food:nights, tub:tubbers};
  const unit = {}, left = {};
  for (const k in total) { unit[k] = div[k] ? total[k] / div[k] : 0; left[k] = div[k] ? total[k] : 0; }
  const r = {nights, here, tubbers, total, unit, div, by:{}, allIn:Object.values(left).reduce((a,b)=>a+b,0)};
  for (const p of s.people) {
    const on = p.nights > 0 ? 1 : 0;
    const weight = {cabin:p.nights, cleaning:on, food:p.nights, tub:on && p.tub ? 1 : 0};
    const parts = {}; let share = 0, upfront = 0; const paidFor = [];
    for (const k in total) {
      parts[k] = Math.round(unit[k] * weight[k]); share += parts[k]; left[k] -= parts[k];
      if (s.payer[k] === p.id && div[k]) { upfront += total[k]; paidFor.push(k); }
    }
    r.by[p.id] = {parts, share, upfront, paidFor, odd:0};
  }
  const me = r.by[ME];
  me.odd = Object.values(left).reduce((a, b) => a + b, 0);
  me.share += me.odd;
  for (const p of s.people) { const b = r.by[p.id]; b.due = b.share - b.upfront; b.remain = b.due - p.sent; }
  return r;
}
const snapshotBase = s => ({people:s.people.map(p => ({id:p.id, name:nameOf(p), nights:p.nights, tub:p.tub})),
  due:Object.fromEntries(Object.entries(work(s).by).map(([id, b]) => [id, id === ME ? b.share : b.due])), cabin:work(s).unit.cabin});

function fresh() { const s = clone(START); s.base = snapshotBase(s); return s; }
let state = fresh(), history = [], refs = {}, open = null;
try { const v = JSON.parse(localStorage.getItem(KEY)); if (v && v.people && v.base) { work(v); state = v; } } catch (e) {}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { $('saved').textContent = 'This browser won’t save your changes, so they’ll go when you close the page.'; }
}
const remember = () => history.push(clone(state));
function act(fn, rebuild) { remember(); fn(); if (rebuild) build(); update(); save(); }

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const k in attrs) k in n && k !== 'list' ? n[k] = attrs[k] : n.setAttribute(k, attrs[k]);
  n.append(...kids); return n;
}
// Money field: applies as you type, one undo step per visit, tidies itself on leaving.
function moneyInput(label, get, set) {
  let fresh = true;
  const i = el('input', {type:'text', inputMode:'decimal', autocomplete:'off', 'aria-label':label});
  i.sync = () => { if (document.activeElement !== i) i.value = plainMoney(get()); };
  i.onfocus = () => { fresh = true; i.select(); };
  i.oninput = () => {
    const t = i.value.replace(/[£,\s]/g, ''), ok = /^(\d{1,6}(\.\d{0,2})?|\.\d{1,2})$/.test(t);
    i.setAttribute('aria-invalid', !ok);
    if (!ok) return;
    if (fresh) { remember(); fresh = false; }
    set(Math.round(parseFloat(t) * 100)); update(); save();
  };
  i.onblur = () => { i.setAttribute('aria-invalid', false); i.sync(); };
  return i;
}
const boxed = i => el('span', {className:'money'}, i);

function build() {
  refs = {p:{}, b:{}};
  $('people').replaceChildren(...state.people.map(({id}) => {
    const get = () => state.people.find(p => p.id === id), r = refs.p[id] = {};
    const step = d => { const n = get().nights + d; if (n >= 0 && n <= MAX) act(() => get().nights = n); };
    r.b = el('b'); r.sub = el('small');
    r.name = el('button', {type:'button', className:'name', 'aria-controls':'d-' + id}, r.b, r.sub);
    r.name.onclick = () => { open = open === id ? null : id; update(); if (open) r.li.scrollIntoView({block:'nearest'}); };
    r.minus = el('button', {type:'button', onclick:() => step(-1)}, '−');
    r.plus = el('button', {type:'button', onclick:() => step(1)}, '+');
    r.n = el('span'); r.amt = el('span'); r.was = el('small');
    r.lines = el('div'); r.rest = el('div');
    r.tub = el('input', {type:'checkbox', onchange:e => act(() => get().tub = e.target.checked)});
    r.tubAmt = el('span');
    r.tubRow = el('label', {className:'line tub'}, el('span', {}, r.tub, 'Hot tub'), r.tubAmt);
    r.detail = el('div', {className:'detail', id:'d-' + id}, r.lines, r.tubRow, r.rest);
    if (id !== ME) {
      r.sent = moneyInput('Money sent to you so far', () => get().sent, v => get().sent = v);
      r.all = el('button', {type:'button', className:'plain', onclick:() => act(() => get().sent = Math.max(0, work(state).by[id].due))}, 'All of it');
      r.nameIn = el('input', {type:'text', className:'txt', maxLength:24, value:get().name, autocomplete:'off'});
      let first = true;
      r.nameIn.onfocus = () => first = true;
      r.nameIn.oninput = () => { if (first) { remember(); first = false; } get().name = r.nameIn.value; update(); save(); };
      r.remove = el('button', {type:'button', className:'plain', onclick:() => { open = null;
        act(() => state.people = state.people.filter(p => p.id !== id), true); $('add').focus({preventScroll:true}); }}, 'Remove from the list');
      r.keep = el('small', {}, 'To take them out, set their nights to 0. They’ve paid for something, so they need to stay on the list.');
      r.detail.append(el('div', {className:'field'}, el('span', {}, 'Sent you so far'), el('span', {}, r.all, boxed(r.sent))),
        el('label', {className:'field'}, el('span', {}, 'Name'), el('span', {}, r.nameIn)), r.remove, r.keep);
    }
    return r.li = el('li', {}, el('div', {className:'row'}, r.name,
      el('div', {className:'step'}, r.minus, r.n, r.plus), el('div', {className:'amt'}, r.amt, r.was)), r.detail);
  }));

  $('bills').replaceChildren(...Object.keys(LABEL).map(k => {
    const b = refs.b[k] = {}, key = () => k === 'food' ? (state.foodMode === 'rate' ? 'foodRate' : 'foodTotal') : k;
    b.in = moneyInput(LABEL[k] + ' cost', () => state.bills[key()], v => state.bills[key()] = v);
    b.payer = el('select', {onchange:e => act(() => state.payer[k] = e.target.value)});
    b.note = el('p');
    const ctl = el('div', {className:'ctl'}, boxed(b.in));
    if (k === 'food') {
      b.mode = el('select', {'aria-label':'How food is worked out', onchange:e => act(() => {
        if (e.target.value === 'total') state.bills.foodTotal = work(state).total.food;
        state.foodMode = e.target.value; })},
        el('option', {value:'rate'}, 'a night each'), el('option', {value:'total'}, 'total (receipt)'));
      ctl.append(b.mode);
    }
    ctl.append(el('label', {}, 'paid by', b.payer));
    return el('div', {className:'bill'}, el('h3', {}, LABEL[k]), ctl, b.note);
  }));
}

const line = (a, b, c = '') => el('div', {className:'line ' + c}, el('span', {}, a), el('span', {}, b));

function update() {
  const w = work(state), base = state.base;
  const pence = state.people.some(p => (p.id === ME ? w.by[p.id].share : w.by[p.id].remain) % 100);
  for (const p of state.people) {
    const r = refs.p[p.id], b = w.by[p.id], me = p.id === ME, nm = nameOf(p), out = !p.nights;
    r.b.textContent = me ? `${nm} (you)` : nm;
    r.sub.textContent = [out ? 'not coming' : !p.tub && 'no hot tub',
      !me && b.paidFor.length && 'paid ' + b.paidFor.map(k => LABEL[k].toLowerCase()).join(', ')].filter(Boolean).join(', ');
    r.n.textContent = p.nights;
    r.minus.setAttribute('aria-disabled', out); r.plus.setAttribute('aria-disabled', p.nights === MAX);
    r.minus.setAttribute('aria-label', `One night fewer for ${nm}, now ${p.nights}`);
    r.plus.setAttribute('aria-label', `One night more for ${nm}, now ${p.nights}`);
    const settled = !me && p.sent > 0 && b.remain === 0;
    r.li.className = (out ? 'off ' : '') + (settled ? 'settled' : '');
    r.amt.textContent = settled ? 'Paid' : money(me ? b.share : Math.abs(b.remain), pence);
    const now = me ? b.share : b.due, before = base.due[p.id];
    r.was.textContent = me ? 'your share' : b.remain < 0 ? 'you owe them' : p.sent ? `sent ${money(p.sent)}`
      : before !== undefined && before !== now ? `was ${money(Math.abs(before), pence)}` : '';
    const isOpen = open === p.id;
    r.name.setAttribute('aria-expanded', isOpen); r.detail.hidden = !isOpen;
    r.lines.replaceChildren(
      line(`Cabin, ${pl(p.nights, 'night')} at ${money(w.unit.cabin)}`, money(b.parts.cabin)),
      line('Cleaning', money(b.parts.cleaning)),
      line(`Food, ${pl(p.nights, 'night')} at ${money(w.unit.food)}`, money(b.parts.food)));
    r.tub.checked = p.tub; r.tub.disabled = out; r.tubAmt.textContent = money(b.parts.tub);
    const rest = [];
    if (b.odd) rest.push(line('Odd pennies', money(b.odd)));
    rest.push(line(me ? 'Your share' : 'Share', money(b.share), 'sum'));
    for (const k of b.paidFor) rest.push(line(`${LABEL[k]}, already paid`, '−' + money(w.total[k])));
    if (me) rest.push(line('You’re owed in total', money(-b.due), 'sum'));
    else if (b.paidFor.length) rest.push(line(b.due < 0 ? 'You owe them' : 'Owes you', money(Math.abs(b.due)), 'sum'));
    r.rest.replaceChildren(...rest);
    if (!me) {
      r.sent.sync(); r.all.hidden = b.due <= 0 || b.remain === 0;
      r.sent.setAttribute('aria-label', `Money ${nm} has sent you so far`);
      if (document.activeElement !== r.nameIn) r.nameIn.value = p.name;
      const tied = p.sent > 0 || Object.values(state.payer).includes(p.id);
      r.remove.hidden = tied; r.keep.hidden = !tied;
    }
  }
  for (const k in LABEL) {
    const b = refs.b[k]; b.in.sync();
    b.payer.replaceChildren(...state.people.map(p => el('option', {value:p.id}, p.id === ME ? 'you' : nameOf(p))));
    b.payer.value = state.payer[k]; b.payer.setAttribute('aria-label', `${LABEL[k]} paid by`);
  }
  const u = w.unit, B = refs.b;
  B.food.mode.value = state.foodMode;
  B.cabin.note.textContent = w.nights ? `${money(u.cabin)} a night each (${w.nights} nights between everyone)` : 'Nobody’s down for any nights.';
  B.cleaning.note.textContent = `${money(u.cleaning)} each, between ${w.here}`;
  B.food.note.textContent = state.foodMode === 'rate' ? `${money(w.total.food)} for the shop, at ${pl(w.nights, 'night')}` : `${money(u.food)} a night each`;
  B.tub.note.textContent = w.tubbers ? `${money(u.tub)} each, between ${w.tubbers}. Tap a name to change who’s in.` : `Nobody’s down for it, so ${money(w.total.tub)} isn’t being split.`;

  const others = state.people.filter(p => p.id !== ME);
  $('toCome').textContent = money(others.reduce((a, p) => a + Math.max(0, w.by[p.id].remain), 0));
  $('toComeLabel').textContent = others.some(p => p.sent) ? 'still to come to you' : 'to come to you';
  const owe = others.filter(p => w.by[p.id].remain < 0).map(p => `${nameOf(p)} ${money(-w.by[p.id].remain)}`);
  $('headNote').textContent = `${money(w.allIn)} all in, ${w.here} ${w.here === 1 ? 'person' : 'people'}.` + (owe.length ? ` You owe ${owe.join(' and ')}.` : '');

  // What's different from the last message sent (or the starting numbers)
  const ch = [];
  for (const p of state.people) {
    const o = base.people.find(x => x.id === p.id), nm = p.id === ME ? 'You' : nameOf(p);
    if (!o) ch.push(`${nm} added`);
    else { if (o.nights !== p.nights) ch.push(`${nm} ${o.nights} → ${pl(p.nights, 'night')}`);
      if (o.tub !== p.tub) ch.push(`${nm} ${p.tub ? 'in for' : 'out of'} hot tub`); }
  }
  for (const o of base.people) if (!state.people.some(p => p.id === o.id)) ch.push(`${o.name} removed`);
  const cab = Math.round(base.cabin) !== Math.round(u.cabin) ? `Cabin ${money(base.cabin)} → ${money(u.cabin)} a night each.` : '';
  $('change').hidden = !history.length && !ch.length && !cab;
  $('changeText').textContent = [ch.length > 3 ? `${ch.length} changes since ${state.everSent ? 'your last message' : 'the start'}.` : ch.length ? ch.join(', ') + '.' : '', cab].filter(Boolean).join(' ')
    || (history.length ? 'Change saved.' : '');
  $('undo').hidden = !history.length;
}

function message() {
  const w = work(state), out = ['Cabin 12–16 Feb: what everyone owes Jess', ''];
  for (const p of state.people) {
    if (p.id === ME) continue;
    const b = w.by[p.id], nm = nameOf(p), old = state.base.due[p.id];
    if (!p.nights && b.remain === 0) continue;
    const bits = [p.nights ? pl(p.nights, 'night') : 'not coming'];
    for (const k of b.paidFor) bits.push(`${money(w.total[k])} ${LABEL[k].toLowerCase()} taken off`);
    if (p.sent) bits.push(`${money(p.sent)} already sent`);
    else if (state.everSent && old !== undefined && old !== b.due) bits.push(old < 0 ? `was owed ${money(-old)}` : `was ${money(old)}`);
    out.push(b.remain === 0 ? `${nm}: all paid` : b.remain < 0 ? `${nm}: Jess owes ${nm} ${money(-b.remain)} (${bits.join(', ')})` : `${nm}: ${money(b.remain)} (${bits.join(', ')})`);
  }
  const u = w.unit;
  out.push('', `Cabin ${money(u.cabin)} a night, food ${money(u.food)} a night, cleaning ${money(u.cleaning)} each` + (w.tubbers ? `, hot tub ${money(u.tub)} each for those using it.` : '.'));
  return out.join('\n');
}
function markSent(text) {
  state.base = snapshotBase(state); state.everSent = true; history = []; update(); save();
  $('dlgNote').textContent = text + ' The page will now show what changes from here.';
}

$('add').onclick = () => {
  const id = 'p' + Date.now();
  open = id;
  act(() => state.people.push({id, name:'', nights:MAX, tub:true, sent:0}), true);
  refs.p[id].nameIn.focus();
};
$('undo').onclick = () => {
  if (!history.length) return;
  state = history.pop(); if (!state.people.some(p => p.id === open)) open = null;
  document.activeElement.blur(); build(); update(); save(); (history.length ? $('undo') : $('send')).focus({preventScroll:true});
};
$('reset').onclick = () => { open = null; act(() => state = fresh(), true); };
$('send').onclick = () => { $('msg').value = message(); $('dlgNote').textContent = 'You can edit this before sending.'; $('share').hidden = !navigator.share; $('dlg').showModal(); $('msg').scrollTop = 0; };
$('close').onclick = () => $('dlg').close();
$('copy').onclick = async () => {
  let ok = false;
  try { await navigator.clipboard.writeText($('msg').value); ok = true; }
  catch (e) { $('msg').focus(); $('msg').select(); try { ok = document.execCommand('copy'); } catch (x) {} }
  ok ? markSent('Copied, paste it into the chat.') : $('dlgNote').textContent = 'Couldn’t copy it automatically. Press and hold the text to copy it.';
};
$('share').onclick = async () => {
  try { await navigator.share({text:$('msg').value}); markSent('Shared.'); }
  catch (e) { if (e.name !== 'AbortError') $('dlgNote').textContent = 'Sharing didn’t work. Try Copy instead.'; }
};
build(); update();
