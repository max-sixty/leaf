const TOTAL = 12, SAT = 8, KEY = 'larderbook-2.6-weekend';
const byNo = Object.fromEntries(ISSUES.map(i => [i.number, i]));
const GUESS = { S: 1, M: 4, L: 12 };
const STEPS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12];
const ALSO = { 41: 97, 52: 79 };   // doing the first closes the second

const GROUPS = [
  ['Things that lose or spoil a recipe', [84, 68, 41, 95]],
  ['While you’re cooking or shopping', [86, 99, 103, 72, 17, 55]],
  ['Getting recipes in', [93, 49, 107]],
  ['Finding them again', [38, 63, 52]],
  ['Passing them on', [60, 88, 70]],
  ['Setting it up, and the words on screen', [76, 101, 29, 47, 74, 105]],
];
const ASIDE = [
  ['Already covered by another job', [97, 79]],
  ['Can’t be done yet', [66]],
  ['Needs Windows', [58, 81]],
  ['Would take the whole weekend', [23, 44, 91, 33, 12, 26]],
];
const NOTES = {
  84: 'Where I’d start. To check it, restore a backup into an empty install and look for the photos.',
  41: 'Also closes #97, the sponge that came out like soup. The servings buttons are fine: import had already turned 1½ cups into 1, and doubling that gave 2. Recipes already imported stay wrong until someone fixes or re-imports them.',
  95: 'This renames photo files people already have, so do #84 first and they’ll have a backup with photos in it.',
  86: 'Browsers only allow the wake lock over https. Anyone opening Larderbook on a plain http home address won’t get it, so the proxy docs (#29) go well with this.',
  93: 'Import only, like #41. Cheaper to do while you have that code open.',
  52: 'Also closes #79, creme brulee. You already have a branch; what’s left is keeping the index in step on edit and delete. Your half-day guess is from before that, so change the hours if you know better.',
  76: 'One letter. Set it to a quarter of an hour once it’s on your list.',
  107: 'Ask sundaybaker for an export file before the weekend so you have something to test on.',
  105: 'limonera will do the words if you show them where they go, so your share may be less than half a day.',
  97: 'Fixed by #41. 1½ was already 1 before the servings buttons saw it.',
  79: 'Fixed by #52. The new search ignores accents, so creme brulee will find crème brûlée.',
  66: 'Marked S, but it needs user accounts (#12) first. mossy tried it and got stuck there.',
};

let state = { picks: [], hours: {} }, cleared = null;
try {
  const s = JSON.parse(localStorage.getItem(KEY));
  if (s && Array.isArray(s.picks)) state = { picks: s.picks.filter(n => byNo[n]), hours: s.hours || {} };
} catch {}

const $ = id => document.getElementById(id);
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const size = n => byNo[n].labels.find(l => l.startsWith('size/')).slice(5);
const hrs = n => state.hours[n] || GUESS[size(n)];
const fmt = h => { const w = Math.floor(h), f = { 0: '', .25: '¼', .5: '½', .75: '¾' }[h - w]; return (w || !f ? w : '') + f + ' h'; };
const month = d => new Date(d + 'T12:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const word = n => ['no', 'one', 'two', 'three'][n] || String(n);

function toggle(n) {
  state.picks = state.picks.includes(n) ? state.picks.filter(x => x !== n) : [...state.picks, n];
  cleared = null; update();
}

function row(n, canAdd) {
  const i = byNo[n], li = el('li', 'job'); li.dataset.n = n;
  const thread = el('div', 'thread', el('p', '', i.body));
  for (const c of i.comments) thread.append(el('p', '', el('b', '', c.by === 'maintainer' ? 'You: ' : c.by + ': '), c.text));
  thread.append(el('p', 'n', `${i.by === 'maintainer' ? 'You' : i.by}, ${month(i.opened)}`));
  const left = el('div', '', el('details', '', el('summary', '', el('span', 't', i.title), ' ', el('span', 'n', '#' + n)), thread));
  if (NOTES[n]) left.append(el('p', 'note', NOTES[n]));
  li.append(left);
  const votes = i.thumbs_up + (i.thumbs_up === 1 ? ' vote' : ' votes');
  if (canAdd) {
    const b = el('button', 'add'); b.type = 'button'; b.onclick = () => toggle(n);
    li.append(el('div', 'h', el('span', 'hv'), el('small', '', votes)), b);
  } else li.append(el('div', 'h', el('small', '', votes)));
  return li;
}
for (const [t, ns] of GROUPS) $('groups').append(el('section', 'group', el('h2', '', t), el('ul', '', ...ns.map(n => row(n, true)))));
for (const [t, ns] of ASIDE) $('aside').append(el('h3', '', t), el('ul', '', ...ns.map(n => row(n, size(n) === 'L'))));

// Work through the picks in order and see which finish by Sunday lunch.
function schedule() {
  let t = 0;
  return state.picks.map(n => { const start = t; t += hrs(n); return { n, start, end: t, part: t > TOTAL ? 2 : start >= SAT ? 1 : 0 }; });
}
const PARTS = ['Saturday', 'Sunday morning', 'Not finished by lunch, so not in 2.6'];

function room(left) {
  const half = Math.floor(left / 4), small = Math.floor(left % 4), bits = [];
  if (half) bits.push(`${word(half)} half-day job${half > 1 ? 's' : ''}`);
  if (small) bits.push(`${word(small)} one-hour job${small > 1 ? 's' : ''}`);
  return bits.length ? `, enough for ${bits.join(' and ')}` : '';
}

function update() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  const plan = schedule(), used = plan.length ? plan.at(-1).end : 0, left = TOTAL - used;

  document.querySelectorAll('.job').forEach(li => {
    const n = +li.dataset.n, b = li.querySelector('.add'); if (!b) return;
    const on = state.picks.includes(n);
    li.classList.toggle('on', on);
    b.textContent = on ? 'Remove' : 'Add';
    b.setAttribute('aria-label', `${on ? 'Remove' : 'Add'} #${n} ${byNo[n].title}`);
    li.querySelector('.hv').textContent = fmt(hrs(n));
  });
  const has84 = state.picks.includes(84);
  $('first').textContent = has84 ? '#84 is on your list' : 'Put #84 first on Saturday';
  $('first').disabled = has84;

  $('strip').replaceChildren(...plan.filter(p => p.start < TOTAL).map(p => {
    const w = Math.min(p.end, TOTAL) - p.start, i = el('i', '', w >= 1 ? '#' + p.n : '');
    i.style.width = w / TOTAL * 100 + '%'; return i;
  }));
  $('status').textContent = !plan.length ? `Nothing picked yet. You have 12 h${room(12)}, or any mix.`
    : left < 0 ? `${fmt(used)} picked, ${fmt(-left)} too many. Take something off, or move what matters up.`
    : left === 0 ? 'All 12 h spoken for.'
    : `${fmt(used)} picked. ${fmt(left)} left${room(left)}.`;
  $('bar').textContent = left < 0 ? `${fmt(-left)} over` : `${fmt(used)} of 12 picked`;

  const active = document.activeElement?.dataset?.k;
  $('list').replaceChildren(...PARTS.map((t, part) => {
    const items = plan.filter(p => p.part === part);
    if (!items.length) return '';
    return el('section', part === 2 ? 'late' : '', el('h3', '', t), el('ol', '', ...items.map(p => item(p))));
  }).filter(Boolean));
  if (active) {
    const b = document.querySelector(`[data-k="${active}"]`) || $('weekend');
    b.focus({ preventScroll: true });
  }

  const p95 = state.picks.indexOf(95), p84 = state.picks.indexOf(84);
  const bad = p95 >= 0 && (p84 < 0 || p84 > p95);
  $('warn').hidden = !bad;
  $('warn').textContent = bad ? '#95 renames everyone’s photo files, and backups don’t include photos until #84 is done. Do #84 first.' : '';
  $('copy').disabled = !plan.length;
  $('clear').disabled = !plan.length && !cleared;
  $('clear').textContent = cleared ? 'Put them back' : 'Clear';
  $('copied').textContent = ''; $('out').hidden = true;
}

