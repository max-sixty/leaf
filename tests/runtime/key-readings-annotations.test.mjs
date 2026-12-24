/* The annotation modes' keys follow the state they read through `get`, with no paint of
   the page's keys: Draw mode's door, its keys and its Escape follow the mode and whether
   anchoring is ready, Capture area's keys follow the capture under way and its area,
   Restore selection follows the first passage
   remembered, and the annotations toggle's words follow the layer. Each reading here is
   an atom of the test's own that reads through `get`, as an element's reflection and a
   view do; the modes' keys are read as the keyboard the document's root hosts reads them
   (dom/keyboard/keyboard.js), and pressed through it. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom, Effect, Exit, Layer, Scope, Stream } from "/vendor/effect-ui.js";
import { documentContextFor, getService } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { handKey } from "/runtime/base/field-keys.js";
import {
  askKey,
  declareKeys,
  OutsideScopes,
} from "/runtime/dom/keyboard/outside-keys.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import { PageNavigation } from "/runtime/host/app-services.js";
import { Draw, drawingLayer } from "/runtime/annotations/composing/drawing.js";
import { PageModes, pageModeStands } from "/runtime/dom/page-modes.js";
import {
  CaptureArea,
  captureAreaCommands,
} from "/runtime/annotations/composing/capture-area.js";
import { PointerClaim } from "/runtime/annotations/composing/pointer-claim.js";
import { annotationsHidden } from "/runtime/annotations/annotation-layer.js";
import {
  rememberPassage,
  restoreSelectionLayer,
} from "/runtime/annotations/composing/capture.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";
import "./first-answer.mjs";

// A reading kept as the register keeps its own: an atom over `read`, mounted, so it is
// read again only when an atom it read through `get` moves.
function follow(read) {
  const atom = Atom.make(read);
  const stop = documentRuntime.registry.mount(atom);
  return { now: () => documentRuntime.registry.get(atom), stop };
}
const { registry } = documentRuntime;
const read = (atom) => registry.get(atom);
// What `layer` holds, such as an owner's keys, for the length of the test, as the
// document's root holds it for the page.
function hold(t, layer) {
  const scope = Scope.makeUnsafe();
  Effect.runSync(
    Layer.buildWithScope(layer, scope).pipe(
      Effect.provideContext(documentContextFor(document)),
    ),
  );
  t.after(() => Effect.runPromise(Scope.close(scope, Exit.void)));
}

// The keyboard as the document's root hosts it, for the length of the test, with `view`
// and the services `layer` gives it: what each key runs and what Escape closes, read as
// the listener reads them, and a key heard by it.
async function keyboard(t, view, layer) {
  const reading = await hostKeyboard(t, view, layer);
  return {
    runs: (key) =>
      reading()?.bindings.find(({ binding }) => binding === key)?.to.command ?? null,
    closes: () => reading()?.closes?.command ?? null,
    // Whether Capture area's row in the page's controls runs.
    door: () =>
      reading()?.touch.find(({ at }) => at.command === "capture.area.open")?.runs ??
      null,
    press: async (key) => {
      const taken = handKey(new KeyboardEvent("keydown", { key, cancelable: true }));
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
  hold(t, Layer.provide(drawingLayer, Draw.layer));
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
    getService(PageModes).leaveAll();
    pageScriptsRan.set(false);
  });
  await settled();
  assert.equal(keys.runs("w"), null, "no anchoring yet");
  pageScriptsRan.set(true);
  await settled();
  assert.deepEqual(
    [keys.runs("w"), keys.runs("z"), keys.closes()],
    ["draw.mode.enter", "probe.undo", null],
  );
  assert.equal(await keys.press("w"), true);
  assert.equal(pageModeStands(read, "draw"), true);
  // With no stroke to take back, the mode keeps `z` from the page's undo.
  assert.deepEqual(
    [keys.runs("w"), keys.runs("z"), keys.closes()],
    ["draw.mode.exit", null, "draw.mode.exit"],
  );
  assert.equal(reported("draw-mode")?.title, "In Draw mode");
  assert.equal(await keys.press("Escape"), true);
  assert.equal(pageModeStands(read, "draw"), false);
  assert.deepEqual(
    [keys.runs("w"), keys.runs("z"), keys.closes()],
    ["draw.mode.enter", "probe.undo", null],
  );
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

test("Restore selection follows the first passage remembered", (t) => {
  document.body.innerHTML = "<main><p>Alpha beta gamma</p></main>";
  const words = document.querySelector("p").firstChild;
  // The page's navigation, which restores no selection here (host/app-services.js).
  hold(
    t,
    restoreSelectionLayer.pipe(
      Layer.provide(Layer.succeed(PageNavigation, /** @type {any} */ ({}))),
    ),
  );
  const restores = follow((get) => pageRow(get, "selection.restore")?.does === "runs");
  pageScriptsRan.set(true);
  try {
    assert.equal(restores.now(), false);
    const range = document.createRange();
    range.setStart(words, 6);
    range.setEnd(words, 10);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    rememberPassage();
    assert.equal(restores.now(), true);
  } finally {
    restores.stop();
    getSelection().removeAllRanges();
    pageScriptsRan.set(false);
    document.body.replaceChildren();
  }
});

test("Capture area's door and keys follow the capture under way and its area", async (t) => {
  pageScriptsRan.set(true);
  t.after(() => pageScriptsRan.set(false));
  // The page's pointer claim, which hears no press here.
  const pointer = Layer.succeed(PointerClaim, { area: Stream.empty });
  const keys = await keyboard(
    t,
    CaptureArea,
    Layer.merge(pointer, captureAreaCommands),
  );
  assert.deepEqual(
    [keys.door(), keys.runs("ArrowLeft"), keys.closes()],
    [true, null, null],
  );
  await keys.ask("page", "capture.area.open");
  for (let wait = 0; wait < 50 && !keys.closes(); wait++) await settled();
  assert.equal(keys.door(), false, "a capture under way closes the door");
  // Its scope claims the page's keys, and Enter attaches nothing until an arrow draws
  // the preset area.
  assert.deepEqual(
    [keys.runs("ArrowLeft"), keys.runs("Enter"), keys.runs("w"), keys.closes()],
    ["capture.area.move", null, null, "capture.area.cancel"],
  );
  await keys.press("ArrowLeft");
  for (let wait = 0; wait < 50 && !keys.runs("Enter"); wait++) await settled();
  assert.equal(keys.runs("Enter"), "capture.area.attach");
  await keys.press("Escape");
  for (let wait = 0; wait < 50 && keys.closes(); wait++) await settled();
  assert.deepEqual(
    [keys.door(), keys.runs("ArrowLeft"), keys.closes()],
    [true, null, null],
  );
});
