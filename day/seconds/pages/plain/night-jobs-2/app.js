const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const SPAN = NJ.WIN_END - NJ.WIN_START;
const pct = t => (t - NJ.WIN_START) / SPAN * 100;
const BASE = NJ.current();
const MOVABLE = NJ.JOBS.filter(j => j.on !== 'quarter');
const clone = p => structuredClone(p);

let plan = readHash() || NJ.current();
let night = 'week';
const history_ = [];

/* The plan lives in the address, so a reload or a shared link keeps it. */
function readHash() {
  try {
    const q = new URLSearchParams(location.hash.slice(1));
    if (!q.has('s')) return null;
    const p = NJ.current(), s = q.get('s').split(',').map(Number), m = q.get('m').split(',').map(Number);
    const [d, mo] = q.get('d').split('.').map(Number), x = Number(q.get('x'));
    const ok = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
    if (![d >= 1 && ok(d, 1, 31), ok(mo, 1, 12), ok(x, 0, 50)].every(Boolean)) return null;
    for (const [i, j] of MOVABLE.entries()) {
      if (!ok(s[i], NJ.WIN_START, NJ.WIN_END - 1) || !ok(m[i], 1, 600)) return null;
      p.start[j.id] = s[i]; p.min[j.id] = m[i];
    }
    p.date = { d, m: mo }; p.extra = x;
    return p;
  } catch { return null; }
}
function writeHash() {
  const same = JSON.stringify(plan) === JSON.stringify(BASE);
  const h = same ? ' ' : `s=${MOVABLE.map(j => plan.start[j.id])}&m=${MOVABLE.map(j => plan.min[j.id])}&d=${plan.date.d}.${plan.date.m}&x=${plan.extra}`;
  window.history.replaceState(null, '', same ? location.pathname + location.search : '#' + h);
}
const sameTimes = (a, b) => JSON.stringify([a.start, a.min, a.date]) === JSON.stringify([b.start, b.min, b.date]);
function remember(p = clone(plan)) { history_.push(p); }
function change(fn) { const before = clone(plan); fn(); if (!sameTimes(before, plan)) remember(before); render(); }

/* ---------- build once ---------- */
const chart = $('chart'), rows = {};
const track = cls => { const t = el('div', 'track ' + (cls || '')); return t; };

const dRow = el('div', 'row head'), dTrack = track('dlabels');
['', '', '', ''].forEach(() => dRow.append(el('span', 'h')));
dRow.append(dTrack);
const aRow = el('div', 'row head'), aTrack = track('axis');
['Job', 'Start', 'Minutes', 'Ends'].forEach(t => aRow.append(el('span', 'h', t)));
for (let t = NJ.WIN_START; t <= NJ.WIN_END; t += 60) { const s = el('span', '', NJ.fmt(t)); s.style.left = pct(t) + '%'; aTrack.append(s); }
aRow.append(aTrack);
const lRow = el('div', 'row loadrow'), lTxt = el('div', 'txt', 'Big jobs at the same time'), lTrack = track();
lTxt.append(el('small', '', 'Two is OK, three is too much'));
lRow.append(lTxt, lTrack);
chart.append(dRow, aRow, lRow);

