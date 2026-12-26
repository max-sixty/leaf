/* Schedule rules, no DOM here. All times are minutes from 00:00 UTC of the
   morning in question; negative numbers are the evening before. */
(function (root) {
  const JOBS = [
    { id: 'backup_full',    dur: 95,  big: true,  start: 60,  on: 'daily' },
    { id: 'sync_suppliers', dur: 40,  big: false, start: 90,  on: 'daily' },
    { id: 'stock_recount',  dur: 70,  big: true,  start: 120, on: 'daily' },
    { id: 'invoices_pdf',   dur: 25,  big: false, start: 135, on: 'daily' },
    { id: 'reindex_search', dur: 55,  big: true,  start: 150, on: 'daily' },
    { id: 'sales_rollup',   dur: 45,  big: true,  start: 180, on: 'daily' },
    { id: 'vacuum_tables',  dur: 150, big: true,  start: 180, on: 'sunday' },
    { id: 'report_email',   dur: 5,   big: false, start: 210, on: 'daily', needs: 'sales_rollup' },
    { id: 'archive_year',   dur: 120, big: true,  start: 240, on: 'yearly', min: 0 },
  ];
  const LIMIT = 2;                       // big jobs the machine can take
  const MIN = -120, MAX = 345;           // allowed starts: 22:00 to 05:45
  const SUMMER = 240, WINTER = 300;      // 06:00 in Gdańsk, in UTC minutes

  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

  const fmt = m => {
    const t = ((Math.round(m) % 1440) + 1440) % 1440;
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };
  // "23:15" -> -45, "01:30" -> 90, nonsense -> null
  const parse = s => {
    const m = /^\s*(\d{1,2})[:.]?(\d{2})\s*$/.exec(s);
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    const t = +m[1] * 60 + +m[2];
    return t >= 720 ? t - 1440 : t;
  };

  // Next real calendar dates for a day/month, skipping years without it.
  function occurrences(day, month, from, count) {
    const out = [];
    for (let y = from.getUTCFullYear(); y < from.getUTCFullYear() + 41 && out.length < count; y++) {
      const d = new Date(Date.UTC(y, month - 1, day));
      if (d.getUTCMonth() === month - 1 && d.getUTCDate() === day && d >= from) out.push(d);
    }
    return out;
  }
  // 06:00 in Gdańsk on that date, as UTC minutes
  function deadlineOn(date) {
    const at = new Date(date.getTime() + SUMMER * 60000);
    const h = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', hourCycle: 'h23' }).format(at);
    return h === 6 ? SUMMER : WINTER;
  }

  function runsOn(job, night, date) {
    if (job.on === 'daily') return true;
    if (job.on === 'sunday') return night === 'sunday' || (night === 'archive' && !!date && date.getUTCDay() === 0);
    return night === 'archive' && !!date;
  }

  function evaluate(starts, night, stretch, date) {
    const k = 1 + stretch / 100;
    const spans = {};
    for (const j of JOBS) spans[j.id] = { from: starts[j.id], to: starts[j.id] + j.dur * k, runs: runsOn(j, night, date) };
    const active = JOBS.filter(j => spans[j.id].runs);
    const bigs = active.filter(j => j.big);

    const cuts = [...new Set(bigs.flatMap(j => [spans[j.id].from, spans[j.id].to]))].sort((a, b) => a - b);
    const load = [], crowds = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const from = cuts[i], to = cuts[i + 1];
      const ids = bigs.filter(j => spans[j.id].from <= from && spans[j.id].to >= to).map(j => j.id);
      const prev = load[load.length - 1];
      if (prev && prev.to === from && prev.n === ids.length) prev.to = to;
      else load.push({ from, to, n: ids.length });
      if (ids.length > LIMIT) {
        const c = crowds[crowds.length - 1];
        if (c && c.to === from) { c.to = to; c.max = Math.max(c.max, ids.length); ids.forEach(x => c.jobs.includes(x) || c.jobs.push(x)); }
        else crowds.push({ type: 'crowd', from, to, max: ids.length, jobs: ids });
      }
    }

    const problems = [...crowds];
    for (const j of active) {
      if (j.needs && spans[j.id].from < spans[j.needs].to)
        problems.push({ type: 'order', job: j.id, needs: j.needs, from: spans[j.id].from, ready: spans[j.needs].to });
    }
    const fixed = night === 'archive' && date ? deadlineOn(date) : null;
    for (const j of active) {
      const end = spans[j.id].to;
      if (end > (fixed ?? SUMMER)) problems.push({ type: 'late', job: j.id, end, fixed, summerOnly: !fixed && end <= WINTER });
    }
    return { spans, load, crowds, problems };
  }

  // Largest whole % every job can run over its average with no problem; -1 if already broken.
  function tolerance(starts, date) {
    const nights = date ? ['week', 'sunday', 'archive'] : ['week', 'sunday'];
    let p = -1;
    while (p < 200 && nights.every(n => !evaluate(starts, n, p + 1, date).problems.length)) p++;
    return p;
  }

  function cron(job, start, day, month) {
    const t = ((start % 1440) + 1440) % 1440;
    const hm = (t % 60) + ' ' + Math.floor(t / 60);
    if (job.on === 'daily') return hm + ' * * *';
    // Sunday morning's job is Saturday's cron day when it starts before midnight
    if (job.on === 'sunday') return hm + ' * * ' + (start < 0 ? 6 : 0);
    return hm + ' ' + day + ' ' + month + ' *';
  }

  root.Schedule = { JOBS, LIMIT, MIN, MAX, SUMMER, WINTER, MONTHS, DAYS, fmt, parse, occurrences, deadlineOn, evaluate, tolerance, cron };
})(typeof window === 'undefined' ? globalThis : window);
