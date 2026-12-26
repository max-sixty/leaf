App.start(() => {
  const next = App.next();
  document.querySelector('#screen').innerHTML = !next ? App.done : `
    <div class="row head"><span>Time</span><span>Name</span><span>Order</span><span>Boxed?</span><span>Money</span><span></span></div>
    <ol>${App.waiting().map(o => `
      <li class="row${o === next ? ' next' : ''}">
        <span class="time">${o.time}${o === next ? '<small>Next</small>' : ''}</span>
        <span class="name">${o.name}${App.twin(o) ? `<small>${App.twin(o)}</small>` : ''}</span>
        <span class="what">${App.items(o)}${o.note ? ` <mark>${o.note}</mark>` : ''}</span>
        <button class="box" data-do="box" data-id="${o.id}" aria-pressed="${o.boxed}" aria-label="${o.name} ${o.time}, boxed"><i>${o.boxed ? App.tick : ''}</i>${o.boxed ? 'Boxed' : 'Not yet'}</button>
        ${o.owes || o.was
          ? `<button class="money${o.owes ? ' owes' : ''}" data-do="pay" data-id="${o.id}">${o.owes ? `Owes ${App.money(o.owes)}` : 'Paid'}</button>`
          : '<span class="money">Paid</span>'}
        <button class="hand" data-do="hand" data-id="${o.id}" aria-label="Hand over ${o.name} ${o.time}">Hand over</button>
      </li>`).join('')}</ol>`;
});
