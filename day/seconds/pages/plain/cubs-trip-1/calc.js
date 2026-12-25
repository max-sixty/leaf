// All money is in whole pence so the sums are exact.
const PRICE = { cub: 1150, adult: 1500, hat: 150, lunch: 280, badge: 135, bagPacking: 12000 };

function tripSums(cubs, adults, coach) {
  const paying = Math.max(0, adults - Math.floor(cubs / 10));
  const total = coach + cubs * (PRICE.cub + PRICE.badge) + paying * PRICE.adult
    + (cubs + adults) * (PRICE.hat + PRICE.lunch);
  const toCover = Math.max(0, total - PRICE.bagPacking);
  return { total, toCover, each: Math.ceil(toCover / cubs), round: Math.ceil(toCover / cubs / 100) };
}

const $ = id => document.getElementById(id);
const money = p => '£' + (p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const form = document.querySelector('#calc form');
const pence = id => Math.round($(id).valueAsNumber * 100);

function update() {
  const lines = [];
  if (!form.checkValidity()) {
    lines.push('Fill in every box with a number. You need at least 1 cub, and whole numbers of people and seats.');
  } else {
    const cubs = $('cubs').valueAsNumber, adults = $('adults').valueAsNumber;
    const s = tripSums(cubs, adults, pence('coachp'));
    const charge = pence('charge'), diff = charge * cubs - s.toCover;
    const spare = $('seats').valueAsNumber - cubs - adults;
    lines.push(`You need £${s.round} a cub`);
    lines.push(`Total ${money(s.total)}, less £120 bag packing, leaves ${money(s.toCover)}. Shared by ${cubs} is ${money(s.each)} each.`);
    lines.push(`If you charge ${money(charge)}, you’re ${diff === 0 ? 'exactly right' : money(Math.abs(diff)) + (diff > 0 ? ' over' : ' short')}.`);
    lines.push(spare < 0
      ? `The coach is ${-spare} seat${spare === -1 ? '' : 's'} short for ${cubs + adults} people.`
      : `Everyone fits on the coach, with ${spare} seat${spare === 1 ? '' : 's'} spare.`);
  }
  $('out').replaceChildren(...lines.map((text, i) => {
    const p = document.createElement('p');
    p.textContent = text;
    if (i === 0 && lines.length > 1) p.className = 'big';
    return p;
  }));
}

form.addEventListener('input', update);
form.addEventListener('submit', e => e.preventDefault());
$('reset').addEventListener('click', () => { form.reset(); update(); });
$('calc').hidden = false;
update();
