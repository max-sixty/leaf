'use strict';
/* ---------- The real orders ---------- */
const ORDERS = [
  { t: '08.00', name: 'Okafor', items: [[2, 'sourdough'], [6, 'croissants']] },
  { t: '08.15', name: 'Lindqvist', items: [[0, 'birthday cake']], msg: '“Happy 40th Mia”', owes: 48 },
  { t: '08.30', name: 'Shah', items: [[12, 'cinnamon buns']] },
  { t: '08.30', name: 'Moreau', items: [[1, 'rye'], [1, 'sourdough']] },
  { t: '08.45', name: 'T. Okafor', items: [[24, 'croissants']], owes: 55.2 },
  { t: '09.00', name: 'Brandt', items: [[3, 'baguettes']] },
  { t: '09.15', name: 'Haddad', items: [[2, 'sourdough']], note: 'SLICED' },
  { t: '09.30', name: 'Pereira', items: [[0, 'gluten free loaf']], note: 'Keep away from the rest!!' },
  { t: '09.30', name: 'Novak', items: [[8, 'pain au chocolat']], owes: 22.4 },
  { t: '10.00', name: 'Lindqvist', items: [[1, 'sourdough']] },
  { t: '10.30', name: 'Achebe', items: [[0, 'wedding cake']], note: '2 people to carry' },
  { t: '11.00', name: 'Doyle', items: [[4, 'baguettes'], [2, 'rye']], owes: 19.6 },
].map((o, id) => ({ ...o, id }));

/* Made-up progress for each pretend moment (order ids) */
const MOMENTS = [
  { now: '07.50', boxed: [], gone: [] },
  { now: '08.35', boxed: [1, 4, 5], gone: [0, 2] },
  { now: '10.05', boxed: [8, 9], gone: [0, 1, 2, 3, 4, 5, 6] },
];

/* ---------- Shared state ---------- */
let now, st, last = null, picked = null, ask = null, drawer = null;
function setMoment(i) {
  const m = MOMENTS[i];
  now = m.now;
  st = ORDERS.map(o => {
    const gone = m.gone.includes(o.id);
    return { gone, boxed: gone || m.boxed.includes(o.id), paid: !o.owes || gone };
  });
  last = picked = ask = drawer = null;
}
const mins = t => { const [h, m] = t.split('.'); return h * 60 + +m; };
const gbp = n => '£' + n.toFixed(2);
const owes = o => !st[o.id].paid;
const late = o => (!st[o.id].boxed ? Math.max(0, mins(now) - mins(o.t)) : 0);
const open = () => ORDERS.filter(o => !st[o.id].gone);
const next = () => open()[0];
const itemText = o => o.items.map(([q, n]) => (q ? q + '\u00a0' : '') + n).join(', ') + (o.msg ? ' ' + o.msg : '');
/* Same surname on another order that is still here: easy to hand over the wrong one */
const surname = o => o.name.split(' ').pop();
const twin = o => open().find(x => x !== o && surname(x) === surname(o));

function change(id, patch, said) {
  last = { st: st.map(s => ({ ...s })), picked, said };
  Object.assign(st[id], patch);
  ask = null;
}
const ACT = {
  box(o) { const b = !st[o.id].boxed; change(o.id, { boxed: b }, `${o.name} ${b ? 'boxed' : 'not boxed'}`); },
  pay(o) { const p = !st[o.id].paid; change(o.id, { paid: p }, `${o.name} ${p ? 'paid ' + gbp(o.owes) : 'still owes'}`); },
  /* Collected: stop and ask if money is still owed */
  give(o, scr) {
    if (st[o.id].gone) return ACT.back(o);
    if (owes(o)) { ask = { id: o.id, scr }; return; }
    change(o.id, { gone: true, boxed: true }, `${o.name} collected`);
    picked = null;
  },
  paygive(o) { change(o.id, { paid: true, gone: true, boxed: true }, `${o.name} paid and collected`); picked = null; },
  back(o) { change(o.id, { gone: false }, `${o.name} put back`); if (!goneCount()) drawer = null; },
  look(o, scr) { ask = { id: o.id, scr }; },
  pick(o) { picked = o.id; },
  unpick() { picked = null; },
  close() { ask = drawer = null; },
  drawer(_, scr) { drawer = scr; },
  undo() { if (last) { st = last.st; picked = last.picked; last = null; ask = null; } },
};