function item({ n, start, end }) {
  const idx = state.picks.indexOf(n), h = hrs(n), s = STEPS.indexOf(h);
  const btn = (k, text, label, fn, off) => {
    const b = el('button', k, text); b.type = 'button'; b.dataset.k = n + ':' + k; if (off) b.setAttribute('aria-disabled', 'true');
    b.setAttribute('aria-label', label); b.onclick = () => { if (!off) { fn(); update(); } }; return b;
  };
  const move = d => { const p = state.picks; [p[idx], p[idx + d]] = [p[idx + d], p[idx]]; };
  const sub = [ALSO[n] && `Also closes #${ALSO[n]}`, start < SAT && end > SAT && end <= TOTAL && 'Runs into Sunday'].filter(Boolean).join('. ');
  const li = el('li', '', el('div', 'name', byNo[n].title, ' ', el('span', 'n', '#' + n)));
  if (sub) li.append(el('div', 'sub', sub));
  li.append(el('div', 'ctl',
    btn('less', '−', `Less time for #${n}`, () => state.hours[n] = STEPS[s - 1], s <= 0),
    el('output', '', fmt(h)),
    btn('more', '+', `More time for #${n}`, () => state.hours[n] = STEPS[s + 1], s >= STEPS.length - 1),
    btn('up', '↑', `Move #${n} earlier`, () => move(-1), idx === 0),
    btn('down', '↓', `Move #${n} later`, () => move(1), idx === state.picks.length - 1),
    btn('off', 'Remove', `Remove #${n} from my weekend`, () => { state.picks.splice(idx, 1); })));
  return li;
}

function checklist() {
  const plan = schedule(), out = ['## Larderbook 2.6'];
  ['Saturday', 'Sunday morning', 'If there’s time (not in 2.6 otherwise)'].forEach((t, part) => {
    const items = plan.filter(p => p.part === part);
    if (items.length) out.push('', `### ${t}`, '', ...items.map(p => `- [ ] #${p.n} ${byNo[p.n].title} (${fmt(hrs(p.n))}${ALSO[p.n] ? `, also closes #${ALSO[p.n]}` : ''})`));
  });
  return out.join('\n') + '\n';
}
$('first').onclick = () => { state.picks = [84, ...state.picks.filter(n => n !== 84)]; cleared = null; update(); };
$('clear').onclick = () => {
  if (cleared) { state = cleared; cleared = null; } else { cleared = state; state = { picks: [], hours: {} }; }
  update();
};
$('copy').onclick = async () => {
  const text = checklist();
  try { await navigator.clipboard.writeText(text); $('copied').textContent = 'Copied. Paste it anywhere that takes Markdown.'; }
  catch { $('out').value = text; $('out').hidden = false; $('out').select(); $('copied').textContent = 'Couldn’t reach the clipboard, so here it is to copy yourself.'; }
};
update();
