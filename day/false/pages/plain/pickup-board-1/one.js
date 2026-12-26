App.start(() => {
  const next = App.next();
  const screen = document.querySelector('#screen');
  if (!next) { screen.innerHTML = App.done; return; }
  const picked = App.orders[App.picked];
  const o = picked && !picked.gone ? picked : next;
  const twin = App.twin(o);
  screen.innerHTML = `
    <section class="big" aria-label="This order">
      <div class="top"><span class="time">${o.time}</span>
        ${o === next ? '<span class="next">Next</span>' : `<button data-do="pick-next">Back to next: ${next.name}</button>`}</div>
      <h1>${o.name}</h1>
      ${twin ? `<p class="twin">${twin}</p>` : ''}
      <div class="what">${o.items.map(i => `<p>${App.itemText(i)}</p>`).join('')}
        ${o.note ? `<p><mark>${o.note}</mark></p>` : ''}</div>
      <div class="buttons">
        <button class="box" data-do="box" data-id="${o.id}" aria-pressed="${o.boxed}"><i>${o.boxed ? App.tick : ''}</i>${o.boxed ? 'Boxed' : 'Not boxed'}</button>
        ${o.owes || o.was
          ? `<button class="money${o.owes ? ' owes' : ''}" data-do="pay" data-id="${o.id}">${o.owes ? `Owes ${App.money(o.owes)}` : 'Paid'}</button>`
          : '<p class="money">Paid</p>'}
        <button class="hand" data-do="hand" data-id="${o.id}">Hand over</button>
      </div>
    </section>
    <ol class="queue">${App.waiting().map(q => `
      <li><button data-do="pick" data-id="${q.id}"${q === o ? ' aria-current="true"' : ''}>
        <span class="time">${q.time}</span>
        <span class="who"><b>${q.name}</b><span>${App.items(q)}${q.note ? ` <mark>${q.note}</mark>` : ''}</span></span>
        <span class="state">${q.owes ? `<span class="owes">Owes ${App.money(q.owes)}</span>` : ''}${q.boxed ? `<span class="boxed">${App.tick}Boxed</span>` : '<span class="waiting">Not boxed</span>'}</span>
      </button></li>`).join('')}</ol>`;
});
