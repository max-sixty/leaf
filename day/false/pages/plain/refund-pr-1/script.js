const button = document.getElementById('copy');
const box = document.getElementById('msg');
button.addEventListener('click', async () => {
  const text = [...box.querySelectorAll('p')].map(p => p.textContent).join('\n\n');
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    // Clipboard access needs https or localhost, so fall back to selecting the text.
    getSelection().selectAllChildren(box);
    button.textContent = 'Selected, now press copy';
  }
  setTimeout(() => { button.textContent = 'Copy message'; }, 3000);
});
