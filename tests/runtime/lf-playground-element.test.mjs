/* The playground mounted in a single-tree `AuthoredTree` + `Seat`: which of the form's
   controls are its fields, what its drawing writes into the author's nodes, and the
   field values it reflects on itself, where a page's styles and scripts read them. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled, mountTree } from "./mount-tree.mjs";
import { markPagePresented } from "/runtime/readings/presentation.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import "../../packages/playground/widgets/lf-playground.js";

markPagePresented();

const FIELD = "data-lf-playground-field-";
/** Each field's value as the playground reflects it. */
const valuesOf = (host) =>
  Object.fromEntries(
    [...host.attributes]
      .filter(({ name }) => name.startsWith(FIELD))
      .map(({ name, value }) => [name.slice(FIELD.length), value]),
  );
/** Set a field as a page script records an edit. */
const set = async (host, name, value) => {
  const field = /** @type {HTMLInputElement} */ (
    host.querySelector(`[name="${name}"]`)
  );
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await drawSettled();
  return field;
};

/** Mount a playground written as `markup` via `AuthoredTree` + `Seat`. */
async function playground(id, markup, attrs = "") {
  adoptRegistry({
    "lf-playground": {},
    "lf-playground-output": {},
    "lf-playground-preset": {},
    "lf-playground-setting": {},
    "lf-sample": {},
    $modules: { "lf-playground": true },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-playground id="${id}" ${attrs}>${markup}</lf-playground>`;
  const tree = mountTree(container, walkSource(tpl.content));
  await drawSettled();
  const host = /** @type {HTMLElement} */ (container.querySelector(`#${id}`));
  return {
    container,
    host,
    tree,
    close: () => {
      tree.close();
      container.remove();
    },
  };
}

/** The errors a playground written as `markup` reports as it draws. */
async function refusals(id, markup) {
  /** @type {string[]} */
  const errors = [];
  const onError = (event) => errors.push(String(event.error ?? event.message));
  document.body.addEventListener("error", onError);
  const pg = await playground(id, markup);
  document.body.removeEventListener("error", onError);
  pg.close();
  return errors.join("\n");
}

test("a playground reads its own fields and leaves quoted fields and nested playgrounds alone", async () => {
  const pg = await playground(
    "quoted-fields-drawing",
    `
    <aside><input name="tone" value="quiet"></aside>
    <lf-sample data-lf-exhibit>
      <input name="tone" value="quoted"><input type="checkbox" name="quoted" checked>
    </lf-sample>
    <form method="dialog"><input name="case" value="small"></form>
    <form><input name="other" value="unread"></form>
    <lf-playground-output><output for="tone"></output>
      <lf-sample data-lf-exhibit><lf-playground id="quoted-output-drawing">
        <input name="tone" value="quoted"><input name="inner-tone" value="independent">
        <lf-playground-output><output for="tone"></output>
          <output for="inner-tone"></output></lf-playground-output>
      </lf-playground></lf-sample>
    </lf-playground-output>`,
  );
  try {
    assert.deepEqual(valuesOf(pg.host), { tone: "quiet", case: "small" });
    const output = pg.host.querySelector("lf-playground-output");
    assert.equal(
      output?.querySelector(':scope > output[for="tone"]')?.textContent,
      "quiet",
    );
    assert.deepEqual(
      [...(output?.querySelectorAll("lf-sample output") ?? [])].map(
        (slot) => slot.textContent,
      ),
      ["quoted", "independent"],
    );
  } finally {
    pg.close();
  }
});

test("an unrecorded playground edit survives remounts and syncs across mounted copies", async () => {
  const markup = `<aside><input name="title" value="Field note"><input type="hidden" name="regions" value='["eu"]'></aside><p>Preview</p><lf-playground-output><output for="title"></output></lf-playground-output>`;
  const edited = { title: "Draft words", regions: '["us"]' };
  const pg1 = await playground("carried-edit", markup);
  const pg2 = await playground("carried-edit", markup);
  try {
    await set(pg1.host, "title", edited.title);
    await set(pg1.host, "regions", edited.regions);
    assert.deepEqual(valuesOf(pg2.host), edited);
    assert.equal(
      /** @type {HTMLInputElement} */ (pg2.host.querySelector('[name="title"]')).value,
      edited.title,
    );
    pg1.close();
    pg2.close();
    const remounted = await playground("carried-edit", markup);
    try {
      assert.deepEqual(valuesOf(remounted.host), edited);
      assert.equal(
        /** @type {HTMLInputElement} */ (remounted.host.querySelector('[name="title"]'))
          .value,
        edited.title,
      );
    } finally {
      remounted.close();
    }
  } finally {
    pg1.close();
    pg2.close();
  }
});

test("the author's nodes stay direct children of the playground and keep their names", async () => {
  const { authored, named } = await import("/runtime/readings/passages.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const pg = await playground(
    "placed-names",
    `<aside><label id="tone">Tone <input name="tone" value="quiet"></label></aside>
    <p id="candidate">A quiet card</p>Loose authored words.
    <lf-playground-output>Use it.</lf-playground-output>`,
  );
  try {
    const candidate = pg.host.querySelector("#candidate");
    const aside = pg.host.querySelector("aside");
    assert.equal(candidate?.parentElement, pg.host);
    assert.equal(
      aside?.parentElement?.classList.contains("lf-playground-controls"),
      true,
    );
    assert.equal(aside?.parentElement?.parentElement, pg.host);
    assert.equal(pg.host.querySelector(".lf-playground-split"), null);
    assert.equal(pg.host.querySelector(".lf-playground-stage"), null);
    assert.equal(named(readAtom, candidate), "A quiet card");
    assert.equal(
      named(readAtom, pg.host.querySelector("#tone")).startsWith("Tone"),
      true,
    );
    const loose = [...pg.host.childNodes].find((node) =>
      node.textContent?.includes("Loose authored words."),
    );
    assert.ok(loose);
    assert.equal(authored(pg.host)(loose), true);
  } finally {
    pg.close();
  }
});

test("a page script's words in the output stand while the readings beside them follow their fields", async () => {
  const pg = await playground(
    "script-words",
    `
    <aside><input type="range" name="q" min="0" max="5" step="0.5" value="3"></aside>
    <p>Preview</p>
    <lf-playground-output>Use <output for="q"></output><span id="unit"></span>.</lf-playground-output>`,
  );
  try {
    const output = pg.host.querySelector("lf-playground-output");
    /** @type {HTMLElement} */ (pg.host.querySelector("#unit")).textContent = " px";
    await set(pg.host, "q", "1.5");
    assert.equal(output?.textContent, "Use 1.5 px.");
  } finally {
    pg.close();
  }
});

test("same-named button does not shadow a field, and an explained candidate selects from its body", async () => {
  const pg = await playground(
    "parsimony-fixes",
    `
    <form method="dialog"><label>Local <input name="local-x" value="1"></label> <output for="tone">stale</output></form>
    <aside>
      <button type="button" name="tone" value="noise">Noise</button>
      <label>Tone <input name="tone" value="calm"></label>
    </aside>
    <div id="cand-list">
      <article id="cand-a">
        <label><input type="radio" name="design" value="a" checked> <lf-gloss>A<span popover>Detail A</span></lf-gloss></label>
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
  try {
    // #1: same-named <button> before <input> never overwrites field value.
    const toneInput = /** @type {HTMLInputElement} */ (
      pg.host.querySelector('input[name="tone"]')
    );
    toneInput.value = "loud";
    toneInput.dispatchEvent(new Event("input", { bubbles: true }));
    await drawSettled();
    assert.equal(valuesOf(pg.host).tone, "loud");
    assert.equal(toneInput.value, "loud");

    // An `<output for>` in the local form shows its field's value, as one anywhere in the
    // playground does.
    assert.equal(
      pg.host.querySelector('form[method="dialog"] output[for="tone"]')?.textContent,
      "loud",
    );

    // #2: clicking a candidate's body selects its radio, a gloss on its name included.
    /** @type {HTMLElement} */ (pg.host.querySelector("#cand-b-body")).click();
    await drawSettled();
    assert.equal(valuesOf(pg.host).design, "b");
    /** @type {HTMLElement} */ (pg.host.querySelector("#cand-a-body")).click();
    await drawSettled();
    assert.equal(valuesOf(pg.host).design, "a");
    // Clicking outside a descendant fieldset must not select a radio inside that fieldset.
    /** @type {HTMLElement} */ (pg.host.querySelector("#outside-fieldset")).click();
    await drawSettled();
    assert.equal(valuesOf(pg.host).mode, "y");

    assert.equal(
      pg.host.querySelector("lf-playground-output")?.textContent,
      "Use loud on a.",
    );
  } finally {
    pg.close();
  }
});

test("direct <form method=dialog> stays unwrapped and sets playground field attrs", async () => {
  const pg = await playground(
    "dialog-lens-roundtrip",
    `
    <form method="dialog" id="tl-form">
      <label><input type="radio" name="scene" value="a" checked> A</label>
      <label><input type="radio" name="scene" value="b"> B</label>
      <output for="scene" id="tl-scene-shown"></output>
    </form>
    <aside id="tl-aside">
      <fieldset id="tl-opt"><legend>Tone</legend><label><input type="radio" name="tone" value="calm" checked> Calm</label></fieldset>
    </aside>
    <div id="tl-stage"><p>Preview</p></div>
    <lf-playground-output>Tone: <output for="tone"></output>.</lf-playground-output>`,
  );
  try {
    const form = pg.host.querySelector("#tl-form");
    const aside = pg.host.querySelector("#tl-aside");
    const stage = pg.host.querySelector("#tl-stage");
    assert.equal(form?.parentElement, pg.host);
    assert.equal(
      aside?.parentElement?.classList.contains("lf-playground-controls"),
      true,
    );
    assert.equal(stage?.parentElement, pg.host);
    assert.equal(pg.host.getAttribute("data-lf-playground-field-scene"), "a");
    assert.equal(pg.host.querySelector("#tl-scene-shown")?.textContent, "a");
    const sceneB = /** @type {HTMLInputElement} */ (
      pg.host.querySelector('input[name="scene"][value="b"]')
    );
    sceneB.checked = true;
    sceneB.dispatchEvent(new Event("input", { bubbles: true }));
    await drawSettled();
    assert.equal(pg.host.getAttribute("data-lf-playground-field-scene"), "b");
    assert.equal(pg.host.querySelector("#tl-scene-shown")?.textContent, "b");
    assert.equal(valuesOf(pg.host).tone, "calm");
  } finally {
    pg.close();
  }
});

test("explore mode omits actions and lf-playground-output while syncing fields locally", async () => {
  const pg = await playground(
    "explore-mode",
    `
    <form method="dialog">
      <label><input type="radio" name="palette" value="light" checked> Light</label>
      <label><input type="radio" name="palette" value="dark"> Dark</label>
    </form>
    <aside>
      <label><input type="radio" name="density" value="cozy" checked> Cozy</label>
      <label><input type="radio" name="density" value="compact"> Compact</label>
    </aside>
    <div id="explore-stage"><p>Stage</p></div>`,
    "explore",
  );
  try {
    assert.equal(pg.host.querySelector(".lf-playground-actions"), null);
    assert.equal(pg.host.getAttribute("data-lf-playground-field-palette"), "light");
    assert.equal(pg.host.getAttribute("data-lf-playground-field-density"), "cozy");
    const compact = /** @type {HTMLInputElement} */ (
      pg.host.querySelector('input[name="density"][value="compact"]')
    );
    compact.checked = true;
    compact.dispatchEvent(new Event("input", { bubbles: true }));
    await drawSettled();
    assert.equal(pg.host.getAttribute("data-lf-playground-field-density"), "compact");
  } finally {
    pg.close();
  }
});

test("a preset sets a control and a hidden field together, and reads pressed while both hold", async () => {
  const pg = await playground(
    "data-preset",
    `
    <aside>
      <label>Tone <input name="tone" value="calm"></label>
      <input type="hidden" name="filters" value='{"level":"info"}'>
    </aside>
    <lf-playground-preset id="preset-errors" label="Error filter">
      <lf-playground-setting for="tone" value="urgent"></lf-playground-setting>
      <lf-playground-setting for="filters" value='{"level":"error"}'></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>
    <lf-playground-output>Apply it.</lf-playground-output>`,
  );
  try {
    const preset = /** @type {HTMLButtonElement} */ (
      pg.host.querySelector(".lf-playground-preset")
    );
    assert.equal(preset.getAttribute("aria-pressed"), "false");
    preset.click();
    await drawSettled();
    assert.deepEqual(valuesOf(pg.host), {
      tone: "urgent",
      filters: '{"level":"error"}',
    });
    assert.equal(preset.getAttribute("aria-pressed"), "true");
    await set(pg.host, "filters", '{"level":"warn"}');
    assert.equal(preset.getAttribute("aria-pressed"), "false");
  } finally {
    pg.close();
  }
});

test("a playground its author got wrong says what to change", async () => {
  const output = "<lf-playground-output>Use it.</lf-playground-output>";
  const field = '<input type="range" name="gap" min="0" max="10" step="5" value="5">';
  const preset = (name, value) =>
    `<lf-playground-preset id="p" label="Strict"><lf-playground-setting for="${name}" value="${value}"></lf-playground-setting></lf-playground-preset>`;
  for (const [markup, words] of [
    [
      `<input type="radio" name="pick" value="a" checked><input type="radio" name="pick" value="a">${output}`,
      "field pick repeats radio value a",
    ],
    [
      `${field}${preset("cutoff", "10")}${output}`,
      "preset Strict names no field cutoff",
    ],
    [
      `${field}${preset("gap", "7")}${output}`,
      "preset Strict sets gap to 7, which it can't hold; its min, max and step make that 5",
    ],
    [
      `<select name="size"><option>S</option><option>L</option></select>${preset("size", "M")}${output}`,
      "preset Strict sets size to M, which it can't hold; it holds S, L",
    ],
    [
      `${field.replace('value="5"', 'value="7"')}${output}`,
      "field gap starts at 7, which it can't hold; its min, max and step make that 5",
    ],
    [field, "playground needs an lf-playground-output"],
  ])
    assert.ok(
      (await refusals("wrong", markup)).includes(words),
      `expected “${words}” for ${markup}`,
    );
});

// A preset is named by one word wherever Leaf names it: the comment box and the aim read
// its drawn element, and a thread's place reads its Source (records/thread/messages.js,
// `anchorPlaceWith`), so the drawing carries no word of its own the Source lacks.
test("a preset's word is the same drawn and read from its Source", async () => {
  const { kindWord } = await import("/runtime/readings/addressable-names.js");
  const { drawnFrom } = await import("/runtime/base/ui-marks.js");
  const pg = await playground(
    "named-preset-playground",
    `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <lf-playground-preset id="preset-tight" label="Tight list">
      <lf-playground-setting for="tone" value="urgent"></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>
    <lf-playground-output>Use it.</lf-playground-output>`,
  );
  try {
    const drawn = /** @type {Element} */ (pg.host.querySelector("#preset-tight"));
    const source = drawnFrom(drawn);
    assert.ok(source, "the preset is drawn from its Source");
    assert.equal(kindWord(drawn), "playground preset");
    assert.equal(kindWord(source), kindWord(drawn));
  } finally {
    pg.close();
  }
});

test("a quoted playground's fields take no input and join no form", async () => {
  adoptRegistry({
    "lf-playground": {},
    "lf-playground-output": {},
    "lf-sample": { exhibit: { when: { interactive: [false] } } },
    $modules: { "lf-playground": true },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-sample><lf-playground id="quoted">
    <input name="tone" value="quiet">
    <lf-playground-output><output for="tone"></output></lf-playground-output>
  </lf-playground></lf-sample>`;
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await drawSettled();
    const field = /** @type {HTMLInputElement} */ (
      container.querySelector('input[name="tone"]')
    );
    assert.equal(field.disabled, true);
    assert.equal(field.getAttribute("form"), null);
    assert.equal(container.querySelector("output")?.textContent, "quiet");
  } finally {
    tree.close();
    container.remove();
  }
});
