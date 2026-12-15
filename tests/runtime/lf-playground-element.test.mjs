/* The playground mounted in a single-tree `AuthoredTree` + `Seat`: which of the form's
   controls are its fields, what its drawing writes into the author's nodes, and how
   descendant widgets read and update `{ values, instruction }` through `PlaygroundShare`.
   Leaf's own reflection of the values on the page root stands as a no-op here. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { widgetProps } from "/runtime/effect-widget.js";
import { defineTestWidget } from "./test-widgets.mjs";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled, mountTree } from "./mount-tree.mjs";
import { markPagePresented, whenArrived } from "/runtime/readings/presentation.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import {
  PlaygroundMessage,
  PlaygroundShare,
} from "../../packages/playground/widgets/lf-playground.js";

markPagePresented();

/** @type {Map<string, { values: any, instruction: any, send: (msg: any) => void }>} */
const probes = new Map();

const ProbeMsg = UiSchema.TaggedEnum({
  SetValues: { values: Schema.Record(Schema.String, Schema.Json) },
  SetInstruction: { text: Schema.NullOr(Schema.String) },
  SetSlices: { slices: Schema.Any },
});

const WireProbe = Mount.makeStream(
  "WirePlaygroundProbe",
  { args: { id: Schema.String, values: Schema.Any, instruction: Schema.Any } },
  (_node, initial, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const entry = {
          values: initial.values,
          instruction: initial.instruction,
          send: (msg) => Queue.offerUnsafe(queue, msg),
        };
        probes.set(initial.id, entry);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (probes.get(initial.id) === entry) probes.delete(initial.id);
          }),
        );
        yield* Stream.runForEach(changes, ({ values, instruction }) =>
          Effect.sync(() => {
            entry.values = values;
            entry.instruction = instruction;
          }),
        );
      }),
    ),
);

const PlaygroundProbe = Html.component({
  name: "PlaygroundProbe",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ slices: Schema.Record(Schema.String, Schema.Any) }),
  message: ProbeMsg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      report: (model) => ({ slices: model.slices }),
    },
  },
}).make({
  init: () => ({ slices: {} }),
  update: {
    SetValues: ($, { values }) =>
      $.send(PlaygroundShare, PlaygroundMessage.SetValues({ values })),
    SetInstruction: ($, { text }) =>
      $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text })),
    SetSlices: ($, { slices }) => $.evolve({ slices }),
  },
  view: (h) => {
    const pg = h.reads.playground;
    return h.span.onMount(
      WireProbe({
        id: h.props.id ?? "",
        values: pg.values,
        instruction: pg.instruction,
      }),
    );
  },
});

defineTestWidget("lf-pg-probe", PlaygroundProbe);

let nextProbe = 0;
/** Mount a playground written as `markup` via `AuthoredTree` + `Seat`, with an optional
 *  `PlaygroundShare` probe child so tests inspect live `{ values, instruction }` and send
 *  shared messages without imperative host properties. */
