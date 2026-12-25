// Change Otto's dose times here. The three "tub" times must stay 8 hours apart.
const TIMES = { breakfast: '7am', afternoon: '3pm', tea: '7pm', night: '11pm' };

const FIRST = 8, LAST = 17;               // January 2027
const BOX_LAST = 15, LIQUID_LAST = 12, TUB_LAST = 10, VET_DAY = 15;
const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayName = d => NAMES[new Date(Date.UTC(2027, 0, d)).getUTCDay()];
const $ = id => document.getElementById(id);

// UK time, whatever the phone is set to.
function ukNow() {
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric',
    day: 'numeric', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach(x => { p[x.type] = +x.value; });
  const stamp = Date.UTC(p.year, p.month - 1, p.day);
  return { offset: Math.round((stamp - Date.UTC(2027, 0, 1)) / 864e5) + 1, hour: p.hour, weekday: new Date(stamp).getUTCDay() };
}

const cheese = '<span class="incheese">in cheese <svg aria-hidden="true"><use href="#i-cheese"/></svg></span>';
const dose = (icon, name, how) =>
  `<div class="dose"><svg class="pic" aria-hidden="true"><use href="#i-${icon}"/></svg><p><b>${name}</b>${how}</p></div>`;
const box = () => dose('box', 'The box: Clavaseptin', `Give 1 tablet, ${cheese}`);
const liquid = () => dose('bottle', 'The liquid: Meloxicam', 'Syringe filled to the 24kg line');
const tub = () => dose('tub', 'The tub: Gabapentin', `Give 1, ${cheese}`);
const slot = (title, sub, body) =>
  body ? `<div class="slot"><h3>${title}${sub ? ` <span>${sub}</span>` : ''}</h3>${body}</div>` : '';

const NOTES = {
  8: 'We leave today. Start with whatever is next due after we’ve gone.',
  10: 'Last day of regular tablets from the tub. From tomorrow, only if he seems sore.',
  11: 'Check there’s a second box of Clavaseptin. The first runs out tomorrow. If there isn’t one, ring the vets today for more.',
  12: 'Last day of the liquid. The first box of Clavaseptin runs out today, so go on to the second.',
  14: 'His stitches come out tomorrow, 10.20am at the vets.',
  17: 'We’re back today. Just carry on until we’re home.'
};

function dayHTML(d) {
  let h = '';
  if (d === VET_DAY) h += '<p class="note appt"><b>10.20am: at the vets</b>Otto’s stitches come out. Give him his breakfast tablet first. It’s the last one from the box.</p>';
  if (NOTES[d]) h += `<p class="note">${NOTES[d]}</p>`;
  const b = d <= BOX_LAST, t = d <= TUB_LAST;
  h += slot(TIMES.breakfast, 'with breakfast', (b ? box() : '') + (d <= LIQUID_LAST ? liquid() : '') + (t ? tub() : ''));
  h += slot(TIMES.afternoon, '', t ? tub() : '');
  h += slot(TIMES.tea, 'with tea', d < BOX_LAST ? box() : '');
  h += slot(TIMES.night, '', t ? tub() : '');
  if (!t) h += slot('Only if he seems sore', '', dose('tub', 'The tub: Gabapentin', `Give 1, ${cheese}<br>At least 8 hours between them.`));
  const cone = d < VET_DAY ? 'Cone on, all day and all night' : d === VET_DAY ? 'Cone on until the stitches are out' : 'No cone now the stitches are out';
  h += slot('Through the day', '', `<ul><li>4 walks on the lead, 5 minutes each</li><li>Look at his leg, morning and night</li><li>${cone}</li><li>No stairs, no sofa</li></ul>`);
  return h;
}

let shown, lastToday;

function show(d, move) {
  shown = d;
  const today = ukNow().offset;
  $('day-title').textContent = `${dayName(d)} ${d} January`;
  const flag = $('day-flag');
  flag.textContent = '';
  if (d === today) flag.textContent = 'Today';
  else if (today >= FIRST && today <= LAST) {
    flag.textContent = d === today + 1 ? 'Tomorrow' : 'Not today';
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = 'Back to today';
    back.onclick = () => show(ukNow().offset, true);
    flag.append(back);
  } else if (today < FIRST && d === FIRST) flag.textContent = 'His first day with you';
  $('day-body').innerHTML = dayHTML(d);
  for (const b of $('days').children) {
    const n = +b.dataset.d;
    b.setAttribute('aria-pressed', n === d);
    b.setAttribute('aria-label', `${dayName(n)} ${n} January${n === today ? ', today' : ''}`);
  }
  if (move) { $('day').scrollIntoView(); $('day-title').focus({ preventScroll: true }); }
}

function refresh() {
  const n = ukNow();
  const open = n.weekday !== 0 && n.hour >= 8 && n.hour < 19;
  for (const [id, on] of [['call-day', open], ['call-ooh', !open]]) {
    $(id).classList.toggle('now', on);
    $(id).querySelector('em').hidden = !on;
  }
  // Left open overnight, the page moves on to the new day by itself.
  if (n.offset !== lastToday) {
    lastToday = n.offset;
    show(Math.min(LAST, Math.max(FIRST, n.offset)));
  }
}

for (let d = FIRST; d <= LAST; d++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.d = d;
  b.innerHTML = `${dayName(d).slice(0, 3)}<b>${d}</b>`;
  b.onclick = () => show(d, true);
  $('days').append(b);
}
$('picker').hidden = false;
refresh();
setInterval(refresh, 30000);
// Reopening the page always lands on today.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else { if (Date.now() - hiddenAt > 6e5) lastToday = null; refresh(); }
});
window.addEventListener('pageshow', e => { if (e.persisted) { lastToday = null; refresh(); } });