const clampStart = t => Math.max(NJ.WIN_START, Math.min(NJ.WIN_END - 5, t));
for (const j of NJ.JOBS) {
  const row = el('div', 'row job'), name = el('div', 'name', j.id), sub = el('small'), t = track();
  const r = rows[j.id] = { row, sub, track: t };
  name.append(sub); row.append(name);
  if (j.on === 'quarter') {
    sub.textContent = 'every 15 minutes';
    row.append(el('div'), el('div'), el('div'), t);
    r.marks = el('div', 'marks'); t.append(r.marks);
    chart.append(row); continue;
  }
  const when = el('div', 'when'), inp = r.inp = el('input');
  inp.type = 'text'; inp.inputMode = 'numeric'; inp.maxLength = 5; inp.setAttribute('aria-label', `${j.id} start, UTC`);
  const nudge = d => change(() => { plan.start[j.id] = clampStart(plan.start[j.id] + d); });
  const minus = el('button', '', '−'), plus = el('button', '', '+');
  minus.type = plus.type = 'button';
  minus.setAttribute('aria-label', `${j.id} 5 minutes earlier`); plus.setAttribute('aria-label', `${j.id} 5 minutes later`);
  minus.onclick = () => nudge(-5); plus.onclick = () => nudge(5);
  when.append(minus, inp, plus);

  const mins = el('label', 'mins'), mi = r.mi = el('input');
  mi.type = 'number'; mi.min = 1; mi.max = 600; mi.setAttribute('aria-label', `${j.id} minutes`);
  mins.append(mi, el('span', 'lbl', 'min'));

  const err = r.err = el('div', 'err'); err.id = 'err-' + j.id; err.hidden = true; err.setAttribute('role', 'alert');
  const fail = (input, msg) => { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', err.id); err.textContent = msg; err.hidden = false; };
  inp.addEventListener('change', () => {
    const v = NJ.parse(inp.value);
    if (v === null) return fail(inp, `Type a time from ${NJ.fmt(NJ.WIN_START)} to 05:59, for example 01:30. The plan still uses ${NJ.fmt(plan.start[j.id])}.`);
    change(() => { plan.start[j.id] = v; });
  });
  mi.addEventListener('change', () => {
    const v = Number(mi.value);
    if (!Number.isInteger(v) || v < 1 || v > 600) return fail(mi, `Type whole minutes from 1 to 600. The plan still uses ${plan.min[j.id]}.`);
    change(() => { plan.min[j.id] = v; });
  });
  const keys = e => {
    const d = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 30, PageDown: -30 }[e.key];
    if (!d || (e.currentTarget === inp && /Left|Right/.test(e.key))) return;
    e.preventDefault(); nudge(d);
  };
  inp.addEventListener('keydown', keys);

  r.end = el('div', 'end');
  r.marks = el('div', 'marks'); r.ghost = el('div', 'ghost'); r.none = el('div', 'none');
  const bar = r.bar = el('div', 'bar' + (j.big ? ' big' : ''));
  bar.tabIndex = 0; bar.setAttribute('role', 'slider'); bar.setAttribute('aria-label', `${j.id} start, UTC`);
  bar.setAttribute('aria-valuemin', NJ.WIN_START); bar.setAttribute('aria-valuemax', NJ.WIN_END - 5);
  bar.addEventListener('keydown', keys);
  let drag = null;
  bar.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault(); bar.focus({ preventScroll: true }); bar.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, s: plan.start[j.id], before: clone(plan) };
  });
  bar.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / t.clientWidth * SPAN;
    if (Math.abs(e.clientX - drag.x) < 3 && plan.start[j.id] === drag.s) return;
    const v = clampStart(Math.round((drag.s + dx) / 5) * 5);
    if (v !== plan.start[j.id]) { plan.start[j.id] = v; render(); }
  });
  bar.addEventListener('pointerup', () => { if (drag && !sameTimes(drag.before, plan)) { remember(drag.before); render(); } drag = null; });
  bar.addEventListener('pointercancel', () => { if (drag) { plan = drag.before; drag = null; render(); } });
  t.append(r.marks, r.ghost, r.none, bar);

  if (j.on === 'yearly') {
    const box = el('div', 'date'), d = r.d = el('input'), m = r.m = el('select');
    d.type = 'text'; d.inputMode = 'numeric'; d.maxLength = 2; d.setAttribute('aria-label', 'archive_year day'); m.setAttribute('aria-label', 'archive_year month');
    NJ.MONTHS.forEach((n, i) => m.append(new Option(n, i + 1)));
    d.addEventListener('change', () => {
      const v = Number(d.value);
      if (!Number.isInteger(v) || v < 1 || v > 31) return fail(d, `Type a day from 1 to 31. The plan still uses ${plan.date.d}.`);
      change(() => { plan.date.d = v; });
    });
    m.addEventListener('change', () => change(() => { plan.date.m = +m.value; }));
    box.append(d, m); name.append(box);
  }
  row.append(when, mins, r.end, t, err);
  chart.append(row);
}

const nightBtns = NJ.NIGHTS.map(n => {
  const b = el('button'); b.type = 'button';
  const st = el('span', 'st'), sub = el('small');
  b.append(el('b', '', n.name), sub, st);
  b.onclick = () => { night = n.id; render(); };
  $('nights').append(b);
  return { n, b, st, sub };
});

