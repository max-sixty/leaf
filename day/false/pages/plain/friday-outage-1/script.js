const reply = document.getElementById('reply');
const button = document.getElementById('copy');
const status = document.getElementById('copied');
let timer;
button.hidden = false;
button.addEventListener('click', async () => {
  clearTimeout(timer);
  try {
    await navigator.clipboard.writeText(reply.textContent.trim());
    status.textContent = 'Copied';
    timer = setTimeout(() => { status.textContent = ''; }, 3000);
  } catch {
    // Clipboard access needs https or localhost, so select the text instead.
    getSelection().selectAllChildren(reply);
    status.textContent = 'Text selected, now press copy';
  }
});
