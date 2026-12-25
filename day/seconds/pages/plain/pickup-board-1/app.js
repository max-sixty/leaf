/* ---------- this Saturday's orders ---------- */
const ORDERS = [
  { id:1,  t:'08.00', name:'Okafor',    items:[[2,'sourdough'],[6,'croissants']], owe:0 },
  { id:2,  t:'08.15', name:'Lindqvist', items:[[0,'birthday cake']], note:'“Happy 40th Mia”', owe:48 },
  { id:3,  t:'08.30', name:'Shah',      items:[[12,'cinnamon buns']], owe:0 },
  { id:4,  t:'08.30', name:'Moreau',    items:[[1,'rye'],[1,'sourdough']], owe:0 },
  { id:5,  t:'08.45', name:'T. Okafor', items:[[24,'croissants']], owe:55.2 },
  { id:6,  t:'09.00', name:'Brandt',    items:[[3,'baguettes']], owe:0 },
  { id:7,  t:'09.15', name:'Haddad',    items:[[2,'sourdough']], note:'Sliced', must:true, owe:0 },
  { id:8,  t:'09.30', name:'Pereira',   items:[[0,'gluten free loaf']], note:'Keep away from the rest!!', must:true, owe:0 },
  { id:9,  t:'09.30', name:'Novak',     items:[[8,'pain au chocolat']], owe:22.4 },
  { id:10, t:'10.00', name:'Lindqvist', items:[[1,'sourdough']], owe:0 },
  { id:11, t:'10.30', name:'Achebe',    items:[[0,'wedding cake']], note:'2 people to carry', must:true, owe:0 },
  { id:12, t:'11.00', name:'Doyle',     items:[[4,'baguettes'],[2,'rye']], owe:19.6 },
];
const NOW = '08.20';
/* made up, so there's something to look at */
const START = { boxed:[1,2,3,8,11], paid:ORDERS.filter(o=>!o.owe).map(o=>o.id), gone:[1], pick:null, last:'', moved:null };

let s, history, msg, panel;
function reset(){ s = structuredClone(START); history = []; msg = ''; panel = false; }
reset();

/* ---------- helpers ---------- */
const $ = q => document.querySelector(q);
const cap = x => x[0].toUpperCase() + x.slice(1);
const gbp = n => '£' + (Number.isInteger(n) ? n : n.toFixed(2));
const mins = t => { const [h,m] = t.split('.'); return h*60 + +m; };
const byId = id => ORDERS.find(o => o.id === id);
const boxed = o => s.boxed.includes(o.id);
const paid  = o => s.paid.includes(o.id);
const gone  = o => s.gone.includes(o.id);
const left  = () => ORDERS.filter(o => !gone(o));
const surname = n => n.split(' ').pop();
const others = o => ORDERS.filter(x => x !== o && surname(x.name) === surname(o.name));
const itemText = o => o.items.map(([q,n],i) => q ? `${q} ${n}` : i ? n : cap(n)).join(', ');
const lines = o => o.items.map(([q,n]) => `<li>${q ? `<b>${q}</b> ${n}` : cap(n)}</li>`).join('');
const note = o => o.note ? `<span class="note${o.must ? ' must' : ''}">${o.note}</span>` : '';
const due = o => { const d = mins(o.t) - mins(NOW);
  if (d < 0) return `${-d} min ago`; if (d === 0) return 'now';
  return d < 60 ? `in ${d} min` : `in ${Math.floor(d/60)} hr${d%60 ? ` ${d%60} min` : ''}`; };
const plural = (n,a,b) => `${n} ${n === 1 ? a : b}`;

const TICK = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5 9.5 18 20 6.5" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const doneBtn = () => `<button class="gonebtn" data-do="panel" data-k="panel">${s.gone.length} collected</button>`;
const undo = () => `<div class="undo" role="status">${
  msg ? `<span class="warn">${msg}</span>` :
  history.length ? `<span>${s.last}</span><button data-do="undo" data-k="undo">Undo</button>` : ''}</div>`;
const empty = () => `<div class="empty"><h2>That’s everyone</h2><p>All ${ORDERS.length} orders are collected and paid.</p></div>`;
const missing = o => [!boxed(o) && 'not boxed yet', !paid(o) && `still owes ${gbp(o.owe)}`].filter(Boolean).join(', ');