/* ---------- words ---------- */
const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const dateName = () => `${plan.date.d} ${NJ.MONTHS[plan.date.m - 1]}`;
const fmtDate = d => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const upTo = h => h >= 100 ? 'at least 100%' : `${h}%`;
const longTime = t => NJ.fmt(Math.ceil(t));
function say(p) {
  if (p.kind === 'overload') return [`${NJ.fmt(p.s)} to ${longTime(p.e)}`, `${p.varies || p.ids.length > p.max ? `up to ${NUM[p.max].toLowerCase()}` : NUM[p.max].toLowerCase()} big jobs run together: ${list(p.ids)}.`];
  if (p.kind === 'needs') return [NJ.fmt(p.s), `${p.id} starts, but ${p.needs} is not ready before ${longTime(p.ready)}.`];
  if (p.kind === 'never') return ['Never runs', `${dateName()} does not exist, so cron never starts archive_year. Choose another date in its row.`];
  return [longTime(p.e), p.summerOnly ? `${p.id} ends after the warehouse starts in summer (04:00 UTC). In winter it is in time.` : `${p.id} ends after the warehouse in Gdańsk has started.`];
}

/* ---------- draw ---------- */
const place = (e, s, end) => { e.style.left = pct(s) + '%'; e.style.width = (end - s) / SPAN * 100 + '%'; };
function render() {
  const results = Object.fromEntries(NJ.NIGHTS.map(n => [n.id, NJ.check(plan, n.id)]));
  const never = !NJ.dateExists(plan.date);
  const bad = NJ.NIGHTS.filter(n => results[n.id].problems.length);

  // headline
  const longer = plan.extra ? ` when jobs run ${plan.extra}% longer` : '';
  const slack = Math.min(...NJ.NIGHTS.map(n => NJ.holds(plan, n.id) ?? 0));
  $('verdict').textContent = bad.length
    ? `This plan does not fit${longer}. ${bad.length === 4 ? 'Every kind of night has a problem.' : `Problem nights: ${list(bad.map(n => n.name))}.`}`
    : plan.extra ? `This plan still fits every night${longer}.`
    : slack ? `This plan fits every night, also when jobs run up to ${upTo(slack)} longer than average.`
    : 'This plan fits every night, but without any reserve. One slow job is enough to break it.';

  for (const { n, b, st, sub } of nightBtns) {
    const c = results[n.id].problems.length, h = NJ.holds(plan, n.id);
    b.setAttribute('aria-pressed', n.id === night);
    st.className = 'st ' + (c ? 'bad' : 'good');
    st.textContent = c ? `✕ ${c} problem${c > 1 ? 's' : ''}` : `✓ Fits, reserve ${h >= 100 ? '100% or more' : h + '%'}`;
    if (NJ.isArchive(n.id)) {
      const d = NJ.nextArchive(plan, NJ.isSunday(n.id));
      sub.textContent = never ? 'no next date' : d ? 'next: night to ' + fmtDate(d) : 'not in the next 60 years';
    } else sub.textContent = n.id === 'sun' ? 'with vacuum_tables' : 'the daily jobs';
  }

  // chart
  const res = results[night], over = res.problems.filter(p => p.kind === 'overload');
  dTrack.replaceChildren(...res.deadlines.map(d => {
    const left = d.t === NJ.SUMMER || res.deadlines.length === 1, s = el('span', left ? 'l' : '');
    s.append('6:00 Gdańsk', el('br'), d.label);
    if (left) s.style.right = 100 - pct(d.t) + '%'; else s.style.left = pct(d.t) + '%';
    if (!left) s.firstChild.textContent = '6:00';
    return s;
  }));
  const marks = () => {
    const f = document.createDocumentFragment(), a = el('div', 'after');
    a.style.left = pct(res.deadlines[0].t) + '%'; f.append(a);
    over.forEach(o => { const x = el('div', 'band'); place(x, o.s, o.e); f.append(x); });
    res.deadlines.forEach(d => { const x = el('div', 'dl'); x.style.left = pct(d.t) + '%'; f.append(x); });
    return f;
  };
  lTrack.replaceChildren(marks());
  for (const g of res.load) g.ids.forEach((_, i) => {
    const u = el('div', 'unit' + (i >= NJ.LIMIT ? ' x' : '')); place(u, g.s, g.e); u.style.bottom = 2 + i * 11 + 'px'; lTrack.append(u);
  });
  const lim = el('div', 'limit'); lim.append(el('span', '', 'limit: 2')); lTrack.append(lim);

  for (const j of NJ.JOBS) {
    const r = rows[j.id];
    r.marks.replaceChildren(marks());
    if (j.on === 'quarter') {
      for (let t = NJ.WIN_START; t < NJ.WIN_END; t += 15) { const k = el('div', 'tick'); place(k, t, t + 3 * (100 + plan.extra) / 100); r.marks.append(k); }
      continue;
    }
    const run = res.runs.find(x => x.id === j.id), s = plan.start[j.id];
    const end = s + plan.min[j.id] * (100 + plan.extra) / 100;
    r.row.classList.toggle('off', !run);
    r.inp.value = NJ.fmt(s); r.mi.value = plan.min[j.id];
    [r.inp, r.mi, r.d].forEach(i => i && (i.removeAttribute('aria-invalid'), i.removeAttribute('aria-describedby')));
    r.err.hidden = true; r.err.textContent = '';
    r.end.replaceChildren(el('span', 'lbl', 'ends '), longTime(end));
    r.bar.hidden = r.ghost.hidden = !run; r.bar.style.display = run ? '' : 'none';
    place(r.bar, s, end);
    r.bar.title = `${j.id}: ${NJ.fmt(s)} to ${longTime(end)}`;
    r.bar.setAttribute('aria-valuenow', s); r.bar.setAttribute('aria-valuetext', `${NJ.fmt(s)}, ends ${longTime(end)}`);
    place(r.ghost, BASE.start[j.id], BASE.start[j.id] + BASE.min[j.id]);
    r.ghost.style.display = run && s !== BASE.start[j.id] && !(j.on === 'yearly') ? '' : 'none';
    r.none.textContent = run ? '' : j.on === 'sunday' ? 'Not on this night' : never && NJ.isArchive(night) ? `Never runs: no ${dateName()}` : 'Not on this night';
    r.sub.textContent =
      j.on === 'sunday' ? (s < 0 ? 'starts Saturday evening' : 'starts Sunday') :
      j.on === 'yearly' ? 'once a year, on' :
      s < 0 ? 'starts the evening before' :
      j.needs ? 'after ' + j.needs : '';
    if (r.d) { r.d.value = plan.date.d; r.m.value = plan.date.m; }
  }

  // problems of the chosen night
  const nm = NJ.NIGHTS.find(n => n.id === night).name, ps = res.problems;
  $('probTitle').textContent = `${nm}: ${ps.length ? `${ps.length} problem${ps.length > 1 ? 's' : ''}` : 'no problems'}`;
  const items = ps.map(p => { const li = el('li'), [t, w] = say(p); li.append(el('span', 't', t), ' ', w); return li; });
  if (!ps.length) {
    const lastR = res.runs.reduce((a, b) => b.e > a.e ? b : a);
    items.push(el('li', '', `Never more than two big jobs together. The last job, ${lastR.id}, ends at ${longTime(lastR.e)} UTC.`));
  }
  const early = MOVABLE.filter(j => j.on === 'daily' && plan.start[j.id] < 0).map(j => j.id);
  if (early.length) items.push(el('li', '', `Check: ${list(early)} now start${early.length > 1 ? '' : 's'} before midnight UTC. Is the data of the day complete at that time?`));
  if (never === false && plan.date.d === 29 && plan.date.m === 2) items.push(el('li', '', 'Check: 29 February exists only in leap years, so archive_year runs once in four years.'));
  $('problems').replaceChildren(...items);

  // crontab
  $('cron').replaceChildren(...NJ.JOBS.map(j => {
    const now = NJ.cron(plan, j.id), was = NJ.cron(BASE, j.id), d = el('div', now === was ? 'same' : 'new');
    d.append(el('b', '', now), el('span', '', j.id), el('i', '', now === was ? '' : `was ${was}`));
    if (now === was) d.firstChild.style.fontWeight = 400;
    return d;
  }));
  $('copyFallback').value = cronText();

  $('loadCurrent').setAttribute('aria-pressed', sameTimes(plan, BASE));
  $('loadSuggested').setAttribute('aria-pressed', sameTimes(plan, NJ.suggested()));
  $('undo').disabled = !history_.length;
  $('extra').value = plan.extra; $('extraOut').textContent = `+${plan.extra}%`;
  writeHash();
}
const cronText = () => NJ.JOBS.map(j => NJ.cron(plan, j.id).padEnd(15) + j.id).join('\n') + '\n';

$('loadCurrent').onclick = () => change(() => { plan = { ...NJ.current(), extra: plan.extra }; });
$('loadSuggested').onclick = () => change(() => { plan = { ...NJ.suggested(), extra: plan.extra }; });
$('undo').onclick = () => { if (history_.length) { plan = { ...history_.pop(), extra: plan.extra }; render(); } };
$('extra').oninput = e => { plan.extra = +e.target.value; render(); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(cronText()); $('copy').textContent = 'Copied'; }
  catch { const f = $('copyFallback'); f.hidden = false; f.focus(); f.select(); $('copy').textContent = 'Select and copy below'; }
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 2500);
};
window.addEventListener('hashchange', () => { const p = readHash(); if (p) { plan = p; render(); } });
render();
