function draw() {
  const host = document.getElementById("biscuit");
  const plate = document.getElementById("plate");
  const body = host && [...host.querySelectorAll(".body")].find((p) => p.offsetHeight);
  if (!body) return;
  const field = (name) => Number(host.getAttribute("data-lf-playground-field-" + name));
  const mm = field("card") / 53.98;
  const height = Math.round(plate.offsetHeight / mm);
  const lines = Math.round(body.offsetHeight / parseFloat(getComputedStyle(body).lineHeight));
  const perLine = Math.round(body.textContent.length / lines);
  const size = `${field("width")} mm wide × ${height} mm high`;
  document.getElementById("readout").textContent =
    `${size}. ${body.dataset.words} words, ${lines} lines of about ${perLine} characters. Scores reading age ${body.dataset.age}.`;
  document.getElementById("summary").textContent = `${body.dataset.words} words, ${size}`;
}
const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(document.getElementById("biscuit"), { attributes: true });
  draw();
});
document.fonts.ready.then(draw);
document.fonts.addEventListener("loadingdone", draw);
