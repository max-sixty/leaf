'use strict';
// Minutes are counted from 00:00 UTC. Negative = evening before.
const T0 = -120, T1 = 420, MIN = -120, MAX = 360, LIMIT = 2;
const SUMMER = 240, WINTER = 300; // 06:00 in Gdańsk: 04:00 UTC (CEST), 05:00 UTC (CET)
const JOBS = [
  { id: 'backup_full', at: 60, min: 95, big: 1 },
  { id: 'sync_suppliers', at: 90, min: 40 },
  { id: 'stock_recount', at: 120, min: 70, big: 1 },
  { id: 'invoices_pdf', at: 135, min: 25 },
  { id: 'reindex_search', at: 150, min: 55, big: 1 },
  { id: 'sales_rollup', at: 180, min: 45, big: 1 },
  { id: 'vacuum_tables', at: 180, min: 150, big: 1, sunday: 1 },
  { id: 'report_email', at: 210, min: 5 },
  { id: 'archive_year', at: 240, min: 120, big: 1, yearly: 1 },
];
const SUGGESTED = { backup_full: -60, sync_suppliers: -45, stock_recount: 5, invoices_pdf: 135, reindex_search: 95, sales_rollup: 165, vacuum_tables: 55, report_email: 225, archive_year: 55 };
const CURRENT = Object.fromEntries(JOBS.map(j => [j.id, j.at]));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const $ = id => document.getElementById(id);
const st = { at: { ...CURRENT }, min: Object.fromEntries(JOBS.map(j => [j.id, j.min])), extra: 0, day: 30, mon: 2, night: 'sunday' };

