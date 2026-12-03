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

test("an edit the playground hasn't recorded comes back with it as it returns to the document", async () => {
  const host = await playground(
    "carried-edit",
    `<p id="carried-editor">Preview</p><lf-playground-output>Use it.</lf-playground-output>`,
  );
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  const slices = { region: { default: "eu", editor: "carried-editor" } };
  try {
    host.slices = slices;
    host.values = { region: "us" };
    host.remove();
    await settled();
    document.body.append(host);
    await settled();
    // The script declares its slices on each connection, and the edit waits for them.
    host.slices = slices;
    await settled();
    assert.deepEqual(host.values, { region: "us" });
  } finally {
    host.remove();
  }
});

test("a script's contract round-trips and refuses a blank instruction to the script", async () => {
  const host = await playground(
    "script-contract",
    `<p id="editor">Preview</p><lf-playground-output>Use it.</lf-playground-output>`,
  );
  // A member gives what the playground reported, a microtask after the set that moved
  // it (effect-widget.js, Members).
  const reported = () => Promise.resolve();
  try {
    host.slices = {
      a: { default: 1, editor: "editor" },
      b: { default: 2, editor: "editor" },
    };
    host.values = { a: 3 };
    await reported();
    const { values } = host;
    host.values = values;
    await reported();
    assert.deepEqual(host.values, { a: 3, b: 2 });
    host.slices = { a: { default: 1, editor: "editor" } };
    await reported();
    assert.deepEqual(host.values, { a: 3 });
    assert.deepEqual(Object.keys(host.slices), ["a"]);
    assert.throws(() => {
      host.instruction = "  ";
    }, /non-empty text/);
    host.instruction = "Use a.";
    await reported();
    assert.equal(host.instruction, "Use a.");
  } finally {
    host.remove();
  }
});

test("the author's nodes the playground places in its box keep their names", async () => {
  const { authored, named } = await import("/runtime/readings/passages.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const host = await playground(
    "placed-names",
    `<aside><label id="tone">Tone <input name="tone" value="quiet"></label></aside>
    <p id="candidate">A quiet card</p>Loose authored words.
    <lf-playground-output>Use it.</lf-playground-output>`,
  );
  try {
    const box = host.firstElementChild;
    assert.ok(box?.hasAttribute("data-lf-gen"));
    const stage = host.querySelector(".lf-playground-stage");
    assert.ok(stage?.contains(host.querySelector("#candidate")));
    assert.equal(named(readAtom, host.querySelector("#candidate")), "A quiet card");
    assert.equal(named(readAtom, host.querySelector("#tone")).startsWith("Tone"), true);
    const loose = [...stage.childNodes].find((node) =>
      node.textContent?.includes("Loose authored words."),
    );
    assert.ok(loose);
    assert.equal(authored(stage)(loose), true);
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

test("a script's instruction reaches the output after the page's script moves its buttons", async () => {
  const host = await playground(
    "moved-buttons",
    `
    <label>Title <input name="title" value="x"></label>
    <div id="moved-buttons-preview"><div id="moved-buttons-toolbar"></div></div>
    <button type="submit">Use</button><button type="reset">Reset</button>
    <lf-playground-output>Build it.</lf-playground-output>
    <p id="moved-buttons-after">After</p>`,
  );
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  try {
    host.instruction = "first";
    await settled();
    // The page's script places its buttons in its preview, out of the children the
    // author wrote in the playground, as the playground's guidance lets it.
    host
      .querySelector("#moved-buttons-toolbar")
      .append(...host.querySelectorAll("button[type=submit], button[type=reset]"));
    host.instruction = "second";
    await settled();
    assert.equal(host.querySelector("lf-playground-output").textContent, "second");
    assert.equal(host.querySelector("#moved-buttons-after").textContent, "After");
  } finally {
    host.remove();
  }
});
