// Builds the date-ordered list from the grouped notes, so the text lives in one place.
const grouped = document.getElementById('grouped');
const dated = document.getElementById('dated');
const bar = document.querySelector('.switch');

[...grouped.querySelectorAll('li')]
  .map(li => ({ li, day: parseInt(li.querySelector('time').textContent, 10) }))
  .sort((a, b) => a.day - b.day)
  .forEach(({ li }) => {
    const group = li.closest('.group');
    const copy = li.cloneNode(true);
    copy.classList.toggle('is-main', group.classList.contains('main'));
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = group.dataset.name;
    copy.append(tag);
    dated.append(copy);
  });

bar.hidden = false;
bar.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  const byDate = button.dataset.view === 'dated';
  dated.hidden = !byDate;
  grouped.hidden = byDate;
  bar.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === button));
});