const pad = n => String(n).padStart(2, '0');
const hm = m => { m = ((m % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const pct = m => (Math.max(T0, Math.min(T1, m)) - T0) / (T1 - T0) * 100;
const endOf = (j, x) => st.at[j.id] + Math.ceil(st.min[j.id] * (100 + x) / 100);

function archiveDates() { // real dates of archive_year in the next 10 years
  const out = [], now = Date.now(), y0 = new Date().getUTCFullYear();
  for (let y = y0; y <= y0 + 10; y++) {
    const d = new Date(Date.UTC(y, st.mon - 1, st.day, 0, st.at.archive_year));
    if (d.getUTCMonth() === st.mon - 1 && d.getUTCDate() === st.day && +d > now) out.push({ y, sunday: d.getUTCDay() === 0 });
  }
  return out;
}
function jobsOn(night) {
  const next = archiveDates()[0];
  return JOBS.filter(j => j.yearly ? night === 'archive' : j.sunday ? night === 'sunday' || (night === 'archive' && next && next.sunday) : true);
}
function load(night, x) { // pieces of time with a constant set of big jobs
  const big = jobsOn(night).filter(j => j.big);
  const cuts = [...new Set(big.flatMap(j => [st.at[j.id], endOf(j, x)]))].sort((a, b) => a - b);
  return cuts.slice(1).map((to, i) => ({ from: cuts[i], to, who: big.filter(j => st.at[j.id] < to && endOf(j, x) > cuts[i]).map(j => j.id) })).filter(p => p.who.length);
}
function problems(night, x) {
  const js = jobsOn(night), sales = JOBS.find(j => j.id === 'sales_rollup');
  return {
    over: load(night, x).filter(p => p.who.length > LIMIT),
    late: js.filter(j => endOf(j, x) > SUMMER),
    report: st.at.report_email < endOf(sales, x),
  };
}
const count = p => p.over.length + p.late.length + (p.report ? 1 : 0);
const realNights = () => archiveDates().length ? ['weekday', 'sunday', 'archive'] : ['weekday', 'sunday'];
const fits = x => realNights().every(n => !count(problems(n, x)));
function nightName(n) {
  if (n === 'weekday') return 'Monday–Saturday';
  if (n === 'sunday') return 'Sunday';
  const d = archiveDates()[0];
  return d ? `${st.day} ${MONTHS[st.mon - 1].slice(0, 3)} ${d.y}` : 'archive_year night';
}

/* ---------- build once ---------- */
const chart = $('chart'), rows = {};
function axis(label, off, first) {
  let t = '';
  for (let m = T0; m <= T1; m += 60) {
    const h = hm(m + off * 60).slice(0, 2);
    t += `<span class="${off && h === '06' ? 'six' : ''}" style="left:${pct(m)}%">${h}<span class="mm" style="position:static;transform:none">:00</span></span>`;
  }
  return `<div class="row axis"><div class="meta"><span class="lbl">${label}</span></div><div class="track">${t}</div></div>`;
}
const lines = `<div class="dline s" style="left:${pct(SUMMER)}%"></div><div class="dline" style="left:${pct(WINTER)}%"></div>`;
chart.innerHTML = axis('Server, UTC', 0) + axis('Gdańsk in winter', 1) + axis('Gdańsk in summer', 2) +
  '<div class="row heads"><div class="meta"><span></span><span class="lbl">Start UTC</span><span class="lbl">Average</span></div></div>';
for (const j of JOBS) {
  const r = document.createElement('div');
  r.className = 'row' + (j.big ? ' big' : '');
  r.innerHTML = `<div class="meta"><strong>${j.id}</strong>
    <input class="at" inputmode="numeric" maxlength="5" aria-label="${j.id} start, UTC" title="Up and down keys move 5 minutes">
    <span class="dur"><input class="min" type="number" min="1" max="400" aria-label="${j.id} minutes">min</span></div>
    <div class="track"><div class="bands"></div>${lines}<div class="ghost"></div><div class="job"></div><span class="txt"></span></div>`;
  chart.append(r);
  const q = s => r.querySelector(s);
  const o = rows[j.id] = { r, at: q('.at'), min: q('.min'), track: q('.track'), bands: q('.bands'), ghost: q('.ghost'), job: q('.job'), txt: q('.txt') };
  const lo = j.yearly ? 0 : MIN; // cron cannot say "the evening before" for every yearly date
  const set = m => { st.at[j.id] = Math.max(lo, Math.min(MAX, m)); render(); };
  const parse = () => {
    const k = o.at.value.trim().match(/^(\d{1,2})[:.]?(\d{2})$/);
    if (!k || +k[1] > 23 || +k[2] > 59) return null;
    let m = +k[1] * 60 + +k[2]; if (m >= 1320) m -= 1440;
    return m >= lo && m <= MAX ? m : null;
  };
  o.at.addEventListener('input', () => { const m = o.at.value.length > 3 ? parse() : null; if (m !== null) set(m); });
  o.at.addEventListener('change', () => {
    const m = parse(), bad = m === null;
    o.at.setAttribute('aria-invalid', bad);
    o.at.setCustomValidity(bad ? `Use a time from ${hm(lo)} to 06:00 UTC` : '');
    if (bad) o.at.reportValidity(); else { set(m); o.at.value = hm(m); }
  });
  o.at.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault(); set(st.at[j.id] + (e.key === 'ArrowUp' ? 5 : -5)); o.at.value = hm(st.at[j.id]);
  });
  o.min.addEventListener('input', () => { const v = Math.round(+o.min.value); if (v >= 1 && v <= 400) { st.min[j.id] = v; render(); } });
  o.min.addEventListener('change', () => { o.min.value = st.min[j.id]; });
  o.job.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault(); o.job.setPointerCapture(e.pointerId); o.job.classList.add('drag');
    const x0 = e.clientX, a0 = st.at[j.id], w = o.track.clientWidth;
    const mv = v => { const d = v.clientX - x0; if (d) set(Math.round((a0 + d / w * (T1 - T0)) / 5) * 5); };
    const up = () => { o.job.classList.remove('drag'); o.job.removeEventListener('pointermove', mv); };
    o.job.addEventListener('pointermove', mv);
    o.job.addEventListener('lostpointercapture', up, { once: true });
  });
}
let feed = '';
for (let m = T0; m < T1; m += 15) feed += `<i class="feed" style="left:${pct(m)}%;width:${3 / (T1 - T0) * 100}%"></i>`;
chart.insertAdjacentHTML('beforeend',
  `<div class="row"><div class="meta"><strong>price_feed</strong><span class="lbl" style="grid-column:span 2">every 15 min, all day</span></div><div class="track"><div class="bands" id="feedBands"></div>${lines}${feed}</div></div>
   <div class="row load"><div class="meta"><strong>Big jobs at once</strong><span class="lbl" style="grid-column:span 2">limit is 2</span></div><div class="track"><div id="steps"></div><div class="cap"></div>${lines}</div></div>`);

