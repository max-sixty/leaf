const $ = id => document.getElementById(id);

$('coach').innerHTML = '<i class="c"></i>'.repeat(26) + '<i class="a"></i>'.repeat(3);

// All sums in pence so nothing drifts.
const money = p => '£' + (p / 100).toFixed(2);
const tidy = p => p % 100 ? money(p) : '£' + p / 100;

function costPence(cubs, adults, coach) {
  const paying = Math.max(0, adults - Math.floor(cubs / 10));
  return coach + cubs * 1150 + paying * 1500 + (cubs + adults) * (150 + 280) + cubs * 135;
}

function update() {
  const out = $('result');
  if (!$('calc').checkValidity()) {
    out.className = 'short';
    out.textContent = 'Check the boxes: whole numbers for people, pounds and pence for prices.';
    return;
  }
  const cubs = +$('cubs').value, adults = +$('adults').value;
  const coach = Math.round($('coachp').value * 100), price = Math.round($('price').value * 100);
  const need = Math.max(0, costPence(cubs, adults, coach) - 12000);
  const left = cubs * price - need;
  const lowest = Math.ceil(need / cubs / 100) * 100;
  out.className = left < 0 ? 'short' : '';
  out.textContent = left < 0
    ? `${tidy(price)} a cub leaves you ${money(-left)} short. The lowest whole-pound price is ${tidy(lowest)}.`
    : `${tidy(price)} a cub ${left ? `leaves ${money(left)} over` : 'covers it exactly'}. ` +
      (price === lowest ? 'It’s the lowest whole-pound price that covers the trip.' : `The lowest whole-pound price is ${tidy(lowest)}.`);
  document.querySelectorAll('.p').forEach(e => { e.textContent = tidy(price); });
}
$('calc').addEventListener('input', update);
$('calc').addEventListener('submit', e => e.preventDefault());
update();

document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
  const el = $(b.dataset.copy);
  try {
    await navigator.clipboard.writeText(el.textContent);
    b.textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren(el);
    b.textContent = 'Selected, now copy it';
  }
  setTimeout(() => { b.textContent = 'Copy message'; }, 2500);
}));
