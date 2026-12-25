const button = document.getElementById('copy');
const reply = document.getElementById('reply');
const status = document.getElementById('status');
button.hidden = false;

button.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(reply.textContent);
    status.textContent = 'Copied';
  } catch {
    // Clipboard access needs https or localhost; select the text instead.
    getSelection().selectAllChildren(reply);
    status.textContent = 'Selected. Press Ctrl+C or ⌘C to copy.';
  }
});
