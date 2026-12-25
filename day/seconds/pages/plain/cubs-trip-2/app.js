// Coach picture, back row first: 5 across the back, then six rows of 2 + aisle + 2.
const bus = document.getElementById('bus');
for (let i = 0; i < 35; i++) {
  const col = Math.floor(i / 5), row = i % 5;
  const el = document.createElement('i');
  if (col === 0 || row !== 2) el.className = 's ' + (col === 6 && row > 0 ? 'adult' : 'cub');
  bus.append(el);
}

// All money is in whole pence, so nothing drifts.
const PRICE = { cub: 1150, adult: 1500, hat: 150, lunch: 280, badge: 135, fund: 12000 };
const form = document.getElementById('calc'), out = document.getElementById('out');
const money = p => '£' + (p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const line = (text, cls) => {
  const p = document.createElement('p');
  p.textContent = text;
  if (cls) p.className = cls;
  out.append(p);
};

function update() {
  out.replaceChildren();
  const bad = [...form.querySelectorAll('input')].find(i => i.value === '' || !i.checkValidity());
  if (bad) {
    line(`Check “${bad.parentElement.firstChild.textContent.trim()}”: it needs a sensible number.`, 'bad');
    return;
  }
  const v = id => Number(document.getElementById(id).value);
  const cubs = v('cubs'), adults = v('adults'), people = cubs + adults;
  const paying = Math.max(0, adults - Math.floor(cubs / 10));
  const total = Math.round(v('coach') * 100) + cubs * (PRICE.cub + PRICE.badge)
    + paying * PRICE.adult + people * (PRICE.hat + PRICE.lunch);
  const needed = Math.max(0, total - PRICE.fund);
  const charge = Math.round(v('charge') * 100);
  const balance = charge * cubs + PRICE.fund - total;
  const over = people - v('seats');

  line(`You’d need to charge £${Math.ceil(needed / cubs / 100)} per cub`, 'ans');
  line(`Total cost ${money(total)}, less £120.00, leaves ${money(needed)} between ${cubs} ${cubs === 1 ? 'cub' : 'cubs'}.`);
  line(`Charging ${money(charge)} leaves you ${balance === 0 ? 'exactly even' : money(Math.abs(balance)) + (balance < 0 ? ' short' : ' over')}.`, balance < 0 ? 'bad' : '');
  line(over > 0 ? `${people} people, ${v('seats')} seats: ${over} would need another way there.` : `${people} people, ${v('seats')} seats: everyone fits.`, over > 0 ? 'bad' : '');
}
form.addEventListener('input', update);
form.addEventListener('submit', e => e.preventDefault());
form.addEventListener('reset', () => setTimeout(update));
form.reset();
update();

const status = document.getElementById('copied');
document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
  const el = document.getElementById(b.dataset.copy);
  let ok = false;
  try { await navigator.clipboard.writeText(el.textContent); ok = true; }
  catch {
    getSelection().selectAllChildren(el);
    ok = document.execCommand('copy');
  }
  document.querySelectorAll('[data-copy]').forEach(x => x.textContent = 'Copy message');
  if (ok) b.textContent = 'Copied';
  status.textContent = ok ? 'Copied. Paste it into your message.' : 'Couldn’t copy. The message is selected, so copy it by hand.';
}));
