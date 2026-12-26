(() => {
const BUDGET = 12, SAT = 8, SIZE = { S: 1, M: 4, L: 12 };
const issues = new Map(window.ISSUES.map(i => [i.number, i]));
const guess = n => SIZE[issues.get(n).labels.find(l => l.startsWith('size/')).slice(5)];

// Doing the key also closes the value.
const COVERS = { 41: 97, 52: 79 };

const GROUPS = [
  ['Stop people losing things', [68, 95]],
  ['Bringing recipes in', [107, 49, 41, 55, 93]],
  ['Finding a recipe', [38, 79, 52, 63]],
  ['Cooking from it', [86, 99, 103, 17, 72]],
  ['Passing recipes on', [88, 70, 60]],
  ['Setting it up, and wording', [74, 29, 105, 47, 101, 76]],
];
const LARGE = [23, 44, 91, 33, 12, 26];
const STUCK = [66, 58, 81];

const NOTES = {
  84: 'Backups have never had the photos in them, and people only find out when they restore one. mossy still had the old disk; the next person might not. It has one thumbs up, so going by votes you\'d never get to it. The hour has to cover restore as well.',
  95: 'This renames photo files people already have. Do #84 first, so they can take a backup with the photos in it.',
  41: 'Looks like it fixes #97 too, the sponge that came out like soup. 1½ cups was saved as 1, so doubling it gave 2. Recipes already imported will stay wrong until they\'re imported again.',
  93: 'Only happens on import, so it could go with #41 if you\'re in there anyway.',
  52: 'Your search-fts branch already does the fast part. What\'s left is keeping the index right when a recipe is edited or deleted. Fixes #79 too.',
  79: 'You get this one free with #52.',
  86: 'A few lines, going by your own comment.',
  103: 'It\'s the 24-hour cookie.',
  105: 'limonera will do the words. Your part is showing them where the words go.',
  76: 'One missing letter, so probably minutes.',
  66: 'Marked S, but it can\'t be done until there are user accounts (#12). mossy tried and gave up for that reason.',
  58: 'Needs Windows.',
  81: 'Needs Windows.',
};

const KEY = 'larderbook-2.6';
let picks = [];               // [{n, h}] in working order
try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (Array.isArray(saved)) picks = saved.filter(p => p && issues.has(p.n) && p.h > 0);
} catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch {} };

const $ = id => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.includes('-') ? e.setAttribute(k, v) : e[k] = v;
  e.append(...kids);
  return e;
}
const has = n => picks.some(p => p.n === n);
const total = () => picks.reduce((s, p) => s + p.h, 0);
const hrs = h => `${+h.toFixed(2)} h`;

/* ---- the things to pick from ---- */
const rows = new Map();

function quote(i) {
  const box = el('div', { className: 'said' });
  const say = (who, text) => box.append(el('p', {}, el('b', { textContent: (who === 'maintainer' ? 'You' : who) + ': ' }), text));
  say(i.by, i.body);
  i.comments.forEach(c => say(c.by, c.text));
  return box;
}
function row(n, fixed) {
  const i = issues.get(n);
  const votes = i.thumbs_up === 1 ? '1 vote' : `${i.thumbs_up} votes`;
  const d = el('details', {}, el('summary', {},
    el('span', { className: 't', textContent: i.title }), ' ',
    el('span', { className: 'm', textContent: `#${n} · ${votes}` })), quote(i));
  if (n === 41) d.append(el('p', { className: 'said', textContent: 'And from #97:' }), quote(issues.get(97)));
  const note = el('p', { className: 'note', textContent: NOTES[n] || '' });
  const li = el('li', { className: 'row' + (fixed ? ' fixed' : '') }, d);
  if (!fixed) {
    const b = el('button', { type: 'button', className: 'add' });
    b.onclick = () => toggle(n);
    li.append(el('span', { className: 'h', textContent: hrs(guess(n)) }), b);
    rows.set(n, { li, b });
  }
  if (NOTES[n]) li.append(note);
  return li;
}
$('lead').append(row(84));
GROUPS.forEach(([name, ns]) => $('groups').append(
  el('section', {}, el('h2', { textContent: name }), el('ul', { className: 'rows' }, ...ns.map(n => row(n))))));
$('large').append(...LARGE.map(n => row(n)));
$('stuck').append(...STUCK.map(n => row(n, true)));

