// Draws the calendar from the dated rows in the list, so the two can't disagree.
const DAY = 864e5;
const parse = s => Date.parse(s + 'T00:00Z');
const iso = t => new Date(t).toISOString().slice(0, 10);
const between = (d, a, b) => d >= a && d <= b;

const WATER_OFF = ['2027-03-08', '2027-04-16'];
const GUESTS = ['2027-04-10', '2027-04-17'];
const HOLIDAYS = { '2027-03-26': 'Good Friday', '2027-03-29': 'Easter Mon' };

const days = {};
for (const li of document.querySelectorAll('#steps li[data-label]')) {
  const { from, to, label, kind = 'work' } = li.dataset;
  const list = li.dataset.days ? li.dataset.days.split(' ') : [];
  if (from) for (let t = parse(from); t <= parse(to); t += DAY) list.push(iso(t));
  for (const d of list) days[d] = { label, kind }; // later rows win: delivery sits on the last drying day
}

const now = new Date();
const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
const body = document.querySelector('#cal tbody');
let row;
for (let t = parse('2027-03-08'), i = 0; i < 49; i++, t += DAY) {
  if (i % 7 === 0) row = body.insertRow();
  const d = iso(t), date = new Date(t), cell = row.insertCell();
  const entry = days[d];
  const text = entry?.label ?? HOLIDAYS[d] ?? '';
  const add = (tag, cls, content = '') => {
    const el = document.createElement(tag);
    el.className = cls; el.textContent = content; cell.append(el);
  };
  cell.className = entry?.kind ?? (i % 7 > 4 || HOLIDAYS[d] ? 'off' : 'free');
  const month = date.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
  add('span', 'num', date.getUTCDate() + (i === 0 || date.getUTCDate() === 1 ? ' ' + month : ''));
  add('span', 'lab', text);
  if (between(d, ...WATER_OFF)) { add('i', 'bar water'); add('span', 'sr', ', no water'); }
  if (between(d, ...GUESTS)) { add('i', 'bar guests'); add('span', 'sr', ', Dan’s parents here'); }
  if (d === today) { cell.classList.add('today'); cell.setAttribute('aria-current', 'date'); }
}
