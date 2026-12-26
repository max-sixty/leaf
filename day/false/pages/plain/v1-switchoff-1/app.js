const DAY = 864e5, d = s => Date.parse(s + 'T00:00Z');
const START = d('2026-12-26'), END = d('2027-08-01'), OFF = d('2027-03-31');
const pct = t => (t - START) / (END - START) * 100;
const fmt = t => new Date(t).toLocaleDateString('en-GB', {weekday:'short', day:'numeric', month:'long', timeZone:'UTC'});
const days = n => n + (n === 1 ? ' day' : ' days');
const GROUPS = [
  ['Osterlund & Vik', 180], ['Other enterprise, and both Halvards', 90], ['Business', 30]
];
const input = document.getElementById('sent'), chart = document.getElementById('chart'), verdict = document.getElementById('verdict');
const row = (name, sub, right, bar) => `<div class="row"><div class="txt"><span>${name} <i>${sub}</i></span><span>${right}</span></div><div class="track">${bar}<div class="goal" style="left:${pct(OFF)}%"></div></div></div>`;

function draw() {
  const sent = d(input.value);
  if (!input.value || !(sent >= d(input.min) && sent <= d(input.max))) {
    verdict.textContent = 'Pick a date between 26 December and 31 January.';
    chart.hidden = true;
    return;
  }
  chart.hidden = false;
  let h = `<div class="goal-l" style="left:${pct(OFF)}%">31 March</div>`;
  for (const [name, n] of GROUPS) {
    const end = sent + n * DAY, gap = Math.round((OFF - end) / DAY);
    const tail = gap < 0 ? days(-gap) + ' too late' : gap === 0 ? 'just in time' : days(gap) + ' to spare';
    h += row(name.replace('&', '&amp;'), `${n} days’ notice`, `Off from ${fmt(end)}, ${tail}`,
      `<div class="bar${gap < 0 ? ' late' : ''}" title="${fmt(sent)} to ${fmt(end)}" style="left:${pct(sent)}%;width:${pct(end) - pct(sent)}%"></div>`);
  }
  const m = d('2027-02-28');
  h += row('Time to move off v1 manifests', 'whatever date you send', '31 days, if v2 has it by 28 February',
    `<div class="bar move" title="28 February to 31 March" style="left:${pct(m)}%;width:${pct(OFF) - pct(m)}%"></div>`);
  h += '<div class="axis">' + ['Jan','Feb','Mar','Apr','May','Jun','Jul'].map((x, i) => `<span style="left:${pct(Date.UTC(2027, i, 1))}%">${x}</span>`).join('') + '</div>';
  chart.innerHTML = h;
  verdict.textContent = sent + 90 * DAY <= OFF
    ? 'Osterlund & Vik can’t be turned off on 31 March. Everyone else can.'
    : `Too late for every enterprise customer. The earliest date for the other five becomes ${fmt(sent + 90 * DAY)}.`;
}
input.addEventListener('input', draw);
draw();
