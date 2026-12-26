const buttons = document.querySelectorAll('.f button');
const notes = document.querySelectorAll('#list li');
buttons.forEach(b => b.addEventListener('click', () => {
  buttons.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  notes.forEach(n => { n.hidden = b.dataset.f !== 'all' && !n.dataset.t.split(' ').includes(b.dataset.f); });
}));
