// Writes the presenter's name on every cover, shrunk to fit if it is long.
const field = () => document.getElementById("presenter");
function draw() {
  const input = field();
  const name = input.value.trim();
  const on = input.form.elements.name.value === "on";
  input.setCustomValidity(on && !name ? "Type the name to print, or turn the name off." : "");
  for (const text of document.querySelectorAll(".cover .who")) {
    text.textContent = name || "Your name";
    text.removeAttribute("style");
    const width = text.getComputedTextLength();
    if (width > 876) text.style.fontSize = `${(66 * 876) / width}px`;
  }
}
document.body.addEventListener("input", (event) => {
  if (event.target.closest("#cover")) draw();
});
document.addEventListener("lf-page-interface", draw);
document.fonts.addEventListener("loadingdone", draw);
draw();