/* ---------- 1. One at a time ---------- */
function screen1(){
  const list = left(), next = list[0];
  if (!next) return `<div class="s1 alldone">${empty()}<footer>${undo()}${doneBtn()}</footer></div>`;
  const o = list.find(x => x.id === s.pick) || next;
  const same = others(o), ready = boxed(o) && paid(o);
  return `<div class="s1">
  <section class="now" aria-label="${o.name}">
    <div class="top"><p class="when"><b>${o.t}</b> ${o === next ? 'Next, due ' : 'Due '}${due(o)}</p>
      ${o !== next ? `<button class="back" data-do="pick" data-id="${next.id}" data-k="back">Back to ${next.name}, ${next.t}</button>` : ''}</div>
    <h2>${o.name}</h2>
    <ul>${lines(o)}</ul>
    ${note(o)}
    <p class="same">${same.length ? 'Same surname: ' + same.map(x => `${x.name} ${x.t}, ${itemText(x).toLowerCase()}${gone(x) ? ' (collected)' : ''}`).join('. ') : ''}</p>
    <div class="big">
      <button class="${boxed(o) ? 'yes' : 'no'}" data-do="box" data-id="${o.id}" data-k="box" aria-pressed="${boxed(o)}">
        <b>${boxed(o) ? TICK + 'Boxed' : 'Not boxed'}</b><small>${boxed(o) ? 'Ready to hand over' : 'Tap when it’s in the box'}</small></button>
      <button class="${paid(o) ? 'yes' : 'owes'}" data-do="pay" data-id="${o.id}" data-k="pay" aria-pressed="${paid(o)}" ${o.owe ? '' : 'disabled'}>
        <b>${paid(o) ? TICK + 'Paid' : 'Owes ' + gbp(o.owe)}</b><small>${paid(o) ? 'Nothing to pay' : 'Tap when they’ve paid'}</small></button>
      <button class="go${ready ? '' : ' wait'}" data-do="gone" data-id="${o.id}" data-k="gone" aria-disabled="${!ready}">
        <b>Collected</b><small>${ready ? 'Tap when it’s gone' : cap([!boxed(o) && 'box it', !paid(o) && `take ${gbp(o.owe)}`].filter(Boolean).join(' and ')) + ' first'}</small></button>
    </div>
  </section>
  <section class="queue" aria-label="All orders to collect">
    <header><h3>${list.length} to collect</h3><span class="clock">${NOW}</span></header>
    <div class="scroll" data-scroll="q">${list.map(x => `
      <button class="row${x === o ? ' on' : ''}" data-do="pick" data-id="${x.id}" data-k="p${x.id}" ${x === o ? 'aria-current="true"' : ''}>
        <span class="t">${x.t}</span>
        <span class="who"><b>${x.name}</b><span>${itemText(x)}</span>${x.must ? `<span class="must">${x.note}</span>` : ''}</span>
        <span class="marks">${boxed(x) ? `<i class="bx">${TICK}Boxed</i>` : '<i class="nb">Not boxed</i>'}${paid(x) ? '' : `<i class="ow">Owes ${gbp(x.owe)}</i>`}</span>
      </button>`).join('')}</div>
    <footer>${undo()}${doneBtn()}</footer>
  </section></div>`;
}