/* ---------- render ---------- */
function setHTML(el, h) { if (el._h !== h) { el._h = h; el.innerHTML = h; } }
function lateText(j) {
  const e = endOf(j, st.extra);
  return e > WINTER ? `${j.id} ends ${hm(e)} UTC. In Gdańsk this is ${hm(e + 60)} in winter and ${hm(e + 120)} in summer.`
    : `${j.id} ends ${hm(e)} UTC. In Gdańsk this is ${hm(e + 60)} in winter, but ${hm(e + 120)} in summer.`;
}
function render() {
  const x = st.extra, nights = realNights(), P = Object.fromEntries(nights.map(n => [n, problems(n, x)]));
  const isCur = JOBS.every(j => st.at[j.id] === j.at), isSug = JOBS.every(j => st.at[j.id] === SUGGESTED[j.id]);
  $('p-current').setAttribute('aria-pressed', isCur); $('p-suggested').setAttribute('aria-pressed', isSug);

  // checks
  const spans = (n, seen) => P[n].over.map(p => `${hm(p.from)}–${hm(p.to)}: ${p.who.length} big (${p.who.join(', ')})`).filter(t => !seen.includes(t));
  const wk = spans('weekday', []), overL = [], lateL = [], seenLate = new Set();
  wk.forEach(t => overL.push('Every night ' + t));
  nights.slice(1).forEach(n => spans(n, wk).forEach(t => overL.push(nightName(n) + ' ' + t)));
  nights.forEach(n => P[n].late.forEach(j => {
    if (seenLate.has(j.id)) return; seenLate.add(j.id);
    lateL.push((n === 'weekday' ? 'Every night: ' : nightName(n) + ': ') + lateText(j));
  }));
  const rep = P.weekday.report, sEnd = endOf(JOBS.find(j => j.id === 'sales_rollup'), x);
  const lines = a => a.map(t => `<span>${t}</span>`).join('');
  const ds = archiveDates(), sun = ds.filter(d => d.sunday).map(d => d.y);
  const last = Math.max(...nights.flatMap(n => jobsOn(n).map(j => endOf(j, x))));
  const opt = (n, sel, f) => Array.from({ length: n }, (_, i) => `<option value="${i + 1}"${i + 1 === sel ? ' selected' : ''}>${f(i)}</option>`).join('');
  const arch = ds.length
    ? `<b>archive_year runs next on ${st.day} ${MONTHS[st.mon - 1]} ${ds[0].y}${ds[0].sunday ? ', a Sunday' : ''}</b>`
    : `<b>archive_year never runs: there is no ${st.day} ${MONTHS[st.mon - 1]}</b><span>Not counted in this plan. Choose a real date to include it.</span>`;
  const sunText = sun.length ? `<span>This date is a Sunday in ${list(sun)}. vacuum_tables runs that night too.</span>` : '';
  setHTML($('checks'),
    `<li class="${overL.length ? 'bad' : ''}"><b>${overL.length ? 'More than 2 big jobs at once' : 'Never more than 2 big jobs at once'}</b>${lines(overL)}</li>` +
    `<li class="${lateL.length ? 'bad' : ''}"><b>${lateL.length ? 'Not finished at 6:00 in Gdańsk' : 'Finished before 6:00 in Gdańsk'}</b>${lateL.length ? lines(lateL) : `<span>Last job ends ${hm(last)} UTC. The limit is 04:00 UTC in summer, 05:00 in winter.</span>`}</li>` +
    `<li class="${rep ? 'bad' : ''}"><b>${rep ? 'report_email starts too early' : 'report_email starts after sales_rollup'}</b><span>It starts ${hm(st.at.report_email)}, sales_rollup ends ${hm(sEnd)} UTC.</span></li>` +
    `<li class="${ds.length && !sun.length ? '' : 'warn'}">${arch}${sunText}<select id="aDay" aria-label="archive_year day">${opt(31, st.day, i => i + 1)}</select><select id="aMon" aria-label="archive_year month">${opt(12, st.mon, i => MONTHS[i])}</select></li>`);

  // headline
  const name = isCur ? 'The current crontab' : 'This plan', n = !!overL.length + !!lateL.length + !!rep;
  let h, m = 0;
  if (n) h = `${name} does not fit${x ? ` when jobs take ${x}% longer` : ''}: ${list([overL.length && 'too many big jobs at once', lateL.length && 'not finished at 6:00', rep && 'the report starts too early'].filter(Boolean))}.`;
  else { while (m < 200 && fits(m + 1)) m++; h = `${name} fits every night, summer and winter. ${m ? `It still fits if every job takes ${m}% longer.` : 'But there is no spare time.'}`; }
  if ($('headline').textContent !== h) $('headline').textContent = h;

  // tabs
  setHTML($('tabs'), ['weekday', 'sunday', 'archive'].map(k => {
    const bad = P[k] && count(P[k]), mark = P[k] ? (bad ? '✕' : '✓') : '';
    return `<button type="button" data-n="${k}" class="${bad ? 'bad' : ''}" aria-pressed="${k === st.night}">${nightName(k)}${mark && `<i aria-label="${bad ? 'does not fit' : 'fits'}">${mark}</i>`}</button>`;
  }).join(''));
  $('nightNote').hidden = st.night !== 'archive' || !!ds.length;
  $('nightNote').textContent = `This night does not happen now, because ${st.day} ${MONTHS[st.mon - 1]} does not exist. The chart shows archive_year on a normal Monday–Saturday night.`;

  // chart
  const vis = new Set(jobsOn(st.night).map(j => j.id)), L = load(st.night, x);
  const bands = L.filter(p => p.who.length > LIMIT).map(p => `<div class="band" style="left:${pct(p.from)}%;width:${pct(p.to) - pct(p.from)}%"></div>`).join('');
  setHTML($('feedBands'), bands);
  const wide = chart.clientWidth > 780;
  for (const j of JOBS) {
    const o = rows[j.id], a = st.at[j.id], e = endOf(j, x);
    o.r.hidden = !vis.has(j.id);
    if (document.activeElement !== o.at) { o.at.value = hm(a); o.at.setAttribute('aria-invalid', false); }
    if (document.activeElement !== o.min) o.min.value = st.min[j.id];
    setHTML(o.bands, bands);
    o.job.style.left = pct(a) + '%'; o.job.style.width = pct(e) - pct(a) + '%';
    o.ghost.hidden = a === j.at;
    o.ghost.style.left = pct(j.at) + '%'; o.ghost.style.width = j.min / (T1 - T0) * 100 + '%';
    const late = e > WINTER ? ' late' : e > SUMMER ? ' late in summer' : '';
    o.txt.textContent = `${hm(a)}–${hm(e)}${late}`;
    o.txt.classList.toggle('late', !!late);
    const left = pct(e) > (wide ? (late ? 76 : 88) : 60);
    o.txt.style.left = left ? 'auto' : pct(e) + '%'; o.txt.style.right = left ? 100 - pct(a) + '%' : 'auto';
  }
  setHTML($('steps'), L.map(p => `<div class="step${p.who.length > LIMIT ? ' over' : ''}" title="${hm(p.from)}–${hm(p.to)} UTC: ${p.who.join(', ')}" style="left:${pct(p.from)}%;width:${pct(p.to) - pct(p.from)}%;height:${p.who.length * 14.5}px">${pct(p.to) - pct(p.from) > 2.6 ? p.who.length : ''}</div>`).join(''));
  $('extra').value = x; $('extraOut').textContent = `+${x}%`;

  // crontab
  const c = cronLines();
  setHTML($('out'), c.map(l => `<div class="${l.now === l.old ? 'same' : ''}"><span>${l.now}</span><span>${l.id}</span><small>${l.now === l.old ? 'no change' : 'was ' + l.old}</small></div>`).join(''));
  $('outNote').textContent = (n ? 'This plan does not fit yet. ' : '') + 'Times are UTC, like the server.' + (st.at.vacuum_tables < 0 ? ' vacuum_tables starts before midnight, so its cron day is Saturday (6).' : '') + (ds.length ? '' : ' The archive_year line will still never run.');
  history.replaceState(null, '', '#' + [JOBS.map(j => st.at[j.id]).join(','), JOBS.map(j => st.min[j.id]).join(','), x, st.day, st.mon, st.night].join(';'));
}
function cronLines() {
  const cron = (j, a, d, m) => { const t = (a + 1440) % 1440; return `${t % 60} ${Math.floor(t / 60)} ${j.yearly ? `${d} ${m} *` : j.sunday ? `* * ${a < 0 ? 6 : 0}` : '* * *'}`; };
  return [...JOBS.map(j => ({ id: j.id, now: cron(j, st.at[j.id], st.day, st.mon), old: cron(j, j.at, 30, 2) })), { id: 'price_feed', now: '*/15 * * * *', old: '*/15 * * * *' }];
}