/* ---------- Bits used by every screen ---------- */
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const btn = (act, id, cls, html, extra = '') =>
  `<button type="button" class="${cls}" data-act="${act}" data-id="${id ?? ''}" ${extra}>${html}</button>`;
const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg>';
const undoSlot = () => `<div class="undo">${last ? `<span>${esc(last.said)}</span>${btn('undo', '', 'undo-b', 'Undo')}` : ''}</div>`;
const goneCount = () => st.filter(s => s.gone).length;
const lateText = o => (late(o) ? `${late(o)} min late` : '');

function panel(scr) {
  if (ask && ask.scr === scr) {
    const o = ORDERS[ask.id], tw = twin(o), s = st[o.id];
    return `<div class="veil"><div class="panel" role="dialog" aria-modal="true" aria-label="${esc(o.name)} ${o.t}">
      <p class="p-time">${o.t}</p><h3>${esc(o.name)}</h3>
      <p class="p-items">${esc(itemText(o))}</p>
      ${o.note ? `<p class="note">${esc(o.note)}</p>` : ''}
      ${tw ? `<p class="p-twin">Check the name. ${esc(tw.name)} at ${tw.t} is a different order: ${esc(itemText(tw))}.</p>` : ''}
      ${owes(o)
        ? btn('paygive', o.id, 'go owe', `Paid ${gbp(o.owes)}, hand it over`)
        : btn('give', o.id, 'go', 'Hand it over')}
      <div class="p-row">${scr === 'c' && s.boxed ? btn('box', o.id, 'quiet', 'Not boxed after all') : ''}${btn('close', '', 'quiet', 'Not yet')}</div>
    </div></div>`;
  }
  if (drawer === scr) {
    const g = ORDERS.filter(o => st[o.id].gone);
    return `<div class="veil"><div class="panel wide" role="dialog" aria-modal="true" aria-label="Collected orders">
      <h3>Collected</h3><ul class="gone-list">${g.map(o =>
        `<li><b>${o.t}</b><span><b>${esc(o.name)}</b> ${esc(itemText(o))}</span>${btn('back', o.id, 'quiet', 'Put back', `aria-label="Put ${esc(o.name)} ${o.t} back"`)}</li>`).join('') || '<li><span>Nobody yet.</span></li>'}</ul>
      ${btn('close', '', 'go', 'Close')}</div></div>`;
  }
  return '';
}

/* ---------- A. The sheet ---------- */
function screenA() {
  const nx = next();
  const box = (o, act, on, label) =>
    btn(act, o.id, 'cell' + (on ? ' on' : ''), `<i>${tick}</i>`, `aria-pressed="${on}" aria-label="${esc(o.name)} ${o.t}: ${label}"`);
  const left = open().filter(o => !st[o.id].boxed).length;
  const owing = open().filter(owes).length;
  return `<header><strong>${now}</strong>
      <span>${open().length ? `${left} to box, ${owing} still ${owing === 1 ? 'owes' : 'owe'}` : 'Everyone’s been'}</span>${undoSlot()}</header>
    <div class="cols" aria-hidden="true"><span>Time</span><span>Name</span><span>Order</span><span>Boxed</span><span>Money</span><span>Collected</span></div>
    <ol data-scroll="a">${ORDERS.map(o => {
      const s = st[o.id], tw = !s.gone && twin(o);
      return `<li class="${s.gone ? 'gone' : ''} ${o === nx ? 'next' : ''}">
        <span class="time">${o.t}${!s.gone && late(o) ? `<small>${lateText(o)}</small>` : ''}</span>
        <span class="name">${esc(o.name)}${tw ? `<small>${tw.name === o.name ? 'also' : 'other ' + surname(o)} ${tw.t}</small>` : ''}</span>
        <span class="order"><span>${esc(itemText(o))}</span>${o.note ? `<em class="note">${esc(o.note)}</em>` : ''}</span>
        ${box(o, 'box', s.boxed, 'boxed')}
        ${o.owes && !s.gone
          ? btn('pay', o.id, 'money' + (s.paid ? ' ok' : ''), s.paid ? 'Paid' : `Owes<b>${gbp(o.owes)}</b>`, `aria-label="${esc(o.name)} ${o.t}: ${s.paid ? 'paid' : 'owes ' + gbp(o.owes) + ', tap when paid'}"`)
          : '<span class="money-t">Paid</span>'}
        ${box(o, 'give', s.gone, 'collected')}
      </li>`;
    }).join('')}</ol>${panel('a')}`;
}