/* ---------- 2. The whole sheet ---------- */
function screen2(){
  const list = left();
  const owed = list.filter(o => !paid(o)).reduce((a,o) => a + o.owe, 0);
  const box = (on, cls='') => `<span class="sq ${cls}${on ? ' on' : ''}">${on ? TICK : ''}</span>`;
  return `<div class="s2">
  <header><span class="clock">${NOW}</span>
    <p class="sum"><b>${list.length}</b> to collect <b>${list.filter(o => !boxed(o)).length}</b> to box <b>${gbp(owed)}</b> owed</p>
    ${undo()}${doneBtn()}</header>
  ${list.length ? `<div class="heads" aria-hidden="true"><span>Time</span><span>Name</span><span>Order</span><span class="c">Boxed</span><span class="c">Paid</span><span class="c">Collected</span></div>
  <div class="scroll" data-scroll="s">${list.map((o,i) => { const sm = others(o); return `
    <div class="row${i ? '' : ' next'}" role="group" aria-label="${o.name} ${o.t}">
      <span class="t">${o.t}</span>
      <span class="who"><b>${o.name}</b>${i ? (sm.length ? `<small>Same surname at ${sm.map(x => x.t).join(', ')}</small>` : '') : `<small>Next, due ${due(o)}</small>`}</span>
      <span class="what"><span>${itemText(o)}</span>${note(o)}</span>
      <button data-do="box" data-id="${o.id}" data-k="b${o.id}" aria-pressed="${boxed(o)}" aria-label="${o.name}: boxed">${box(boxed(o))}</button>
      ${o.owe ? `<button class="money${paid(o) ? '' : ' owes'}" data-do="pay" data-id="${o.id}" data-k="m${o.id}" aria-pressed="${paid(o)}" aria-label="${o.name}: ${paid(o) ? 'paid' : 'owes ' + gbp(o.owe)}">${paid(o) ? '' : `<b>${gbp(o.owe)}</b>`}${box(paid(o))}</button>`
              : `<span class="money">${box(true,'flat')}<span class="sr">Paid</span></span>`}
      <button data-do="gone" data-id="${o.id}" data-k="g${o.id}" aria-disabled="${!!missing(o)}" aria-label="${o.name}: collected">${box(false, missing(o) ? 'shut' : '')}</button>
    </div>`; }).join('')}</div>` : empty()}</div>`;
}

/* ---------- 3. Boxing and till ---------- */
function screen3(){
  const list = left(), todo = list.filter(o => !boxed(o)), shelf = list.filter(boxed), next = list[0];
  if (!next) return `<div class="s3 alldone">${empty()}<footer>${undo()}${doneBtn()}</footer></div>`;
  const tag = o => { const sm = others(o).filter(x => !gone(x)); return sm.length ? `<small class="same">Same surname at ${sm.map(x => x.t).join(', ')}</small>` : ''; };
  const nx = o => o === next ? '<em>Next</em>' : '';
  return `<div class="s3">
  <section class="todo"><header><h2>To box <b>${todo.length}</b></h2><p>Tap an order when it’s boxed</p></header>
    <div class="scroll" data-scroll="l"><div class="grid">${todo.map(o => `
      <article class="${o.id === s.moved ? 'just' : ''}">
        <button class="tap" data-do="box" data-id="${o.id}" data-k="b${o.id}" aria-label="${o.name} ${o.t}, ${itemText(o)}. Tap when boxed">
          <span class="line"><b>${o.t}</b> ${o.name}${nx(o)}</span>
          <span class="items">${o.items.map(([q,n]) => `<span>${q ? `<b>${q}</b> ${n}` : cap(n)}</span>`).join('')}</span>
          ${note(o)}</button>
        ${paid(o) ? '' : `<button class="ow" data-do="pay" data-id="${o.id}" data-k="m${o.id}" aria-label="${o.name} owes ${gbp(o.owe)}. Tap when paid"><b>Owes ${gbp(o.owe)}</b><span>Tap when paid</span></button>`}
      </article>`).join('')}</div>${todo.length ? '' : '<p class="none">Everything’s boxed.</p>'}</div>
    <footer>${undo()}</footer>
  </section>
  <section class="shelf"><header><h2>On the shelf <b>${shelf.length}</b></h2><span class="clock">${NOW}</span></header>
    <div class="scroll" data-scroll="r">${shelf.map(o => `
      <article class="${o.id === s.moved ? 'just' : ''}">
        <div class="lid"><b>${o.t}</b>${nx(o)}${tag(o)}<button data-do="box" data-id="${o.id}" data-k="u${o.id}" aria-label="${o.name}: put back to box">Not boxed?</button></div>
        <div class="in"><div class="txt"><h3>${o.name}</h3><p>${itemText(o)}</p>${note(o)}</div>
        ${paid(o) ? `<button class="hand" data-do="gone" data-id="${o.id}" data-k="g${o.id}"><small>Paid</small><b>Collected</b></button>`
                  : `<button class="take" data-do="pay" data-id="${o.id}" data-k="m${o.id}"><small>Owes</small><b>${gbp(o.owe)}</b><small>Tap when paid</small></button>`}</div>
      </article>`).join('') || '<p class="none">Nothing boxed yet. Orders land here when they’re tapped on the left.</p>'}</div>
    <footer>${doneBtn()}</footer>
  </section></div>`;
}

