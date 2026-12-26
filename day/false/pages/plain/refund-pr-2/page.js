const message = document.getElementById("message");
const status = document.getElementById("copied");

function selectMessage() {
  const range = document.createRange();
  range.selectNodeContents(message);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

document.getElementById("copy").addEventListener("click", async () => {
  let ok = false;
  try {
    await navigator.clipboard.writeText(message.textContent);
    ok = true;
  } catch {
    // The clipboard API is missing on plain http, so fall back to the selection.
    selectMessage();
    ok = document.execCommand("copy");
    if (ok) getSelection().removeAllRanges();
  }
  status.textContent = ok ? "Copied" : "Couldn't copy. The text is selected, so copy it by hand.";
});