/* ---------- B. One at a time ---------- */
function screenB() {
  const nx = next();
  const o = picked != null && !st[picked].gone ? ORDERS[picked] : nx;
  const side = `<aside><div class="q-head"><strong>${now}</strong>${goneCount() ? btn('drawer', '', 'q-gone', `Collected ${goneCount()}`) : ''}</div>
    <ol data-scroll="b">${open().map(x => `<li>${btn('pick', x.id, 'q' + (x === o ? ' cur' : ''),
      `<span class="time">${x.t}</span><span class="who"><span class="wn"><b>${esc(x.name)}</b>${owes(x) ? `<em class="chip">${gbp(x.owes)}</em>` : ''}${x.note ? `<em class="n">${esc(x.note)}</em>` : ''}</span><span class="wi">${esc(itemText(x))}</span></span><i class="${st[x.id].boxed ? 'on' : ''}">${tick}</i>`,
      `aria-current="${x === o}" aria-label="${x.t} ${esc(x.name)}, ${esc(itemText(x))}${x.note ? ', ' + esc(x.note) : ''}, ${st[x.id].boxed ? 'boxed' : 'not boxed'}, ${owes(x) ? 'owes ' + gbp(x.owes) : 'paid'}"`)}</li>`).join('')}</ol>
    <p class="key"><i class="on">${tick}</i> boxed <span class="chip">£</span> still owes</p></aside>`;
  if (!o) return `<div class="big ready"><div class="b-top"><span></span>${undoSlot()}</div><h3>All collected</h3><div class="lines"><p>That’s every order for Saturday.</p></div></div>${side}${panel('b')}`;
  const s = st[o.id], tw = twin(o);
  const mode = !s.boxed ? 'tobox' : owes(o) ? 'owing' : 'ready';
  const main = { tobox: ['box', 'It’s boxed'], owing: ['pay', `They’ve paid ${gbp(o.owes || 0)}`], ready: ['give', 'Handed over'] }[mode];
  return `<div class="big ${mode}">
    <div class="b-top"><span class="when">${o.t}${late(o) ? ` <small>${lateText(o)}</small>` : ''}</span>${undoSlot()}</div>
    <h3>${esc(o.name)}</h3>
    <div class="lines ${o.items.length + !!o.note + !!o.msg > 2 ? 'many' : ''}">
      ${o.items.map(([q, n]) => `<p>${q ? `<b>${q}</b> ` : ''}${esc(n)}</p>`).join('')}
      ${o.msg ? `<p class="msg">${esc(o.msg)}</p>` : ''}
      ${o.note ? `<p class="shout">${esc(o.note)}</p>` : ''}
    </div>
    ${tw ? `<p class="twin">Check the name. ${esc(tw.name)} at ${tw.t} is a different order: ${esc(itemText(tw))}.</p>` : ''}
    <div class="facts">
      ${btn('box', o.id, 'fact' + (s.boxed ? ' on' : ''), `<i>${tick}</i>${s.boxed ? 'Boxed' : 'Not boxed'}`, `aria-pressed="${s.boxed}"`)}
      ${o.owes ? btn('pay', o.id, 'fact' + (s.paid ? ' on' : ''), `<i>${tick}</i>${s.paid ? 'Paid' : 'Owes ' + gbp(o.owes)}`, `aria-pressed="${s.paid}"`)
        : `<span class="fact on flat"><i>${tick}</i>Paid</span>`}
      ${o !== nx ? btn('unpick', '', 'fact link', `Back to ${esc(nx.name)} ${nx.t}`) : ''}
    </div>
    ${btn(main[0], o.id, 'main', main[1])}
  </div>${side}${panel('b')}`;
}

