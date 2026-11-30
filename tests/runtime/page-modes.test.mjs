/* Page-mode coordination keeps one active mode slot (with optional nesting), yields
 * open views on mode entry unless `keepsView` is set, and clears modes when leaving
 * page modes for a reading or writing surface. */
import assert from "node:assert/strict";
import test from "node:test";

const {
  enterPageMode,
  leavePageMode,
  leavePageModes,
  onPageModeEnter,
  onPageModesLeave,
} = await import("/runtime/dom/page-modes.js");

test("entering a new page mode exits the previous one and yields surfaces", () => {
  const events = [];
  const offMode = onPageModeEnter(({ keepsView }) =>
    events.push(keepsView ? "yield-keep-view" : "yield-mode"),
  );
  const offLeave = onPageModesLeave(() => events.push("yield-leave"));
  try {
    enterPageMode("draw", () => {
      events.push("exit-draw");
      leavePageMode("draw");
    });
    assert.deepEqual(events, ["yield-mode"]);

    // Re-entering the active mode is idempotent.
    enterPageMode("draw", () => {
      events.push("exit-draw-2");
      leavePageMode("draw");
    });
    assert.deepEqual(events, ["yield-mode"]);

    enterPageMode("design", () => {
      events.push("exit-design");
      leavePageMode("design");
    });
    assert.deepEqual(events, ["yield-mode", "exit-draw-2", "yield-mode"]);

    leavePageModes();
    assert.deepEqual(events, [
      "yield-mode",
      "exit-draw-2",
      "yield-mode",
      "exit-design",
      "yield-leave",
    ]);
  } finally {
    leavePageModes();
    offMode();
    offLeave();
  }
});

test("a nested mode keeps its parent, exits innermost first, and forwards keepsView", () => {
  const events = [];
  const offMode = onPageModeEnter(({ keepsView }) => {
    if (keepsView) events.push("keeps-view");
  });
  try {
    enterPageMode("design", () => {
      events.push("exit-design");
      leavePageMode("design");
    });
    enterPageMode(
      "target-picker",
      () => {
        events.push("exit-picker");
        leavePageMode("target-picker");
      },
      { nestIn: "design", keepsView: true },
    );
    assert.deepEqual(events, ["keeps-view"]);

    // Leaving the nested mode keeps the parent active.
    leavePageMode("target-picker");
    enterPageMode(
      "target-picker",
      () => {
        events.push("exit-picker-2");
        leavePageMode("target-picker");
      },
      { nestIn: "design" },
    );

    // Entering an unrelated mode exits both, innermost first.
    enterPageMode("draw", () => {
      events.push("exit-draw");
      leavePageMode("draw");
    });
    assert.deepEqual(events, ["keeps-view", "exit-picker-2", "exit-design"]);

    leavePageModes();
    assert.deepEqual(events, [
      "keeps-view",
      "exit-picker-2",
      "exit-design",
      "exit-draw",
    ]);
  } finally {
    leavePageModes();
    offMode();
  }
});

test("a mode stands after the modes it replaces exit and before surfaces yield", () => {
  const events = [];
  const offMode = onPageModeEnter(() => events.push("yield"));
  try {
    enterPageMode("draw", () => {
      events.push("exit-draw");
      leavePageMode("draw");
    });
    events.length = 0;
    enterPageMode("target-picker", () => leavePageMode("target-picker"), {
      stand: () => events.push("stand"),
    });
    assert.deepEqual(events, ["exit-draw", "stand", "yield"]);

    // Standing again in the mode already active repaints its stance and yields nothing.
    events.length = 0;
    enterPageMode("target-picker", () => leavePageMode("target-picker"), {
      stand: () => events.push("stand"),
    });
    assert.deepEqual(events, ["stand"]);
  } finally {
    leavePageModes();
    offMode();
  }
});
