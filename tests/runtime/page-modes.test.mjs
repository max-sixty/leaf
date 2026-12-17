/* The page's modes are one provider: what stands is a reading of it, which each mode
 * reads for whether it is on, and it asks the surfaces that give way to do so as part
 * of each transition. Entering a mode exits incompatible ones innermost first, a nested
 * mode keeps its parent, and leaving for a reading or writing surface exits every mode
 * and stands floating comment boxes down, whether or not a mode stood. */
import assert from "node:assert/strict";
import test from "node:test";

const { Layer } = await import("/vendor/effect-ui.js");
const { provideDocumentLayer } = await import("/runtime/base/document-context.js");
const {
  enterPageMode,
  leavePageMode,
  leavePageModes,
  pageModeStands,
  PageModeSurfaces,
} = await import("/runtime/dom/page-modes.js");
const { readAtom } = await import("/runtime/base/state-atom.js");

const stands = (id) => pageModeStands(readAtom, id);
const standing = () =>
  ["draw", "design", "changes", "select-mode", "capture-area"].filter(stands);
// What the surfaces that give way are asked, in order, from now until `stop`.
function surfaces(events = []) {
  const stop = provideDocumentLayer(
    document,
    Layer.succeed(PageModeSurfaces, {
      putViewsAway: () => events.push("views away"),
      standDownCommentBoxes: () => events.push("boxes down"),
    }),
  );
  return { events, stop };
}

test("entering a mode exits the one standing, and the surfaces give way to each", () => {
  const exits = [];
  const { events, stop } = surfaces();
  try {
    enterPageMode("draw", () => {
      exits.push(["draw", standing()]);
      leavePageMode("draw");
    });
    assert.deepEqual(standing(), ["draw"]);
    assert.deepEqual(events, ["views away", "boxes down"]);

    // Entering the mode already standing asks nothing of the surfaces.
    enterPageMode("draw", () => leavePageMode("draw"));
    assert.equal(events.length, 2);

    // The mode it replaces has left the reading by the time its exit runs.
    enterPageMode("design", () => {
      exits.push(["design", standing()]);
      leavePageMode("design");
    });
    assert.deepEqual(exits, [["draw", []]]);
    assert.deepEqual(standing(), ["design"]);
    assert.equal(events.length, 4);

    // Leaving for a reading or writing surface stands floating comment boxes down each
    // time, with no mode standing as well, so a box that opened since gives way again.
    events.length = 0;
    leavePageModes();
    leavePageModes();
    assert.deepEqual(exits, [
      ["draw", []],
      ["design", []],
    ]);
    assert.deepEqual(standing(), []);
    assert.deepEqual(events, ["boxes down", "boxes down"]);
  } finally {
    leavePageModes();
    stop();
  }
});

test("a nested mode keeps its parent, exits innermost first, and may keep views", () => {
  const exits = [];
  const { events, stop } = surfaces();
  try {
    enterPageMode("design", () => {
      exits.push("design");
      leavePageMode("design");
    });
    events.length = 0;
    // Page search keeps an open view; floating comment boxes still stand down.
    enterPageMode(
      "select-mode",
      () => {
        exits.push("select-mode");
        leavePageMode("select-mode");
      },
      { nestIn: "design", keepsView: true },
    );
    assert.deepEqual(standing(), ["design", "select-mode"]);
    assert.deepEqual(events, ["boxes down"]);

    // Leaving the nested mode keeps its parent standing and asks nothing.
    leavePageMode("select-mode");
    assert.deepEqual(standing(), ["design"]);
    assert.deepEqual(events, ["boxes down"]);
    enterPageMode(
      "capture-area",
      () => {
        exits.push("capture-area");
        leavePageMode("capture-area");
      },
      { nestIn: "design" },
    );
    assert.deepEqual(exits, []);

    // An unrelated mode exits both, innermost first.
    enterPageMode("draw", () => leavePageMode("draw"));
    assert.deepEqual(exits, ["capture-area", "design"]);
    assert.deepEqual(standing(), ["draw"]);
  } finally {
    leavePageModes();
    stop();
  }
});

test("a mode stands after the modes it replaces exit and before surfaces give way", () => {
  const { events, stop } = surfaces();
  try {
    enterPageMode("draw", () => {
      events.push("exit draw");
      leavePageMode("draw");
    });
    events.length = 0;
    enterPageMode("select-mode", () => leavePageMode("select-mode"), {
      // Its stance is drawn with Draw mode gone and Select mode standing.
      stand: () => events.push(`stand ${standing()}`),
    });
    assert.deepEqual(events, [
      "exit draw",
      "stand select-mode",
      "views away",
      "boxes down",
    ]);

    // Standing again in the mode already standing draws its stance and asks nothing.
    events.length = 0;
    enterPageMode("select-mode", () => leavePageMode("select-mode"), {
      stand: () => events.push("stand"),
    });
    assert.deepEqual(events, ["stand"]);
  } finally {
    leavePageModes();
    stop();
  }
});
