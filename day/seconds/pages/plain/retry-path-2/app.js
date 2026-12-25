const $ = id => document.getElementById(id);
const data = JSON.parse($('data').textContent);
const tabs = [...document.querySelectorAll('.tabs button')];
let cur = data[1], step = 0; // step 0 = list just built; step n = action n-1 has just run

// The list only grows when an action runs, so its length is the number of items
// whose origin function has already run.
const lengthAt = (s, n) => s.items.filter(([, origin]) =>
  origin === '_begin_iter' || s.items.slice(0, n).some(it => it[0] === origin)).length;

function draw(s, n) {
  const len = lengthAt(s, n), list = $('list');
  list.textContent = '';
  let prev;
  s.items.slice(0, len).forEach(([name, origin, ret], i) => {
    if (origin !== prev) {
      const g = document.createElement('li'), c = document.createElement('code');
      g.className = 'grp'; c.textContent = origin;
      g.append(origin === '_begin_iter' ? 'Put in by ' : 'Appended by ', c);
      list.append(g); prev = origin;
    }
    const li = document.createElement('li');
    li.className = 'it' + (i === n - 1 ? ' cur' : '');
    if (i === n - 1) li.setAttribute('aria-current', 'step');
    const b = document.createElement('b'), c = document.createElement('code'), r = document.createElement('span');
    b.textContent = i; c.textContent = name; r.textContent = i < n ? ret : '';
    li.append(b, c, r); list.append(li);
  });
  const it = s.items[n - 1];
  $('note').innerHTML = it ? it[3] : s.intro;
  $('src').innerHTML = it ? it[4] : s.introcode;
  $('pos').textContent = n ? `Ran action ${n - 1}. List length: ${len}` : `Nothing run yet. List length: ${len}`;
}
function render() {
  draw(cur, step);
  tabs.forEach(t => t.setAttribute('aria-pressed', t.dataset.k === cur.key));
  $('prev').disabled = step === 0;
  $('next').textContent = step === cur.items.length ? 'Start again' : 'Next action';
}
// Reserve the tallest state so nothing jumps while stepping.
function reserve() {
  const els = [$('list'), $('note'), $('src')], max = [0, 0, 0];
  els.forEach(e => e.style.minHeight = '');
  data.forEach(s => { for (let n = 0; n <= s.items.length; n++) {
    draw(s, n);
    els.forEach((e, i) => max[i] = Math.max(max[i], e.offsetHeight));
  } });
  els.forEach((e, i) => e.style.minHeight = max[i] + 'px');
  render();
}
const pick = k => { cur = data.find(s => s.key === k); step = 0; render(); };
tabs.forEach(t => t.onclick = () => pick(t.dataset.k));
document.querySelectorAll('a[data-s]').forEach(a => a.addEventListener('click', () => pick(a.dataset.s)));
$('next').onclick = () => { step = step === cur.items.length ? 0 : step + 1; render(); };
$('prev').onclick = () => { if (step) { step--; render(); } };
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; reserve(); } });
reserve();