/* ---------- C. Two sides ---------- */
function screenC() {
  const L = open().filter(o => !st[o.id].boxed), R = open().filter(o => st[o.id].boxed);
  const t = (o, act, hint) => `<li>${btn(act, o.id, 'ticket' + (late(o) ? ' late' : ''),
    `<span class="time">${o.t}${late(o) ? `<small>${lateText(o)}</small>` : ''}</span>
     <span class="body"><span class="top"><b>${esc(o.name)}</b>${owes(o) ? `<span class="chip">owes ${gbp(o.owes)}</span>` : '<span class="paid">paid</span>'}</span>
     <span class="it">${esc(itemText(o))}</span>${o.note ? `<em class="note">${esc(o.note)}</em>` : ''}</span>`,
    `aria-label="${o.t} ${esc(o.name)}, ${esc(itemText(o))}${o.note ? ', ' + esc(o.note) : ''}, ${owes(o) ? 'owes ' + gbp(o.owes) : 'paid'}. ${hint}"`)}</li>`;
  return `<header><strong>${now}</strong>${undoSlot()}${goneCount() ? btn('drawer', '', 'c-gone', `Collected ${goneCount()}`) : ''}</header>
    <div class="sides">
      <div class="side to"><h3>To box <span>${L.length}</span><small>tap when it’s boxed</small></h3>
        ${L.length ? `<ol data-scroll="c1">${L.map(o => t(o, 'box', 'Tap when boxed')).join('')}</ol>` : '<p class="none">Everything’s boxed.</p>'}</div>
      <div class="side done"><h3>Boxed <span>${R.length}</span><small>tap to hand over</small></h3>
        ${R.length ? `<ol data-scroll="c2">${R.map(o => t(o, 'look', 'Tap to hand over')).join('')}</ol>` : `<p class="none">${L.length ? 'Nothing boxed yet. Tap a ticket on the left and it moves here.' : 'Nobody waiting.'}</p>`}</div>
    </div>${panel('c')}`;
}

/* ---------- Drawing ---------- */
const SCREENS = { a: screenA, b: screenB, c: screenC };
const els = Object.fromEntries([...document.querySelectorAll('[data-screen]')].map(e => [e.dataset.screen, e]));
function draw() {
  for (const k in els) {
    const el = els[k], f = el.contains(document.activeElement) ? document.activeElement : null;
    const key = f && f.dataset.act ? `[data-act="${f.dataset.act}"][data-id="${f.dataset.id}"]` : null;
    const pos = {};
    el.querySelectorAll('[data-scroll]').forEach(s => (pos[s.dataset.scroll] = s.scrollTop));
    el.innerHTML = SCREENS[k]();
    el.querySelectorAll('[data-scroll]').forEach(s => (s.scrollTop = pos[s.dataset.scroll] || 0));
    const veil = el.querySelector('.veil');
    if (veil) [...el.children].forEach(c => c !== veil && (c.inert = true));
    if (f) {
      const to = veil ? veil.querySelector('button') : (key && el.querySelector(key)) || el.querySelector('.main, .undo-b, button');
      to?.focus({ preventScroll: true });
    }
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) { if (e.target.classList.contains('veil')) { ACT.close(); draw(); } return; }
  const scr = b.closest('[data-screen]').dataset.screen, before = last;
  ACT[b.dataset.act](ORDERS[b.dataset.id === '' ? -1 : b.dataset.id], scr);
  draw();
  if (last && last !== before) document.getElementById('live').textContent = last.said;
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && (ask || drawer)) { ACT.close(); draw(); } });
document.querySelectorAll('[name=m]').forEach(r => r.addEventListener('change', () => { setMoment(+r.value); draw(); }));

/* ---------- Fitting an iPad-sized screen into whatever window this is ---------- */
const barEl = document.querySelector('.bar');
let returnTo = 'a';
function fit() {
  const m = /^#full-([abc])$/.exec(location.hash), full = m && m[1];
  document.body.classList.toggle('full', !!full);
  document.querySelectorAll('.option').forEach(o => o.classList.toggle('shown', o.id === full));
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  for (const k in els) {
    let w = 1080, h = 810, s;
    if (full) {
      const H = Math.min(vh - barEl.offsetHeight, vw * 0.8);
      s = Math.min(1, vw / 1024, H / 690);
      w = vw / s; h = H / s;
    } else {
      const room = els[k].closest('main').clientWidth - 60;
      s = Math.min(1, room / 1080, Math.max(0.7, (vh - 120) / 810));
    }
    Object.assign(els[k].style, { width: w + 'px', height: h + 'px', transform: s === 1 ? 'none' : `scale(${s})` });
    Object.assign(els[k].parentElement.style, { width: w * s + 'px', height: h * s + 'px' });
  }
  return full;
}
function route() {
  const full = fit();
  if (full) { returnTo = full; window.scrollTo(0, 0); }
}
document.querySelector('[data-back]').addEventListener('click', () => { location.hash = returnTo; });
window.addEventListener('hashchange', () => {
  route();
  if (/^#[abc]$/.test(location.hash)) document.querySelector(location.hash).scrollIntoView();
});
window.addEventListener('resize', fit);

setMoment(+document.querySelector('[name=m]:checked').value);
draw();
route();
