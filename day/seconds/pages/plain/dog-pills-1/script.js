// TIMES: change these if Otto is already on different gabapentin times.
// Keep them 8 hours apart. The first is given with breakfast, the last at bedtime.
const GABAPENTIN_TIMES = ['7am', '3pm', '11pm'];

// Dates are all January 2027.
const FIRST = 8, LAST = 17;             // Pam's days
const CLAV_LAST = 15;                   // last tablet is breakfast that day
const MELOX_LAST = 12;
const GABA_LAST = 10;                   // after this, only if sore
const STITCHES = 15;

const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekday = d => NAMES[new Date(2027, 0, d).getDay()];
const $ = id => document.getElementById(id);

const CHEESE = '<span class="cheese">in cheese</span>';
const item = (icon, name, detail, last) =>
  `<li><svg class="icon" aria-hidden="true"><use href="#i-${icon}"/></svg><div><strong>${name}</strong>` +
  `<p>${detail}</p>${last ? `<p class="last">${last}</p>` : ''}</div></li>`;
const group = (title, items) => items.length ? `<h3>${title}</h3><ul class="items">${items.join('')}</ul>` : '';
const note = text => `<p class="note">${text}</p>`;

const leg = item('eye', 'Look at his leg', 'Red, hot or weeping? <a href="#vets">Ring the vets</a>');
const clav = last => item('box', 'Clavaseptin', `1 tablet from the box, ${CHEESE}`, last);
const gaba = last => item('tub', 'Gabapentin', `1 tablet from the tub, ${CHEESE}`, last);

function dayHTML(d) {
  const [am, pm, night] = GABAPENTIN_TIMES;
  const regular = d <= GABA_LAST;
  const at = t => regular ? `, ${t}` : '';
  let h = '';

  if (d === FIRST) h += note('Before we go, check with us which of today’s he’s already had.');
  if (d === STITCHES - 1) h += note('Tomorrow he’s due at the vets at 10.20am to have his stitches out.');
  if (d === LAST) h += note('We’re back today.');
  if (d >= 11 && d <= 13) h += note('One box of Clavaseptin runs out on Tuesday 12th. He needs it until Friday morning, so if there isn’t a second box, ring the vets for more.');

  const breakfast = [];
  if (d <= CLAV_LAST) breakfast.push(clav(d === CLAV_LAST && 'This is the last one.'));
  if (d <= MELOX_LAST) breakfast.push(item('syringe', 'Meloxicam', 'Liquid, up to the 24kg line on the syringe', d === MELOX_LAST && 'This is the last one.'));
  if (regular) breakfast.push(gaba());
  breakfast.push(leg);
  h += group(`${d > CLAV_LAST ? 'Morning' : 'With his breakfast'}${at(am)}`, breakfast);

  if (d === STITCHES) h += group('10.20am, at the vets', [item('scissors', 'Stitches out', 'Keep his cone on until they’re out. After that it can come off.')]);
  if (regular) h += group(`Afternoon, ${pm}`, [gaba()]);
  if (d < CLAV_LAST) h += group('With his tea', [clav()]);
  h += group(`Bedtime${at(night)}`, [
    ...(regular ? [gaba(d === GABA_LAST && 'Last regular one. From tomorrow, only if he seems sore.')] : []), leg]);
  h += group('Spread through the day', [item('paw', '4 short walks', '5 minutes each, on the lead')]);
  if (!regular) h += group('Only if he seems sore', [item('tub', 'Gabapentin', `1 tablet from the tub, ${CHEESE}. Then at least 8 hours before another.`)]);
  return h;
}

function todayInStay() {
  const n = new Date();
  const d = n.getDate();
  return n.getFullYear() === 2027 && n.getMonth() === 0 && d >= FIRST && d <= LAST ? d : null;
}

let today, shown;
function show(d) {
  shown = d;
  $('day-when').textContent = d === today ? 'Today' : !today ? '' : d === today + 1 ? 'Tomorrow, not today' : d > today ? 'Looking ahead, not today' : 'Looking back, not today';
  $('day-title').textContent = `${weekday(d)} ${d} January`;
  $('day-body').innerHTML = dayHTML(d);
  $('to-today').hidden = !today || d === today;
  $('day').classList.toggle('other', !!today && d !== today);
  for (const b of $('days').children) {
    const n = +b.dataset.d;
    b.setAttribute('aria-pressed', n === d);
    b.classList.toggle('today', n === today);
  }
}
function pick(d) {
  show(d);
  $('day').scrollIntoView();
  $('day-title').focus({ preventScroll: true });
}
function openOnToday() {
  today = todayInStay();
  show(today || FIRST);
}

for (let d = FIRST; d <= LAST; d++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.d = d;
  b.setAttribute('aria-label', `${weekday(d)} ${d} January`);
  b.innerHTML = `<span>${weekday(d).slice(0, 3)}</span>${d}`;
  b.onclick = () => pick(d);
  $('days').append(b);
}
$('picker').hidden = false;
$('to-today').onclick = () => { today = todayInStay(); pick(today || FIRST); };
openOnToday();

// A phone keeps old tabs open for days: never leave yesterday's list up.
let left = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) left = Date.now();
  else if (todayInStay() !== today || (shown !== today && Date.now() - left > 6e5)) openOnToday();
});
setInterval(() => { if (todayInStay() !== today) openOnToday(); }, 30000);
