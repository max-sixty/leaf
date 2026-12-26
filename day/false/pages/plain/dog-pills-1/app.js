// The three tub times, 8 hours apart. Change them here (and in "The tub" in index.html).
const TUB_TIMES = { morning: '7am', afternoon: '3pm', night: '11pm' };

// All dates are days in January 2027.
const FIRST = 8, LAST = 17;
const TUB_UNTIL = 10, LIQUID_UNTIL = 12, BOX_UNTIL = 15, STITCHES = 15;

const NOTES = {
  8: ['First day. Check with us what he’s already had before we set off.'],
  10: ['Last day of regular ones from the tub. After tonight it’s only if he seems sore.'],
  11: ['The box should run out after breakfast tomorrow. If there isn’t a second lot with his things, ring the vets today and ask for enough to last until Friday breakfast.'],
  12: ['Last day of the liquid.', 'The box should run out this morning. Carry on from the second lot at teatime. If you haven’t got one, ring the vets today.'],
  13: ['The liquid is finished. Don’t give any more, even if there’s some left.'],
  14: ['Vets tomorrow at 10.20am to have his stitches out.'],
  15: ['Stitches out today, 10.20am at the vets. The cone stays on until they’re out.', 'Breakfast is the last one from the box.'],
  16: ['The box and the liquid are both finished.'],
  17: ['We’re back today.'],
};

const $ = id => document.getElementById(id);
const dateOf = d => new Date(2027, 0, d);
const weekday = (d, style = 'long') => dateOf(d).toLocaleDateString('en-GB', { weekday: style });

function todayInStay() {
  const n = new Date();
  return n.getFullYear() === 2027 && n.getMonth() === 0 && n.getDate() >= FIRST && n.getDate() <= LAST ? n.getDate() : null;
}
function openingDay() {
  return todayInStay() ?? (new Date() < dateOf(FIRST) ? FIRST : LAST);
}

const row = (kind, title, detail) =>
  `<li><svg class="ico ${kind}" aria-hidden="true"><use href="#i-${kind}"/></svg><div><b>${title}</b><span>${detail}</span></div></li>`;
const slot = (title, rows) => rows.length ? `<div class="slot"><h3>${title}</h3><ul>${rows.join('')}</ul></div>` : '';

function plan(d) {
  const tub = d <= TUB_UNTIL, box = d <= BOX_UNTIL;
  const boxRow = row('box', '1 from the box', 'Clavaseptin, in cheese, with food');
  const tubRow = row('tub', '1 from the tub', 'Gabapentin, in cheese');
  const leg = row('leg', 'Look at his leg', 'Red, hot or weeping? Ring the vets');

  const morning = [];
  if (box) morning.push(boxRow);
  if (tub) morning.push(tubRow);
  if (d <= LIQUID_UNTIL) morning.push(row('liquid', 'Liquid, up to the 24kg line', 'Meloxicam, with his breakfast'));
  morning.push(leg);

  return slot(tub ? `Breakfast, ${TUB_TIMES.morning}` : 'Breakfast', morning)
    + slot('10.20am', d === STITCHES ? [row('vet', 'Stitches out', 'At the vets')] : [])
    + slot(TUB_TIMES.afternoon, tub ? [tubRow] : [])
    + slot('Teatime', d < BOX_UNTIL ? [boxRow] : [])
    + slot(tub ? `Bedtime, ${TUB_TIMES.night}` : 'Bedtime', tub ? [tubRow, leg] : [leg])
    + slot('Only if he seems sore', tub ? [] : [row('tub', '1 from the tub', 'Gabapentin, in cheese. Leave 8 hours before another')])
    + slot('During the day', [`<li style="display:block"><b>4 walks, 5 minutes each</b><span>On the lead. ${d < STITCHES ? 'Cone on day and night. ' : ''}No stairs, no sofa</span></li>`]);
}

let shown, lastToday;

function show(d) {
  const today = todayInStay();
  shown = d;
  lastToday = today;
  $('day-label').textContent = d === today ? 'Today' : today === null ? '' : d === today + 1 ? 'Tomorrow' : d < today ? 'Already gone' : 'Coming up';
  $('day-title').textContent = `${weekday(d)} ${d} January`;
  $('back').hidden = today === null || d === today;
  $('notes').innerHTML = (NOTES[d] || []).map(t => `<p class="note">${t}</p>`).join('');
  $('plan').innerHTML = plan(d);
  let days = '';
  for (let i = FIRST; i <= LAST; i++) {
    days += `<button type="button" data-day="${i}" aria-pressed="${i === d}" class="${i === today ? 'now' : ''}" aria-label="${weekday(i)} ${i} January${i === today ? ', today' : ''}">${weekday(i, 'short')}<b>${i}</b></button>`;
  }
  $('days').innerHTML = days;
}

function pick(d) {
  show(d);
  $('day-title').focus({ preventScroll: true });
  $('day').scrollIntoView();
}

// Light up whichever number answers right now.
function phones() {
  const n = new Date(), h = n.getHours();
  const open = n.getDay() !== 0 && h >= 8 && h < 19;
  $('call-day').classList.toggle('use', open);
  $('call-night').classList.toggle('use', !open);
  $('bar').href = open ? 'tel:01632960118' : 'tel:01632960954';
  $('bar-info').textContent = open ? '01632 960118, open until 7pm' : '01632 960954, out of hours';
}

// The page may be left open overnight, so move on when the date does.
function refresh() {
  phones();
  if (todayInStay() !== lastToday) show(openingDay());
}

$('days').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b) pick(Number(b.dataset.day));
});
$('back').addEventListener('click', () => pick(openingDay()));
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
window.addEventListener('pageshow', refresh);
setInterval(refresh, 30000);

show(openingDay());
phones();
