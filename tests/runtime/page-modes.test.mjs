/* The page's modes are one service. Entering a mode ends the ones it doesn't nest in,
 * innermost first, then stands the new one, then has the surfaces give way, all in the
 * caller's task; and a mode's Scope closing is its one way out, whoever ends it. */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, FiberHandle } from "/vendor/effect-ui.js";
import { getService, provideDocumentLayer } from "/runtime/base/document-context.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  pageModeHandBack,
  PageModes,
  pageModeStands,
} from "/runtime/dom/page-modes.js";

const standing = () =>
  ["draw", "design", "changes", "select-mode", "page-search", "capture-area"].filter(
    (id) => pageModeStands(readAtom, id),
  );
// The service, a mode that says what happens to it, and everything said, in order.
function modesHeard(t) {
  const events = [];
  t.after(provideDocumentLayer(document, PageModes.layer));
  const service = getService(PageModes);
  service.onYield(({ views }) => events.push(views ? "views, boxes" : "boxes"));
  t.after(service.leaveAll);
  const mode = (id, options) => ({
    id,
    ...options,
    stand: Effect.acquireRelease(
      Effect.sync(() => events.push(`${id} stands in [${standing()}]`)),
      () => Effect.sync(() => events.push(`${id} ends in [${standing()}]`)),
    ),
  });
  // What was said since the last take.
  const said = () => events.splice(0);
  return { ...service, mode, said };
}

test("the modes a mode replaces end before it stands, and the surfaces give way last", (t) => {
  const { enter, leaveAll, mode, said } = modesHeard(t);
  enter(mode("draw"));
  assert.deepEqual(said(), ["draw stands in [draw]", "views, boxes"]);
  // The mode already innermost stands as it was.
  enter(mode("draw"));
  assert.deepEqual(said(), []);
  enter(mode("changes"));
  assert.deepEqual(said(), [
    "draw ends in []",
    "changes stands in [changes]",
    "views, boxes",
  ]);
  // A surface the user reads or writes in has boxes stand down each time it opens.
  leaveAll();
  leaveAll();
  assert.deepEqual(said(), ["changes ends in []", "boxes", "boxes"]);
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
  assert.deepEqual(said(), [
    "page-search stands in [design,select-mode,page-search]",
    "boxes",
  ]);
  leave("page-search");
  assert.deepEqual(said(), ["page-search ends in [design,select-mode]"]);
  // Asking for the mode underneath ends what stands over it.
  enter(search);
  said();
  enter(select);
  assert.deepEqual(said(), [
    "page-search ends in [design,select-mode]",
    "views, boxes",
  ]);
  enter(search);
  said();
  enter(mode("draw"));
  assert.deepEqual(said(), [
    "page-search ends in [design,select-mode]",
    "select-mode ends in [design]",
    "design ends in []",
    "draw stands in [draw]",
    "views, boxes",
  ]);
});

test("a mode's work stops as it ends, in the task that ends it", (t) => {
  const { enter, leave, said } = modesHeard(t);
  said();
  let stopped = false;
  enter({
    id: "draw",
    stand: Effect.gen(function* () {
      const handle = yield* FiberHandle.make();
      yield* FiberHandle.run(
        handle,
        Effect.never.pipe(Effect.ensuring(Effect.sync(() => (stopped = true)))),
      );
    }),
  });
  assert.equal(stopped, false);
  leave("draw");
  assert.equal(stopped, true);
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
