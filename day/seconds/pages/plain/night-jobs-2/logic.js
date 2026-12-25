/* Schedule rules, no DOM. Minutes are counted from midnight UTC; the evening before is negative. */
const NJ = (() => {
  const WIN_START = -180, WIN_END = 360, LIMIT = 2;
  const SUMMER = 240, WINTER = 300; // 6:00 in Gdańsk, as minutes UTC
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const MAXDAY = [31,29,31,30,31,30,31,31,30,31,30,31];

  const JOBS = [
    { id:'backup_full',    start:60,  min:95,  big:true,  on:'daily' },
    { id:'sync_suppliers', start:90,  min:40,  big:false, on:'daily' },
    { id:'stock_recount',  start:120, min:70,  big:true,  on:'daily' },
    { id:'invoices_pdf',   start:135, min:25,  big:false, on:'daily' },
    { id:'reindex_search', start:150, min:55,  big:true,  on:'daily' },
    { id:'sales_rollup',   start:180, min:45,  big:true,  on:'daily' },
    { id:'vacuum_tables',  start:180, min:150, big:true,  on:'sunday' },
    { id:'report_email',   start:210, min:5,   big:false, on:'daily', needs:'sales_rollup' },
    { id:'archive_year',   start:240, min:120, big:true,  on:'yearly' },
    { id:'price_feed',     start:0,   min:3,   big:false, on:'quarter' },
  ];
  const plan = (starts = {}, date = { d:30, m:2 }) => ({
    start: Object.fromEntries(JOBS.map(j => [j.id, starts[j.id] ?? j.start])),
    min: Object.fromEntries(JOBS.map(j => [j.id, j.min])),
    date: { ...date }, extra: 0,
  });
  const current = () => plan();
  const suggested = () => plan({ stock_recount:60, sales_rollup:175, report_email:230, vacuum_tables:-120, archive_year:-120 }, { d:28, m:2 });

  const NIGHTS = [
    { id:'week', name:'Monday to Saturday' },
    { id:'sun', name:'Sunday' },
    { id:'arch', name:'Archive night' },
    { id:'archsun', name:'Archive on a Sunday' },
  ];
  const isSunday = n => n === 'sun' || n === 'archsun';
  const isArchive = n => n === 'arch' || n === 'archsun';
  const dateExists = ({ d, m }) => d >= 1 && d <= MAXDAY[m - 1];

  const fmt = t => {
    const x = ((Math.round(t) % 1440) + 1440) % 1440;
    return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
  };
  const parse = s => {
    const m = /^\s*(\d{1,2})[:.]?(\d{2})\s*$/.exec(s);
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    let t = +m[1] * 60 + +m[2];
    if (t >= 1440 + WIN_START) t -= 1440;
    return t >= WIN_START && t < WIN_END ? t : null;
  };

  // 6:00 Gdańsk on a given UTC calendar day, in minutes UTC
  const deadlineOn = day => {
    const h = +new Intl.DateTimeFormat('en-GB', { timeZone:'Europe/Warsaw', hour:'2-digit', hourCycle:'h23' })
      .format(new Date(day.getTime() + 5 * 3600e3));
    return (6 - (h - 5)) * 60;
  };
  // The next morning that ends an archive night, on a Sunday or not
  const nextArchive = (p, sunday, now = new Date()) => {
    if (!dateExists(p.date)) return null;
    const { d, m } = p.date, s = p.start.archive_year;
    for (let y = now.getUTCFullYear(), i = 0; i < 60; i++, y++) {
      const day = new Date(Date.UTC(y, m - 1, d));
      if (day.getUTCDate() !== d) continue; // 29 Feb
      const begins = new Date(day.getTime() + (s < 0 ? s + 1440 : s) * 60e3);
      if (begins <= now) continue;
      const morning = new Date(day.getTime() + (s < 0 ? 864e5 : 0));
      if ((morning.getUTCDay() === 0) === sunday) return morning;
    }
    return null;
  };

  const runs = (p, night, extra = p.extra) => JOBS
    .filter(j => j.on === 'daily' || (j.on === 'sunday' && isSunday(night)) ||
                 (j.on === 'yearly' && isArchive(night) && dateExists(p.date)))
    .map(j => {
      const s = p.start[j.id];
      return { id:j.id, big:j.big, on:j.on, needs:j.needs, s, e: s + Math.round(p.min[j.id] * (100 + extra)) / 100 };
    });

  // How many big jobs run at once, as steps
  const load = rs => {
    const big = rs.filter(r => r.big);
    const cuts = [...new Set(big.flatMap(r => [r.s, r.e]))].sort((a, b) => a - b);
    return cuts.slice(0, -1).map((a, i) => ({ s:a, e:cuts[i + 1], ids:big.filter(r => r.s <= a && r.e > a).map(r => r.id) }));
  };

  const check = (p, night, extra = p.extra, now) => {
    const rs = runs(p, night, extra), out = [], ld = load(rs);
    const over = [];
    for (const g of ld.filter(g => g.ids.length > LIMIT)) {
      const last = over[over.length - 1];
      if (last && last.e === g.s) { last.e = g.e; last.varies ||= g.ids.length !== last.max; last.max = Math.max(last.max, g.ids.length); g.ids.forEach(i => last.ids.add(i)); }
      else over.push({ s:g.s, e:g.e, max:g.ids.length, ids:new Set(g.ids) });
    }
    over.forEach(o => out.push({ kind:'overload', s:o.s, e:o.e, max:o.max, varies:!!o.varies, ids:[...o.ids] }));
    for (const r of rs) {
      if (!r.needs) continue;
      const n = rs.find(x => x.id === r.needs);
      if (r.s < n.e) out.push({ kind:'needs', id:r.id, needs:n.id, s:r.s, ready:n.e });
    }
    let deadlines = [{ t:SUMMER, label:'summer' }, { t:WINTER, label:'winter' }];
    if (isArchive(night)) {
      if (!dateExists(p.date)) out.unshift({ kind:'never' });
      const m = nextArchive(p, isSunday(night), now);
      if (m) { const t = deadlineOn(m); deadlines = [{ t, label: t === SUMMER ? 'summer' : 'winter' }]; }
    }
    for (const r of rs) {
      const missed = deadlines.filter(d => r.e > d.t);
      if (missed.length) out.push({ kind:'late', id:r.id, e:r.e, summerOnly: missed.length === 1 && deadlines.length === 2 });
    }
    return { runs:rs, load:ld, problems:out, deadlines };
  };
  const holds = (p, night) => {
    if (check(p, night, 0).problems.length) return null;
    let x = 0;
    while (x < 100 && !check(p, night, x + 1).problems.length) x++;
    return x;
  };

  const cron = (p, id) => {
    const j = JOBS.find(j => j.id === id), s = p.start[id];
    if (j.on === 'quarter') return '*/15 * * * *';
    const t = ((s % 1440) + 1440) % 1440, hm = `${t % 60} ${Math.floor(t / 60)}`;
    if (j.on === 'sunday') return `${hm} * * ${s < 0 ? 6 : 0}`;
    if (j.on === 'yearly') return `${hm} ${p.date.d} ${p.date.m} *`;
    return `${hm} * * *`;
  };
  return { WIN_START, WIN_END, LIMIT, SUMMER, WINTER, MONTHS, JOBS, NIGHTS, current, suggested, isSunday, isArchive,
           dateExists, fmt, parse, nextArchive, check, holds, cron };
})();
if (typeof module !== 'undefined') module.exports = NJ;
