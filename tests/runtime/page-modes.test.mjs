/* The page's modes are one service. Entering a mode ends the ones it doesn't nest in,
 * innermost first, then stands the new one, then has the surfaces give way, all in the
 * caller's task; and a mode clears what it leaves behind, whoever ends it. */
import { usePageInputs } from "./page-inputs.mjs";

usePageInputs();
import assert from "node:assert/strict";
import test from "node:test";
import { openLayer } from "./open-layer.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  pageModeHandBack,
  takeHandBack,
  PageModes,
  isPageModeActive,
} from "/runtime/dom/page-modes.js";

const standing = () =>
  ["draw", "design", "changes", "select-mode", "page-search", "capture-area"].filter(
    (id) => isPageModeActive(readAtom, id),
  );
// The service, a mode that says what happens to it, and everything said, in order.
function modesHeard(t) {
  const events = [];
  const scope = openLayer(PageModes.layer);
  const service = scope.get(PageModes);
  t.after(() => scope.close());
  service.onYield(({ views }) =>
    events.push(`${views ? "views, boxes" : "boxes"} give way to [${standing()}]`),
  );
  t.after(service.leaveAll);
  const mode = (id, options) => ({
    id,
    ...options,
    ended: () => events.push(`${id} ends in [${standing()}]`),
  });
  // What was said since the last take.
  const said = () => events.splice(0);
  return { ...service, mode, said };
}

test("the modes a mode replaces end before it stands, and the surfaces give way last", (t) => {
  const { enter, leaveAll, mode, said } = modesHeard(t);
  enter(mode("draw"));
  assert.deepEqual(said(), ["views, boxes give way to [draw]"]);
  // The mode already innermost stands as it was.
  enter(mode("draw"));
  assert.deepEqual(said(), []);
  enter(mode("changes"));
  assert.deepEqual(said(), ["draw ends in []", "views, boxes give way to [changes]"]);
  // A surface the user reads or writes in has boxes stand down each time it opens.
  leaveAll();
  leaveAll();
  assert.deepEqual(said(), [
    "changes ends in []",
    "boxes give way to []",
    "boxes give way to []",
  ]);
});

test("a nested mode keeps the ones it nests in, and all end innermost first", (t) => {
  const { enter, leave, mode, said } = modesHeard(t);
  const select = mode("select-mode", { nestsIn: ["design"] });
  const search = mode("page-search", {
    nestsIn: ["design", "select-mode"],
    keepsView: true,
  });
  enter(mode("design"));
  enter(select);
  said();
  enter(search);
  assert.deepEqual(said(), ["boxes give way to [design,select-mode,page-search]"]);
  leave("page-search");
  assert.deepEqual(said(), ["page-search ends in [design,select-mode]"]);
  // Asking for the mode underneath ends what stands over it.
  enter(search);
  said();
  enter(select);
  assert.deepEqual(said(), [
    "page-search ends in [design,select-mode]",
    "views, boxes give way to [design,select-mode]",
  ]);
  enter(search);
  said();
  enter(mode("draw"));
  assert.deepEqual(said(), [
    "page-search ends in [design,select-mode]",
    "select-mode ends in [design]",
    "design ends in []",
    "views, boxes give way to [draw]",
  ]);
});

test("only a way out the user takes hands them back, to where they entered from", (t) => {
  const { enter, leave, mode } = modesHeard(t);
  const button = document.body.appendChild(document.createElement("button"));
  t.after(() => button.remove());
  button.focus();
  enter(mode("select-mode"));
  leave("select-mode");
  assert.equal(readAtom(pageModeHandBack), null);
  enter(mode("select-mode"));
  leave("select-mode", { back: true });
  assert.equal(readAtom(pageModeHandBack).opener, button);
  enter(mode("draw"));
  assert.equal(readAtom(pageModeHandBack), null);
});

test("a hand-back is owed once, for each way out, and none once another surface takes the user", (t) => {
  const { enter, leave, leaveAll, mode } = modesHeard(t);
  enter(mode("design"));
  enter(mode("page-search", { nestsIn: ["design"] }));
  leave("page-search", { back: true });
  assert.ok(takeHandBack());
  assert.equal(readAtom(pageModeHandBack), null);
  leave("design", { back: true });
  assert.ok(readAtom(pageModeHandBack));
  leaveAll();
  assert.equal(readAtom(pageModeHandBack), null);
});
