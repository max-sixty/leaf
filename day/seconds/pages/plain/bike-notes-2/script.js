// Rebuild the notes in date order from the ones already on the page.
const all = document.getElementById('all');
const list = all.querySelector('ul');
[...document.querySelectorAll('.notes li[data-n]')]
  .sort((a, b) => a.dataset.n - b.dataset.n)
  .forEach(li => {
    const copy = li.cloneNode(true);
    copy.querySelectorAll('mark').forEach(m => m.replaceWith(...m.childNodes));
    list.append(copy);
  });
all.hidden = false;
