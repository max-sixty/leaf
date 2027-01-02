const host = () => document.getElementById("empty-inbox");
const by = (id) => document.getElementById(id);

// The wording as the settings list it, so the window and the option can't differ.
const WORDS = {};
for (const input of document.querySelectorAll('#words input[name="words"]')) {
  const label = input.closest("label");
  const line = label.querySelector("small").textContent.trim();
  const heading = [...label.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join("")
    .trim();
  WORDS[input.value] = { heading, line };
}

function put(id, text) {
  if (by(id).textContent !== text) by(id).textContent = text;
}

function draw() {
  const own = host().querySelector('input[name="words"][value="own"]').checked;
  for (const id of ["own-heading", "own-line"]) by(id).disabled = !own;
  by("own-heading").required = own;

  // While a preset is pointed at, this holds the preset's wording.
  const shown = host().getAttribute("data-lf-playground-field-words");
  if (shown === "own") {
    put("shown-heading", by("own-heading").value.trim() || "Your heading");
    put("shown-line", by("own-line").value.trim());
  } else if (WORDS[shown]) {
    put("shown-heading", WORDS[shown].heading);
    put("shown-line", WORDS[shown].line);
  }
}

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
