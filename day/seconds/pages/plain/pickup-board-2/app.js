// ---------- The orders. `owes` is null when already paid. ----------
const ORDERS = [
  { id: 1, time: '08.00', name: 'Okafor', items: ['2 sourdough', '6 croissants'] },
  { id: 2, time: '08.15', name: 'Lindqvist', items: ['Birthday cake “Happy 40th Mia”'], owes: 48 },
  { id: 3, time: '08.30', name: 'Shah', items: ['12 cinnamon buns'] },
  { id: 4, time: '08.30', name: 'Moreau', items: ['1 rye', '1 sourdough'] },
  { id: 5, time: '08.45', name: 'T. Okafor', items: ['24 croissants'], owes: 55.2 },
  { id: 6, time: '09.00', name: 'Brandt', items: ['3 baguettes'] },
  { id: 7, time: '09.15', name: 'Haddad', items: ['2 sourdough'], note: 'SLICED' },
  { id: 8, time: '09.30', name: 'Pereira', items: ['Gluten free loaf'], note: 'Keep away from the rest!!' },
  { id: 9, time: '09.30', name: 'Novak', items: ['8 pain au chocolat'], owes: 22.4 },
  { id: 10, time: '10.00', name: 'Lindqvist', items: ['1 sourdough'] },
  { id: 11, time: '10.30', name: 'Achebe', items: ['Wedding cake'], note: '2 people to carry' },
  { id: 12, time: '11.00', name: 'Doyle', items: ['4 baguettes', '2 rye'], owes: 19.6 },
];
// Made-up progress, so each design can be seen at different points in the morning.
const MOMENTS = {
  '07.45': { boxed: [], gone: [] },
  '08.35': { boxed: [2, 4, 6, 9], gone: [1, 3] },
  '10.15': { boxed: [10], gone: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
};

let S, history = [];
function load(time) {
  const m = MOMENTS[time];
  S = { time, sel: null, orders: ORDERS.map(o => {
    const gone = m.gone.includes(o.id);
    return { ...o, gone, boxed: gone || m.boxed.includes(o.id), paid: !o.owes || gone };
  }) };
  history = [];
}

// ---------- Helpers ----------
const $ = s => document.querySelector(s);
const mins = t => { const [h, m] = t.split('.'); return h * 60 + +m; };
const gbp = n => '£' + (Number.isInteger(n) ? n : n.toFixed(2));
const get = id => S.orders.find(o => o.id === +id);
const open = () => S.orders.filter(o => !o.gone);
const next = () => open()[0];
const soon = o => !o.boxed && mins(o.time) - mins(S.time) <= 15;
const surname = o => o.name.split(' ').pop();
const twin = o => open().find(x => x !== o && surname(x) === surname(o));
const twinNote = o => { const t = twin(o); return t ? `<span class="twin">Another ${surname(o)} at ${t.time}</span>` : ''; };
const note = o => o.note ? `<strong class="note">${o.note}</strong>` : '';
const tick = '<svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13l5.5 5.5L20 6.5"/></svg>';

function header() {
  const o = open(), owed = o.reduce((n, x) => n + (x.paid ? 0 : x.owes), 0);
  const gone = 12 - o.length, last = history.at(-1);
  return `<header class="top"><b class="clock">${S.time}</b>
    <span><b>${o.length}</b> to go</span><span><b>${o.filter(x => !x.boxed).length}</b> to box</span><span><b>${gbp(owed)}</b> owed</span>
    <div class="right">${last ? `<button data-act="undo" data-key="undo">Undo: ${last.label}</button>` : ''}
    <button data-act="showgone" data-key="gone" ${gone ? '' : 'disabled'}>Collected ${gone}</button></div></header>`;
}
const allDone = '<p class="alldone">Every order has been collected.</p>';

// ---------- 1. The list ----------
function list() {
  const n = next();
  return `<div class="d list">${header()}<ol>${S.orders.map(o => o.gone
    ? `<li class="gone"><span class="time">${o.time}</span><span class="who">${o.name}</span><span class="what">${o.items.join(', ')}</span><span class="col">${tick} Collected</span></li>`
    : `<li class="${o === n ? 'next' : ''}"><span class="time">${o.time}${o === n ? '<em>Next</em>' : ''}</span>
      <span class="who">${o.name}${twinNote(o)}</span><span class="what">${o.items.join(', ')} ${note(o)}</span>
      <button class="box ${o.boxed ? 'on' : soon(o) ? 'now' : ''}" data-act="box" data-id="${o.id}" data-key="box${o.id}" aria-label="${o.name} ${o.time}: ${o.boxed ? 'boxed, tap to unbox' : 'not boxed, tap when boxed'}">${o.boxed ? tick + 'Boxed' : soon(o) ? 'Box now' : 'Not boxed'}</button>
      ${o.paid ? '<span class="paid">Paid</span>' : `<button class="owes" data-act="pay" data-id="${o.id}" data-key="pay${o.id}">Owes ${gbp(o.owes)}</button>`}
      <button class="give" data-act="give" data-id="${o.id}" data-key="give${o.id}" aria-label="Hand over ${o.name} ${o.time}">Hand over</button></li>`).join('')}</ol></div>`;
}

// ---------- 2. One at a time ----------
function single() {
  const n = next();
  if (!n) return `<div class="d single">${header()}${allDone}</div>`;
  const o = S.sel && !get(S.sel).gone ? get(S.sel) : n;
  const step = !o.boxed ? 'box' : !o.paid ? 'pay' : 'give';
  const btn = (act, done, doneText, text) => done && act !== 'box' ? `<span class="step done">${tick}${doneText}</span>`
    : `<button class="step ${done ? 'done' : ''} ${step === act ? 'cur' : ''}" data-act="${act}" data-id="${o.id}" data-key="step-${act}">${done ? tick + doneText : text}</button>`;
  return `<div class="d single">${header()}<div class="split">
    <section class="big ${step}">
      <div class="bigtop"><b>${o.time}</b><span>${o === n ? 'Next' : 'Not next yet'}</span>${o !== n ? `<button data-act="sel" data-id="" data-key="backnext">Back to ${n.time} ${n.name}</button>` : ''}</div>
      <h2>${o.name}</h2>${twinNote(o)}
      <ul>${o.items.map(i => `<li>${i}</li>`).join('')}</ul>${note(o)}
      <div class="steps">${btn('box', o.boxed, 'Boxed', 'Box it')}${btn('pay', o.paid, 'Paid', 'Take ' + gbp(o.owes || 0))}${btn('give', false, '', 'Hand over')}</div>
    </section>
    <section class="rest"><h3>${o === n ? 'After that' : 'Everyone else'}</h3><div class="queue">${open().filter(x => x !== o).map(x => `
      <button data-act="sel" data-id="${x.id}" data-key="sel${x.id}"><b>${x.time}</b><span class="qw"><strong>${x.name}</strong><small>${x.items.join(', ')}${x.note ? ', <u>' + x.note + '</u>' : ''}</small></span>
      <span class="qs">${x.paid ? '' : `<i class="owe">${gbp(x.owes)}</i>`}<i class="${x.boxed ? 'in' : soon(x) ? 'now' : 'out'}">${x.boxed ? tick + 'Boxed' : soon(x) ? 'Box now' : 'Not boxed'}</i></span></button>`).join('')}</div></section>
  </div></div>`;
}

// ---------- 3. Two shelves ----------
function shelves() {
  const n = next(), a = open().filter(o => !o.boxed), b = open().filter(o => o.boxed);
  // Four ticket columns in total; a busy side borrows one from the other so nothing scrolls off.
  const ca = a.length > 8 ? 3 : b.length > 8 ? 1 : 2;
  const card = (o, act, verb) => `<button class="ticket ${o === n ? 'next' : ''}" data-act="${act}" data-id="${o.id}" data-key="t${o.id}" aria-label="${o.name} ${o.time}, ${o.items.join(', ')}${o.note ? ', ' + o.note : ''}, ${o.paid ? 'paid' : 'owes ' + gbp(o.owes)}. Tap ${verb}">
    <span class="trow"><b>${o.time}</b>${o === n ? '<em>Next</em>' : soon(o) ? '<em class="now">Box now</em>' : ''}${o.paid ? '<i class="ok">Paid</i>' : `<i class="owe">Owes ${gbp(o.owes)}</i>`}</span>
    <strong>${o.name}</strong><span class="tw">${o.items.join(', ')}</span>${note(o)}${twinNote(o)}</button>`;
  const lane = (cls, cols, title, how, list, act, verb, empty) => `<section class="lane ${cls}" style="--c:${cols}"><h2>${title} <b>${list.length}</b></h2><p>${how}</p>
    <div class="tickets">${list.map(o => card(o, act, verb)).join('') || `<span class="none">${empty}</span>`}</div></section>`;
  return `<div class="d shelves">${header()}<div class="lanes" style="grid-template-columns:${ca}fr ${4 - ca}fr">
    ${lane('todo', ca, 'To box', 'Tap when it’s in the box', a, 'box', 'when boxed', 'Everything is boxed.')}
    ${lane('ready', 4 - ca, 'Boxed', 'Tap when they collect it', b, 'give', 'to hand over', open().length ? 'Nothing boxed yet.' : 'Every order has been collected.')}</div></div>`;
}
const DESIGNS = { 1: list, 2: single, 3: shelves };

// ---------- Actions ----------
function change(label, fn) {
  history.push({ label, orders: S.orders.map(o => ({ ...o })), sel: S.sel });
  fn(); draw(); $('#say').textContent = label;
}
function handOver(o) {
  change(`${o.name} collected`, () => { o.gone = o.boxed = o.paid = true; S.sel = null; });
}
const ACT = {
  box: o => change(`${o.name} ${o.boxed ? 'unboxed' : 'boxed'}`, () => { o.boxed = !o.boxed; }),
  pay: o => ask(`${o.name} owes ${gbp(o.owes)}`, 'They’ve paid', () => change(`${o.name} paid`, () => { o.paid = true; })),
  give: o => o.paid ? handOver(o) : ask(`${o.name} still owes ${gbp(o.owes)}`, 'Paid, hand it over', () => handOver(o)),
  sel: (o, id) => { S.sel = +id || null; draw(); },
  undo: () => { const h = history.pop(); S.orders = h.orders; S.sel = h.sel; draw(); $('#say').textContent = 'Undone'; },
  showgone: () => {
    const d = $('#ask');
    d.innerHTML = `<h2>Collected</h2><ul>${S.orders.filter(o => o.gone).map(o => `<li><b>${o.time}</b><span>${o.name}</span><button data-back="${o.id}">Put back</button></li>`).join('')}</ul><div class="acts"><button value="no">Close</button></div>`;
    d.showModal();
    d.onclick = e => {
      const b = e.target.closest('button'); if (!b && e.target !== d) return;
      d.close();
      if (b?.dataset.back) { const o = get(b.dataset.back); change(`${o.name} put back`, () => { o.gone = false; }); }
    };
  },
};
function ask(title, yes, fn) {
  const d = $('#ask');
  d.innerHTML = `<h2>${title}</h2><div class="acts"><button class="yes">${yes}</button><button>Not yet</button></div>`;
  d.showModal();
  d.onclick = e => { const b = e.target.closest('button'); if (!b && e.target !== d) return; d.close(); if (b?.classList.contains('yes')) fn(); };
}

// ---------- Showing it ----------
const stage = $('#stage');
let view = 0;
function draw() {
  if (!view) return;
  const key = document.activeElement?.dataset?.key;
  stage.innerHTML = DESIGNS[view]();
  if (key) stage.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  document.querySelectorAll('.times button').forEach(b => b.setAttribute('aria-pressed', b.dataset.time === S.time));
}
stage.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (b) ACT[b.dataset.act](get(b.dataset.id), b.dataset.id);
});
$('.times').addEventListener('click', e => { const t = e.target.dataset.time; if (t) { load(t); draw(); } });

