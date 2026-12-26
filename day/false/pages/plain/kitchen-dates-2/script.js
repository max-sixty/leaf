const rows = [...document.querySelectorAll('tbody tr')];
const clean = s => s.replace(/\s+/g, ' ').trim();

// Mark today's row while the work is going on.
const d = new Date();
const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
rows.find(r => r.dataset.from <= today && today <= r.dataset.to)?.classList.add('now');

// Copy the same dates to send to anyone.
const button = document.getElementById('copy');
const status = document.getElementById('status');
const text = ['Kitchen dates 2027', ...rows.map(r => {
  const note = r.querySelector('td span');
  return clean(r.querySelector('th').textContent) + ': ' + clean(r.querySelector('td b').textContent) +
    (note ? '. ' + clean(note.textContent) : '');
})].join('\n');

async function copy() {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    button.focus();
    return ok;
  }
}
button.hidden = false;
button.addEventListener('click', async () => {
  status.textContent = await copy()
    ? 'Copied. Paste it into a message.'
    : 'Your browser blocked copying. Select the table and copy it instead.';
});
