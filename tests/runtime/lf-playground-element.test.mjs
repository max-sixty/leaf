/* The playground on an element: which of the form's controls are its fields, and what
   its drawing writes into the author's nodes. Leaf's own reflection of the values on
   the page root is the runtime's, so it stands as a no-op here. */
import assert from "node:assert/strict";
import test from "node:test";
import "../../packages/playground/widgets/lf-playground.js";

window.lfRootState ??= { wear() {} };

/** Connect a playground written as `markup`, and wait for its drawing. */
async function playground(id, markup) {
  const host = document.createElement("lf-playground");
  host.id = id;
  host.innerHTML = markup;
  document.body.append(host);
  await new Promise((resolve) => setTimeout(resolve));
  return host;
}

test("a playground reads its own fields and leaves quoted and generated fields and their outputs alone", async () => {
  const host = await playground(
    "quoted-fields-drawing",
    `
    <aside><input name="tone" value="quiet"></aside>
    <lf-sample data-lf-exhibit>
      <input name="tone" value="quoted"><input type="checkbox" name="quoted" checked>
    </lf-sample>
    <form><input name="case" value="small"></form>
    <div data-lf-gen="1"><input type="range" name="time" value="0"></div>
    <select name="speed" data-lf-gen="1"><option value="1">1</option></select>
    <lf-playground-output><output for="tone"></output>
      <lf-sample data-lf-exhibit><lf-playground id="quoted-output-drawing">
        <input name="tone" value="quoted"><input name="inner-tone" value="independent">
        <lf-playground-output><output for="tone"></output>
          <output for="inner-tone"></output></lf-playground-output>
      </lf-playground></lf-sample>
    </lf-playground-output>`,
  );
  try {
    assert.deepEqual(host.values, { tone: "quiet" });
    const output = host.querySelector("lf-playground-output");
    assert.equal(
      output.querySelector(':scope > output[for="tone"]').textContent,
      "quiet",
    );
    assert.deepEqual(
      [...output.querySelectorAll("lf-sample output")].map((slot) => slot.textContent),
      ["quoted", "independent"],
    );
  } finally {
    host.remove();
  }
});

test("a reading follows its field while a script's provider writes the instruction", async () => {
  const host = await playground(
    "provided-instruction-reading",
    `
    <aside><input type="range" name="q" min="0" max="5" step="0.5" value="3">
      <output for="q">3</output></aside>
    <p>Preview</p>
    <lf-playground-output>Use q.</lf-playground-output>`,
  );
  try {
    const field = host.querySelector('input[name="q"]');
    field.value = "1.5";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    host.instruction = "Use q 1.5.";
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(host.querySelector('aside output[for="q"]').textContent, "1.5");
    assert.equal(host.querySelector("lf-playground-output").textContent, "Use q 1.5.");
  } finally {
    host.remove();
  }
});