// On an iPad the design fills the space. Anywhere else it is an iPad-sized picture, shrunk to fit.
function fit() {
  document.querySelectorAll('.shot > div').forEach(d => {
    const k = d.parentElement.clientWidth / 1180; if (k) d.style.transform = `scale(${k})`;
  });
  if (!view) return;
  const room = $('#room'), W = room.clientWidth, H = room.clientHeight;
  const real = W >= 1000 && W <= 1400 && H >= 600;
  const w = real ? W : 1180, h = real ? H : 820;
  const k = real ? 1 : Math.min((W - 44) / w, (H - 44) / h, 1.25);
  stage.style.cssText = `width:${w}px;height:${h}px;transform:translate(${(W - w * k) / 2}px,${real ? 0 : Math.max(22, (H - h * k) / 2)}px) scale(${k})`;
  stage.classList.toggle('framed', !real);
}
let wasAt = 0;
function route() {
  const v = +location.hash.slice(1), before = view;
  if ($('#ask').open) $('#ask').close();
  if (!before) wasAt = scrollY;
  view = DESIGNS[v] ? v : 0;
  $('#overview').hidden = !!view; $('#full').hidden = !view;
  document.querySelectorAll('.tabs a').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  draw(); fit(); scrollTo(0, view ? 0 : wasAt);
}
load('08.35');
document.querySelectorAll('[data-shot]').forEach(s => { s.innerHTML = `<div inert>${DESIGNS[s.dataset.shot]()}</div>`; });
addEventListener('hashchange', route); addEventListener('resize', fit);
route();
