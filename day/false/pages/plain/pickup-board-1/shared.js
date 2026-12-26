/* The orders and everything that can happen to one. All three screens use this;
   each screen only decides how to draw it. */
(() => {
  const ORDERS = [
    { time: '08.00', name: 'Okafor', items: [[2, 'sourdough'], [6, 'croissants']] },
    { time: '08.15', name: 'Lindqvist', items: [[0, 'birthday cake <span class="keep">“Happy 40th Mia”</span>']], owes: 48 },
    { time: '08.30', name: 'Shah', items: [[12, 'cinnamon buns']] },
    { time: '08.30', name: 'Moreau', items: [[1, 'rye'], [1, 'sourdough']] },
    { time: '08.45', name: 'T. Okafor', items: [[24, 'croissants']], owes: 55.2 },
    { time: '09.00', name: 'Brandt', items: [[3, 'baguettes']] },
    { time: '09.15', name: 'Haddad', items: [[2, 'sourdough']], note: 'SLICED' },
    { time: '09.30', name: 'Pereira', items: [[0, 'gluten free loaf']], note: 'Keep away from the rest!!' },
    { time: '09.30', name: 'Novak', items: [[8, 'pain au chocolat']], owes: 22.4 },
    { time: '10.00', name: 'Lindqvist', items: [[1, 'sourdough']] },
    { time: '10.30', name: 'Achebe', items: [[0, 'wedding cake']], note: '2 people to carry' },
    { time: '11.00', name: 'Doyle', items: [[4, 'baguettes'], [2, 'rye']], owes: 19.6 },
  ].map((o, id) => ({ id, owes: 0, ...o, boxed: false, gone: false }));

  const query = new URLSearchParams(location.search);
  const rush = query.get('at') !== 'open';
  if (rush) { // pretend it is twenty to nine
    [0, 2].forEach(i => Object.assign(ORDERS[i], { boxed: true, gone: true }));
    [1, 3, 5].forEach(i => { ORDERS[i].boxed = true; });
  }

  const $ = s => document.querySelector(s);
  const money = n => '£' + (Number.isInteger(n) ? n : n.toFixed(2));
  const surname = o => o.name.split(' ').pop();
  const tick = '<svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5.5 5.5L20 6.5"/></svg>';
  const itemText = ([n, what]) => (n ? `<b>${n}</b> ` : '') + what;

  const App = {
    orders: ORDERS, money, tick, itemText, picked: null,
    waiting: () => ORDERS.filter(o => !o.gone),
    next: () => ORDERS.find(o => !o.gone),
    items: o => o.items.map(itemText).join(', '),
    // Two Okafors and two Lindqvists: say so, so the wrong bag doesn't go out.
    twin(o) {
      const t = ORDERS.find(x => x !== o && !x.gone && surname(x) === surname(o));
      return t ? `Another ${surname(o)} at ${t.time}` : '';
    },
    done: '<div class="all-done"><h2>That’s everyone</h2><p>All 12 orders have been handed over.</p></div>',
    start(draw) { App.draw = draw; build(); refresh(); },
  };
  window.App = App;

  let undoTo = null;
  function build() {
    const here = location.pathname.split('/').pop();
    const at = rush ? 'rush' : 'open';
    if (window.self === window.top) {
      const links = [['list.html', '1 The list'], ['one.html', '2 One at a time'], ['shelves.html', '3 Two sides']]
        .map(([h, t]) => `<a href="${h}?at=${at}"${h.replace('.html', '') === here.replace('.html', '') ? ' aria-current="page"' : ''}>${t}</a>`).join('');
      document.body.insertAdjacentHTML('afterbegin',
        `<nav class="strip" aria-label="Ideas"><a href="index.html?at=${at}">Back to all three</a><span>${links}</span></nav>`);
    }
    $('#bar').innerHTML = `
      <p class="clock"><b>${rush ? '08.40' : '08.00'}</b> <span id="count"></span></p>
      <p class="said" role="status"><span id="said"></span></p>
      <button class="undo" data-do="undo" hidden>Undo</button>
      <button class="gone-button" data-do="show-gone"></button>`;
    document.body.insertAdjacentHTML('beforeend', '<dialog id="sheet" aria-labelledby="sheet-title"></dialog>');
  }

  function refresh() {
    const focus = document.activeElement?.dataset?.do && document.activeElement.dataset;
    const key = focus && `[data-do="${focus.do}"]` + (focus.id ? `[data-id="${focus.id}"]` : '');
    const left = App.waiting().length;
    $('#count').textContent = `Saturday, ${left} ${left === 1 ? 'order' : 'orders'} to go`;
    $('.gone-button').textContent = `Handed over (${12 - left})`;
    $('.gone-button').disabled = left === 12;
    App.draw();
    if (key) $(key)?.focus({ preventScroll: true });
  }

  function say(text, canUndo) {
    $('#said').textContent = text;
    $('.undo').hidden = !canUndo;
  }
  function change(o, what, text) {
    undoTo = JSON.stringify(ORDERS);
    Object.assign(o, what);
    say(text, true);
    refresh();
  }
  function sheet(html) {
    $('#sheet').innerHTML = html;
    if (!$('#sheet').open) $('#sheet').showModal();
  }
  function goneSheet() {
    const gone = ORDERS.filter(o => o.gone);
    sheet(`<h2 id="sheet-title">Handed over</h2><ul class="gone-list">${gone.map(o => `
      <li><span>${o.time}</span><span><b>${o.name}</b><br>${App.items(o)}${o.note ? ` <mark>${o.note}</mark>` : ""}</span>
      <button data-do="put-back" data-id="${o.id}">Put back</button></li>`).join('')}</ul>
      <div class="sheet-buttons"><button data-do="close">Close</button></div>`);
  }
  // Asked when money is owed (every screen) or always (Two sides, via data-do="ask").
  function askSheet(o, withBack) {
    sheet(`<p class="sheet-time">${o.time}</p><h2 id="sheet-title">${o.name}</h2>
      <p class="sheet-items">${o.items.map(itemText).join('<br>')}</p>
      ${o.note ? `<p><mark>${o.note}</mark></p>` : ''}
      ${App.twin(o) ? `<p class="sheet-twin">${App.twin(o)}</p>` : ''}
      ${o.owes ? `<p class="sheet-owes">Still owes ${money(o.owes)}</p>` : ''}
      <div class="sheet-buttons">
        <button data-do="close">Go back</button>
        ${withBack ? `<button data-do="unbox" data-id="${o.id}">Not boxed after all</button>` : ''}
        <button class="main" data-do="finish" data-id="${o.id}">${o.owes ? `Got the ${money(o.owes)}, hand over` : 'Hand over'}</button>
      </div>`);
    $('#sheet .main').focus();
  }

  const DO = {
    box: o => change(o, { boxed: !o.boxed }, `${o.name} ${o.time}: ${o.boxed ? 'not boxed' : 'boxed'}`),
    unbox(o) { $('#sheet').close(); DO.box(o); },
    pay(o) {
      const was = o.was || o.owes;
      change(o, o.owes ? { was, owes: 0 } : { owes: was }, `${o.name} ${o.time}: ${o.owes ? `paid ${money(was)}` : `still owes ${money(was)}`}`);
    },
    hand: o => (o.owes ? askSheet(o) : DO.finish(o)),
    ask: o => askSheet(o, true),
    finish(o) {
      $('#sheet').close();
      App.picked = null;
      change(o, { gone: true, was: o.was || o.owes, owes: 0 }, `${o.name} ${o.time}: handed over`);
    },
    'put-back'(o) {
      change(o, { gone: false }, `${o.name} ${o.time}: put back`);
      if (ORDERS.some(x => x.gone)) goneSheet(); else $('#sheet').close();
    },
    undo() {
      JSON.parse(undoTo).forEach((o, i) => { delete ORDERS[i].was; Object.assign(ORDERS[i], o); });
      say('Undone', false);
      refresh();
    },
    'show-gone': goneSheet,
    close: () => $('#sheet').close(),
    pick(o) { App.picked = o.id; refresh(); },
    'pick-next'() { App.picked = null; refresh(); },
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-do]');
    if (b) DO[b.dataset.do](ORDERS[b.dataset.id]);
    else if (e.target.id === 'sheet') e.target.close();
  });
})();
