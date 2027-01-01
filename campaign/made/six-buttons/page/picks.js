const $ = (id) => document.getElementById(id);
const rows = () => [...document.querySelectorAll(".lang[data-code]")];

// The wording a row shows: the pick, or the suggestion until there is one.
function pick(row) {
  const radio = row.querySelector("input[type=radio]:checked");
  const text = row.querySelector("input[type=text]");
  const own = radio?.value === "own";
  const typed = text.value.trim();
  text.setCustomValidity(own && !typed ? "Type your wording, or pick one of the others." : "");
  if (radio && !own) return { words: radio.value, picked: true };
  if (own && typed) return { words: typed, picked: true };
  return { words: row.querySelector("[data-suggested]").value, picked: false, own };
}

function measure() {
  const english = Math.round($("en-button").getBoundingClientRect().width);
  $("en-status").textContent = `${english} px wide`;
  for (const row of rows()) {
    const code = row.dataset.code;
    const width = Math.round($(`${code}-button`).getBoundingClientRect().width);
    const gap = width - english;
    const size = gap ? `${Math.abs(gap)} px ${gap > 0 ? "wider" : "narrower"} than English` : "same as English";
    const bar = $(`${code}-header`);
    const { picked, own } = pick(row);
    $(`${code}-status`).textContent =
      `${width} px wide, ${size}` +
      (bar.scrollWidth > bar.clientWidth ? ". Too wide for this header" : "") +
      (picked ? "" : own ? ". Showing the recommended one until you type yours" : ". Not picked yet, showing the recommended one");
  }
}

function draw() {
  let count = 0;
  for (const row of rows()) {
    const { words, picked } = pick(row);
    const button = $(`${row.dataset.code}-button`);
    button.textContent = words;
    button.classList.toggle("unpicked", !picked);
    count += picked;
  }
  $("progress").textContent = count === 6 ? "All six picked" : `${count} of 6 picked`;
  measure();
}

// Typing your own wording picks it.
document.body.addEventListener("input", (event) => {
  const text = event.target.closest?.("#choices .own input[type=text]");
  if (text && event.isTrusted && text.value.trim()) {
    const radio = text.closest(".own").querySelector("input[type=radio]");
    if (!radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  if (event.target.closest?.("#wordings")) draw();
});
document.body.addEventListener("change", (event) => {
  const radio = event.target.closest?.("#choices input[value=own]");
  if (radio?.checked) radio.closest(".own").querySelector("input[type=text]").focus({ preventScroll: true });
});

// Text size, padding, header width and fonts all change what was measured.
const sizes = new ResizeObserver(measure);
function start() {
  for (const node of document.querySelectorAll(".bar, .bar .cta")) sizes.observe(node);
  draw();
}
document.addEventListener("lf-page-interface", start);
start();
