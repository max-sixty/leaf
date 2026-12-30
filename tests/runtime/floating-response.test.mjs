/* The floating comment box's placement
   (annotations/annotation-overlay/composing/floating-response.js) over happy-dom, which
   lays nothing out: an open box on no passage stands at the window's corner. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { settled } from "./timing.mjs";

const { placeComment } =
  await import("/runtime/annotations/annotation-overlay/composing/floating-response.js");
const { CommentBox, placement } = await import("/runtime/annotations/composing/box.js");
const { pageGeometryLayer } = await import("/runtime/annotations/page-geometry.js");
const { documentContextFor, getService } =
  await import("/runtime/base/document-context.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { LAYOUT } = await import("/runtime/lib/widget-events.js");
const { nextRender } = await import("/runtime/lib/frame-pass.js");
const { Effect, Exit, Layer, Scope } = await import("/vendor/effect-ui.js");

// happy-dom gives the window no size of its own for the box to stand in.
for (const [side, size] of [
  ["clientWidth", 1000],
  ["clientHeight", 700],
])
  Object.defineProperty(document.documentElement, side, { value: size });
document.body.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 700);
const { registry } = documentRuntime;

/** The box as its view's Mount places it, until `go`. */
const floating = () => {
  const element = document.createElement("div");
  element.innerHTML = '<div class="lf-surface-grip"></div>';
  document.body.append(element);
  const scope = Scope.makeUnsafe();
  const stand = Effect.runSync(
    placeComment(element).pipe(
      Effect.provide(documentRuntime.layer),
      Scope.provide(scope),
    ),
  );
  return {
    element,
    stand,
    go: () => {
      Effect.runSync(Scope.close(scope, Exit.void));
      element.remove();
    },
  };
};

test("a placement that ends leaves nothing of its own in the registry", async () => {
  getService(CommentBox).open(null, { focus: false });
  const cycle = async () => {
    const { stand, go } = floating();
    stand("comment");
    await settled();
    go();
    await settled();
    return registry.getNodes().size;
  };
  const once = await cycle();
  assert.equal(await cycle(), once);
  getService(CommentBox).putAway();
});

test("the box shows by the time anything hears that it stands", async () => {
  getService(CommentBox).open(null, { focus: false });
  const { element, stand, go } = floating();
  const heard = [];
  const { placed } = readAtom(placement.atom);
  const stop = registry.subscribe(placed.atom, (at) =>
    heard.push([at, element.dataset.lfPlacement]),
  );
  stand("comment");
  await settled();
  assert.equal(heard.length, 1);
  assert.ok(heard[0][0].at);
  assert.equal(heard[0][1], heard[0][0].at);
  stop();
  go();
  getService(CommentBox).putAway();
});

test("a resize places the box at once, and a move in the next frame", async () => {
  const doors = Scope.makeUnsafe();
  Effect.runSync(
    Layer.buildWithScope(pageGeometryLayer, doors).pipe(
      Effect.provideContext(documentContextFor(document)),
    ),
  );
  getService(CommentBox).open(null, { focus: false });
  const { element, stand, go } = floating();
  stand("comment");
  await settled();
  // Whether the box has been given its room again.
  const placedAgain = () => element.style.getPropertyValue("--lf-float-w") !== "";
  const thisTask = async () => {
    for (let turn = 0; turn < 100; turn++) await null;
  };

  element.style.removeProperty("--lf-float-w");
  document.dispatchEvent(new Event(LAYOUT));
  await thisTask();
  assert.equal(placedAgain(), false);
  await new Promise((resolve) => nextRender(resolve));
  await settled();
  assert.equal(placedAgain(), true);

  element.style.removeProperty("--lf-float-w");
  document.dispatchEvent(new Event(LAYOUT));
  window.dispatchEvent(new Event("resize"));
  await thisTask();
  assert.equal(placedAgain(), true);
  go();
  getService(CommentBox).putAway();
  Effect.runSync(Scope.close(doors, Exit.void));
});
