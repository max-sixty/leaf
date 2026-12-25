(() => {
const HOURS = {S:1, M:4, L:12};
const byN = new Map(ISSUES.map(i => [i.number, i]));
const guess = n => HOURS[byN.get(n).labels.find(l => l.startsWith('size/')).slice(5)];
// Picking the key also closes the value.
const CLOSES = {41:97, 52:79};

const GROUPS = [
 ['People are losing things', '', {
  84:'The backup zip only holds the database. Restore has to put the photos back too.',
  68:'Delete is right beside Edit and there’s no undo. Someone lost a family recipe this way.',
  95:'Photo files are named after the recipe title, so the second “Apple cake” replaces the first one’s photo. Existing files need renaming too.'}],
 ['Recipes come in wrong, or not at all', '', {
  41:'½ and the like are dropped, so 1½ cups becomes 1. This is also why doubling goes wrong in #97, so one fix closes both. Recipes already imported stay wrong until they’re imported again.',
  49:'About one link in five fails. Nobody has found the cause yet, so half a day is a shakier guess here.',
  93:'Imports write “500 G flour”. Handy to do alongside #41 if you’re in the import code anyway.',
  107:'Someone has 600 recipes waiting. Ask them for an export file before the weekend so you have something to test with.'}],
 ['In the kitchen', '', {
  86:'A few lines, as you said. But browsers only allow it over https, so it won’t work for anyone opening Larderbook on a plain http address.',
  99:'You can make a shopping list but not cross things off it.',
  103:'The login cookie lasts 24 hours, and you said there’s no good reason for that.',
  17:'For cooking at night.',
  72:'Tap “20 minutes” in a step to start a timer.',
  55:'Drag ingredients into order after an import.'}],
 ['Finding a recipe', '', {
  52:'You’ve already started: the search-fts branch is fast, and what’s left is keeping the index right after edits and deletes. It also fixes “creme brulee” (#79). Check part-words: “berry” finds strawberry today and may stop doing so.',
  38:'It’s only A to Z now, so last week’s recipe is hard to find.',
  63:'Every tag page’s browser tab just says “Larderbook”.'}],
 ['Paper and sharing', '', {
  60:'The photo fills page one, so every recipe takes two sheets.',
  88:'A link for one recipe, instead of sending screenshots.',
  70:'One PDF of everything, for relatives who won’t use a website.'}],
 ['Installing it', '', {
  29:'A paragraph on BASE_URL and an nginx example. It cost someone an evening.',
  101:'It dies with a syntax error on 3.10 and the README doesn’t say why.',
  74:'The build tools are still in the image. A second build stage would drop most of it.'}],
 ['Words and languages', '', {
  76:'“Prefered” should be “Preferred”. It counts as an hour here because it’s an S, but you can lower that once it’s on your list.',
  47:'“Zur Einkaufsliste hinzufügen” sticks out of its button.',
  105:'Limonera will do the words if you show them where they go. Replying with that might be all you need to do this weekend.'}]
];
const BIG = ['Or one big one, and nothing else', 'You sized each of these as a weekend by itself, so any one takes all 12 hours and is the whole of 2.6.', {
  23:'The most wanted thing on the list. iPhone and Android, with offline.',
  44:'Drag recipes onto days and get one shopping list.',
  91:'Needs a weight for each ingredient, not just a multiplication.',
  33:'Read recipes from photos of clippings.',
  12:'Touches nearly every table, as you said. It’s what #66 is waiting for.',
  26:'Calories and protein worked out from the ingredients.'}];
const OUT = ['Not this weekend', '', {
  97:'Same bug as #41. The link said 1½ cups, the import kept 1, and doubling that gave 2 instead of 3. The servings buttons are fine. Fix #41 and close both.',
  79:'The search-fts branch already ignores accents, so finishing #52 closes this. A separate fix would be thrown away when #52 lands.',
  66:'Marked S, but it isn’t. The app can’t tell people apart, so it needs user accounts (#12) first.',
  58:'Needs Windows. Three people have hit it.',
  81:'Needs Windows.'}];

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmt = h => String(Math.round(h * 100) / 100);
const KEY = 'larderbook-2.6-weekend';

let state = {total:12, picks:[]};
const pickable = new Set([...GROUPS, BIG].flatMap(g => Object.keys(g[2]).map(Number)));
try {
  const s = JSON.parse(localStorage.getItem(KEY));
  if (s && Array.isArray(s.picks)) state = {
    total: s.total >= 1 && s.total <= 48 ? s.total : 12,
    picks: s.picks.filter(p => p && pickable.has(p.n) && p.h > 0 && p.h <= 48)
  };
} catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
const used = () => state.picks.reduce((a, p) => a + p.h, 0);
const has = n => state.picks.some(p => p.n === n);

const rows = new Map();
function issueText(i) {
  const d = el('details');
  const c = i.comments.length;
  d.append(el('summary', '', `#${i.number}, ${i.thumbs_up} thumbs up` + (c ? `, ${c} comment${c > 1 ? 's' : ''}` : '')));
  for (const [by, text] of [[i.by, i.body], ...i.comments.map(x => [x.by === 'maintainer' ? 'you' : x.by, x.text])]) {
    const q = el('blockquote'); q.append(el('b', '', by === 'maintainer' ? 'you' : by), text); d.append(q);
  }
  return d;
}
// Object keys that look like integers iterate in ascending order, so order rows by hours, then votes.
// #84 leads its group because it's the suggested start.
const order = o => Object.keys(o).map(Number).sort((a, b) =>
  (b === 84) - (a === 84) || guess(a) - guess(b) || byN.get(b).thumbs_up - byN.get(a).thumbs_up);

function group([title, sub, items], canPick) {
  const s = el('section', 'group');
  s.append(el('h2', '', title)); if (sub) s.append(el('p', '', sub));
  const ul = el('ul', 'rows');
  for (const n of canPick ? order(items) : [97, 79, 66, 58, 81]) {
    const i = byN.get(n), li = el('li');
    if (canPick) {
      const lab = el('label', 'pick'), box = el('input'), h = el('span', 'h'), over = el('span', 'over');
      box.type = 'checkbox'; h.append(over, guess(n) + ' h');
      box.addEventListener('change', () => toggle(n, box.checked));
      lab.append(box, el('span', 't', i.title), h, el('span', 'why', items[n]));
      li.append(lab); rows.set(n, {li, box, over, s});
    } else {
      li.className = 'nopick';
      li.append(el('p', 't', i.title), el('p', '', items[n]));
    }
    li.append(issueText(i)); ul.append(li);
  }
  s.append(ul); return s;
}
GROUPS.forEach(g => $('groups').append(group(g, true)));
$('rest').append(group(BIG, true), group(OUT, false));

let undo = null;
function say(text, withUndo) {
  $('msg').replaceChildren(text);
  if (withUndo) { const b = el('button', '', 'Undo'); b.type = 'button'; b.onclick = () => { state.picks = undo; say(''); changed(); $('clear').focus(); }; $('msg').append(' ', b); }
}
function changed() { save(); $('fallback').hidden = true; render(); }
function toggle(n, on) {
  state.picks = state.picks.filter(p => p.n !== n);
  if (on) state.picks.push({n, h:guess(n)});
  say(''); changed();
}
function move(k, by) { const [p] = state.picks.splice(k, 1); state.picks.splice(k + by, 0, p); say(''); changed(); }

const ICON = {up:'M3 9l4-4 4 4', down:'M3 5l4 4 4-4', x:'M3 3l8 8M11 3l-8 8'};
function iconBtn(kind, label, key, fn, off) {
  const b = el('button'); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.dataset.key = key; b.disabled = !!off;
  b.innerHTML = `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="${ICON[kind]}"/></svg>`;
  b.onclick = fn; return b;
}

function render() {
  const focus = document.activeElement?.dataset?.key;
  const u = used(), left = state.total - u;

  for (const [n, r] of rows) {
    const on = has(n), over = !on && guess(n) - left;
    r.box.checked = on;
    r.over.textContent = !on && u > 0 && over > 0 ? 'won’t fit' : '';
    r.li.hidden = $('fits').checked && !on && over > 0;
  }
  document.querySelectorAll('.group').forEach(s => { s.hidden = ![...s.querySelectorAll('li')].some(li => !li.hidden); });
  $('nofit').hidden = !($('fits').checked && [...rows].every(([n, r]) => has(n) || r.li.hidden));

  $('add-first').textContent = has(84) ? 'On your list. Take it off' : 'Put #84 on my list';
  if (document.activeElement !== $('total')) $('total').value = state.total;

  const sum = u === 0 ? 'Nothing picked yet. Tick something and it lands here.'
    : left > 0 ? `${fmt(u)} h picked, ${fmt(left)} h left`
    : left === 0 ? `${fmt(u)} h picked. That’s the whole weekend.`
    : `${fmt(-left)} h over. Take something off, or expect the bottom to slip.`;
  $('sum').textContent = sum; $('sum').className = left < 0 ? 'over' : '';
  $('bar-text').textContent = left < 0 ? `${fmt(-left)} h over` : `${fmt(u)} of ${fmt(state.total)} h picked`;

  const ol = $('slots'); ol.replaceChildren();
  const lunch = () => ol.append(el('li', 'lunch', 'Sunday lunch: 2.6 goes out'));
  let t = 0, drawn = false;
  state.picks.forEach((p, k) => {
    const i = byN.get(p.n), end = t + p.h, late = end > state.total;
    if (late && !drawn) { lunch(); drawn = true; }
    const li = el('li', 'block' + (late ? ' late' : '')); li.style.setProperty('--h', p.h);
    const a = Math.floor(t) + 1, b = Math.ceil(end);
    li.append(el('span', 'when', b > a ? `${a}–${b}` : `${a}`));
    const box = el('div'), name = el('span', 'name', `${i.title} `);
    name.append(el('small', '', `#${p.n}` + (CLOSES[p.n] ? `, also closes #${CLOSES[p.n]}` : '')));
    const h = el('input'); h.type = 'number'; h.min = .25; h.max = 48; h.step = 'any'; h.value = p.h; h.inputMode = 'decimal';
    h.title = `Hours. You guessed ${guess(p.n)}`; h.setAttribute('aria-label', `Hours for #${p.n}`); h.dataset.key = 'h' + p.n;
    h.onchange = () => { const v = parseFloat(h.value); if (v >= .25 && v <= 48) p.h = v; setTimeout(changed); }; // after focus has moved on
    box.append(name, h,
      iconBtn('up', `Move #${p.n} earlier`, 'u' + p.n, () => move(k, -1), k === 0),
      iconBtn('down', `Move #${p.n} later`, 'd' + p.n, () => move(k, 1), k === state.picks.length - 1),
      iconBtn('x', `Take #${p.n} off`, 'x' + p.n, () => { toggle(p.n, false); $('plan').focus({preventScroll:true}); }));
    li.append(box); ol.append(li); t = end;
  });
  for (let k = Math.ceil(t); k < state.total; k++) {
    const li = el('li', 'empty'); li.append(el('span', 'when', k + 1), el('i')); ol.append(li);
  }
  if (!drawn) lunch();

  const at = n => state.picks.findIndex(p => p.n === n), notes = [];
  if (at(95) >= 0 && (at(84) < 0 || at(84) > at(95)))
    notes.push('#95 renames everyone’s photo files, and backups don’t include photos until #84 is done. ' + (at(84) < 0 ? 'Consider adding #84 and doing it first.' : 'Move #84 above it.'));
  if (state.picks.length > 1) notes.push('Whatever’s unfinished at Sunday lunch misses 2.6, so put what matters most at the top.');
  $('notes').replaceChildren(...notes.map(x => el('p', '', x)));
  $('copy').disabled = $('clear').disabled = !state.picks.length;

  if (focus) {
    let f = document.querySelector(`[data-key="${focus}"]`);
    if (f?.disabled) f = document.querySelector(`[data-key="${(focus[0] === 'u' ? 'd' : 'u') + focus.slice(1)}"]`);
    f?.focus({preventScroll:true});
  }
}

const asText = () => ['Larderbook 2.6', '', ...state.picks.map(p =>
  `- [ ] ${byN.get(p.n).title} (#${p.n}${CLOSES[p.n] ? `, also closes #${CLOSES[p.n]}` : ''}), ${fmt(p.h)} h`), '', `${fmt(used())} of ${fmt(state.total)} h`].join('\n');
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(asText()); say('Copied'); }
  catch { const f = $('fallback'); f.value = asText(); f.hidden = false; f.focus(); f.select(); say('Couldn’t copy for you. It’s selected below.'); }
};
$('clear').onclick = () => { undo = state.picks; state.picks = []; changed(); say('Cleared', true); };
$('add-first').onclick = () => toggle(84, !has(84));
$('fits').onchange = render;
$('total').onchange = () => { const v = Math.round(+$('total').value); if (v >= 1 && v <= 48) state.total = v; $('total').value = state.total; changed(); };
render();
})();
