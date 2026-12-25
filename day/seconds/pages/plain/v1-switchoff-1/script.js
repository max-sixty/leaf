// Remembers who has been told. Stored in this browser only.
const KEY = 'v1-told';
let told = [];
try { told = JSON.parse(localStorage.getItem(KEY)) || []; } catch {}
const boxes = [...document.querySelectorAll('input[data-who]')];
function count() {
  document.querySelectorAll('table[data-group]').forEach(t => {
    const all = t.querySelectorAll('input');
    const done = t.querySelectorAll('input:checked').length;
    t.caption.textContent = `${done} of ${all.length} told`;
  });
  document.getElementById('total').textContent =
    `${boxes.filter(b => b.checked).length} of ${boxes.length} told so far.`;
}
boxes.forEach(b => {
  b.checked = told.includes(b.dataset.who);
  b.addEventListener('change', () => {
    try { localStorage.setItem(KEY, JSON.stringify(boxes.filter(x => x.checked).map(x => x.dataset.who))); } catch {}
    count();
  });
});
count();
