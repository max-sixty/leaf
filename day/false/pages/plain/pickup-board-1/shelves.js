App.start(() => {
  const next = App.next();
  const screen = document.querySelector('#screen');
  if (!next) { screen.innerHTML = App.done; return; }
  const todo = App.waiting().filter(o => !o.boxed);
  const ready = App.waiting().filter(o => o.boxed);
  // Four columns in all; whichever side is busier gets more of them.
  const left = todo.length > 8 ? 3 : ready.length > 8 ? 1 : 2;
  const card = o => `
    <li${o === next ? ' class="next"' : ''}>
      <button class="card" data-do="${o.boxed ? 'ask' : 'box'}" data-id="${o.id}" aria-label="${o.name} ${o.time}: ${o.boxed ? 'hand over' : 'mark as boxed'}"></button>
      <p class="time">${o.time}${o === next ? ' <span>Next</span>' : ''}</p>
      ${o.owes ? `<button class="owes" data-do="pay" data-id="${o.id}">Owes ${App.money(o.owes)}</button>`
        : o.was ? `<button class="paid" data-do="pay" data-id="${o.id}">Paid</button>` : '<p class="paid">Paid</p>'}
      <h3>${o.name}${App.twin(o) ? ` <small>${App.twin(o).replace(/ \S+ at/, ' at').replace('Another', 'another')}</small>` : ''}</h3>
      <p class="what">${App.items(o)}${o.note ? ` <mark>${o.note}</mark>` : ''}</p>
    </li>`;
  const side = (cls, cols, title, hint, list, empty) => `
    <section class="${cls}" style="--cols:${cols}">
      <h2>${title} <span>${hint}</span></h2>
      ${list.length ? `<ol>${list.map(card).join('')}</ol>` : `<p class="empty">${empty}</p>`}
    </section>`;
  screen.style.gridTemplateColumns = `${left}fr ${4 - left}fr`;
  screen.innerHTML =
    side('todo', left, 'To box', 'Tap when it’s boxed', todo, 'Everything is boxed.') +
    side('ready', 4 - left, 'Boxed', 'Tap to hand over', ready, 'Nothing boxed yet.');
});