function donePanel(){
  if (!panel) return '';
  const list = ORDERS.filter(gone);
  return `<div class="veil" data-do="close"></div><div class="panel p${view}" role="dialog" aria-modal="true" aria-label="Collected orders">
    <header><h2>Collected</h2><button data-do="close" data-k="close">Close</button></header>
    <div class="scroll">${list.map(o => `<div class="pr"><span class="t">${o.t}</span><span><b>${o.name}</b><br>${itemText(o)}</span>
      <button data-do="putback" data-id="${o.id}">Put back</button></div>`).join('') || '<p>No one’s been in yet.</p>'}</div></div>`;
}

/* ---------- drawing and sizing ---------- */
let view = 1, full = false;
const stage = $('#stage');
function draw(focusKey){
  const key = focusKey || document.activeElement?.dataset?.k;
  const pos = {}; stage.querySelectorAll('[data-scroll]').forEach(e => pos[e.dataset.scroll] = e.scrollTop);
  stage.innerHTML = [screen1, screen2, screen3][view-1]() + donePanel();
  stage.firstElementChild.inert = panel;
  stage.querySelectorAll('[data-scroll]').forEach(e => e.scrollTop = pos[e.dataset.scroll] || 0);
  if (key) stage.querySelector(`[data-k="${key}"]`)?.focus({ preventScroll:true });
  s.moved = null;
}
function size(){
  const desk = $('.desk'), phone = innerWidth <= 700 && !full;
  let W = 1180, H = 820, k;
  if (full) {
    const w = desk.clientWidth, h = desk.clientHeight;
    k = Math.min(1, w / 1024, h / 680);
    W = w / k; H = h / k;
  } else {
    const pad = phone ? 14 : 32, gap = phone ? 24 : 32;
    k = Math.min((desk.clientWidth - pad - gap) / W, phone ? 9 : (desk.clientHeight - pad - gap) / H, 1.15);
  }
  stage.style.cssText = `width:${W}px;height:${H}px;transform:scale(${k})`;
  const f = $('.fit').style; f.width = W*k + 'px'; f.height = H*k + 'px';
}
function route(){
  const m = location.hash.match(/^#([123])(-full)?$/);
  view = m ? +m[1] : 1; full = !!(m && m[2]); panel = false; msg = '';
  document.body.classList.toggle('full', full);
  document.querySelectorAll('.choices button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.view === view));
  $('#full').textContent = full ? 'Back to all three' : 'Fill the screen';
  draw(); size();
}
const go = (v, f) => { location.hash = `${v}${f ? '-full' : ''}`; };

/* ---------- taps ---------- */
function change(text, fn){
  history.push(structuredClone(s)); msg = ''; fn(); s.last = text;
}
const flip = (a, id) => a.includes(id) ? a.filter(x => x !== id) : [...a, id];
stage.addEventListener('click', e => {
  const b = e.target.closest('[data-do]'); if (!b) return;
  const id = +b.dataset.id, o = byId(id); let focus;
  switch (b.dataset.do) {
    case 'pick': msg = ''; s.pick = id; break;
    case 'box': change(`${o.name}: ${boxed(o) ? 'not boxed' : 'boxed'}`, () => { s.boxed = flip(s.boxed, id); s.moved = id; }); break;
    case 'pay': change(`${o.name}: ${paid(o) ? 'not paid' : 'paid ' + gbp(o.owe)}`, () => { s.paid = flip(s.paid, id); }); break;
    case 'gone':
      if (missing(o)) { msg = `${o.name}: ${missing(o)}`; break; }
      change(`${o.name}: collected`, () => { s.gone.push(id); s.pick = null; }); break;
    case 'putback': change(`${o.name}: put back`, () => { s.gone = s.gone.filter(x => x !== id); }); panel = false; focus = 'panel'; break;
    case 'undo': s = history.pop(); msg = ''; break;
    case 'panel': panel = true; focus = 'close'; break;
    case 'close': panel = false; focus = 'panel'; break;
  }
  draw(focus);
});
addEventListener('keydown', e => { if (e.key === 'Escape' && panel) { panel = false; draw('panel'); } });
document.querySelectorAll('.choices button').forEach(b => b.onclick = () => go(b.dataset.view, full));
$('#full').onclick = () => go(view, !full);
$('#reset').onclick = () => { reset(); draw(); };
addEventListener('hashchange', route);
addEventListener('resize', size);
document.fonts?.ready.then(size);
route();