async function playground(id, markup, attrs = "") {
  adoptRegistry({
    "lf-playground": {},
    "lf-playground-output": {},
    "lf-playground-preset": {},
    "lf-playground-setting": {},
    "lf-pg-probe": {},
    "lf-sample": {},
    $modules: { "lf-playground": true, "lf-pg-probe": true },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const probeId = `${id}-probe-${++nextProbe}`;
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-playground id="${id}" ${attrs}>${markup}<lf-pg-probe id="${probeId}"></lf-pg-probe></lf-playground>`;
  const tree = mountTree(container, walkSource(tpl.content));
  await drawSettled();
  const host = /** @type {HTMLElement} */ (container.querySelector(`#${id}`));
  return {
    container,
    host,
    tree,
    probe: () => {
      const entry = probes.get(probeId);
      assert.ok(entry, `probe ${probeId} mounted`);
      return entry;
    },
    close: () => {
      tree.close();
      container.remove();
    },
  };
}

test("a playground reads its own fields and leaves quoted fields and nested playgrounds alone", async () => {
  const pg = await playground(
    "quoted-fields-drawing",
    `
    <aside><input name="tone" value="quiet"></aside>
    <lf-sample data-lf-exhibit>
      <input name="tone" value="quoted"><input type="checkbox" name="quoted" checked>
    </lf-sample>
    <form><input name="case" value="small"></form>
    <lf-playground-output><output for="tone"></output>
      <lf-sample data-lf-exhibit><lf-playground id="quoted-output-drawing">
        <input name="tone" value="quoted"><input name="inner-tone" value="independent">
        <lf-playground-output><output for="tone"></output>
          <output for="inner-tone"></output></lf-playground-output>
      </lf-playground></lf-sample>
    </lf-playground-output>`,
  );
  try {
    assert.deepEqual(pg.probe().values, { tone: "quiet" });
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
  const markup = `<aside><input name="title" value="Field note"></aside><p id="carried-editor">Preview</p><lf-playground-output><output for="title"></output></lf-playground-output>`;
  const slices = { region: { default: "eu", editor: "carried-editor" } };
  const pg1 = await playground("carried-edit", markup);
  const pg2 = await playground("carried-edit", markup);
  try {
    pg1.probe().send(ProbeMsg.SetSlices({ slices }));
    pg2.probe().send(ProbeMsg.SetSlices({ slices }));
    await drawSettled();
    const input1 = /** @type {HTMLInputElement} */ (
      pg1.host.querySelector('input[name="title"]')
    );
    input1.value = "Draft words";
    input1.dispatchEvent(new Event("input", { bubbles: true }));
    pg1.probe().send(ProbeMsg.SetValues({ values: { region: "us" } }));
    await drawSettled();
    assert.deepEqual(pg2.probe().values, { title: "Draft words", region: "us" });
    assert.equal(
      /** @type {HTMLInputElement} */ (pg2.host.querySelector('input[name="title"]'))
        .value,
      "Draft words",
    );
    pg1.close();
    pg2.close();
    const remounted = await playground("carried-edit", markup);
    try {
      remounted.probe().send(ProbeMsg.SetSlices({ slices }));
      await drawSettled();
      assert.deepEqual(remounted.probe().values, {
        title: "Draft words",
        region: "us",
      });
      assert.equal(
        /** @type {HTMLInputElement} */ (
          remounted.host.querySelector('input[name="title"]')
        ).value,
        "Draft words",
      );
    } finally {
      remounted.close();
    }
  } finally {
    pg1.close();
    pg2.close();
  }
});

test("a descendant widget's PlaygroundShare contract round-trips slices, values, and instructions", async () => {
  const pg = await playground(
    "script-contract",
    `<p id="editor">Preview</p><lf-playground-output>Use it.</lf-playground-output>`,
  );
  try {
    pg.probe().send(
      ProbeMsg.SetSlices({
        slices: {
          a: { default: 1, editor: "editor" },
          b: { default: 2, editor: "editor" },
        },
      }),
    );
    await drawSettled();
    pg.probe().send(ProbeMsg.SetValues({ values: { a: 3 } }));
    await drawSettled();
    const { values } = pg.probe();
    pg.probe().send(ProbeMsg.SetValues({ values }));
    await drawSettled();
    assert.deepEqual(pg.probe().values, { a: 3, b: 2 });
    pg.probe().send(
      ProbeMsg.SetSlices({
        slices: { a: { default: 1, editor: "editor" } },
      }),
    );
    await drawSettled();
    assert.deepEqual(pg.probe().values, { a: 3 });
    pg.probe().send(ProbeMsg.SetInstruction({ text: "Use a." }));
    await drawSettled();
    assert.equal(pg.probe().instruction, "Use a.");
    assert.equal(pg.host.querySelector("lf-playground-output")?.textContent, "Use a.");
  } finally {
    pg.close();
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
    assert.equal(aside?.parentElement, pg.host);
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

test("a reading follows its field while a descendant widget writes the instruction", async () => {
  const pg = await playground(
    "provided-instruction-reading",
    `
    <aside><input type="range" name="q" min="0" max="5" step="0.5" value="3">
      <output for="q">3</output></aside>
    <p>Preview</p>
    <lf-playground-output>Use q.</lf-playground-output>`,
  );
  try {
    const field = /** @type {HTMLInputElement} */ (
      pg.host.querySelector('input[name="q"]')
    );
    field.value = "1.5";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    pg.probe().send(ProbeMsg.SetInstruction({ text: "Use q 1.5." }));
    await drawSettled();
    assert.equal(pg.host.querySelector('aside output[for="q"]')?.textContent, "1.5");
    assert.equal(
      pg.host.querySelector("lf-playground-output")?.textContent,
      "Use q 1.5.",
    );
  } finally {
    pg.close();
  }
});

test("an instruction update reaches the output when page-authored buttons sit inside the preview", async () => {
  const pg = await playground(
    "moved-buttons",
    `
    <label>Title <input name="title" value="x"></label>
    <div id="moved-buttons-preview">
      <div id="moved-buttons-toolbar">
        <button type="submit">Use</button><button type="reset">Reset</button>
      </div>
    </div>
    <lf-playground-output>Build it.</lf-playground-output>
    <p id="moved-buttons-after">After</p>`,
  );
  try {
    pg.probe().send(ProbeMsg.SetInstruction({ text: "first" }));
    await drawSettled();
    assert.equal(pg.host.querySelector("lf-playground-output")?.textContent, "first");
    pg.probe().send(ProbeMsg.SetInstruction({ text: "second" }));
    await drawSettled();
    assert.equal(pg.host.querySelector("lf-playground-output")?.textContent, "second");
    assert.equal(pg.host.querySelector("#moved-buttons-after")?.textContent, "After");
  } finally {
    pg.close();
  }
});

test("same-named button does not shadow a field, clearing instruction restores authored output, and an explained candidate selects from its body", async () => {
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
    assert.equal(pg.probe().values.tone, "loud");
    assert.equal(toneInput.value, "loud");

    // An `<output for>` in the local form is the form's own: the playground writes no
    // reading into it.
    assert.equal(
      pg.host.querySelector('form[method="dialog"] output[for="tone"]')?.textContent,
      "stale",
    );

    // #2: clicking a candidate's body selects its radio, a gloss on its name included.
    /** @type {HTMLElement} */ (pg.host.querySelector("#cand-b-body")).click();
    await drawSettled();
    assert.equal(pg.probe().values.design, "b");
    /** @type {HTMLElement} */ (pg.host.querySelector("#cand-a-body")).click();
    await drawSettled();
    assert.equal(pg.probe().values.design, "a");
    // Clicking outside a descendant fieldset must not select a radio inside that fieldset.
    /** @type {HTMLElement} */ (pg.host.querySelector("#outside-fieldset")).click();
    await drawSettled();
    assert.equal(pg.probe().values.mode, "y");

    // #6: setting instruction to null restores authored template and live <output for> readings.
    pg.probe().send(ProbeMsg.SetInstruction({ text: "Custom script instruction." }));
    await drawSettled();
    assert.equal(
      pg.host.querySelector("lf-playground-output")?.textContent,
      "Custom script instruction.",
    );
    pg.probe().send(ProbeMsg.SetInstruction({ text: null }));
    await drawSettled();
    assert.equal(
      pg.host.querySelector("lf-playground-output")?.textContent,
      "Use loud on a.",
    );
    assert.equal(
      pg.host.querySelector('lf-playground-output output[for="tone"]')?.textContent,
      "loud",
    );
  } finally {
    pg.close();
  }
});

test("direct <form method=dialog> stays unwrapped and sets playground field attrs without joining submitted values", async () => {
  const pg = await playground(
    "dialog-lens-roundtrip",
    `
    <form method="dialog" id="tl-form">
      <label><input type="radio" name="scene" value="a" checked> A</label>
      <label><input type="radio" name="scene" value="b"> B</label>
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
    assert.equal(aside?.parentElement, pg.host);
    assert.equal(stage?.parentElement, pg.host);
    assert.equal(pg.host.getAttribute("data-lf-playground-field-scene"), "a");
    assert.deepEqual(pg.probe().values, { tone: "calm" });

    const sceneB = /** @type {HTMLInputElement} */ (
      pg.host.querySelector('input[name="scene"][value="b"]')
    );
    sceneB.checked = true;
    sceneB.dispatchEvent(new Event("input", { bubbles: true }));
    await drawSettled();
    assert.equal(pg.host.getAttribute("data-lf-playground-field-scene"), "b");
    assert.deepEqual(pg.probe().values, { tone: "calm" });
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

test("page-authored submit buttons keep their authored inner markup intact", async () => {
  const plain = await playground(
    "plain-submit-button",
    `<label>Title <input name="title" value="x"></label>
    <button type="submit" class="save-plain">Save settings</button>
    <lf-playground-output>Use <output for="title"></output>.</lf-playground-output>`,
  );
  const rich = await playground(
    "rich-submit-button",
    `<label>Title <input name="title" value="x"></label>
    <button type="submit" class="save-rich"><svg class="save-icon" aria-hidden="true"></svg><span class="save-label">Save settings</span></button>
    <lf-playground-output>Use <output for="title"></output>.</lf-playground-output>`,
  );
  try {
    const plainBtn = plain.host.querySelector(".save-plain");
    assert.equal(plainBtn?.getAttribute("data-lf-playground-action"), "submit");
    assert.equal(plainBtn?.getAttribute("form"), "");
    assert.equal(plainBtn?.form, null);
    assert.equal(plainBtn?.getAttribute("data-lf-room"), "Save settings\nUndo choice");
    assert.equal(plainBtn?.firstElementChild, null);
    assert.equal(plainBtn?.textContent, "Save settings");

    const richBtn = rich.host.querySelector(".save-rich");
    assert.equal(richBtn?.getAttribute("data-lf-playground-action"), "submit");
    assert.equal(richBtn?.getAttribute("form"), "");
    assert.equal(richBtn?.form, null);
    assert.equal(richBtn?.hasAttribute("data-lf-room"), false);
    assert.ok(richBtn?.querySelector(":scope > svg.save-icon"));
    assert.equal(
      richBtn?.querySelector(":scope > span.save-label")?.textContent,
      "Save settings",
    );
  } finally {
    plain.close();
    rich.close();
  }
});

test("a playground reports an error when two radios repeat the same name and value", async () => {
  const errors = [];
  const onError = (event) => {
    errors.push(event.error ?? event.message);
  };
  document.body.addEventListener("error", onError);
  const pg = await playground(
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
    pg.close();
  }
});

test("slice presets, optional editor, synthesized output, and settled setup refusals", async () => {
  /** @type {unknown[]} */
  const setupErrors = [];
  const onSetupError = (event) => setupErrors.push(event.error);
  document.body.addEventListener("error", onSetupError);
  const pg = await playground(
    "ergonomics-playground",
    `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <lf-playground-preset id="preset-errors" label="Error filter">
      <lf-playground-setting for="tone" value="urgent"></lf-playground-setting>
      <lf-playground-setting for="filters" value='{"level":"error"}'></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>`,
  );
  try {
    // Optional `editor` in `slices`, explicit `editor` preserved when given.
    pg.probe().send(
      ProbeMsg.SetSlices({
        slices: {
          filters: { default: { level: "info" } },
          extra: { default: 1, editor: "extra-editor" },
        },
      }),
    );
    pg.probe().send(ProbeMsg.SetInstruction({ text: "Apply urgent error filter." }));
    await drawSettled();
    await whenArrived();
    assert.deepEqual(pg.probe().values, {
      tone: "calm",
      filters: { level: "info" },
      extra: 1,
    });
    assert.equal(pg.host.querySelector(".lf-playground-unavailable"), null);
    assert.equal(
      pg.host.querySelector(".lf-playground-instruction-body lf-playground-output")
        ?.textContent,
      "Apply urgent error filter.",
    );

    // Preset targeting both field + slice applies both and updates `aria-pressed`.
    const presetButton = /** @type {HTMLButtonElement | null} */ (
      pg.host.querySelector(".lf-playground-preset")
    );
    assert.equal(presetButton?.getAttribute("aria-pressed"), "false");
    presetButton?.click();
    await drawSettled();
    assert.deepEqual(pg.probe().values, {
      tone: "urgent",
      filters: { level: "error" },
      extra: 1,
    });
    assert.equal(presetButton?.getAttribute("aria-pressed"), "true");

    // Mutating the slice clears `aria-pressed`.
    pg.probe().send(ProbeMsg.SetValues({ values: { filters: { level: "warn" } } }));
    await drawSettled();
    assert.equal(presetButton?.getAttribute("aria-pressed"), "false");
  } finally {
    document.body.removeEventListener("error", onSetupError);
    pg.close();
  }

  // A field-only playground with an unknown preset `for` reports the failure via afterPresentation.
  /** @type {unknown[]} */
  const typoErrors = [];
  const onTypoError = (event) => typoErrors.push(event.error);
  document.body.addEventListener("error", onTypoError);
  const typo = await playground(
    "typo-preset-playground",
    `
    <aside><label>Threshold <input type="number" name="threshold" value="5"></label></aside>
    <lf-playground-preset id="typo-p" label="Strict">
      <lf-playground-setting for="cutoff" value="10"></lf-playground-setting>
    </lf-playground-preset>
    <lf-playground-output>Threshold <output for="threshold"></output>.</lf-playground-output>`,
  );
  try {
    await whenArrived();
    assert.ok(
      typoErrors.some((err) =>
        /preset Strict names no field or slice cutoff/.test(String(err)),
      ),
      `expected unknown preset target error, got ${JSON.stringify(typoErrors.map(String))}`,
    );
  } finally {
    document.body.removeEventListener("error", onTypoError);
    typo.close();
  }

  /** @type {unknown[]} */
  const missingErrors = [];
  const onMissingError = (event) => missingErrors.push(event.error);
  document.body.addEventListener("error", onMissingError);
  const noOutput = await playground(
    "missing-instruction-playground",
    `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <p>Preview</p>`,
  );
  try {
    await whenArrived();
    assert.ok(
      missingErrors.some((err) =>
        String(err).includes("lf-playground needs an <lf-playground-output>"),
      ),
      `expected missing instruction error, got ${JSON.stringify(missingErrors.map(String))}`,
    );
  } finally {
    document.body.removeEventListener("error", onMissingError);
    noOutput.close();
  }

  // Malformed JSON object/array in a slice setting fails at read time rather than becoming a string.
  /** @type {unknown[]} */
  const badErrors = [];
  const onBadError = (event) => badErrors.push(event.error);
  document.body.addEventListener("error", onBadError);
  const bad = await playground(
    "bad-slice-json",
    `
    <aside><label>Tone <input name="tone" value="calm"></label></aside>
    <lf-playground-preset id="bad-p" label="Bad">
      <lf-playground-setting for="filters" value='{"level": error}'></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>`,
  );
  try {
    await drawSettled();
    assert.ok(badErrors.some((err) => err instanceof SyntaxError));
  } finally {
    document.body.removeEventListener("error", onBadError);
    bad.close();
  }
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
    <p>Preview</p>`,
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

test("a quoted playground's fields join no form, so a value its share sets reaches them", async () => {
  // A quoted playground draws no form of its own. A field naming one that isn't there
  // would fall out of the fields the playground reads and writes after its first sync.
  adoptRegistry({
    "lf-playground": {},
    "lf-playground-output": {},
    "lf-pg-probe": {},
    "lf-sample": { exhibit: { when: { interactive: [false] } } },
    $modules: { "lf-playground": true, "lf-pg-probe": true },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-sample><lf-playground id="quoted-share">
    <input name="tone" value="quiet">
    <lf-playground-output><output for="tone"></output></lf-playground-output>
    <lf-pg-probe id="quoted-share-probe"></lf-pg-probe>
  </lf-playground></lf-sample>`;
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await drawSettled();
    const field = /** @type {HTMLInputElement} */ (
      container.querySelector('input[name="tone"]')
    );
    assert.equal(field.disabled, true);
    assert.equal(field.getAttribute("form"), null);
    const probe = probes.get("quoted-share-probe");
    assert.ok(probe, "the quoted playground's probe mounted");
    probe.send(ProbeMsg.SetValues({ values: { tone: "loud" } }));
    await drawSettled();
    assert.equal(container.querySelector("output")?.textContent, "loud");
    assert.equal(field.value, "loud");
  } finally {
    tree.close();
    container.remove();
  }
});
