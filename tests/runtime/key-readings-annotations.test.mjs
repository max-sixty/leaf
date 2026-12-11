/* The annotation modes' keys follow the state they read through `get`, with no paint of
   the page's keys: Draw mode's scope, its Escape step and its door follow the mode and
   whether anchoring is ready, the area selector's rows follow the area, Capture area's
   door and scope follow the capture under way, Restore selection follows the first
   passage remembered, and the annotations toggle's words follow the layer. Each
   reading here is an atom of the test's own that reads the register's rows through
   `get`, as an element's reflection and a view do. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { escapeTakesAStep, stack } from "/runtime/dom/keyboard/dispatch.js";
import { live, titleOf } from "/runtime/dom/keyboard/bindings.js";
import { pageScopes } from "/runtime/dom/keyboard/register.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import { createDrawingController } from "/runtime/annotations/composing/drawing.js";
import { createRegionSelector } from "/runtime/annotations/composing/region-selector.js";
import { createRegionCapture } from "/runtime/annotations/composing/region-capture.js";
import { ANNOTATIONS_TOGGLE } from "/runtime/annotations/annotation-layer.js";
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
const pageRow = (id) =>
  pageScopes()
    .flatMap((scope) => (typeof scope === "symbol" ? [] : scope.rows))
    .find((row) => row.id === id);

test("Draw mode's scope, Escape step and door follow the mode and anchoring", () => {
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
  const door = pageRow("draw.mode.enter");
  const inMode = follow((get) =>
    stack(get).some(({ title }) => title === "In Draw mode"),
  );
  const escapes = follow(escapeTakesAStep);
  const opens = follow((get) => live(get, door));
  try {
    assert.equal(opens.now(), false, "no anchoring yet");
    setAnchoringReady(true);
    reflectKeys();
    assert.equal(opens.now(), true);
    assert.deepEqual([inMode.now(), escapes.now()], [false, false]);
    drawing.setDrawMode(true, { spoken: false });
    reflectKeys();
    assert.deepEqual([inMode.now(), escapes.now(), opens.now()], [true, true, false]);
    drawing.setDrawMode(false, { spoken: false });
    reflectKeys();
    assert.deepEqual([inMode.now(), escapes.now(), opens.now()], [false, false, true]);
  } finally {
    for (const reading of [inMode, escapes, opens]) reading.stop();
    drawing.destroy();
    setAnchoringReady(false);
  }
});

test("the area selector's rows follow the area and its end", () => {
  const selector = createRegionSelector({
    visibleTargets: () => [],
    openComposerWithMedia() {},
  });
  const row = (id) => selector.rows.find((each) => each.id === id);
  const attach = follow((get) => live(get, row("capture.region.attach")));
  const steer = follow((get) => live(get, row("capture.region.move")));
  const cancel = follow((get) => live(get, row("capture.region.cancel")));
  try {
    assert.deepEqual([attach.now(), steer.now(), cancel.now()], [false, true, true]);
    // An arrow key with no area asks for the preset one.
    row("capture.region.move").runKey("ArrowLeft");
    reflectKeys();
    assert.deepEqual([attach.now(), steer.now(), cancel.now()], [true, true, true]);
    selector.cancel({ restore: false });
    reflectKeys();
    assert.deepEqual([attach.now(), steer.now(), cancel.now()], [false, false, false]);
  } finally {
    for (const reading of [attach, steer, cancel]) reading.stop();
  }
});

test("the annotations toggle's words follow the layer", () => {
  const title = follow((get) => titleOf(get, ANNOTATIONS_TOGGLE));
  try {
    assert.equal(title.now(), "hide annotations");
    ANNOTATIONS_TOGGLE.run();
    assert.equal(title.now(), "show annotations");
    ANNOTATIONS_TOGGLE.run();
    assert.equal(title.now(), "hide annotations");
  } finally {
    title.stop();
  }
});

test("Restore selection follows the first passage remembered", () => {
  document.body.innerHTML = "<main><p>Alpha beta gamma</p></main>";
  const words = document.querySelector("p").firstChild;
  const { remember, command } = createPassageSelection({ restore: async () => true });
  const restores = follow((get) => live(get, command));
  setAnchoringReady(true);
  try {
    assert.equal(restores.now(), false);
    const range = document.createRange();
    range.setStart(words, 6);
    range.setEnd(words, 10);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    remember();
    reflectKeys();
    assert.equal(restores.now(), true);
  } finally {
    restores.stop();
    getSelection().removeAllRanges();
    setAnchoringReady(false);
    document.body.replaceChildren();
  }
});

test("Capture area's door and scope follow the capture under way", async () => {
  createRegionCapture({
    refreshCrosshair() {},
    visibleTargets: () => [],
    openComposerWithMedia() {},
  });
  setAnchoringReady(true);
  const door = pageRow("capture.region.open");
  const opens = follow((get) => live(get, door));
  const capturing = follow((get) =>
    stack(get).find(({ title }) => title === "Drag an area to capture"),
  );
  try {
    assert.deepEqual([opens.now(), capturing.now()], [true, undefined]);
    const ran = door.run();
    reflectKeys();
    assert.equal(opens.now(), false, "a capture under way closes the door");
    // The selector loads, and its scope stands, once the frame after it reads the
    // register, until the capture ends.
    for (let wait = 0; wait < 50 && !capturing.now(); wait++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      reflectKeys();
    }
    capturing
      .now()
      .rows.find(({ id }) => id === "capture.region.cancel")
      .run();
    await ran;
    reflectKeys();
    assert.deepEqual([opens.now(), capturing.now()], [true, undefined]);
  } finally {
    opens.stop();
    capturing.stop();
    setAnchoringReady(false);
  }
});
