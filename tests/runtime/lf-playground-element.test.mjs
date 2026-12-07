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

test("same-named button does not shadow a field, clearing instruction restores authored output, and candidate body works with Details", async () => {
  const host = await playground(
    "parsimony-fixes",
    `
    <form method="dialog"><label>Local <input name="local-x" value="1"><div popover><output for="tone">stale</output></div></label></form>
    <aside>
      <button type="button" name="tone" value="noise">Noise</button>
      <label>Tone <input name="tone" value="calm"></label>
    </aside>
    <div id="cand-list">
      <article id="cand-a">
        <label><input type="radio" name="design" value="a" checked> A <div popover><p>Detail A</p></div></label>
        <p id="cand-a-body">Body A</p>
      </article>
      <article id="cand-b">
        <label><input type="radio" name="design" value="b"> B</label>
        <p id="cand-b-body">Body B</p>
      </article>
      <article id="nested-fieldset-wrap">
        <p id="outside-fieldset">Notes above fieldset</p>
        <fieldset><legend>Mode</legend><label><input type="radio" name="mode" value="x"> X</label></fieldset>
      </article>
      <article><label><input type="radio" name="mode" value="y" checked> Y</label></article>
    </div>
    <lf-playground-output>Use <output for="tone"></output> on <output for="design"></output>.</lf-playground-output>`,
  );
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  try {
    // #1: same-named <button> before <input> never overwrites field value.
    const toneInput = host.querySelector('input[name="tone"]');
    toneInput.value = "loud";
    toneInput.dispatchEvent(new Event("input", { bubbles: true }));
    await settled();
    assert.equal(host.values.tone, "loud");
    assert.equal(toneInput.value, "loud");

    // Popover moved beside a label inside `<form method="dialog">` stays in that form.
    assert.equal(
      host.querySelector('form[method="dialog"] output[for="tone"]').textContent,
      "stale",
    );

    // #2: clicking candidate body still selects radio when Details wraps its label.
    host.querySelector("#cand-b-body").click();
    await settled();
    assert.equal(host.values.design, "b");
    host.querySelector("#cand-a-body").click();
    await settled();
    assert.equal(host.values.design, "a");
    // Clicking outside a descendant fieldset must not select a radio inside that fieldset.
    host.querySelector("#outside-fieldset").click();
    await settled();
    assert.equal(host.values.mode, "y");

    // #6: setting instruction to null restores authored template and live <output for> readings.
    host.instruction = "Custom script instruction.";
    await settled();
    assert.equal(
      host.querySelector("lf-playground-output").textContent,
      "Custom script instruction.",
    );
    host.instruction = null;
    await settled();
    assert.equal(
      host.querySelector("lf-playground-output").textContent,
      "Use loud on a.",
    );
    assert.equal(
      host.querySelector('lf-playground-output output[for="tone"]').textContent,
      "loud",
    );
  } finally {
    host.remove();
  }
});

test("toolbar lens mounts direct <form method=dialog> via outlet and restores it on disconnect", async () => {
  const host = document.createElement("lf-playground");
  host.id = "toolbar-lens-roundtrip";
  host.setAttribute("controls", "toolbar");
  host.innerHTML = `
    <form method="dialog" id="tl-form"><label>State <input name="local-s" value="a"></label></form>
    <aside id="tl-aside">
      <fieldset id="tl-opt"><legend>Tone</legend><label><input type="radio" name="tone" value="calm" checked> Calm</label></fieldset>
    </aside>
    <div id="tl-stage"><p>Preview</p></div>
    <lf-playground-output>Tone: <output for="tone"></output>.</lf-playground-output>`;
  document.body.append(host);
  try {
    const lens = host.querySelector(
      ".lf-playground-rail > .lf-playground-lens > .lf-playground-lens-fields",
    );
    const form = host.querySelector("#tl-form");
    const aside = host.querySelector("#tl-aside");
    const opt = host.querySelector("#tl-opt");
    assert.ok(lens?.hasAttribute("data-lf-authored"));
    assert.equal(form?.parentElement, lens);
    assert.equal(opt?.parentElement, aside);
    assert.ok(host.querySelector(".lf-playground-choice-head"));
    assert.deepEqual(host.values, { tone: "calm" });

    host.remove();
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(form?.parentElement, host);
    assert.equal(aside?.parentElement, host);
    assert.equal(host.firstElementChild, form);
    assert.equal(form?.nextElementSibling, aside);
  } finally {
    host.remove();
  }
});

test("a playground reports an error when two radios repeat the same name and value", async () => {
  const errors = [];
  const onError = (event) => {
    errors.push(event.error ?? event.message);
  };
  document.body.addEventListener("error", onError);
  const host = await playground(
    "duplicate-radio-value",
    `<aside><label><input type="radio" name="pick" value="a" checked> A</label></aside>
     <div><label><input type="radio" name="pick" value="a"> A again</label></div>
     <lf-playground-output>Pick <output for="pick"></output>.</lf-playground-output>`,
  );
  try {
    assert.ok(
      errors.some((err) => /repeats radio value a/.test(String(err))),
      `expected duplicate radio value error, got ${JSON.stringify(errors.map(String))}`,
    );
  } finally {
    document.body.removeEventListener("error", onError);
    host.remove();
  }
});

