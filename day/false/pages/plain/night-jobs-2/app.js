(function () {
  const S = window.Schedule, { JOBS, fmt } = S;
  const $ = id => document.getElementById(id);
  const T0 = -120, T1 = 420, W = T1 - T0;               // chart window 22:00 to 07:00
  const pct = m => Math.max(0, Math.min(100, (m - T0) / W * 100));
  const el = (cls, parent, tag = 'div') => { const e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.append(e); return e; };
  const job = id => JOBS.find(j => j.id === id);
  const pick = f => Object.fromEntries(JOBS.map(j => [j.id, f(j)]));

  const NOW = pick(j => j.start);
  const PRESETS = [
    ['Crontab now', NOW],
    ['Plan from 23:00', { ...NOW, backup_full: -60, reindex_search: -60, vacuum_tables: 30, stock_recount: 70, sales_rollup: 165, report_email: 230, archive_year: 30 }],
    ['Plan from 00:00', { ...NOW, backup_full: 0, reindex_search: 0, vacuum_tables: 65, stock_recount: 105, sales_rollup: 180, report_email: 230, archive_year: 65 }],
  ];
  const NIGHTS = [['week', 'Mon to Sat'], ['sunday', 'Sunday'], ['archive', 'Archive night']];

  const state = { starts: { ...NOW }, night: 'sunday', stretch: 0, day: 30, month: 2 };
  const past = [];

  // ---- state in the URL, so a reload or a sent link keeps the plan
  function load() {
    const q = new URLSearchParams(location.hash.slice(1));
    const s = (q.get('s') || '').split(',').map(Number);
    if (q.get('s') && s.length === JOBS.length && s.every((v, i) => Number.isInteger(v) && v >= (JOBS[i].min ?? S.MIN) && v <= S.MAX))
      JOBS.forEach((j, i) => { state.starts[j.id] = s[i]; });
    const d = +q.get('d'), m = +q.get('m'), x = +q.get('x');
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12 && d % 1 === 0 && m % 1 === 0) { state.day = d; state.month = m; }
    if (x > 0 && x <= 50 && x % 5 === 0) state.stretch = x;
    if (NIGHTS.some(n => n[0] === q.get('n'))) state.night = q.get('n');
  }
  function save() {
    history.replaceState(null, '', '#s=' + JOBS.map(j => state.starts[j.id]).join(',') +
      `&d=${state.day}&m=${state.month}&x=${state.stretch}&n=${state.night}`);
  }
  const remember = starts => { past.push({ ...starts }); };
  function setStart(id, v, keep = true) {
    v = Math.max(job(id).min ?? S.MIN, Math.min(S.MAX, v));
    if (v === state.starts[id]) return;
    if (keep) remember(state.starts);
    state.starts[id] = v;
    render();
  }

  // ---- build once
  const ui = {};
  function grid(track) {
    for (let h = T0; h <= T1; h += 60) { const g = el('g' + (h === 0 ? ' mid' : ''), track); g.style.left = pct(h) + '%'; }
    const late = el('late', track);
    const s = el('dl s', track); s.style.left = pct(S.SUMMER) + '%';
    const w = el('dl w', track); w.style.left = pct(S.WINTER) + '%';
    const crowds = el('', track); crowds.style.inset = 0;
    return { late, s, w, crowds };
  }
  const grids = [];
  function build() {
    const ax = $('axis');
    for (let h = T0; h <= T1; h += 60) { const t = el('hour', ax, 'span'); t.textContent = fmt(h); t.style.left = pct(h) + '%'; }
    ui.gs = el('gd s', ax, 'div'); ui.gs.innerHTML = '06:00 Gdańsk<br>in summer'; ui.gs.style.left = pct(S.SUMMER) + '%';
    ui.gw = el('gd w', ax, 'div'); ui.gw.innerHTML = '06:00 Gdańsk<br>in winter'; ui.gw.style.left = pct(S.WINTER) + '%';

    for (const j of JOBS) {
      const row = el('row', $('rows'));
      const name = el('name', row, 'span'); name.textContent = j.id;
      const sm = el('', name, 'small'); sm.textContent = j.dur + ' min' + (j.on === 'sunday' ? ', Sunday' : j.on === 'yearly' ? ', yearly' : '');
      const input = el('', el('start', row, 'span'), 'input');
      input.type = 'text'; input.maxLength = 5; input.autocomplete = 'off';
      input.setAttribute('aria-label', j.id + ' start time, UTC');
      const track = el('track', row);
      grids.push(grid(track));
      const was = el('was', track); was.style.left = pct(j.start) + '%'; was.style.width = pct(j.start + j.dur) - pct(j.start) + '%';
      const bar = el('bar', track);
      bar.tabIndex = 0; bar.setAttribute('role', 'slider'); bar.setAttribute('aria-label', j.id + ' start');
      bar.setAttribute('aria-valuemin', j.min ?? S.MIN); bar.setAttribute('aria-valuemax', S.MAX);
      const lab = el('lab', track);
      const err = el('err', row); err.setAttribute('role', 'alert'); err.id = 'err-' + j.id;
      input.setAttribute('aria-describedby', err.id);
      ui[j.id] = { input, was, bar, lab, err };

      const commit = () => {
        const v = S.parse(input.value), lo = j.min ?? S.MIN;
        const bad = v === null || v < lo || v > S.MAX;
        err.textContent = !bad ? '' : v === null ? 'Write the time like 23:15.'
          : j.min === 0 && v < 0 ? 'Start this one from 00:00 to 05:45, so it runs on the date you choose.'
          : 'Choose a start from 22:00 to 05:45.';
        input.setAttribute('aria-invalid', bad);
        if (bad) return;
        input.value = fmt(v);
        setStart(j.id, v);
      };
      input.addEventListener('change', commit);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); });

      let drag = null;
      bar.addEventListener('pointerdown', e => {
        if (e.button) return;
        drag = { x: e.clientX, from: state.starts[j.id], before: { ...state.starts } };
        bar.setPointerCapture(e.pointerId);
      });
      bar.addEventListener('pointermove', e => {
        if (!drag) return;
        const dm = (e.clientX - drag.x) / track.clientWidth * W;
        if (Math.abs(e.clientX - drag.x) < 3 && state.starts[j.id] === drag.from) return;
        setStart(j.id, Math.round((drag.from + dm) / 5) * 5, false);
      });
      const drop = () => {
        if (drag && drag.from !== state.starts[j.id]) { remember(drag.before); render(); }
        drag = null;
      };
      bar.addEventListener('pointerup', drop);
      bar.addEventListener('pointercancel', drop);
      bar.addEventListener('keydown', e => {
        const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30 }[e.key];
        if (!step) return;
        e.preventDefault(); setStart(j.id, state.starts[j.id] + step);
      });
    }
    const row = el('row', $('rows'));
    const n = el('name', row, 'span'); n.textContent = 'price_feed'; el('', n, 'small').textContent = '3 min, all day';
    el('', el('start', row, 'span'), 'em').textContent = 'every 15';
    const t = el('track', row); grids.push(grid(t)); el('feed', t);
    grids.push(grid($('load'))); ui.blocks = el('', $('load')); ui.blocks.style.inset = 0;

    for (const [label, starts] of PRESETS) {
      const b = el('', $('presets'), 'button'); b.type = 'button'; b.textContent = label;
      b.onclick = () => { if (same(starts)) return; remember(state.starts); state.starts = { ...starts }; render(); };
    }
    for (const [id, label] of NIGHTS) {
      const b = el('', $('nights'), 'button'); b.type = 'button';
      el('', b, 'b').textContent = label; el('', b, 'span');
      b.onclick = () => { state.night = id; render(); };
    }
    for (let d = 1; d <= 31; d++) $('day').add(new Option(d, d));
    S.MONTHS.forEach((m, i) => $('month').add(new Option(m, i + 1)));
    const dateChanged = () => { state.day = +$('day').value; state.month = +$('month').value; state.night = 'archive'; render(); };
    $('day').onchange = $('month').onchange = dateChanged;
    $('stretch').oninput = e => { state.stretch = +e.target.value; render(); };
    $('undo').onclick = () => { state.starts = past.pop(); render(); };
    $('copy').onclick = copy;
  }

  const same = s => JOBS.every(j => s[j.id] === state.starts[j.id]);
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const dateName = d => `${S.DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${S.MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

  function explain(p) {
    if (p.type === 'crowd') return [`${fmt(p.from)} to ${fmt(p.to)}: ${p.max} big jobs at once.`, `${list(p.jobs)} overlap here.`];
    if (p.type === 'order') return [`${p.job} starts too early.`, `It starts at ${fmt(p.from)}, but ${p.needs} is only done at ${fmt(p.ready)}.`];
    const summer = fmt(p.end + 120), winter = fmt(p.end + 60);
    if (p.fixed) return [`${p.job} ends too late.`, `It ends at ${fmt(p.end)} UTC. In Gdańsk that is ${p.fixed === S.SUMMER ? summer : winter} on this date.`];
    return p.summerOnly
      ? [`${p.job} ends too late in summer.`, `It ends at ${fmt(p.end)} UTC. In Gdańsk that is ${summer} in summer and ${winter} in winter.`]
      : [`${p.job} ends too late all year.`, `It ends at ${fmt(p.end)} UTC. In Gdańsk that is ${winter} in winter and ${summer} in summer.`];
  }

  function render() {
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const dates = S.occurrences(state.day, state.month, today, 30), date = dates[0] || null;
    const dateText = `${state.day} ${S.MONTHS[state.month - 1]}`;
    const res = Object.fromEntries(NIGHTS.map(([n]) => [n, S.evaluate(state.starts, n, state.stretch, date)]));
    const R = res[state.night];
    const dead = state.night === 'archive' && date ? S.deadlineOn(date) : null;

    // rows
    for (const j of JOBS) {
      const u = ui[j.id], s = R.spans[j.id], light = !j.big;
      if (document.activeElement !== u.input || S.parse(u.input.value) !== null) {
        u.input.value = fmt(s.from); u.err.textContent = ''; u.input.setAttribute('aria-invalid', false);
      }
      u.was.hidden = state.starts[j.id] === j.start;
      u.bar.className = 'bar' + (light ? ' light' : '') + (s.runs ? '' : ' off');
      u.bar.style.left = pct(s.from) + '%'; u.bar.style.width = pct(s.to) - pct(s.from) + '%';
      u.bar.setAttribute('aria-valuenow', s.from);
      const late = R.problems.find(p => p.type === 'late' && p.job === j.id);
      const early = R.problems.find(p => p.type === 'order' && p.job === j.id);
      let txt = `${fmt(s.from)} to ${fmt(s.to)}`;
      if (early) txt += ', too early'; if (late) txt += ', late';
      if (!s.runs) txt = j.on === 'yearly' && !date ? 'never runs' : 'not this night';
      u.lab.textContent = txt;
      u.bar.setAttribute('aria-valuetext', txt);
      const left = pct(s.to) > (innerWidth < 760 ? 58 : 80);
      u.lab.className = 'lab' + (left ? ' l' : '') + (late || early ? ' bad' : '') + (s.runs ? '' : ' off');
      u.lab.style.left = pct(left ? s.from : s.to) + '%';
    }
    for (const g of grids) {
      g.late.style.left = pct(dead ?? S.SUMMER) + '%';
      g.s.classList.toggle('off', dead === S.WINTER); g.w.classList.toggle('off', dead === S.SUMMER);
      g.crowds.replaceChildren(...R.crowds.map(c => { const b = el('crowd'); b.style.cssText = `position:absolute;left:${pct(c.from)}%;width:${pct(c.to) - pct(c.from)}%`; return b; }));
    }
    ui.gs.classList.toggle('off', dead === S.WINTER); ui.gw.classList.toggle('off', dead === S.SUMMER);
    const top = Math.max(4, ...R.load.map(l => l.n));
    ui.blocks.replaceChildren(...R.load.filter(l => l.n).map(l => {
      const b = el('blk' + (l.n > S.LIMIT ? ' over' : '')); const w = pct(l.to) - pct(l.from);
      b.style.cssText = `position:absolute;left:${pct(l.from)}%;width:${w}%;height:${l.n / top * 100}%`;
      if (w > 1.7 && innerWidth > 760 || w > 4) b.textContent = l.n;
      return b;
    }));
    const lim = el('lim', ui.blocks), limt = el('limt', ui.blocks);
    lim.style.cssText = `position:absolute;bottom:${S.LIMIT / top * 100}%`;
    limt.style.cssText = `position:absolute;bottom:${S.LIMIT / top * 100}%`; limt.textContent = 'limit 2';

    // nights
    NIGHTS.forEach(([n], i) => {
      const b = $('nights').children[i], c = res[n].problems.length, st = b.lastChild;
      b.setAttribute('aria-pressed', n === state.night);
      if (n === 'archive' && !date) { st.textContent = 'never runs'; st.className = 'bad'; }
      else { st.textContent = c ? plural(c, 'problem') : 'fits'; st.className = c ? 'bad' : 'good'; }
    });

    // verdict covers every night that really happens
    const real = NIGHTS.filter(([n]) => n !== 'archive' || date);
    const broken = real.filter(([n]) => res[n].problems.length);
    const slow = state.stretch ? ` with jobs ${state.stretch}% longer` : '';
    $('verdict').className = broken.length ? 'bad' : 'good';
    $('verdict').textContent = broken.length
      ? `Does not fit${slow}`
      : `Fits${slow}, ready before 06:00 in Gdańsk all year`;
    const tol = S.tolerance(state.starts, date);
    $('margin').textContent = (tol < 0 ? 'This happens already with last week’s average times.'
      : `Works until jobs take ${tol}% longer than last week’s average.`) + (date ? '' : ' archive_year is not counted, it never runs.');

    // problems of the shown night
    const label = NIGHTS.find(n => n[0] === state.night)[1];
    $('ptitle').textContent = state.night === 'archive' && date ? dateName(date) : label;
    const items = R.problems.map(explain);
    const ul = $('problems'); ul.replaceChildren();
    const add = (a, b, ok) => { const li = el(ok ? 'ok' : '', ul, 'li'); el('', li, 'b').textContent = a; li.append(' ' + b); };
    if (state.night === 'archive' && !date) add('archive_year never runs.', `${dateText} does not exist. Choose a real date to test this night.`);
    items.forEach(([a, b]) => add(a, b));
    if (!items.length && !(state.night === 'archive' && !date)) {
      const act = JOBS.filter(j => R.spans[j.id].runs), last = act.reduce((a, j) => R.spans[j.id].to > R.spans[a.id].to ? j : a);
      const end = R.spans[last.id].to;
      add('No problems on this night.', `Never more than 2 big jobs. The last job is ${last.id}, done at ${fmt(end)} UTC, ${Math.floor((dead ?? S.SUMMER) - end)} min before the warehouse starts${dead ? '' : ' in summer (one hour more in winter)'}.`, true);
    }

    // controls
    $('stretch').value = state.stretch;
    const so = state.stretch ? `${state.stretch}% longer than average` : 'its average time';
    $('stretchout').textContent = so; $('stretch').setAttribute('aria-valuetext', so);
    $('day').value = state.day; $('month').value = state.month;
    if (!date) $('dateinfo').textContent = `${dateText} does not exist, so cron never starts this job.`;
    else {
      const sun = dates.find(d => d.getUTCDay() === 0);
      $('dateinfo').textContent = `Next run: ${dateName(date)}.` + (date.getUTCDay() === 0 ? ' vacuum_tables runs on the same night.'
        : sun ? ` In ${sun.getUTCFullYear()} it falls on a Sunday, together with vacuum_tables.` : '');
    }

    // crontab
    let changed = 0;
    $('lines').replaceChildren(...JOBS.map(j => {
      const now = S.cron(j, state.starts[j.id], state.day, state.month), old = S.cron(j, j.start, 30, 2);
      const tr = el(now === old ? 'same' : 'chg', null, 'tr'); if (now !== old) changed++;
      const s = state.starts[j.id];
      el('', tr, 'td').textContent = now.padEnd(15) + j.id;
      el('', tr, 'td').textContent = j.on === 'yearly' && !date ? 'never' : `${fmt(s)} to ${fmt(s + j.dur)}`;
      el('', tr, 'td').textContent = now === old ? 'same' : old;
      return tr;
    }));
    const tr = el('same', $('lines'), 'tr');
    ['*/15 * * * *'.padEnd(15) + 'price_feed', 'all day', 'same'].forEach(t => { el('', tr, 'td').textContent = t; });
    $('croninfo').textContent = (changed ? `${plural(changed, 'line')} changed. ` : 'Nothing changed yet. ') + 'Only the time part changes, keep your own commands behind it.' +
      (state.starts.vacuum_tables < 0 ? ' vacuum_tables now starts on Saturday evening UTC, so its day is 6.' : '');

    [...$('presets').children].forEach((b, i) => b.setAttribute('aria-pressed', same(PRESETS[i][1])));
    $('undo').disabled = !past.length;
    save();
  }

  async function copy() {
    const text = [...$('lines').rows].map(r => r.cells[0].textContent).join('\n') + '\n';
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0';
      document.body.append(t); t.select(); ok = document.execCommand('copy'); t.remove();
    }
    $('copy').textContent = ok ? 'Copied' : 'Could not copy, select the lines by hand';
    setTimeout(() => { $('copy').textContent = 'Copy crontab lines'; }, 2000);
  }

  build(); load(); render();
  let raf; addEventListener('resize', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); });
})();
