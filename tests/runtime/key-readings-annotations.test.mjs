/* The annotation modes' keys follow the state they read through `get`, with no paint of
   the page's keys: Draw mode's door, its keys and its Escape follow the mode and whether
   anchoring is ready, the area selector's keys follow the area, Capture area's door and
   scope follow the capture under way, Restore selection follows the first passage
   remembered, and the annotations toggle's words follow the layer. Each reading here is
   an atom of the test's own that reads through `get`, as an element's reflection and a
   view do; the modes' keys are read as the keyboard the document's root hosts reads them
   (dom/keyboard/keyboard.js), and pressed through it. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import {
  Atom,
  BrowserHost,
  Component,
  Effect,
  Fiber,
  Html,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";
import { Keys, keyboardProviders } from "/runtime/dom/keyboard/keyboard.js";
import {
  askKey,
  declareKeys,
  OutsideScopes,
} from "/runtime/dom/keyboard/outside-keys.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import { createDrawingController } from "/runtime/annotations/composing/drawing.js";
import { createRegionSelector } from "/runtime/annotations/composing/region-selector.js";
import { createRegionCapture } from "/runtime/annotations/composing/region-capture.js";
import { annotationsHidden } from "/runtime/annotations/annotation-layer.js";
import { createPassageSelection } from "/runtime/annotations/composing/capture.js";
import { applicationState } from "/runtime/state/semantic-state.js";

applicationState.setPhase("ready");

// A reading kept as the register keeps its own: an atom over `read`, mounted, so it is
// read again only when an atom it read through `get` moves.
function follow(read) {
  const atom = Atom.make(read);
  const stop = documentRuntime.registry.mount(atom);
  return { now: () => documentRuntime.registry.get(atom), stop };
}
const { registry } = documentRuntime;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const read = (atom) => registry.get(atom);

// The keyboard as the document's root hosts it, for the length of the test: what each key
// runs and what Escape closes, read as the listener reads them, and a key heard by it.
async function keyboard(t) {
  const Root = Html.component({
    name: "Root",
    model: Schema.Null,
    message: Schema.Never,
  }).make({ init: () => null, update: {}, view: (h) => Keys(h, { key: "keys" }) });
  const at = document.createElement("div");
  document.body.append(at);
  const root = Effect.runFork(
    Layer.launch(
      BrowserHost.mount(Root.pipe(Component.provide(keyboardProviders)), {}, at),
    ).pipe(Effect.provide(documentRuntime.layer)),
  );
  t.after(async () => {
    await Effect.runPromise(Fiber.interrupt(root));
    at.remove();
  });
  await settled();
  const reading = () => keyReading(read)?.reading;
  return {
    runs: (key) =>
      reading()?.bindings.find(({ binding }) => binding === key)?.to.command ?? null,
    closes: () => reading()?.closes?.command ?? null,
    press: async (key) => {
      const taken = hearKey(new KeyboardEvent("keydown", { key, cancelable: true }));
      await settled();
      return taken;
    },
    ask: async (scope, command) => {
      askKey({ scope, command });
      await settled();
    },
  };
}
// The scope an owner reports at `place`, as the keyboard takes it.
const reported = (place) =>
  read(OutsideScopes.atom).find(({ scope }) => scope === place);

test("Draw mode's door, its keys and its Escape follow the mode and anchoring", async (t) => {
  const keys = await keyboard(t);
  const drawing = createDrawingController({
    refreshAim() {},
    visibleTargets: () => [],
    anchoredDrawing: () => null,
    heldDrawings: () => [],
    openAnchoredDrawing() {},
    replaceDrawing() {},
    paintDrawings() {},
    shiftDrawingPaint() {},
  });
  // The page's own undo, which the mode keeps `z` from.
  const withdraw = declareKeys(
    Atom.make(() => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [{ command: "probe.undo", title: "undo", keys: ["z"], does: "runs" }],
      },
    ]),
    () => {},
  );
  t.after(() => {
    withdraw();
    drawing.destroy();
    setAnchoringReady(false);
  });
  await settled();
  assert.equal(keys.runs("w"), null, "no anchoring yet");
  setAnchoringReady(true);
  await settled();
  assert.deepEqual(
    [keys.runs("w"), keys.runs("z"), keys.closes()],
    ["draw.mode.enter", "probe.undo", null],
  );
  assert.equal(await keys.press("w"), true);
  assert.equal(drawing.drawModeActive(), true);
  // With no stroke to take back, the mode keeps `z` from the page's undo.
  assert.deepEqual(
    [keys.runs("w"), keys.runs("z"), keys.closes()],
    ["draw.mode.exit", null, "draw.mode.exit"],
  );
  assert.equal(reported("draw mode")?.title, "In Draw mode");
  assert.equal(await keys.press("Escape"), true);
  assert.equal(drawing.drawModeActive(), false);
  assert.deepEqual(
    [keys.runs("w"), keys.runs("z"), keys.closes()],
    ["draw.mode.enter", "probe.undo", null],
  );
});

test("the area selector's keys follow the area and its end", (t) => {
  const selector = createRegionSelector({
    visibleTargets: () => [],
    openComposerWithMedia() {},
  });
  const atom = Atom.make((get) =>
    ["capture.region.attach", "capture.region.move", "capture.region.cancel"].map(
      (command) => selector.keys(get).find((row) => row.command === command)?.does,
    ),
  );
  t.after(registry.mount(atom));
  assert.deepEqual(read(atom), ["unavailable", "runs", "runs"]);
  // An arrow key with no area asks for the preset one.
  selector.press("capture.region.move", "ArrowLeft");
  assert.deepEqual(read(atom), ["runs", "runs", "runs"]);
  selector.cancel({ restore: false });
  assert.deepEqual(read(atom), ["unavailable", "unavailable", "unavailable"]);
});

// The page's row an owner reports for `command`, as the keyboard takes it.
const pageRow = (get, command) =>
  get(OutsideScopes.atom)
    .filter(({ scope }) => scope === "page")
    .flatMap(({ rows }) => rows)
    .find((row) => row.command === command);

test("the annotations toggle's words follow the layer", async (t) => {
  const keys = await keyboard(t);
  const words = follow((get) => {
    const row = pageRow(get, "annotations.toggle");
    return [row?.title, row?.touch?.words];
  });
  try {
    assert.deepEqual(words.now(), ["hide annotations", "Hide annotations"]);
    await keys.ask("page", "annotations.toggle");
    assert.equal(annotationsHidden(), true);
    assert.deepEqual(words.now(), ["show annotations", "Show annotations"]);
    await keys.ask("page", "annotations.toggle");
    assert.deepEqual(words.now(), ["hide annotations", "Hide annotations"]);
  } finally {
    words.stop();
  }
});

test("Restore selection follows the first passage remembered", () => {
  document.body.innerHTML = "<main><p>Alpha beta gamma</p></main>";
  const words = document.querySelector("p").firstChild;
  const { remember } = createPassageSelection({ restore: async () => true });
  const restores = follow((get) => pageRow(get, "selection.restore")?.does === "runs");
  setAnchoringReady(true);
  try {
    assert.equal(restores.now(), false);
    const range = document.createRange();
    range.setStart(words, 6);
    range.setEnd(words, 10);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    remember();
    assert.equal(restores.now(), true);
  } finally {
    restores.stop();
    getSelection().removeAllRanges();
    setAnchoringReady(false);
    document.body.replaceChildren();
  }
});

test("Capture area's door and scope follow the capture under way", async (t) => {
  const keys = await keyboard(t);
  createRegionCapture({
    refreshCrosshair() {},
    visibleTargets: () => [],
    openComposerWithMedia() {},
  });
  setAnchoringReady(true);
  t.after(() => setAnchoringReady(false));
  const door = () =>
    read(OutsideScopes.atom)
      .flatMap(({ rows }) => rows)
      .find(({ command }) => command === "capture.region.open")?.does;
  assert.deepEqual([door(), reported("region capture")], ["runs", undefined]);
  await keys.ask("page", "capture.region.open");
  assert.equal(door(), "unavailable", "a capture under way closes the door");
  // The selector loads, and its scope stands, until the capture ends.
  for (let wait = 0; wait < 50 && !reported("region capture"); wait++) await settled();
  assert.equal(reported("region capture")?.claims, "all");
  assert.equal(keys.closes(), "capture.region.cancel");
  await keys.press("Escape");
  for (let wait = 0; wait < 50 && reported("region capture"); wait++) await settled();
  assert.deepEqual([door(), reported("region capture")], ["runs", undefined]);
});
