// All money is in whole pence so nothing gets lost to rounding.
const RATE = { cub: 1150, adult: 1500, hat: 150, lunch: 280, badge: 135, funds: 12000 };
const $ = id => document.getElementById(id);
const money = p => '£' + (p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round = p => p % 100 ? money(p) : '£' + (p / 100).toLocaleString('en-GB');

function trip(cubs, adults, coach) {
  const free = Math.min(adults, Math.floor(cubs / 10));
  const people = cubs + adults;
  const total = coach + cubs * (RATE.cub + RATE.badge) + (adults - free) * RATE.adult
    + people * (RATE.hat + RATE.lunch);
  const needed = Math.max(0, total - RATE.funds);
  return { free, people, total, needed, price: Math.ceil(needed / cubs / 100) * 100 };
}

// Seat plan: six rows of 4 with an aisle, and 5 across the back.
const coach = $('coach');
let seat = 0;
for (let row = 1; row <= 7; row++) for (let s = 1; s <= 5; s++) {
  if (s === 3 && row > 1) continue;
  const i = document.createElement('i');
  i.className = ++seat > 26 ? 'adult' : 'cub';
  i.style.gridArea = `${s} / ${row}`;
  coach.append(i);
}

const form = $('calc'), out = $('out');
function line(text, cls) {
  const p = document.createElement('p');
  p.textContent = text;
  if (cls) p.className = cls;
  return p;
}
function update() {
  const f = ['cubs', 'adults', 'coachcost', 'price'].map($);
  const bad = f.find(i => i.value === '' || !i.checkValidity());
  if (bad) {
    out.replaceChildren(line(`Check the “${bad.parentNode.firstChild.textContent.trim()}” box: it needs a ${bad.step === '1' ? 'whole ' : ''}number from ${bad.min} to ${bad.max}.`));
    return;
  }
  const [cubs, adults] = [+f[0].value, +f[1].value];
  const [coachP, price] = [Math.round(f[2].value * 100), Math.round(f[3].value * 100)];
  const t = trip(cubs, adults, coachP);
  const diff = cubs * price + RATE.funds - t.total;
  const verdict = diff < 0
    ? line(`At ${round(price)} you’d be ${money(-diff)} short. You’d need ${round(t.price)}.`, 'verdict short')
    : line(`${round(price)} covers it, with ${money(diff)} left over.`, 'verdict');
  out.replaceChildren(verdict,
    line(`Total cost ${money(t.total)}. After the £120, parents need to cover ${money(t.needed)}.`),
    line(`${t.people} ${t.people === 1 ? 'person' : 'people'} going, ${t.free} grown-up${t.free === 1 ? '' : 's'} free at the caves.`));
}
form.addEventListener('input', update);
form.addEventListener('submit', e => e.preventDefault());
form.addEventListener('reset', () => setTimeout(update));
form.hidden = false;
update();

document.querySelectorAll('[data-copy]').forEach(b => {
  b.hidden = false;
  b.addEventListener('click', async () => {
    const el = $(b.dataset.copy);
    try {
      await navigator.clipboard.writeText(el.textContent);
      b.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren(el);
      b.textContent = 'Selected, now copy it';
    }
    setTimeout(() => { b.textContent = 'Copy message'; }, 2500);
  });
});