test("slice presets, optional editor, synthesized output, and synchronous values including slices before first flush", async () => {
  const host = document.createElement("lf-playground");
  host.id = "ergonomics-playground";
  host.innerHTML = `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <lf-playground-preset id="preset-errors" label="Error filter">
      <lf-playground-setting for="tone" value="urgent"></lf-playground-setting>
      <lf-playground-setting for="filters" value='{"level":"error"}'></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>`;
  /** @type {unknown[]} */
  const setupErrors = [];
  const onSetupError = (event) => setupErrors.push(event.error);
  host.addEventListener("error", onSetupError);
  // Synchronous values read before first flush (and before connecting) returns authored fields.
  assert.deepEqual(host.values, { tone: "calm" });
  document.body.append(host);
  assert.deepEqual(host.values, { tone: "calm" });
  // Optional `editor` in `slices`, explicit `editor` preserved when given.
  host.slices = {
    filters: { default: { level: "info" } },
    extra: { default: 1, editor: "extra-editor" },
  };
  // Synchronous `values` immediately includes newly declared slices before first flush.
  assert.deepEqual(host.values, {
    tone: "calm",
    filters: { level: "info" },
    extra: 1,
  });
  host.instruction = "Apply urgent error filter.";
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  try {
    await settled();
    assert.deepEqual(setupErrors, []);
    assert.equal(host.querySelector(".lf-playground-unavailable"), null);
    assert.equal(
      host.querySelector(".lf-playground-instruction-body lf-playground-output")
        ?.textContent,
      "Apply urgent error filter.",
    );
    assert.deepEqual(host.slices, {
      filters: { default: { level: "info" } },
      extra: { default: 1, editor: "extra-editor" },
    });

    // Preset targeting both field + slice applies both and updates `aria-pressed`.
    const presetButton = host.querySelector(".lf-playground-preset");
    assert.equal(presetButton?.getAttribute("aria-pressed"), "false");
    presetButton?.click();
    await settled();
    assert.deepEqual(host.values, {
      tone: "urgent",
      filters: { level: "error" },
      extra: 1,
    });
    assert.equal(presetButton?.getAttribute("aria-pressed"), "true");

    // Mutating the slice clears `aria-pressed`.
    host.values = { filters: { level: "warn" } };
    await settled();
    assert.equal(presetButton?.getAttribute("aria-pressed"), "false");
  } finally {
    host.removeEventListener("error", onSetupError);
    host.remove();
  }

  // A field-only playground with a typo'd preset `for` reports the failure after setup settles.
  const typo = document.createElement("lf-playground");
  typo.id = "typo-preset-playground";
  typo.innerHTML = `
    <aside><label>Threshold <input type="number" name="threshold" value="5"></label></aside>
    <lf-playground-preset id="typo-p" label="Strict">
      <lf-playground-setting for="cutoff" value="10"></lf-playground-setting>
    </lf-playground-preset>
    <lf-playground-output>Threshold <output for="threshold"></output>.</lf-playground-output>`;
  /** @type {unknown[]} */
  const typoErrors = [];
  typo.addEventListener("error", (event) => typoErrors.push(event.error));
  document.body.append(typo);
  try {
    await settled();
    assert.ok(
      typoErrors.some((err) =>
        /preset Strict names no field or slice cutoff/.test(String(err)),
      ),
      `expected unknown preset target error, got ${JSON.stringify(typoErrors.map(String))}`,
    );
  } finally {
    typo.remove();
  }

  // Omitting both `<lf-playground-output>` and `playground.instruction` reports a failure after setup settles.
  const noOutput = document.createElement("lf-playground");
  noOutput.id = "missing-instruction-playground";
  noOutput.innerHTML = `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <p>Preview</p>`;
  /** @type {unknown[]} */
  const missingErrors = [];
  noOutput.addEventListener("error", (event) => missingErrors.push(event.error));
  document.body.append(noOutput);
  try {
    await settled();
    assert.ok(
      missingErrors.some((err) =>
        /lf-playground needs an <lf-playground-output> or playground\.instruction/.test(
          String(err),
        ),
      ),
      `expected missing instruction error, got ${JSON.stringify(missingErrors.map(String))}`,
    );
  } finally {
    noOutput.remove();
  }

  // Malformed JSON object/array in a slice setting fails at read time rather than becoming a string.
  const bad = document.createElement("lf-playground");
  bad.id = "bad-slice-json";
  bad.innerHTML = `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <lf-playground-preset id="bad-p" label="Bad">
      <lf-playground-setting for="filters" value='{"level": error}'></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>`;
  /** @type {unknown[]} */
  const badErrors = [];
  const onBadError = (event) => badErrors.push(event.error);
  bad.addEventListener("error", onBadError);
  document.body.append(bad);
  try {
    await settled();
    assert.ok(badErrors.some((err) => err instanceof SyntaxError));
  } finally {
    bad.removeEventListener("error", onBadError);
    bad.remove();
  }
});