function toggle(n) {
  if (has(n)) picks = picks.filter(p => p.n !== n);
  else {
    const p = { n, h: guess(n) };
    n === 84 ? picks.unshift(p) : picks.push(p);
    if (COVERS[n]) picks = picks.filter(q => q.n !== COVERS[n]);
  }
  update();
}

/* ---- the list, the bar ---- */
function segments() {
  $('sat').replaceChildren(); $('sun').replaceChildren();
  const put = (track, len, from, to, n) => {
    if (to <= from) return;
    const s = el('div', { className: 'seg', textContent: to - from >= .75 ? n : '', title: `#${n} ${issues.get(n).title}` });
    s.style.left = from / len * 100 + '%';
    s.style.width = (to - from) / len * 100 + '%';
    $(track).append(s);
  };
  let at = 0;
  for (const { n, h } of picks) {
    put('sat', SAT, Math.min(at, SAT), Math.min(at + h, SAT), n);
    put('sun', BUDGET - SAT, Math.max(at, SAT) - SAT, Math.min(at + h, BUDGET) - SAT, n);
    at += h;
  }
}
function listItem(p, k) {
  const { title } = issues.get(p.n);
  const btn = (text, label, act, disabled = false) => {
    const b = el('button', { type: 'button', textContent: text, disabled, 'aria-label': `${label}: ${title}` });
    b.dataset.k = `${p.n} ${label}`;
    b.onclick = act;
    return b;
  };
  const move = by => () => { picks.splice(k, 1); picks.splice(k + by, 0, p); update(`${p.n} ${by < 0 ? 'Move up' : 'Move down'}`); };
  const inp = el('input', { type: 'number', min: .5, step: .5, value: p.h, 'aria-label': `Hours for ${title}` });
  inp.oninput = () => { const v = +inp.value; if (v > 0 && v <= 99) { p.h = v; totals(); } };
  inp.onchange = () => { inp.value = p.h; };
  const li = el('li', {}, el('span', { className: 't', textContent: title }),
    el('span', { className: 'also', textContent: `#${p.n}` + (COVERS[p.n] ? `, also closes #${COVERS[p.n]}` : '') }),
    el('div', { className: 'ctl' }, el('label', {}, inp, ' h'),
      btn('↑', 'Move up', move(-1), k === 0),
      btn('↓', 'Move down', move(1), k === picks.length - 1),
      btn('Remove', 'Remove', () => { toggle(p.n); $('list').focus({ preventScroll: true }); })));
  return li;
}
function totals() {
  save();
  segments();
  const left = BUDGET - total();
  document.body.classList.toggle('over', left < 0);
  $('left').textContent = !picks.length ? '12 h to fill'
    : left < 0 ? `${hrs(-left)} over. Something has to go.`
    : left === 0 ? 'Full. That\'s your weekend.'
    : left < 1 ? `${hrs(left)} left`
    : left < 4 ? `${hrs(left)} left, so 1 h jobs only`
    : `${hrs(left)} left`;
  $('jump').textContent = `Your list (${picks.length})`;
  for (const [n, r] of rows) {
    const on = has(n), free = n === 79 && has(52);
    r.li.classList.toggle('nofit', !on && !free && guess(n) > left);
    r.b.textContent = free ? 'With #52' : on ? 'Added' : 'Add';
    r.b.disabled = free;
    r.b.setAttribute('aria-pressed', on);
    r.b.setAttribute('aria-label', `${r.b.textContent}: ${issues.get(n).title}`);
  }
  $('copied').textContent = '';
  $('plain').hidden = true;
}
function update(focus) {
  $('picks').replaceChildren(...picks.map(listItem));
  $('empty').hidden = !!picks.length;
  $('foot').hidden = !picks.length;
  totals();
  if (focus) {
    let b = document.querySelector(`[data-k="${focus}"]`);
    if (b?.disabled) b = [...b.parentNode.querySelectorAll('button')].find(x => !x.disabled);
    b?.focus();
  }
}
const asText = () => ['Larderbook 2.6', '',
  ...picks.map(p => `- [ ] #${p.n} ${issues.get(p.n).title} (${hrs(p.h)})` + (COVERS[p.n] ? `, also closes #${COVERS[p.n]}` : '')),
  '', `${hrs(total())} of ${BUDGET}`].join('\n');
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(asText()); $('copied').textContent = 'Copied'; }
  catch {
    $('plain').value = asText(); $('plain').hidden = false; $('plain').select();
    $('copied').textContent = 'Copy it from here';
  }
};
update();
})();