/* ---------- controls ---------- */
const preset = p => () => { st.at = { ...p }; render(); };
$('p-current').onclick = preset(CURRENT);
$('p-suggested').onclick = preset(SUGGESTED);
$('extra').oninput = e => { st.extra = +e.target.value; render(); };
$('tabs').onclick = e => { const b = e.target.closest('button'); if (b) { st.night = b.dataset.n; render(); $('tabs').querySelector(`[data-n=${st.night}]`).focus(); } };
$('checks').onchange = e => { const id = e.target.id; if (id === 'aDay') st.day = +e.target.value; else st.mon = +e.target.value; render(); $(id).focus(); };
$('copy').onclick = async () => {
  const text = cronLines().map(l => l.now.padEnd(15) + l.id).join('\n') + '\n';
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); ok = document.execCommand('copy'); t.remove();
  }
  $('copy').textContent = ok ? 'Copied' : 'Copy failed, select the text';
  setTimeout(() => { $('copy').textContent = 'Copy lines'; }, 2000);
};
addEventListener('resize', render);
(function restore() { // the plan lives in the address, so reload and bookmark keep it
  const [a, m, x, d, mo, n] = decodeURIComponent(location.hash.slice(1)).split(';');
  if (!n) return;
  const A = a.split(',').map(Number), M = m.split(',').map(Number), int = (v, l, h) => Number.isInteger(v) && v >= l && v <= h;
  if (A.length !== JOBS.length || M.length !== JOBS.length || !A.every((v, i) => int(v, JOBS[i].yearly ? 0 : MIN, MAX)) || !M.every(v => int(v, 1, 400))
    || !int(+x, 0, 50) || !int(+d, 1, 31) || !int(+mo, 1, 12) || !['weekday', 'sunday', 'archive'].includes(n)) return;
  JOBS.forEach((j, i) => { st.at[j.id] = A[i]; st.min[j.id] = M[i]; });
  Object.assign(st, { extra: +x, day: +d, mon: +mo, night: n });
})();
render();
