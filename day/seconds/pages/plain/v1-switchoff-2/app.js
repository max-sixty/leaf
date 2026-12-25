(() => {
  const DAY = 864e5, day = (y, m, d) => Date.UTC(y, m - 1, d);
  const START = day(2026, 12, 1), END = day(2027, 8, 1);
  const FIRST = day(2026, 12, 23), OFF = day(2027, 3, 31);
  const pos = t => (t - START) / (END - START) * 100;
  const fmt = (t, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(t).replace(',', '');
  const chart = document.getElementById('chart');
  const input = document.getElementById('day');
  chart.style.setProperty('--m', pos(OFF) + '%');

  const axis = document.getElementById('axis');
  for (const [t, label, cls] of [[START, 'December', ''], [OFF, '31 March', 'm'], [day(2027, 6, 1), 'June', '']]) {
    const s = document.createElement('span');
    s.textContent = label; s.className = cls; s.style.left = pos(t) + '%';
    axis.append(s);
  }

  function draw() {
    const from = FIRST + input.value * DAY;
    const label = fmt(from, { weekday: 'short', day: 'numeric', month: 'long' });
    document.getElementById('dayout').textContent = label;
    input.setAttribute('aria-valuetext', label);
    for (const row of chart.querySelectorAll('.row')) {
      const to = from + row.dataset.n * DAY, late = to > OFF;
      const bar = row.querySelector('i');
      bar.style.left = pos(from) + '%';
      bar.style.width = pos(to) - pos(from) + '%';
      row.classList.toggle('miss', late);
      row.querySelector('.res').textContent =
        `${late ? 'Misses it: ' : 'In time: '}${fmt(to, { day: 'numeric', month: 'long' })}`;
    }
  }
  input.addEventListener('input', draw);
  draw();
})();
