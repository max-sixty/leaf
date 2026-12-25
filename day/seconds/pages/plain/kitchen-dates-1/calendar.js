// To change a date, edit it here and in index.html. Dates are [first day, last day].
// The optional last item is a shorter label for phones.
const YEAR = 2027;
const JOBS = [
  ['03-08', '03-09', 'work', 'Old kitchen out'],
  ['03-10', '03-12', 'work', 'Marek: electrics and pipes'],
  ['03-15', '03-16', 'work', 'Plastering'],
  ['03-17', '03-23', 'wait', 'Plaster drying'],
  ['03-23', '03-23', 'work', 'Units arrive'],
  ['03-24', '03-25', 'work', 'Neil fits units'],
  ['03-26', '03-29', 'wait', 'Easter, Neil’s off'],
  ['03-30', '03-31', 'work', 'Neil finishes units'],
  ['04-01', '04-01', 'work', 'Worktop measured', 'Measure top'],
  ['04-02', '04-14', 'wait', 'Worktop being made'],
  ['04-15', '04-15', 'work', 'Worktop fitted', 'Fit top'],
  ['04-16', '04-16', 'work key-day', 'Sink and hob in'],
  ['04-19', '04-20', 'work', 'Tiles'],
  ['04-10', '04-17', 'visit', 'Dan’s parents here'],
  ['03-08', '04-16', 'water', 'Water off'],
];
const DAY = 864e5;
const at = s => Date.UTC(YEAR, s.slice(0, 2) - 1, +s.slice(3));
const el = (cls, text, parent) => {
  const e = document.createElement('div');
  e.className = cls; e.textContent = text; parent.append(e);
  return e;
};
const cal = document.getElementById('cal');
const names = el('names', '', cal);
for (const n of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
  names.append(Object.assign(document.createElement('span'), { textContent: n }));
}
const now = new Date();
const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

for (let mon = at('03-08'); mon <= at('04-19'); mon += 7 * DAY) {
  const week = el('week', '', cal);
  const lanes = []; // last occupied column in each row
  const bars = JOBS.map(([a, b, cls, text, short]) => ({
    from: Math.max(0, (at(a) - mon) / DAY), to: Math.min(6, (at(b) - mon) / DAY), cls, text, short,
  })).filter(j => j.from <= j.to);
  for (const j of bars) {
    let lane = lanes.findIndex(end => end < j.from);
    if (lane < 0 || j.cls === 'water' || j.cls === 'visit') lane = lanes.length;
    lanes[lane] = j.to;
    j.row = lane + 2;
  }
  for (let i = 0; i < 7; i++) {
    const d = new Date(mon + i * DAY);
    const label = (i === 0 || d.getUTCDate() === 1)
      ? d.getUTCDate() + (d.getUTCMonth() === 2 ? ' Mar' : ' Apr') : d.getUTCDate();
    const cell = el('day' + (i > 4 ? ' we' : '') + (+d === today ? ' today' : ''), '', week);
    cell.append(Object.assign(document.createElement('b'), { textContent: label }));
    cell.style.gridArea = `1 / ${i + 1} / ${lanes.length + 3} / ${i + 2}`;
  }
  week.style.gridTemplateRows = `var(--head) repeat(${lanes.length}, auto) 5px`;
  for (const j of bars) {
    const bar = el('bar ' + j.cls + (j.short ? ' has-short' : ''), '', week);
    el('long', j.text, bar);
    if (j.short) el('short', j.short, bar);
    bar.style.gridArea = `${j.row} / ${j.from + 1} / auto / ${j.to + 2}`;
  }
}
